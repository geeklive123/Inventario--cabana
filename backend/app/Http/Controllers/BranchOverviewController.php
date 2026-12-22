<?php
namespace App\Http\Controllers;

use App\Services\InventoryService;
use App\Services\PosIdempotency;
use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Pendientes de una sucursal para el Panel y avance del conteo físico (solo administración). */
class BranchOverviewController extends Controller {
    private const TIMEZONE='America/La_Paz';

    private function branch(Request $request, int $branch): void {
        abort_unless(DB::table('branch_user')->where('user_id',$request->user()->id)->where('branch_id',$branch)->exists(),403);
    }

    public function attention(Request $request, int $branch) {
        $this->branch($request,$branch);
        $today=CarbonImmutable::now(self::TIMEZONE)->startOfDay();
        $sessions=fn()=>DB::table('register_sessions as s')->join('registers as r','r.id','=','s.register_id')->where('r.branch_id',$branch);
        $out=fn()=>DB::table('stocks as k')->join('products as p','p.id','=','k.product_id')->where('k.branch_id',$branch)
            ->where('p.active',true)->where('k.mode','controlled')->where('k.units','<=',0);
        $differences=$sessions()->where('s.closed_at','>=',$today->subDays(6)->utc()->format('Y-m-d H:i:s'))->where('s.difference_cents','!=',0)
            ->selectRaw('COUNT(*) c, COALESCE(SUM(s.difference_cents),0) d')->first();
        return response()->json([
            'qr_to_review'=>DB::table('qr_payment_attempts')->where('branch_id',$branch)->whereIn('status',['review','unknown'])->count(),
            'out_of_stock'=>$out()->count(),
            // Agotados que la gente sí está comprando: son los que urge reponer.
            'out_of_stock_selling'=>$out()->whereExists(fn($q)=>$q->from('inventory_movements as m')->whereColumn('m.product_id','p.id')
                ->where('m.branch_id',$branch)->where('m.type','sale')->where('m.created_at','>=',$today->subDays(29)->utc()->format('Y-m-d H:i:s')))->count(),
            'cash_differences'=>['count'=>(int)$differences->c,'total_cents'=>(int)$differences->d],
            'stale_open_sessions'=>$sessions()->whereNull('s.closed_at')->where('s.opened_at','<',$today->utc()->format('Y-m-d H:i:s'))->count(),
        ]);
    }

    /** Avance del conteo desde una fecha: cuántos productos se contaron, los últimos y los que faltan. */
    public function countProgress(Request $request, int $branch) {
        $this->branch($request,$branch);
        $data=$request->validate(['since'=>'required|date_format:Y-m-d','page'=>'sometimes|integer|min:1|max:10000','per_page'=>'sometimes|integer|min:1|max:100']);
        $since=CarbonImmutable::createFromFormat('!Y-m-d',$data['since'],self::TIMEZONE)->utc()->format('Y-m-d H:i:s');
        $counted=fn($q)=>$q->from('inventory_movements as m')->whereColumn('m.product_id','p.id')->where('m.branch_id',$branch)
            ->where('m.type','count')->where('m.created_at','>=',$since);
        // Los ilimitados no llevan unidades: no se cuentan.
        $products=fn()=>DB::table('products as p')->leftJoin('stocks as k',fn($j)=>$j->on('k.product_id','=','p.id')->where('k.branch_id','=',$branch))
            ->where('p.active',true)->where(fn($q)=>$q->whereNull('k.mode')->orWhere('k.mode','controlled'));
        $pending=$products()->whereNotExists($counted)->orderBy('p.category')->orderBy('p.name')->orderBy('p.id')
            ->paginate((int)($data['per_page'] ?? 25),['p.id','p.sku','p.name','p.category','p.image_urls','k.units','k.product_id as configured'],'page',(int)($data['page'] ?? 1));
        $pending->setCollection($pending->getCollection()->map(function ($p) {
            $images=$p->image_urls === null ? [] : (json_decode($p->image_urls,true) ?: []);
            return ['product_id'=>(int)$p->id,'sku'=>$p->sku,'name'=>$p->name,'category'=>$p->category,
                'image_url'=>is_string($images[0] ?? null) ? $images[0] : null,'units'=>$p->configured === null ? null : (int)$p->units];
        }));
        $recent=DB::table('inventory_movements as m')->join('products as p','p.id','=','m.product_id')->join('users as u','u.id','=','m.user_id')
            ->where('m.branch_id',$branch)->where('m.type','count')->where('m.created_at','>=',$since)->orderByDesc('m.id')->limit(20)
            ->get(['m.id','p.id as product_id','p.sku','p.name','u.name as user_name','m.units_before','m.units_after','m.created_at'])
            ->map(fn($m)=>['id'=>(int)$m->id,'product_id'=>(int)$m->product_id,'sku'=>$m->sku,'name'=>$m->name,'user_name'=>$m->user_name,
                'units_before'=>$m->units_before === null ? null : (int)$m->units_before,'units_after'=>(int)$m->units_after,'created_at'=>$m->created_at]);
        return response()->json(['since'=>$data['since'],'total'=>$products()->count(),'counted'=>$products()->whereExists($counted)->count(),
            'recent'=>$recent,'pending'=>$pending]);
    }

    /** Guarda lo contado de un producto. Si el stock cambió desde que se mostró, avisa en vez de pisarlo. */
    public function count(Request $request, InventoryService $inventory, PosIdempotency $idempotency, int $branch) {
        $this->branch($request,$branch);
        $integer=fn($attribute,$value,$fail)=>is_int($value) && $value >= 0 ? null : $fail('Debe ser un número entero desde 0.');
        $data=$request->validate(['product_id'=>'required|integer|min:1','units'=>['required',$integer,InventoryController::saneUnits()],'expected_units'=>['present','nullable',$integer]]);
        $payload=['branch_id'=>$branch,'product_id'=>(int)$data['product_id'],'units'=>$data['units'],'expected_units'=>$data['expected_units']];
        return $idempotency->execute($request,'stock_count',$payload,201,function () use ($request,$inventory,$payload,$branch) {
            $inventory->physicalCount($request->user()->id,$branch,$payload['product_id'],$payload['units'],$payload['expected_units']);
            return $inventory->read($request->user()->id,$branch,$payload['product_id']);
        });
    }
}
