<?php
namespace App\Http\Controllers;

use App\Services\AuditLog;
use App\Services\ExchangeRateService;
use App\Services\InventoryService;
use App\Services\ProductBarcodes;
use App\Services\ProductLabels;
use App\Services\ProductSearch;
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

    /** $barcodes: ya leídos para toda la página; sin él se consultan los de este producto. */
    private function data(object $p, bool $admin, ?\Illuminate\Support\Collection $barcodes=null): array {
        $result=[
            'id'=>(int)$p->id,
            'sku'=>$p->sku,
            'barcodes'=>($barcodes ?? ProductBarcodes::of([$p->id]))->get($p->id,[]),
            'factory_code'=>$p->factory_code,
            'name'=>$p->name,
            'description'=>$p->description,
            'category'=>$p->category,
            'brand'=>$p->brand,
            'image_urls'=>$p->image_urls === null ? [] : json_decode($p->image_urls,true,512,JSON_THROW_ON_ERROR),
            'retail_cents'=>$p->retail_cents === null ? null : (int)$p->retail_cents,
            'wholesale_cents'=>$p->wholesale_cents === null ? null : (int)$p->wholesale_cents,
            'wholesale_min_units'=>(int)($p->wholesale_min_units ?? \App\Services\PosService::DEFAULT_WHOLESALE_MIN_UNITS),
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

    public function catalog(Request $request, ProductSearch $search) {
        $params=$this->filters($request);
        $branch=$request->validate(['branch_id'=>'required|integer'])['branch_id'];
        abort_unless(DB::table('branch_user')->where('user_id',$request->user()->id)->where('branch_id',$branch)->exists(),403);
        $query=DB::table('products')->where('products.active',true);
        // En caja conviene ver primero lo que se puede vender ahora.
        if ($request->boolean('available_first'))
            $query->leftJoin('stocks',fn($join)=>$join->on('stocks.product_id','=','products.id')->where('stocks.branch_id','=',$branch))
                ->orderByRaw("CASE WHEN stocks.mode = 'unlimited' OR stocks.units > 0 THEN 0 ELSE 1 END");
        $search->apply($query,$params['q'] ?? null,ranked:true);
        $page=$query->orderBy('products.name')->orderBy('products.id')->paginate((int)($params['per_page'] ?? 25),['products.*'],'page',(int)($params['page'] ?? 1));
        $page->appends($request->query());
        $stocks=DB::table('stocks')->where('branch_id',$branch)->whereIn('product_id',$page->getCollection()->pluck('id'))->get()->keyBy('product_id');
        $barcodes=ProductBarcodes::of($page->getCollection()->pluck('id'));
        $page->setCollection($page->getCollection()->map(function ($p) use ($stocks,$barcodes) {
            $result=$this->data($p,false,$barcodes);
            $result['price_status']=$this->pricing->resolvePriceStatus($p);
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

    public function index(Request $request, ProductSearch $search) {
        $params=$this->filters($request);
        // Stock opcional de una sucursal asignada: Productos e Inventario son una sola vista.
        $scope=$request->validate(['branch_id'=>'sometimes|integer|min:1','stock'=>'sometimes|in:controlled,unlimited,unconfigured,out',
            'category'=>'sometimes|nullable|string|max:255','sort'=>'sometimes|in:name,newest,price_asc,price_desc,stock_asc,stock_desc']);
        $branch=$scope['branch_id'] ?? null;
        if ($branch !== null)
            abort_unless(DB::table('branch_user')->where('user_id',$request->user()->id)->where('branch_id',$branch)->exists(),403);
        // Al buscar sin pedir otro orden, primero lo más parecido.
        $query=DB::table('products'); $search->apply($query,$params['q'] ?? null,ranked:!isset($scope['sort']));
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
        if (($scope['category'] ?? '') !== '') $query->where('products.category',$scope['category']);
        $sort=$scope['sort'] ?? 'name';
        if ($sort === 'newest') $query->orderByDesc('products.created_at')->orderByDesc('products.id');
        elseif ($sort === 'price_asc') $query->orderBy('products.retail_cents');
        elseif ($sort === 'price_desc') $query->orderByDesc('products.retail_cents');
        elseif (in_array($sort,['stock_asc','stock_desc'],true) && $branch !== null)
            // Lo que no lleva unidades (ilimitado o sin configurar) va al final en ambos sentidos.
            $query->orderByRaw("CASE WHEN stocks.mode = 'controlled' THEN 0 ELSE 1 END")->orderBy('stocks.units',$sort === 'stock_asc' ? 'asc' : 'desc');
        $page=$query->orderBy('products.name')->orderBy('products.id')->paginate((int)($params['per_page'] ?? 25),$columns,'page',(int)($params['page'] ?? 1));
        $page->appends($request->query());
        $barcodes=ProductBarcodes::of($page->getCollection()->pluck('id'));
        $page->setCollection($page->getCollection()->map(function ($p) use ($branch,$barcodes) {
            $result=$this->data($p,true,$barcodes);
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

    /** Categorías (en uso o creadas a mano), para el filtro y los formularios. */
    public function categories(ProductLabels $labels) {
        return response()->json($labels->list('category'));
    }

    /** Stock de un producto en cada sucursal asignada a quien consulta. */
    public function stocks(Request $request, int $product) {
        abort_unless(DB::table('products')->where('id',$product)->exists(),404);
        $branches=DB::table('branches')->join('branch_user','branches.id','=','branch_user.branch_id')
            ->where('branch_user.user_id',$request->user()->id)->orderBy('branches.name')->orderBy('branches.id')->select('branches.id','branches.name')->get();
        $stocks=DB::table('stocks')->where('product_id',$product)->whereIn('branch_id',$branches->pluck('id'))->get()->keyBy('branch_id');
        return response()->json($branches->map(function ($b) use ($stocks) {
            $s=$stocks->get($b->id); $configured=$s !== null;
            $units=$configured && $s->mode === 'controlled' ? (int)$s->units : null;
            return ['branch_id'=>(int)$b->id,'branch_name'=>$b->name,'configured'=>$configured,'mode'=>$configured ? $s->mode : null,'units'=>$units,
                'label'=>!$configured ? 'Sin configurar' : ($s->mode === 'unlimited' ? 'Ilimitado' : (string)$units)];
        })->values());
    }

    public function show(int $product) {
        $p=DB::table('products')->where('id',$product)->first();
        abort_unless($p,404);
        return response()->json($this->data($p,true));
    }

    /** URL de imagen propia: /media/products/<uuid>.<ext>, relativa o con cualquier host http(s) (filas de demo antiguas). */
    public const IMAGE_URL_PATTERN='~\A(?:https?://[A-Za-z0-9.\-]+(?::[0-9]{1,5})?)?/media/products/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|jpeg|png|webp)\z~D';
    /** URL HTTPS externa segura conservada de productos importados del catálogo (ej. SiteGround). */
    private const EXTERNAL_HTTPS_IMAGE_PATTERN='~\Ahttps://[A-Za-z0-9.\-]+(?::[0-9]{1,5})?/\S+\z~D';

    private function validated(Request $request, ?object $existing=null, ?array $ratesScaled=null, ?int $minWholesaleMarginCents=null): array {
        foreach (['sku','factory_code','name','category','brand'] as $field) {
            if (is_string($request->input($field))) {
                $request->merge([$field=>TextInput::trim($request->input($field))]);
            }
        }
        $id=$existing === null ? null : (int)$existing->id;
        $currentSku=$existing === null ? null : $existing->sku;
        $existingImages=($existing !== null && $existing->image_urls !== null)
            ? (json_decode((string)$existing->image_urls,true) ?: [])
            : [];

        $data=$request->validate([
            'sku'=>['required','string','max:255',TextInput::plain(),TextInput::uniqueCi('products','sku',$id,[],$currentSku,'Ya existe un producto con ese SKU (sin distinguir mayúsculas).'),ProductBarcodes::skuIsFree($id)],
            'barcodes'=>'sometimes|array|list|max:'.ProductBarcodes::MAX,
            'barcodes.*'=>['required','string','max:255',TextInput::plain()],
            'factory_code'=>['nullable','string','max:255',TextInput::plain()],
            'name'=>['required','string','max:255',TextInput::plain(),TextInput::meaningful(2)],
            'description'=>['nullable','string',function ($attribute,$value,$fail) {
                if (is_string($value) && strlen($value)>65535) $fail('La descripción supera el máximo de 65535 bytes.');
            },TextInput::plain(true)],
            'category'=>['nullable','string','max:255',TextInput::plain()],
            'brand'=>['nullable','string','max:255',TextInput::plain()],
            'pricing_mode'=>['sometimes','nullable','string','in:usd,legacy_bs'],
            'pricing_version'=>['sometimes','nullable','integer','min:1'],
            'image_urls'=>'nullable|array|list|max:10',
            'image_urls.*'=>['required','string','max:2048',function ($attribute,$value,$fail) use ($existingImages) {
                if (!is_string($value)) return;
                $isOwnMedia=preg_match(self::IMAGE_URL_PATTERN,$value) === 1;
                $isPreservedImportedUrl=in_array($value,$existingImages,true)
                    && preg_match(self::EXTERNAL_HTTPS_IMAGE_PATTERN,$value) === 1;
                if (!$isOwnMedia && !$isPreservedImportedUrl) {
                    $fail('La imagen debe subirse desde el formulario de producto (/media/products/...).');
                }
            }],
            'sell_unit'=>'required|boolean',
            'sell_dozen'=>'required|boolean',
            'sell_box'=>'required|boolean',
            'units_per_box'=>'nullable|integer|min:1|max:100000',
            'active'=>'required|boolean',
            'wholesale_min_units'=>'sometimes|integer|min:1|max:100000',
        ]);

        if ($data['sell_box'] && empty($data['units_per_box'])) {
            throw ValidationException::withMessages(['units_per_box'=>'Indique las unidades por caja.']);
        }
        if ($data['active'] && !$data['sell_unit'] && !$data['sell_dozen'] && !$data['sell_box']) {
            throw ValidationException::withMessages(['presentations'=>'Un producto activo requiere al menos una presentación.']);
        }

        // Sin «Cambiar costos y precios» el rol los ve pero no los define: se rechaza el intento y se conserva lo que ya tenía el producto.
        $keepPrices=!app(\App\Services\RoleSections::class)->userAllows($request->user(),'edit-prices');
        if ($keepPrices) {
            $sent=array_intersect(self::PRICE_FIELDS,array_keys($request->all()));
            if ($sent !== []) throw ValidationException::withMessages(array_fill_keys($sent,'Tu rol no puede cambiar costos ni precios.'));
        }

        $hasUsdKeys=$request->input('pricing_mode') === 'usd'
            || array_key_exists('cost_usd_cents',$request->all())
            || array_key_exists('retail_usd_cents',$request->all())
            || array_key_exists('wholesale_usd_cents',$request->all());

        $hasDirectBsKeys=array_key_exists('retail_cents',$request->all()) || array_key_exists('wholesale_cents',$request->all());
        $isExplicitUnpriced=!$hasUsdKeys
            && (!$hasDirectBsKeys || ($request->input('retail_cents') === null && $request->input('wholesale_cents') === null && $request->input('cost_cents') === null));

        if ($keepPrices) {
            $prices=self::priceSnapshot($existing);
            [$costUsd,$retailUsd,$wholesaleUsd]=[$prices['cost_usd_cents'],$prices['retail_usd_cents'],$prices['wholesale_usd_cents']];
            [$costCents,$retailCents,$wholesaleCents]=[$prices['cost_cents'],$prices['retail_cents'],$prices['wholesale_cents']];
        } elseif ($hasUsdKeys || $isExplicitUnpriced) {
            $costUsd=$this->pricing->parseNullableUsdCents($request->input('cost_usd_cents'),'cost_usd_cents','El costo de compra USD',true);
            $retailUsd=$this->pricing->parseNullableUsdCents($request->input('retail_usd_cents'),'retail_usd_cents','El precio público USD',true);
            $wholesaleUsd=$this->pricing->parseNullableUsdCents($request->input('wholesale_usd_cents'),'wholesale_usd_cents','El precio mayorista USD',true);

            // Un importe fijado a mano reemplaza al cálculo y se guarda sin base en USD.
            $fixed=$this->pricing->parseFixedBsCents($request->all());
            if ($fixed['cost'] !== null) $costUsd=null;
            if ($fixed['retail'] !== null) $retailUsd=null;
            if ($fixed['wholesale'] !== null) $wholesaleUsd=null;

            $rates=$ratesScaled ?? $this->exchangeRates->getScaledMap();
            $minMargin=$minWholesaleMarginCents ?? $this->exchangeRates->getMinWholesaleMarginCents();
            $calculated=$this->pricing->calculateProductBsPrices($costUsd,$retailUsd,$wholesaleUsd,$rates,$minMargin,$fixed);

            $existingPrices=self::priceSnapshot($existing);
            $pricesChanged=$existing === null
                || $existingPrices['cost_usd_cents'] !== $costUsd
                || $existingPrices['retail_usd_cents'] !== $retailUsd
                || $existingPrices['wholesale_usd_cents'] !== $wholesaleUsd
                || $existingPrices['cost_cents'] !== $calculated['cost_cents']
                || $existingPrices['retail_cents'] !== $calculated['retail_cents']
                || $existingPrices['wholesale_cents'] !== $calculated['wholesale_cents'];

            if ($pricesChanged) {
                $invalid=$this->pricing->detectInvalidOrLossPriceCombination(
                    $calculated['cost_cents'],
                    $calculated['wholesale_cents'],
                    $calculated['retail_cents'],
                    $fixed,
                );
                if ($invalid !== null) {
                    throw ValidationException::withMessages([
                        $invalid['field'] => $invalid['message'],
                    ]);
                }
            } elseif ($calculated['retail_cents'] !== null && $calculated['wholesale_cents'] !== null && $calculated['wholesale_cents'] > $calculated['retail_cents']) {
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
                $max=(int)config('pos.max_price_cents',10000000);
                if (!is_int($value) || $value < 0 || $value > $max) $fail('El importe no puede superar Bs '.number_format($max/100,0,',','.').'. Revisa el número.');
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

        // Las rutas propias /media/products/... se guardan relativas; las URLs HTTPS externas del catálogo importado conservan su dominio.
        $normalizedImages=array_map(function (string $url): string {
            if (preg_match(self::IMAGE_URL_PATTERN,$url) === 1) {
                return (string)preg_replace('~\A[a-z]+://[^/]+~i','',$url);
            }
            return $url;
        },$data['image_urls'] ?? []);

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
            'image_urls'=>json_encode($normalizedImages,JSON_THROW_ON_ERROR),
            'sell_unit'=>$data['sell_unit'],
            'sell_dozen'=>$data['sell_dozen'],
            'sell_box'=>$data['sell_box'],
            'units_per_box'=>$data['units_per_box'] ?? null,
            'active'=>$data['active'],
        ] + (array_key_exists('wholesale_min_units',$data) ? ['wholesale_min_units'=>$data['wholesale_min_units']] : []);
    }

    /**
     * Códigos de barras adicionales a guardar. Si la solicitud no los trae se conservan los que tenía
     * (menos el que haya pasado a ser su SKU).
     */
    private function barcodes(Request $request, string $sku, ?int $product): array {
        if ($request->has('barcodes')) return ProductBarcodes::clean($request->input('barcodes'),$sku,$product);
        $current=$product === null ? [] : ProductBarcodes::of([$product])->get($product,[]);
        return array_values(array_filter($current,fn($code)=>TextInput::key($code) !== TextInput::key($sku)));
    }

    /** Todo lo que define costo o precios en una solicitud de producto. */
    private const PRICE_FIELDS=['pricing_mode','cost_usd_cents','retail_usd_cents','wholesale_usd_cents',
        'cost_cents','retail_cents','wholesale_cents','wholesale_min_units',
        'cost_fixed_cents','retail_fixed_cents','wholesale_fixed_cents'];

    /** Campos del producto que registra la bitácora, con tipos estables para comparar. */
    private const AUDIT_FIELDS=['sku','barcodes','factory_code','name','description','category','brand',
        'cost_usd_cents','retail_usd_cents','wholesale_usd_cents',
        'cost_cents','retail_cents','wholesale_cents',
        'wholesale_min_units','sell_unit','sell_dozen','sell_box','units_per_box','active','image_count'];

    private static function auditSnapshot(array|object $p, array $barcodes=[]): array {
        $p=(array)$p;
        $int=fn($v)=>$v === null ? null : (int)$v;
        $images=is_string($p['image_urls'] ?? null) ? json_decode($p['image_urls'],true) : ($p['image_urls'] ?? []);
        return [
            'sku'=>$p['sku'] ?? null,
            'barcodes'=>$barcodes === [] ? null : $barcodes,
            'factory_code'=>$p['factory_code'] ?? null,
            'name'=>$p['name'] ?? null,
            'description'=>$p['description'] ?? null,
            'category'=>$p['category'] ?? null,
            'brand'=>$p['brand'] ?? null,
            'cost_usd_cents'=>$int($p['cost_usd_cents'] ?? null),
            'retail_usd_cents'=>$int($p['retail_usd_cents'] ?? null),
            'wholesale_usd_cents'=>$int($p['wholesale_usd_cents'] ?? null),
            'cost_cents'=>$int($p['cost_cents'] ?? null),
            'retail_cents'=>$int($p['retail_cents'] ?? null),
            'wholesale_cents'=>$int($p['wholesale_cents'] ?? null),
            'wholesale_min_units'=>$int($p['wholesale_min_units'] ?? null),
            'sell_unit'=>(bool)($p['sell_unit'] ?? false),
            'sell_dozen'=>(bool)($p['sell_dozen'] ?? false),
            'sell_box'=>(bool)($p['sell_box'] ?? false),
            'units_per_box'=>$int($p['units_per_box'] ?? null),
            'active'=>(bool)($p['active'] ?? false),
            'image_count'=>is_array($images) ? count($images) : 0,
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

    public function create(Request $request, InventoryService $inventory) {
        // Stock inicial opcional: se guarda con el producto o no se guarda ninguno.
        $stock=$request->validate(['initial_stock'=>'sometimes|nullable|array:branch_id,units','initial_stock.branch_id'=>'required_with:initial_stock|integer|min:1',
            'initial_stock.units'=>['required_with:initial_stock','integer:strict','min:0',InventoryController::saneUnits()]])['initial_stock'] ?? null;
        return DB::transaction(function () use ($request,$inventory,$stock) {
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

            $barcodes=$this->barcodes($request,$data['sku'],null);
            $id=DB::table('products')->insertGetId($data);
            ProductBarcodes::sync((int)$id,$barcodes);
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

            AuditLog::record('product.created',['type'=>'product','id'=>(int)$id,'label'=>$created->name.' ('.$created->sku.')'],
                AuditLog::diff([],self::auditSnapshot($created,$barcodes),['sku','barcodes','name','cost_usd_cents','retail_usd_cents','wholesale_usd_cents','retail_cents','wholesale_cents','wholesale_min_units','cost_cents']));

            if ($stock !== null) $inventory->configure($userId,(int)$stock['branch_id'],(int)$id,'controlled',$stock['units'],'Stock inicial');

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

            $oldBarcodes=ProductBarcodes::of([$product])->get($product,[]);
            $barcodes=$this->barcodes($request,$data['sku'],$product);
            DB::table('products')->where('id',$product)->update($data);
            ProductBarcodes::sync($product,$barcodes);
            $updated=DB::table('products')->where('id',$product)->first();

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

            $changes=AuditLog::diff(self::auditSnapshot($existing,$oldBarcodes),self::auditSnapshot($updated,$barcodes),self::AUDIT_FIELDS);
            if ($changes !== []) {
                $onlyActive=count($changes) === 1 && $changes[0]['field'] === 'active';
                $action=$onlyActive ? ($updated->active ? 'product.activated' : 'product.deactivated') : 'product.updated';
                AuditLog::record($action,['type'=>'product','id'=>$product,'label'=>$updated->name.' ('.$updated->sku.')'],$changes);
            }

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
