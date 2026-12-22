<?php
namespace App\Http\Controllers;

use App\Services\ExchangeRateService;
use App\Services\UsdPricingService;
use App\Support\TextInput;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class ProductController extends Controller {
    public function __construct(
        private readonly ExchangeRateService $exchangeRates = new ExchangeRateService(),
        private readonly UsdPricingService $pricing = new UsdPricingService(),
    ) {}

    private function data(object $p, bool $admin): array {
        $result=[
            'id'=>(int)$p->id,
            'sku'=>$p->sku,
            'factory_code'=>$p->factory_code,
            'name'=>$p->name,
            'description'=>$p->description,
            'category'=>$p->category,
            'brand'=>$p->brand,
            'image_urls'=>$p->image_urls === null ? [] : json_decode($p->image_urls,true,512,JSON_THROW_ON_ERROR),
            'retail_cents'=>$p->retail_cents === null ? null : (int)$p->retail_cents,
            'wholesale_cents'=>$p->wholesale_cents === null ? null : (int)$p->wholesale_cents,
            'sell_unit'=>(bool)$p->sell_unit,
            'sell_dozen'=>(bool)$p->sell_dozen,
            'sell_box'=>(bool)$p->sell_box,
            'units_per_box'=>$p->units_per_box === null ? null : (int)$p->units_per_box,
            'active'=>(bool)$p->active,
        ];
        if ($admin) {
            $result['cost_cents']=$p->cost_cents === null ? null : (int)$p->cost_cents;
            $result['cost_usd_cents']=property_exists($p,'cost_usd_cents') && $p->cost_usd_cents !== null ? (int)$p->cost_usd_cents : null;
            $result['retail_usd_cents']=property_exists($p,'retail_usd_cents') && $p->retail_usd_cents !== null ? (int)$p->retail_usd_cents : null;
            $result['wholesale_usd_cents']=property_exists($p,'wholesale_usd_cents') && $p->wholesale_usd_cents !== null ? (int)$p->wholesale_usd_cents : null;
            $result['pricing_version']=property_exists($p,'pricing_version') && $p->pricing_version !== null ? (int)$p->pricing_version : 1;
            $result['usd_linked']=$this->pricing->isUsdLinked($p);
            $result['price_status']=$this->pricing->resolvePriceStatus($p);
            $result['prices_updated_at']=$p->prices_updated_at ?? null;
        }
        return $result;
    }

    private function filters(Request $request): array {
        return $request->validate([
            'q'=>'sometimes|nullable|string|max:255',
            'page'=>'sometimes|integer|min:1|max:10000',
            'per_page'=>'sometimes|integer|min:1|max:100',
        ]);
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
            $result=$this->data($p,false);
            $stock=$stocks->get($p->id);
            $mode=$stock->mode ?? 'controlled';
            $result['stock_mode']=$mode;
            $result['stock_units']=$mode === 'unlimited' ? null : (int)($stock->units ?? 0);
            $result['stock_label']=$mode === 'unlimited' ? 'Ilimitado' : (string)($stock->units ?? 0);
            $result['stock_configured']=$stock !== null;
            return $result;
        }));
        return response()->json($page);
    }

    public function index(Request $request) {
        $params=$this->filters($request);
        $query=DB::table('products');
        $this->search($query,$params['q'] ?? null);
        $page=$query->orderBy('products.name')->orderBy('products.id')->paginate((int)($params['per_page'] ?? 25),['products.*'],'page',(int)($params['page'] ?? 1));
        $page->appends($request->query());
        $page->setCollection($page->getCollection()->map(fn($p)=>$this->data($p,true)));
        return response()->json($page);
    }

    public function show(int $product) {
        $p=DB::table('products')->where('id',$product)->first();
        abort_unless($p,404);
        return response()->json($this->data($p,true));
    }

    /** URL de imagen propia: /media/products/<uuid>.<ext>, relativa o con cualquier host http(s) (filas de demo antiguas). */
    public const IMAGE_URL_PATTERN='~\A(?:https?://[A-Za-z0-9.\-]+(?::[0-9]{1,5})?)?/media/products/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|jpeg|png|webp)\z~D';

    private function validated(Request $request, ?object $existing=null, ?array $ratesScaled=null, ?int $minWholesaleMarginCents=null): array {
        foreach (['sku','factory_code','name','category','brand'] as $field) {
            if (is_string($request->input($field))) {
                $request->merge([$field=>TextInput::trim($request->input($field))]);
            }
        }
        $id=$existing === null ? null : (int)$existing->id;
        $currentSku=$existing === null ? null : $existing->sku;

        $data=$request->validate([
            'sku'=>['required','string','max:255',TextInput::plain(),TextInput::uniqueCi('products','sku',$id,[],$currentSku,'Ya existe un producto con ese SKU (sin distinguir mayúsculas).')],
            'factory_code'=>['nullable','string','max:255',TextInput::plain()],
            'name'=>['required','string','max:255',TextInput::plain()],
            'description'=>['nullable','string',function ($attribute,$value,$fail) {
                if (is_string($value) && strlen($value)>65535) $fail('La descripción supera el máximo de 65535 bytes.');
            },TextInput::plain(true)],
            'category'=>['nullable','string','max:255',TextInput::plain()],
            'brand'=>['nullable','string','max:255',TextInput::plain()],
            'pricing_mode'=>['sometimes','nullable','string','in:usd,legacy_bs'],
            'pricing_version'=>['sometimes','nullable','integer','min:1'],
            'image_urls'=>'nullable|array|list|max:10',
            'image_urls.*'=>['required','string','max:2048',function ($attribute,$value,$fail) {
                if (is_string($value) && preg_match(self::IMAGE_URL_PATTERN,$value) !== 1) $fail('La imagen debe subirse desde el formulario de producto (/media/products/...).');
            }],
            'sell_unit'=>'required|boolean',
            'sell_dozen'=>'required|boolean',
            'sell_box'=>'required|boolean',
            'units_per_box'=>'nullable|integer|min:1|max:100000',
            'active'=>'required|boolean',
        ]);

        if ($data['sell_box'] && empty($data['units_per_box'])) {
            throw ValidationException::withMessages(['units_per_box'=>'Indique las unidades por caja.']);
        }
        if ($data['active'] && !$data['sell_unit'] && !$data['sell_dozen'] && !$data['sell_box']) {
            throw ValidationException::withMessages(['presentations'=>'Un producto activo requiere al menos una presentación.']);
        }

        $hasUsdKeys=$request->input('pricing_mode') === 'usd'
            || array_key_exists('cost_usd_cents',$request->all())
            || array_key_exists('retail_usd_cents',$request->all())
            || array_key_exists('wholesale_usd_cents',$request->all());

        $hasDirectBsKeys=array_key_exists('retail_cents',$request->all()) || array_key_exists('wholesale_cents',$request->all());
        $isExplicitUnpriced=!$hasUsdKeys
            && (!$hasDirectBsKeys || ($request->input('retail_cents') === null && $request->input('wholesale_cents') === null && $request->input('cost_cents') === null));

        if ($hasUsdKeys || $isExplicitUnpriced) {
            $costUsd=$this->pricing->parseNullableUsdCents($request->input('cost_usd_cents'),'cost_usd_cents','El costo de compra USD',true);
            $retailUsd=$this->pricing->parseNullableUsdCents($request->input('retail_usd_cents'),'retail_usd_cents','El precio público USD',true);
            $wholesaleUsd=$this->pricing->parseNullableUsdCents($request->input('wholesale_usd_cents'),'wholesale_usd_cents','El precio mayorista USD',true);

            $rates=$ratesScaled ?? $this->exchangeRates->getScaledMap();
            $minMargin=$minWholesaleMarginCents ?? $this->exchangeRates->getMinWholesaleMarginCents();
            $calculated=$this->pricing->calculateProductBsPrices($costUsd,$retailUsd,$wholesaleUsd,$rates,$minMargin);

            if ($calculated['retail_cents'] !== null && $calculated['wholesale_cents'] !== null && $calculated['wholesale_cents'] > $calculated['retail_cents']) {
                throw ValidationException::withMessages([
                    'wholesale_usd_cents'=>'El Precio mayorista calculado en Bs no puede ser mayor que el Precio público en Bs.',
                ]);
            }

            $costCents=$calculated['cost_cents'];
            $retailCents=$calculated['retail_cents'];
            $wholesaleCents=$calculated['wholesale_cents'];
        } else {
            // Protección §7: los valores calculados en bolivianos no pueden editarse directamente si el producto está vinculado a USD.
            if ($existing !== null && $this->pricing->isUsdLinked($existing)) {
                throw ValidationException::withMessages([
                    'retail_cents'=>'Este producto está vinculado al sistema USD. Modifica sus precios base en dólares; los precios en bolivianos se calculan automáticamente.',
                ]);
            }

            $money=function ($attribute,$value,$fail) {
                if (!is_int($value) || $value < 0 || $value > 100000000000) $fail('Debe ser un entero de centavos entre 0 y 100000000000.');
            };
            $bsValidated=$request->validate([
                'cost_cents'=>['nullable',$money],
                'retail_cents'=>['required',$money,function ($attribute,$value,$fail) {
                    if (is_int($value) && $value < 1) $fail('El precio público debe ser mayor a cero.');
                }],
                'wholesale_cents'=>['required',$money,function ($attribute,$value,$fail) use ($request) {
                    $retail=$request->input('retail_cents');
                    if (is_int($value) && is_int($retail) && $value > $retail) $fail('El precio mayorista no puede ser mayor que el precio público.');
                }],
            ]);

            $costUsd=null;
            $retailUsd=null;
            $wholesaleUsd=null;
            $costCents=$bsValidated['cost_cents'] ?? null;
            $retailCents=$bsValidated['retail_cents'];
            $wholesaleCents=$bsValidated['wholesale_cents'];
        }

        return [
            'sku'=>$data['sku'],
            'factory_code'=>$data['factory_code'] ?? null,
            'name'=>$data['name'],
            'description'=>$data['description'] ?? null,
            'category'=>$data['category'] ?? null,
            'brand'=>$data['brand'] ?? null,
            'cost_usd_cents'=>$costUsd,
            'retail_usd_cents'=>$retailUsd,
            'wholesale_usd_cents'=>$wholesaleUsd,
            'cost_cents'=>$costCents,
            'retail_cents'=>$retailCents,
            'wholesale_cents'=>$wholesaleCents,
            // Se guardan relativas: no dependen del host/puerto con que se subieron.
            'image_urls'=>json_encode(array_map(fn($url)=>(string)preg_replace('~\A[a-z]+://[^/]+~i','',$url),$data['image_urls'] ?? []),JSON_THROW_ON_ERROR),
            'sell_unit'=>$data['sell_unit'],
            'sell_dozen'=>$data['sell_dozen'],
            'sell_box'=>$data['sell_box'],
            'units_per_box'=>$data['units_per_box'] ?? null,
            'active'=>$data['active'],
        ];
    }

    private static function priceSnapshot(?object $row): array {
        if ($row === null) {
            return [
                'cost_usd_cents'=>null,
                'retail_usd_cents'=>null,
                'wholesale_usd_cents'=>null,
                'cost_cents'=>null,
                'retail_cents'=>null,
                'wholesale_cents'=>null,
            ];
        }
        return [
            'cost_usd_cents'=>property_exists($row,'cost_usd_cents') && $row->cost_usd_cents !== null ? (int)$row->cost_usd_cents : null,
            'retail_usd_cents'=>property_exists($row,'retail_usd_cents') && $row->retail_usd_cents !== null ? (int)$row->retail_usd_cents : null,
            'wholesale_usd_cents'=>property_exists($row,'wholesale_usd_cents') && $row->wholesale_usd_cents !== null ? (int)$row->wholesale_usd_cents : null,
            'cost_cents'=>$row->cost_cents === null ? null : (int)$row->cost_cents,
            'retail_cents'=>$row->retail_cents === null ? null : (int)$row->retail_cents,
            'wholesale_cents'=>$row->wholesale_cents === null ? null : (int)$row->wholesale_cents,
        ];
    }

    public function create(Request $request) {
        return DB::transaction(function () use ($request) {
            $rates=$this->exchangeRates->getScaledMap();
            $minMargin=$this->exchangeRates->getMinWholesaleMarginCents();
            $data=$this->validated($request,null,$rates,$minMargin);
            $now=now();
            $userId=(int)$request->user()->id;
            $hasAnyPrice=$data['cost_usd_cents'] !== null || $data['retail_usd_cents'] !== null || $data['wholesale_usd_cents'] !== null
                || $data['cost_cents'] !== null || $data['retail_cents'] !== null || $data['wholesale_cents'] !== null;

            $data['pricing_version']=1;
            $data['prices_updated_at']=$hasAnyPrice ? $now : null;
            $data['prices_updated_by_user_id']=$hasAnyPrice ? $userId : null;
            $data['created_at']=$now;
            $data['updated_at']=$now;

            $id=DB::table('products')->insertGetId($data);
            $created=DB::table('products')->where('id',$id)->first();

            if ($hasAnyPrice) {
                DB::table('product_price_audits')->insert([
                    'product_id'=>(int)$id,
                    'user_id'=>$userId,
                    'source'=>'individual',
                    'batch_id'=>null,
                    'old_values'=>json_encode(self::priceSnapshot(null),JSON_THROW_ON_ERROR),
                    'new_values'=>json_encode(self::priceSnapshot($created),JSON_THROW_ON_ERROR),
                    'exchange_rates_snapshot'=>json_encode($rates + ['min_wholesale_margin_cents'=>$minMargin],JSON_THROW_ON_ERROR),
                    'created_at'=>$now,
                ]);
            }

            return response()->json($this->data($created,true),201);
        },3);
    }

    public function update(Request $request, int $product) {
        return DB::transaction(function () use ($request,$product) {
            $existing=DB::table('products')->where('id',$product)->lockForUpdate()->first();
            abort_unless($existing,404);

            if ($request->filled('pricing_version')) {
                $expectedVersion=(int)$request->input('pricing_version');
                $currentVersion=(int)($existing->pricing_version ?? 1);
                if ($expectedVersion !== $currentVersion) {
                    abort(409,'Los precios de este producto fueron modificados por otro usuario. Recarga el producto antes de guardar.');
                }
            }

            $rates=$this->exchangeRates->getScaledMap();
            $minMargin=$this->exchangeRates->getMinWholesaleMarginCents();
            $data=$this->validated($request,$existing,$rates,$minMargin);
            $now=now();
            $userId=(int)$request->user()->id;

            $oldPrices=self::priceSnapshot($existing);
            $newPrices=[
                'cost_usd_cents'=>$data['cost_usd_cents'],
                'retail_usd_cents'=>$data['retail_usd_cents'],
                'wholesale_usd_cents'=>$data['wholesale_usd_cents'],
                'cost_cents'=>$data['cost_cents'],
                'retail_cents'=>$data['retail_cents'],
                'wholesale_cents'=>$data['wholesale_cents'],
            ];

            $pricesChanged=$oldPrices !== $newPrices;
            if ($pricesChanged) {
                $data['pricing_version']=((int)($existing->pricing_version ?? 1))+1;
                $data['prices_updated_at']=$now;
                $data['prices_updated_by_user_id']=$userId;
            }
            $data['updated_at']=$now;

            DB::table('products')->where('id',$product)->update($data);

            if ($pricesChanged) {
                DB::table('product_price_audits')->insert([
                    'product_id'=>$product,
                    'user_id'=>$userId,
                    'source'=>'individual',
                    'batch_id'=>null,
                    'old_values'=>json_encode($oldPrices,JSON_THROW_ON_ERROR),
                    'new_values'=>json_encode($newPrices,JSON_THROW_ON_ERROR),
                    'exchange_rates_snapshot'=>json_encode($rates + ['min_wholesale_margin_cents'=>$minMargin],JSON_THROW_ON_ERROR),
                    'created_at'=>$now,
                ]);
            }

            $updated=DB::table('products')->where('id',$product)->first();
            return response()->json($this->data($updated,true));
        },3);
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
