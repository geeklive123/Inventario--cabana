<?php
namespace App\Http\Controllers;

use App\Services\PosIdempotency;
use App\Services\PosService;
use App\Services\SaleReturnService;
use App\Support\TextInput;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class RegisterSessionController extends Controller {
    private function branch(Request $request,int $branch): void {
        abort_unless(DB::table('branch_user')->where('user_id',$request->user()->id)->where('branch_id',$branch)->exists(),403);
    }
    private function pagination(Request $request): array {
        return $request->validate(['page'=>'sometimes|integer|min:1|max:10000','per_page'=>'sometimes|integer|min:1|max:100']);
    }
    private function integers($page, array $fields): void {
        $page->setCollection($page->getCollection()->map(function ($row) use ($fields) {
            foreach ($fields as $field) if ($row->$field !== null) $row->$field=(int)$row->$field;
            return $row;
        }));
    }
    private function data(object $s, PosService $pos): array {
        $totals=$pos->totals($s);
        // Los cierres anteriores a esta migración no tienen snapshot; no inferirlo.
        if ($s->closed_at !== null) $totals['expected_cash_cents']=$s->expected_cents === null ? null : (int)$s->expected_cents;
        return ['id'=>(int)$s->id,'branch_id'=>(int)$s->branch_id,'register_id'=>(int)$s->register_id,'register_name'=>$s->register_name,
            'user_id'=>(int)$s->user_id,'opening_cents'=>(int)$s->opening_cents,'opened_at'=>$s->opened_at,'closed_at'=>$s->closed_at,
            'counted_cents'=>$s->counted_cents === null ? null : (int)$s->counted_cents,
            'difference_cents'=>$s->difference_cents === null ? null : (int)$s->difference_cents,
            'difference_note'=>$s->difference_note ?? null,'closed_by_user_id'=>isset($s->closed_by_user_id) ? (int)$s->closed_by_user_id : null,
            'closed_by_user_name'=>isset($s->closed_by_user_id) ? DB::table('users')->where('id',$s->closed_by_user_id)->value('name') : null,
            'close_reason'=>$s->close_reason ?? null,'forced_close'=>(bool)($s->forced_close ?? false)]+$totals;
    }
    public function current(Request $request, PosService $pos) {
        abort_if($request->user()->role === 'warehouse',403);
        $branch=(int)$request->validate(['branch_id'=>'required|integer'])['branch_id']; $this->branch($request,$branch);
        $id=DB::table('register_sessions')->join('registers','register_sessions.register_id','=','registers.id')
            ->where('registers.branch_id',$branch)->where('register_sessions.user_id',$request->user()->id)
            ->whereNull('register_sessions.closed_at')->value('register_sessions.id');
        if (!$id) return response()->json()->setData(null);
        return response()->json($this->data($pos->sessionForRead($request->user()->id,(int)$id),$pos));
    }
    public function index(Request $request,int $branch) {
        abort_if($request->user()->role === 'warehouse',403);
        $this->branch($request,$branch); $data=$this->pagination($request);
        $status=$request->validate(['status'=>'sometimes|in:open,closed,all'])['status'] ?? 'all';
        $query=DB::table('register_sessions')->join('registers','register_sessions.register_id','=','registers.id')
            ->join('users','register_sessions.user_id','=','users.id')->where('registers.branch_id',$branch);
        if ($request->user()->role !== 'admin') $query->where('register_sessions.user_id',$request->user()->id);
        if ($status==='open') $query->whereNull('register_sessions.closed_at');
        elseif ($status==='closed') $query->whereNotNull('register_sessions.closed_at');
        $page=$query->orderByDesc('register_sessions.id')->paginate((int)($data['per_page'] ?? 25),
            ['register_sessions.id','register_sessions.register_id','register_sessions.user_id','users.name as user_name','register_sessions.opened_at','register_sessions.closed_at','registers.name as register_name',
                DB::raw('(select count(*) from qr_payment_attempts where qr_payment_attempts.register_session_id = register_sessions.id) as qr_count')],'page',(int)($data['page'] ?? 1));
        $page->appends($request->query()); $this->integers($page,['id','register_id','user_id','qr_count']); return response()->json($page);
    }
    public function show(Request $request, PosService $pos, int $session) {
        return response()->json($this->data($pos->sessionForRead($request->user()->id,$session),$pos));
    }
    public function movements(Request $request, PosService $pos, int $session) {
        $pos->sessionForRead($request->user()->id,$session); $data=$this->pagination($request);
        $page=DB::table('cash_movements')->where('register_session_id',$session)->orderByDesc('id')
            ->paginate((int)($data['per_page'] ?? 25),['id','register_session_id','user_id','type','amount_cents','reason','created_at'],'page',(int)($data['page'] ?? 1));
        $page->appends($request->query()); $this->integers($page,['id','register_session_id','user_id','amount_cents']); return response()->json($page);
    }
    public function addMovement(Request $request, PosService $pos, PosIdempotency $idempotency, int $session) {
        $max=(int)config('pos.max_cash_movement_cents',10000000);
        $data=$request->validate(['type'=>'required|in:in,out','amount_cents'=>['required',function ($attribute,$value,$fail) use ($max) {
            if (!is_int($value) || $value<1) $fail('El monto debe ser un entero positivo de centavos.');
            elseif ($value>$max) $fail('El monto máximo por movimiento es Bs '.number_format($max/100,0,',','.').'.');
        }], 'reason'=>['required','string','max:255',TextInput::plain(),TextInput::meaningful(3)]]);
        $data['reason']=(string)TextInput::trim($data['reason']);
        $payload=['session_id'=>$session,'type'=>$data['type'],'amount_cents'=>$data['amount_cents'],'reason'=>$data['reason']];
        return $idempotency->execute($request,'cash_movement',$payload,201,fn()=>['movement_id'=>$pos->cashMovement($request->user()->id,$session,$payload['type'],$payload['amount_cents'],$payload['reason'])]);
    }
    public function sales(Request $request, PosService $pos, int $session) {
        $pos->sessionForRead($request->user()->id,$session); $data=$this->pagination($request);
        $page=DB::table('sales')->where('register_session_id',$session)->orderByDesc('id')
            ->paginate((int)($data['per_page'] ?? 25),['id','register_session_id','subtotal_before_discount_cents','discount_cents','discount_user_id','total_cents','credit_cents','cash_amount_cents','qr_amount_cents','card_amount_cents','received_cents','change_cents','payment_method','created_at'],'page',(int)($data['page'] ?? 1));
        $page->appends($request->query()); $this->integers($page,['id','register_session_id','subtotal_before_discount_cents','discount_cents','discount_user_id','total_cents','credit_cents','cash_amount_cents','qr_amount_cents','card_amount_cents','received_cents','change_cents']);
        $isAdmin=$request->user()->role === 'admin';
        $lines=$this->lines($page->getCollection()->pluck('id')->all(),$isAdmin)->groupBy('sale_id');
        $returns=app(SaleReturnService::class)->summaries($page->getCollection()->pluck('id')->all());
        $page->setCollection($page->getCollection()->map(function ($row) use ($lines,$returns) {
            $row->return_status=$returns[$row->id]['status']; $row->returned_cents=$returns[$row->id]['returned_cents'];
            $row->lines=($lines->get($row->id) ?? collect())->map(function ($line) { $line=clone $line; unset($line->sale_id); return $line; })->values();
            return $row;
        }));
        return response()->json($page);
    }
    private function lines(array $saleIds, bool $isAdmin=false) {
        $columns=['id','sale_id','product_id','sku','name','units','price_tier','base_unit_price_cents','discount_percent','discount_cents','discount_user_id','unit_price_cents','subtotal_cents','presentation','presentation_quantity'];
        if ($isAdmin) {
            $columns[]='base_usd_cents';
            $columns[]='exchange_rate_scaled';
        }
        return DB::table('sale_lines')->whereIn('sale_id',$saleIds)
            ->select($columns)->orderBy('id')->get()
            ->map(function ($line) use ($isAdmin) {
                foreach (['id','sale_id','product_id','units','unit_price_cents','subtotal_cents'] as $field) $line->$field=(int)$line->$field;
                $line->base_unit_price_cents=$line->base_unit_price_cents === null ? null : (int)$line->base_unit_price_cents;
                $line->discount_percent=(int)($line->discount_percent ?? 0);
                $line->discount_cents=(int)($line->discount_cents ?? 0);
                $line->discount_user_id=$line->discount_user_id === null ? null : (int)$line->discount_user_id;
                $line->presentation_quantity=$line->presentation_quantity === null ? null : (int)$line->presentation_quantity;
                if ($isAdmin) {
                    $line->base_usd_cents=$line->base_usd_cents === null ? null : (int)$line->base_usd_cents;
                    $line->exchange_rate_scaled=$line->exchange_rate_scaled === null ? null : (int)$line->exchange_rate_scaled;
                }
                return $line;
            });
    }
    public function sale(Request $request, PosService $pos, int $sale) {
        $row=DB::table('sales')->where('id',$sale)->first(); abort_unless($row,404);
        $pos->sessionForRead($request->user()->id,(int)$row->register_session_id);
        // Datos del encabezado de la nota de venta impresa.
        $place=DB::table('register_sessions as s')->join('registers as r','r.id','=','s.register_id')->join('branches as b','b.id','=','r.branch_id')
            ->join('users as u','u.id','=','s.user_id')->where('s.id',$row->register_session_id)->select('b.id as branch_id','b.name as branch','r.name as register','u.name as cashier')->first();
        $isAdmin=$request->user()->role === 'admin';
        $returns=app(SaleReturnService::class); $history=$returns->history($sale); $state=$returns->summaries([$sale])[$sale];
        $back=collect($history)->flatMap(fn($r)=>$r['lines'])->groupBy('sale_line_id')->map(fn($rows)=>$rows->sum('units'));
        $lines=$this->lines([$sale],$isAdmin)->map(function ($line) use ($back) {
            unset($line->sale_id); $line->returned_units=(int)$back->get($line->id,0); return $line;
        })->values();
        $discountUserId=$row->discount_user_id === null ? null : (int)$row->discount_user_id;
        return response()->json(['id'=>(int)$row->id,'register_session_id'=>(int)$row->register_session_id,
            'subtotal_before_discount_cents'=>$row->subtotal_before_discount_cents === null ? null : (int)$row->subtotal_before_discount_cents,
            'discount_cents'=>(int)($row->discount_cents ?? 0),
            'discount_user_id'=>$discountUserId,
            'discount_user_name'=>$discountUserId === null ? null : DB::table('users')->where('id',$discountUserId)->value('name'),
            'total_cents'=>(int)$row->total_cents,
            'cash_amount_cents'=>$row->cash_amount_cents === null ? null : (int)$row->cash_amount_cents,
            'qr_amount_cents'=>$row->qr_amount_cents === null ? null : (int)$row->qr_amount_cents,
            'card_amount_cents'=>$row->card_amount_cents === null ? null : (int)$row->card_amount_cents,
            'received_cents'=>$row->received_cents === null ? null : (int)$row->received_cents,
            'change_cents'=>$row->change_cents === null ? null : (int)$row->change_cents,'payment_method'=>$row->payment_method,'created_at'=>$row->created_at,
            'branch_name'=>$place->branch ?? null,'register_name'=>$place->register ?? null,'cashier_name'=>$place->cashier ?? null,'branch_id'=>isset($place->branch_id) ? (int)$place->branch_id : null,
            'return_status'=>$state['status'],'returned_cents'=>$state['returned_cents'],'returns'=>$history,
            'credit_cents'=>(int)$row->credit_cents,'exchanged_from_sale_id'=>$returns->exchangedFrom($sale),'lines'=>$lines]);
    }
}
