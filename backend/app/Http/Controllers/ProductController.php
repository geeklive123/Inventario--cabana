<?php
namespace App\Http\Controllers;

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
            'sell_unit'=>(bool)$p->sell_unit,'sell_dozen'=>(bool)$p->sell_dozen,'sell_box'=>(bool)$p->sell_box,
            'units_per_box'=>$p->units_per_box === null ? null : (int)$p->units_per_box,'active'=>(bool)$p->active];
        if ($admin) $result['cost_cents']=$p->cost_cents === null ? null : (int)$p->cost_cents;
        return $result;
    }
    private function filters(Request $request): array {
        return $request->validate(['q'=>'sometimes|nullable|string|max:255','page'=>'sometimes|integer|min:1', 'per_page'=>'sometimes|integer|min:1|max:100']);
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
        $query=DB::table('products'); $this->search($query,$params['q'] ?? null);
        $page=$query->orderBy('products.name')->orderBy('products.id')->paginate((int)($params['per_page'] ?? 25),['products.*'],'page',(int)($params['page'] ?? 1));
        $page->appends($request->query());
        $page->setCollection($page->getCollection()->map(fn($p)=>$this->data($p,true)));
        return response()->json($page);
    }
    public function show(int $product) {
        $p=DB::table('products')->where('id',$product)->first(); abort_unless($p,404);
        return response()->json($this->data($p,true));
    }
    private function validated(Request $request, ?int $id=null): array {
        $money=function ($attribute,$value,$fail) {
            if (!is_int($value) || $value < 0 || $value > 100000000000) $fail('Debe ser un entero de centavos entre 0 y 100000000000.');
        };
        $data=$request->validate([
            'sku'=>['required','string','max:255',Rule::unique('products','sku')->ignore($id)],
            'factory_code'=>'nullable|string|max:255','name'=>'required|string|max:255',
            'description'=>['nullable','string',function ($attribute,$value,$fail) {
                if (is_string($value) && strlen($value)>65535) $fail('La descripción supera el máximo de 65535 bytes.');
            }],
            'category'=>'nullable|string|max:255','brand'=>'nullable|string|max:255','cost_cents'=>['nullable',$money],
            'retail_cents'=>['required',$money],'wholesale_cents'=>['required',$money],
            'image_urls'=>'nullable|array|list|max:10','image_urls.*'=>'required|string|max:2048|url:http,https',
            'sell_unit'=>'required|boolean','sell_dozen'=>'required|boolean','sell_box'=>'required|boolean',
            'units_per_box'=>'nullable|integer|min:1|max:100000','active'=>'required|boolean',
        ]);
        if ($data['sell_box'] && empty($data['units_per_box']))
            throw ValidationException::withMessages(['units_per_box'=>'Indique las unidades por caja.']);
        if ($data['active'] && !$data['sell_unit'] && !$data['sell_dozen'] && !$data['sell_box'])
            throw ValidationException::withMessages(['presentations'=>'Un producto activo requiere al menos una presentación.']);
        return ['sku'=>$data['sku'],'factory_code'=>$data['factory_code'] ?? null,'name'=>$data['name'],
            'description'=>$data['description'] ?? null,'category'=>$data['category'] ?? null,'brand'=>$data['brand'] ?? null,
            'cost_cents'=>$data['cost_cents'] ?? null,'retail_cents'=>$data['retail_cents'],'wholesale_cents'=>$data['wholesale_cents'],
            'image_urls'=>json_encode($data['image_urls'] ?? [],JSON_THROW_ON_ERROR),
            'sell_unit'=>$data['sell_unit'],'sell_dozen'=>$data['sell_dozen'],'sell_box'=>$data['sell_box'],
            'units_per_box'=>$data['units_per_box'] ?? null,'active'=>$data['active']];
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
        $validated=$request->validate([
            'image'=>['required','file','image','mimes:jpg,jpeg,png,webp','max:5120'],
        ]);
        $file=$validated['image'];
        $mime=(string)$file->getMimeType();
        $ext=match ($mime) {
            'image/jpeg','image/jpg' => 'jpg',
            'image/png' => 'png',
            'image/webp' => 'webp',
            default => strtolower((string)$file->extension()),
        };
        abort_unless(in_array($ext,['jpg','jpeg','png','webp'],true),422);
        if ($ext === 'jpeg') $ext='jpg';
        $filename=strtolower((string)Str::uuid()).'.'.$ext;
        $contents=file_get_contents((string)$file->getRealPath());
        abort_if($contents === false,422);
        Storage::disk('public')->put('product-images/'.$filename,$contents);
        $url=rtrim($request->getSchemeAndHttpHost(),'/').'/media/products/'.$filename;
        return response()->json(['url'=>$url,'filename'=>$filename],201);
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
