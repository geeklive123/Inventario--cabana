<?php
namespace App\Http\Controllers;

use App\Services\PosIdempotency;
use App\Services\PosService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class RegisterSessionController extends Controller {
    private function branch(Request $request,int $branch): void {
        abort_unless(DB::table('branch_user')->where('user_id',$request->user()->id)->where('branch_id',$branch)->exists(),403);
    }
    private function pagination(Request $request): array {
        return $request->validate(['page'=>'sometimes|integer|min:1','per_page'=>'sometimes|integer|min:1|max:100']);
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
            'difference_cents'=>$s->difference_cents === null ? null : (int)$s->difference_cents]+$totals;
    }
    public function current(Request $request, PosService $pos) {
        $branch=(int)$request->validate(['branch_id'=>'required|integer'])['branch_id']; $this->branch($request,$branch);
        $id=DB::table('register_sessions')->join('registers','register_sessions.register_id','=','registers.id')
            ->where('registers.branch_id',$branch)->where('register_sessions.user_id',$request->user()->id)
            ->whereNull('register_sessions.closed_at')->value('register_sessions.id');
        if (!$id) return response()->json()->setData(null);
        return response()->json($this->data($pos->sessionForRead($request->user()->id,(int)$id),$pos));
    }
    public function index(Request $request,int $branch) {
        $this->branch($request,$branch); $data=$this->pagination($request);
        $status=$request->validate(['status'=>'sometimes|in:open,closed,all'])['status'] ?? 'all';
        $query=DB::table('register_sessions')->join('registers','register_sessions.register_id','=','registers.id')->where('registers.branch_id',$branch);
        if ($request->user()->role !== 'admin') $query->where('register_sessions.user_id',$request->user()->id);
        if ($status==='open') $query->whereNull('register_sessions.closed_at');
        elseif ($status==='closed') $query->whereNotNull('register_sessions.closed_at');
        $page=$query->orderByDesc('register_sessions.id')->paginate((int)($data['per_page'] ?? 25),
            ['register_sessions.id','register_sessions.register_id','register_sessions.user_id','register_sessions.opened_at','register_sessions.closed_at','registers.name as register_name'],'page',(int)($data['page'] ?? 1));
        $page->appends($request->query()); $this->integers($page,['id','register_id','user_id']); return response()->json($page);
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
        $data=$request->validate(['type'=>'required|in:in,out','amount_cents'=>['required',function ($attribute,$value,$fail) {
            if (!is_int($value) || $value<1 || $value>PosService::MAX_CENTS) $fail('Debe ser un entero JSON positivo de centavos.');
        }], 'reason'=>'required|string|max:255']);
        $payload=['session_id'=>$session,'type'=>$data['type'],'amount_cents'=>$data['amount_cents'],'reason'=>$data['reason']];
        return $idempotency->execute($request,'cash_movement',$payload,201,fn()=>['movement_id'=>$pos->cashMovement($request->user()->id,$session,$payload['type'],$payload['amount_cents'],$payload['reason'])]);
    }
    public function sales(Request $request, PosService $pos, int $session) {
        $pos->sessionForRead($request->user()->id,$session); $data=$this->pagination($request);
        $page=DB::table('sales')->where('register_session_id',$session)->orderByDesc('id')
            ->paginate((int)($data['per_page'] ?? 25),['id','register_session_id','total_cents','received_cents','change_cents','payment_method','created_at'],'page',(int)($data['page'] ?? 1));
        $page->appends($request->query()); $this->integers($page,['id','register_session_id','total_cents','received_cents','change_cents']); return response()->json($page);
    }
    public function sale(Request $request, PosService $pos, int $sale) {
        $row=DB::table('sales')->where('id',$sale)->first(); abort_unless($row,404);
        $pos->sessionForRead($request->user()->id,(int)$row->register_session_id);
        $lines=DB::table('sale_lines')->where('sale_id',$sale)->select('product_id','sku','name','units','unit_price_cents','subtotal_cents')->orderBy('id')->get();
        $lines=$lines->map(function ($line) { foreach (['product_id','units','unit_price_cents','subtotal_cents'] as $field) $line->$field=(int)$line->$field; return $line; });
        return response()->json(['id'=>(int)$row->id,'register_session_id'=>(int)$row->register_session_id,
            'total_cents'=>(int)$row->total_cents,'received_cents'=>$row->received_cents === null ? null : (int)$row->received_cents,
            'change_cents'=>$row->change_cents === null ? null : (int)$row->change_cents,'payment_method'=>$row->payment_method,'created_at'=>$row->created_at,
            'lines'=>$lines]);
    }
}
