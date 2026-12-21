<?php
namespace App\Http\Controllers;

use App\Support\TextInput;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ProductController extends Controller {
    private function data(object $p, bool $admin): array {
        $result=['id'=>(int)$p->id,'sku'=>$p->sku,'factory_code'=>$p->factory_code,'name'=>$p->name,
            'description'=>$p->description,'category'=>$p->category,'brand'=>$p->brand,
            'image_urls'=>$p->image_urls === null ? [] : json_decode($p->image_urls,true,512,JSON_THROW_ON_ERROR),
            'retail_cents'=>(int)$p->retail_cents,'wholesale_cents'=>(int)$p->wholesale_cents,
            'wholesale_min_units'=>(int)($p->wholesale_min_units ?? \App\Services\PosService::DEFAULT_WHOLESALE_MIN_UNITS),
            'sell_unit'=>(bool)$p->sell_unit,'sell_dozen'=>(bool)$p->sell_dozen,'sell_box'=>(bool)$p->sell_box,
            'units_per_box'=>$p->units_per_box === null ? null : (int)$p->units_per_box,'active'=>(bool)$p->active];
        if ($admin) $result['cost_cents']=$p->cost_cents === null ? null : (int)$p->cost_cents;
        return $result;
    }
    private function filters(Request $request): array {
        return $request->validate(['q'=>'sometimes|nullable|string|max:255','page'=>'sometimes|integer|min:1|max:10000', 'per_page'=>'sometimes|integer|min:1|max:100']);
    }
    private function search($query, ?string $term): void {
        if ($term === null || $term === '') return;
        $pattern='%'.str_replace(['!','%','_'],['!!','!%','!_'],$term).'%';
        $query->where(function ($q) use ($pattern) {
            foreach (['products.sku','products.name','products.factory_code','products.category','products.brand'] as $i=>$column) {
                $method=$i ? 'orWhereRaw' : 'whereRaw';
                $q->$method("$column LIKE ? ESCAPE '!'",[$pattern]);
            }
        });
    }
    public function catalog(Request $request) {
        $params=$this->filters($request);
        $branch=$request->validate(['branch_id'=>'required|integer'])['branch_id'];
        abort_unless(DB::table('branch_user')->where('user_id',$request->user()->id)->where('branch_id',$branch)->exists(),403);
        $query=DB::table('products')->where('products.active',true);
        $this->search($query,$params['q'] ?? null);
        $page=$query->orderBy('products.name')->orderBy('products.id')->paginate((int)($params['per_page'] ?? 25),['products.*'],'page',(int)($params['page'] ?? 1));
        $page->appends($request->query());
        $stocks=DB::table('stocks')->where('branch_id',$branch)->whereIn('product_id',$page->getCollection()->pluck('id'))->get()->keyBy('product_id');
        $page->setCollection($page->getCollection()->map(function ($p) use ($stocks) {
            $result=$this->data($p,false); $stock=$stocks->get($p->id); $mode=$stock->mode ?? 'controlled';
            $result['stock_mode']=$mode; $result['stock_units']=$mode === 'unlimited' ? null : (int)($stock->units ?? 0);
            $result['stock_label']=$mode === 'unlimited' ? 'Ilimitado' : (string)($stock->units ?? 0);
            $result['stock_configured']=$stock !== null;
            return $result;
        }));
        return response()->json($page);
    }
    public function index(Request $request) {
        $params=$this->filters($request);
        // Stock opcional de una sucursal asignada: Productos e Inventario son una sola vista.
        $scope=$request->validate(['branch_id'=>'sometimes|integer|min:1','stock'=>'sometimes|in:controlled,unlimited,unconfigured,out']);
        $branch=$scope['branch_id'] ?? null;
        if ($branch !== null)
            abort_unless(DB::table('branch_user')->where('user_id',$request->user()->id)->where('branch_id',$branch)->exists(),403);
        $query=DB::table('products'); $this->search($query,$params['q'] ?? null);
        $columns=['products.*'];
        if ($branch !== null) {
            $query->leftJoin('stocks',function ($join) use ($branch) {
                $join->on('stocks.product_id','=','products.id')->where('stocks.branch_id','=',$branch);
            });
            $columns=['products.*','stocks.mode as stock_mode','stocks.units as stock_units','stocks.product_id as stock_product_id'];
            $filter=$scope['stock'] ?? null;
            if ($filter === 'unconfigured') $query->whereNull('stocks.product_id');
            elseif ($filter === 'out') $query->where('stocks.mode','controlled')->where('stocks.units','<=',0);
            elseif ($filter !== null) $query->where('stocks.mode',$filter);
        }
        $page=$query->orderBy('products.name')->orderBy('products.id')->paginate((int)($params['per_page'] ?? 25),$columns,'page',(int)($params['page'] ?? 1));
        $page->appends($request->query());
        $page->setCollection($page->getCollection()->map(function ($p) use ($branch) {
            $result=$this->data($p,true);
            if ($branch !== null) {
                $configured=$p->stock_product_id !== null;
                $units=$configured && $p->stock_mode === 'controlled' ? (int)$p->stock_units : null;
                $result['stock']=['branch_id'=>(int)$branch,'configured'=>$configured,'mode'=>$configured ? $p->stock_mode : null,'units'=>$units,
                    'label'=>!$configured ? 'Sin configurar' : ($p->stock_mode === 'unlimited' ? 'Ilimitado' : (string)$units)];
            }
            return $result;
        }));
        return response()->json($page);
    }
    public function show(int $product) {
        $p=DB::table('products')->where('id',$product)->first(); abort_unless($p,404);
        return response()->json($this->data($p,true));
    }
    /** URL de imagen propia: /media/products/<uuid>.<ext>, relativa o con cualquier host http(s) (filas de demo antiguas). */
    public const IMAGE_URL_PATTERN='~\A(?:https?://[A-Za-z0-9.\-]+(?::[0-9]{1,5})?)?/media/products/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|jpeg|png|webp)\z~D';
    private function validated(Request $request, ?int $id=null): array {
        foreach (['sku','factory_code','name','category','brand'] as $field)
            if (is_string($request->input($field))) $request->merge([$field=>TextInput::trim($request->input($field))]);
        $currentSku=$id === null ? null : DB::table('products')->where('id',$id)->value('sku');
        $money=function ($attribute,$value,$fail) {
            if (!is_int($value) || $value < 0 || $value > 100000000000) $fail('Debe ser un entero de centavos entre 0 y 100000000000.');
        };
        $data=$request->validate([
            'sku'=>['required','string','max:255',TextInput::plain(),TextInput::uniqueCi('products','sku',$id,[],$currentSku,'Ya existe un producto con ese SKU (sin distinguir mayúsculas).')],
            'factory_code'=>['nullable','string','max:255',TextInput::plain()],'name'=>['required','string','max:255',TextInput::plain()],
            'description'=>['nullable','string',function ($attribute,$value,$fail) {
                if (is_string($value) && strlen($value)>65535) $fail('La descripción supera el máximo de 65535 bytes.');
            },TextInput::plain(true)],
            'category'=>['nullable','string','max:255',TextInput::plain()],'brand'=>['nullable','string','max:255',TextInput::plain()],'cost_cents'=>['nullable',$money],
            'retail_cents'=>['required',$money,function ($attribute,$value,$fail) {
                if (is_int($value) && $value < 1) $fail('El precio público debe ser mayor a cero.');
            }],
            'wholesale_cents'=>['required',$money,function ($attribute,$value,$fail) use ($request) {
                $retail=$request->input('retail_cents');
                if (is_int($value) && is_int($retail) && $value > $retail) $fail('El precio mayorista no puede ser mayor que el precio público.');
            }],
            'image_urls'=>'nullable|array|list|max:10','image_urls.*'=>['required','string','max:2048',function ($attribute,$value,$fail) {
                if (is_string($value) && preg_match(self::IMAGE_URL_PATTERN,$value) !== 1) $fail('La imagen debe subirse desde el formulario de producto (/media/products/...).');
            }],
            'sell_unit'=>'required|boolean','sell_dozen'=>'required|boolean','sell_box'=>'required|boolean',
            'units_per_box'=>'nullable|integer|min:1|max:100000','active'=>'required|boolean',
            'wholesale_min_units'=>'sometimes|integer|min:1|max:100000',
        ]);
        if ($data['sell_box'] && empty($data['units_per_box']))
            throw ValidationException::withMessages(['units_per_box'=>'Indique las unidades por caja.']);
        if ($data['active'] && !$data['sell_unit'] && !$data['sell_dozen'] && !$data['sell_box'])
            throw ValidationException::withMessages(['presentations'=>'Un producto activo requiere al menos una presentación.']);
        return ['sku'=>$data['sku'],'factory_code'=>$data['factory_code'] ?? null,'name'=>$data['name'],
            'description'=>$data['description'] ?? null,'category'=>$data['category'] ?? null,'brand'=>$data['brand'] ?? null,
            'cost_cents'=>$data['cost_cents'] ?? null,'retail_cents'=>$data['retail_cents'],'wholesale_cents'=>$data['wholesale_cents'],
            // Se guardan relativas: no dependen del host/puerto con que se subieron.
            'image_urls'=>json_encode(array_map(fn($url)=>(string)preg_replace('~\A[a-z]+://[^/]+~i','',$url),$data['image_urls'] ?? []),JSON_THROW_ON_ERROR),
            'sell_unit'=>$data['sell_unit'],'sell_dozen'=>$data['sell_dozen'],'sell_box'=>$data['sell_box'],
            'units_per_box'=>$data['units_per_box'] ?? null,'active'=>$data['active']]
            + (array_key_exists('wholesale_min_units',$data) ? ['wholesale_min_units'=>$data['wholesale_min_units']] : []);
    }
    public function create(Request $request) {
        $data=$this->validated($request); $data['created_at']=now(); $data['updated_at']=now();
        $id=DB::table('products')->insertGetId($data);
        return response()->json($this->data(DB::table('products')->where('id',$id)->first(),true),201);
    }
    public function update(Request $request, int $product) {
        abort_unless(DB::table('products')->where('id',$product)->exists(),404);
        $data=$this->validated($request,$product); $data['updated_at']=now();
        DB::table('products')->where('id',$product)->update($data);
        return $this->show($product);
    }
    public function uploadImage(Request $request) {
        $max=(int)config('pos.image_max_dimension',4000);
        $validated=$request->validate([
            'image'=>['required','file','image','mimes:jpg,jpeg,png,webp','max:'.(int)config('pos.image_max_kb',5120),'dimensions:max_width='.$max.',max_height='.$max],
        ]);
        $file=$validated['image'];
        $ext=match ((string)$file->getMimeType()) {
            'image/jpeg','image/jpg' => 'jpg',
            'image/png' => 'png',
            'image/webp' => 'webp',
            default => null,
        };
        $invalid=fn()=>throw ValidationException::withMessages(['image'=>'La imagen no es válida o está dañada. Usa un archivo JPG, PNG o WebP.']);
        if ($ext === null) $invalid();
        $contents=file_get_contents((string)$file->getRealPath());
        if ($contents === false) $invalid();
        $size=@getimagesizefromstring($contents);
        if (!$size || $size[0] < 1 || $size[1] < 1 || $size[0] > $max || $size[1] > $max) $invalid();
        // Se vuelve a codificar con GD: descarta metadatos y cualquier contenido ajeno anexado (archivos políglotas).
        $image=@imagecreatefromstring($contents);
        if ($image === false) $invalid();
        ob_start();
        try {
            if ($ext === 'jpg') { imageinterlace($image,true); $ok=imagejpeg($image,null,88); }
            else {
                imagealphablending($image,false); imagesavealpha($image,true);
                $ok=$ext === 'png' ? imagepng($image,null,6) : imagewebp($image,null,85);
            }
            $encoded=ob_get_contents();
        } finally {
            ob_end_clean();
        }
        if (!$ok || !is_string($encoded) || $encoded === '') $invalid();
        $filename=strtolower((string)Str::uuid()).'.'.$ext;
        Storage::disk('public')->put('product-images/'.$filename,$encoded);
        // URL relativa: sigue funcionando aunque cambie el host o el puerto del servidor.
        return response()->json(['url'=>'/media/products/'.$filename,'filename'=>$filename],201);
    }
    public function serveImage(string $filename) {
        abort_unless(preg_match('/^[a-f0-9\-]+\.(jpg|jpeg|png|webp)$/',$filename,$m) === 1,404);
        $path='product-images/'.$filename;
        abort_unless(Storage::disk('public')->exists($path),404);
        $mime=match ($m[1]) {
            'jpg','jpeg' => 'image/jpeg',
            'png' => 'image/png',
            'webp' => 'image/webp',
        };
        return response(Storage::disk('public')->get($path),200,[
            'Content-Type'=>$mime,
            'Cache-Control'=>'private, max-age=86400',
            'X-Content-Type-Options'=>'nosniff',
        ]);
    }
}
