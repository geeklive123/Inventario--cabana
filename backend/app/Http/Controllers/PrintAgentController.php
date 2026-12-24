<?php
namespace App\Http\Controllers;
use App\Services\OnlinePrintQueue;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
class PrintAgentController extends Controller {
    public function heartbeat(Request $r) { return response()->json(['connected'=>true]); }
    public function jobs(Request $r) {
        $device=DB::table('print_devices')->find($r->attributes->get('print_device_id'));
        $jobs=DB::table('online_print_jobs')->where('register_id',$device->register_id)
            ->where(function($q) use ($device) { $q->where('status','pending')->orWhere('device_id',$device->id); })
            ->select('id','sale_id','kind','status','updated_at')->orderBy('id')->limit(100)->get();
        return response()->json($jobs);
    }
    public function claim(Request $r,OnlinePrintQueue $queue) {
        $data=$r->validate(['claim'=>'required|regex:/\A[0-9a-f]{64}\z/']);
        try { $job=$queue->claim($r->attributes->get('print_device_id'),$r->attributes->get('print_credential_hash'),$data['claim']); }
        catch (\RuntimeException) { abort(401); } catch (\LogicException) { abort(409); }
        return $job ? response()->json($job) : response()->noContent();
    }
    public function document(Request $r,int $job) {
        $data=$r->validate(['claim'=>'required|string|size:64']);
        $device=DB::table('print_devices')->find($r->attributes->get('print_device_id'));
        $item=DB::table('online_print_jobs')->where('id',$job)->where('device_id',$device->id)
            ->where('register_id',$device->register_id)->whereIn('status',['claimed','dispatching'])->first();
        abort_unless($item && is_string($item->claim_hash) && hash_equals($item->claim_hash,hash('sha256',$data['claim'])),403);
        $sale=DB::table('sales')->join('register_sessions','sales.register_session_id','=','register_sessions.id')
            ->join('registers','registers.id','=','register_sessions.register_id')->join('users','users.id','=','register_sessions.user_id')
            ->where('sales.id',$item->sale_id)->where('registers.id',$device->register_id)
            ->select('sales.id','sales.total_cents','sales.received_cents','sales.change_cents','sales.payment_method','sales.created_at',
                'sales.discount_cents','sales.subtotal_before_discount_cents','sales.cash_amount_cents','sales.qr_amount_cents','sales.card_amount_cents','sales.credit_cents',
                'registers.name as register_name','users.name as cashier')->first();
        abort_unless($sale,404);
        $lines=DB::table('sale_lines')->where('sale_id',$sale->id)->orderBy('id')
            ->select('sku','name','units','unit_price_cents','subtotal_cents','discount_cents','discount_percent','base_unit_price_cents')->get();
        return response()->json(['sale'=>$sale,'lines'=>$lines,'kind'=>$item->kind]);
    }
    public function transition(Request $r,int $job,OnlinePrintQueue $queue) {
        $data=$r->validate(['claim'=>'required|string|size:64','state'=>'required|in:dispatching,spooled,uncertain']);
        try { $queue->transition($r->attributes->get('print_device_id'),$job,$data['claim'],$data['state'],$r->attributes->get('print_credential_hash')); }
        catch (\RuntimeException) { abort(403); } catch (\LogicException) { abort(409); }
        return response()->json(['state'=>$data['state']]);
    }
}
