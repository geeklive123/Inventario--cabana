<?php
namespace App\Http\Controllers;

use App\Services\InventoryService;
use App\Services\PosIdempotency;
use App\Support\TextInput;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class InventoryController extends Controller {
    private function exactInteger() : \Closure {
        return function ($attribute,$value,$fail) { if (!is_int($value)) $fail('Debe ser un entero JSON.'); };
    }
    public function show(Request $request, InventoryService $inventory, int $branch, int $product) {
        return response()->json($inventory->read($request->user()->id,$branch,$product));
    }
    public function index(Request $request, InventoryService $inventory, int $branch) {
        $inventory->authorize($request->user()->id,$branch);
        $data=$request->validate(['q'=>'sometimes|nullable|string|max:255','mode'=>'sometimes|in:controlled,unlimited,unconfigured',
            'page'=>'sometimes|integer|min:1|max:10000','per_page'=>'sometimes|integer|min:1|max:100']);
        $query=DB::table('products')->leftJoin('stocks',function ($join) use ($branch) {
            $join->on('stocks.product_id','=','products.id')->where('stocks.branch_id','=',$branch);
        });
        if (!in_array($request->user()->role,['admin','warehouse'],true)) $query->where('products.active',true);
        if (isset($data['q']) && $data['q'] !== '') {
            $pattern='%'.str_replace(['!','%','_'],['!!','!%','!_'],$data['q']).'%';
            $query->where(fn($q)=>$q->whereRaw("products.sku LIKE ? ESCAPE '!'",[$pattern])->orWhereRaw("products.name LIKE ? ESCAPE '!'",[$pattern]));
        }
        if (($data['mode'] ?? null) === 'unconfigured') $query->whereNull('stocks.product_id');
        elseif (isset($data['mode'])) $query->where('stocks.mode',$data['mode']);
        $page=$query->orderBy('products.name')->orderBy('products.id')->paginate((int)($data['per_page'] ?? 25),
            ['products.id','products.sku','products.name','products.active','products.image_urls','stocks.mode','stocks.units','stocks.product_id as stock_product_id'],
            'page',(int)($data['page'] ?? 1));
        $page->appends($request->query());
        $page->setCollection($page->getCollection()->map(function ($p) use ($branch) {
            $configured=$p->stock_product_id !== null;
            $units=$configured && $p->mode === 'controlled' ? (int)$p->units : null;
            $images=$p->image_urls === null ? [] : (json_decode($p->image_urls,true) ?: []);
            return ['branch_id'=>$branch,'product_id'=>(int)$p->id,'sku'=>$p->sku,'name'=>$p->name,'active'=>(bool)$p->active,
                'image_urls'=>array_values(array_filter($images,'is_string')),
                'configured'=>$configured,'mode'=>$configured ? $p->mode : null,'units'=>$units,
                'label'=>!$configured ? 'Sin configurar' : ($p->mode === 'unlimited' ? 'Ilimitado' : (string)$p->units)];
        }));
        return response()->json($page);
    }
    public function configure(Request $request, InventoryService $inventory, int $branch, int $product) {
        $inventory->authorize($request->user()->id,$branch,true);
        $data=$request->validate(['mode'=>'required|in:controlled,unlimited','physical_units'=>['nullable',$this->exactInteger()], 'reason'=>['required','string','max:255',TextInput::plain(),TextInput::meaningful(3)]]);
        $inventory->configure($request->user()->id,$branch,$product,$data['mode'],$data['physical_units'] ?? null,$data['reason']);
        return response()->json($inventory->read($request->user()->id,$branch,$product),201);
    }
    public function mode(Request $request, InventoryService $inventory, int $branch, int $product) {
        $inventory->authorize($request->user()->id,$branch,true);
        $data=$request->validate(['mode'=>'required|in:controlled,unlimited','physical_units'=>['nullable',$this->exactInteger()], 'reason'=>['sometimes','required','string','max:255',TextInput::plain()]]);
        $inventory->changeMode($request->user()->id,$branch,$product,$data['mode'],$data['physical_units'] ?? null,$data['reason'] ?? 'Cambio de modalidad');
        return response()->noContent();
    }
    public function move(Request $request, InventoryService $inventory, PosIdempotency $idempotency, int $branch, int $product) {
        $inventory->authorize($request->user()->id,$branch,true);
        $data=$request->validate(['type'=>'required|in:entry,adjustment,count','quantity'=>['required',$this->exactInteger(),self::saneUnits()], 'reason'=>['required','string','max:255',TextInput::plain(),TextInput::meaningful(3)]]);
        // Igual que ventas y caja: misma clave + mismo cuerpo repite la respuesta; otro cuerpo responde 409.
        $payload=['branch_id'=>$branch,'product_id'=>$product,'type'=>$data['type'],'quantity'=>$data['quantity'],'reason'=>(string)TextInput::trim($data['reason'])];
        return $idempotency->execute($request,'inventory_movement',$payload,201,function () use ($request,$inventory,$payload,$branch,$product) {
            $inventory->movement($request->user()->id,$branch,$product,$payload['type'],$payload['quantity'],$payload['reason']);
            return $inventory->read($request->user()->id,$branch,$product);
        });
    }
    public function history(Request $request, InventoryService $inventory, int $branch, int $product) {
        $inventory->read($request->user()->id,$branch,$product);
        $data=$request->validate(['page'=>'sometimes|integer|min:1|max:10000','per_page'=>'sometimes|integer|min:1|max:100']);
        $page=DB::table('inventory_movements')->where('branch_id',$branch)->where('product_id',$product)->orderByDesc('id')
            ->paginate((int)($data['per_page'] ?? 25),['id','branch_id','product_id','user_id','sale_id','type','reason','mode_before','mode_after','delta_units','quantity_units','units_before','units_after','created_at'],'page',(int)($data['page'] ?? 1));
        $page->appends($request->query());
        $page->setCollection($page->getCollection()->map(function ($row) {
            foreach (['id','branch_id','product_id','user_id','sale_id','delta_units','quantity_units','units_before','units_after'] as $field)
                if ($row->$field !== null) $row->$field=(int)$row->$field;
            return $row;
        }));
        $this->names($request,$page);
        return response()->json($page);
    }
    public function sales(Request $request, InventoryService $inventory, int $branch, int $product) {
        $inventory->read($request->user()->id,$branch,$product);
        $data=$request->validate(['page'=>'sometimes|integer|min:1|max:10000','per_page'=>'sometimes|integer|min:1|max:100']);
        $page=DB::table('sale_lines')->join('sales','sale_lines.sale_id','=','sales.id')
            ->join('register_sessions','sales.register_session_id','=','register_sessions.id')
            ->join('registers','register_sessions.register_id','=','registers.id')
            ->where('registers.branch_id',$branch)->where('sale_lines.product_id',$product)
            ->orderByDesc('sales.created_at')->orderByDesc('sale_lines.id')
            ->paginate((int)($data['per_page'] ?? 25),['sale_lines.id as sale_line_id','sales.id as sale_id',
                'register_sessions.id as register_session_id','register_sessions.user_id','registers.id as register_id',
                'sale_lines.sku','sale_lines.name','sale_lines.units','sale_lines.unit_price_cents','sale_lines.subtotal_cents',
                'sales.payment_method','sales.created_at'],'page',(int)($data['page'] ?? 1));
        $page->appends($request->query());
        $page->setCollection($page->getCollection()->map(function ($row) {
            foreach (['sale_line_id','sale_id','register_session_id','user_id','register_id','units','unit_price_cents','subtotal_cents'] as $field) $row->$field=(int)$row->$field;
            return $row;
        }));
        $this->names($request,$page);
        return response()->json($page);
    }
    /** Quién lo hizo y en qué caja, para quien maneja el stock. La cajera no ve los nombres de otras personas. */
    private function names(Request $request, $page): void {
        if ($request->user()->role === 'cashier') return;
        $rows=$page->getCollection();
        $users=DB::table('users')->whereIn('id',$rows->pluck('user_id')->unique())->pluck('name','id');
        $registers=DB::table('registers')->whereIn('id',$rows->pluck('register_id')->filter()->unique())->pluck('name','id');
        foreach ($rows as $row) {
            $row->user_name=$users->get($row->user_id);
            if (isset($row->register_id)) $row->register_name=$registers->get($row->register_id);
        }
    }
    public function modeHistory(Request $request, InventoryService $inventory, int $branch, int $product) {
        $inventory->read($request->user()->id,$branch,$product);
        $data=$request->validate(['page'=>'sometimes|integer|min:1|max:10000','per_page'=>'sometimes|integer|min:1|max:100']);
        $page=DB::table('stock_mode_changes')->where('branch_id',$branch)->where('product_id',$product)->orderByDesc('id')
            ->paginate((int)($data['per_page'] ?? 25),['id','branch_id','product_id','user_id','previous_mode','new_mode','physical_units','created_at'],'page',(int)($data['page'] ?? 1));
        $page->appends($request->query());
        $page->setCollection($page->getCollection()->map(function ($row) {
            foreach (['id','branch_id','product_id','user_id','physical_units'] as $field) if ($row->$field !== null) $row->$field=(int)$row->$field;
            return $row;
        }));
        $this->names($request,$page);
        return response()->json($page);
    }
    /** Evita cargar cantidades absurdas por un error de tecleo. */
    public static function saneUnits(): \Closure {
        return function ($attribute,$value,$fail) {
            $max=(int)config('pos.max_stock_units',100000);
            if (is_int($value) && abs($value) > $max) $fail('La cantidad no puede superar '.number_format($max,0,',','.').' unidades. Revisa el número.');
        };
    }
}
