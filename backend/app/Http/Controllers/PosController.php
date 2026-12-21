<?php
namespace App\Http\Controllers;

use App\Services\PosService;
use App\Services\PosIdempotency;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PosController extends Controller {
    private function exactMoney(): \Closure {
        return function ($attribute,$value,$fail) { if (!is_int($value) || $value<0 || $value>PosService::MAX_CENTS) $fail('Debe ser un entero JSON de centavos dentro del rango permitido.'); };
    }
    public function login(Request $request) {
        $data=$request->validate(['email'=>'required|email','password'=>'required|string']);
        if (!Auth::attempt($data + ['active'=>true])) throw ValidationException::withMessages(['email'=>'Credenciales inválidas.']);
        $request->session()->regenerate();
        return response()->json(['user'=>['id'=>$request->user()->id,'name'=>$request->user()->name,'role'=>$request->user()->role]]);
    }
    public function logout(Request $request) { Auth::logout(); $request->session()->invalidate(); $request->session()->regenerateToken(); return response()->noContent(); }
    public function me(Request $request) { return response()->json(['id'=>$request->user()->id,'name'=>$request->user()->name,'email'=>$request->user()->email,'role'=>$request->user()->role,'can_manage_bank_settings'=>(bool)$request->user()->can_manage_bank_settings]); }
    private function branch(Request $request, int $branch): void {
        abort_unless(DB::table('branch_user')->where('user_id',$request->user()->id)->where('branch_id',$branch)->exists(),403);
    }
    public function branches(Request $request) {
        return response()->json(DB::table('branches')->join('branch_user','branches.id','=','branch_user.branch_id')
            ->where('branch_user.user_id',$request->user()->id)->orderBy('branches.name')->select('branches.id','branches.name')->get());
    }
    public function registers(Request $request) {
        $data=$request->validate(['branch_id'=>'required|integer']);
        $this->branch($request,(int)$data['branch_id']);
        $registers=DB::table('registers')->where('branch_id',$data['branch_id'])->orderBy('name')->get();
        $open=DB::table('register_sessions')->whereIn('register_id',$registers->pluck('id'))->whereNull('closed_at')->get()->keyBy('register_id');
        return response()->json($registers->map(function ($register) use ($open,$request) {
            $session=$open->get($register->id);
            return ['id'=>$register->id,'name'=>$register->name,'is_open'=>$session !== null,
                'my_session_id'=>$session && (int)$session->user_id === (int)$request->user()->id ? $session->id : null];
        }));
    }
    public function product(Request $request, PosService $pos) {
        $data=$request->validate(['branch_id'=>'required|integer','sku'=>'required|string']);
        $this->branch($request,(int)$data['branch_id']);
        $p=DB::table('products')->where('sku',$data['sku'])->first();
        abort_unless($p && $p->sku === $data['sku'] && $p->active,404);
        $s=DB::table('stocks')->where('branch_id',$data['branch_id'])->where('product_id',$p->id)->first();
        $mode=$s->mode ?? 'controlled';
        return response()->json(['id'=>(int)$p->id,'sku'=>$p->sku,'factory_code'=>$p->factory_code,'name'=>$p->name,
            'description'=>$p->description,'category'=>$p->category,'brand'=>$p->brand,
            'image_urls'=>$p->image_urls === null ? [] : json_decode($p->image_urls,true,512,JSON_THROW_ON_ERROR),
            'retail_cents'=>(int)$p->retail_cents,'wholesale_cents'=>(int)$p->wholesale_cents,
            'sell_unit'=>(bool)$p->sell_unit,'sell_dozen'=>(bool)$p->sell_dozen,'sell_box'=>(bool)$p->sell_box,
            'units_per_box'=>$p->units_per_box === null ? null : (int)$p->units_per_box,
            'stock_mode'=>$mode,'stock_units'=>$mode === 'unlimited' ? null : (int)($s->units ?? 0),
            'stock_label'=>$mode === 'unlimited' ? 'Ilimitado' : (string)($s->units ?? 0),'stock_configured'=>$s !== null]);
    }
    public function quote(Request $request, PosService $pos) {
        $data=$request->validate(['branch_id'=>'required|integer','items'=>'required|array|min:1']);
        $this->branch($request,(int)$data['branch_id']);
        return response()->json($pos->quote((int)$data['branch_id'],$data['items']));
    }
    public function open(Request $request, PosService $pos, PosIdempotency $idempotency) {
        $data=$request->validate(['register_id'=>'required|integer','opening_cents'=>['required',$this->exactMoney()]]);
        $payload=['register_id'=>(int)$data['register_id'],'opening_cents'=>$data['opening_cents']];
        return $idempotency->execute($request,'open',$payload,201,fn()=>['session_id'=>$pos->open($request->user()->id,$payload['register_id'],$payload['opening_cents'])]);
    }
    public function sell(Request $request, PosService $pos, PosIdempotency $idempotency) {
        $data=$request->validate(['session_id'=>'required|integer','items'=>'required|array|min:1','payment_method'=>'required|in:cash','received_cents'=>['required',$this->exactMoney()]]);
        $payload=['session_id'=>(int)$data['session_id'],'items'=>$data['items'],'payment_method'=>$data['payment_method'],'received_cents'=>$data['received_cents']];
        $response=$idempotency->execute($request,'sale',$payload,201,function () use ($request,$pos,$payload) {
            $id=$pos->sell($request->user()->id,$payload['session_id'],$payload['items'],$payload['received_cents']);
            $sale=DB::table('sales')->where('id',$id)->first();
            return ['sale_id'=>$id,'total_cents'=>(int)$sale->total_cents,'received_cents'=>(int)$sale->received_cents,'change_cents'=>(int)$sale->change_cents];
        });
        if ($response->headers->get('Idempotent-Replay') === 'false') {
            try { app(\App\Services\LocalPrintPilot::class)->process((int)$response->getData(true)['sale_id']); }
            catch (\Throwable $e) { \Illuminate\Support\Facades\Log::error('No se pudo procesar el piloto de impresiÃ³n tras la venta.', ['exception'=>get_class($e)]); }
        }
        return $response;
    }
    public function close(Request $request, PosService $pos, PosIdempotency $idempotency, int $session) {
        $data=$request->validate(['counted_cents'=>['required',$this->exactMoney()]]);
        $payload=['session_id'=>$session,'counted_cents'=>$data['counted_cents']];
        return $idempotency->execute($request,'close',$payload,200,fn()=>$pos->close($request->user()->id,$session,$payload['counted_cents']));
    }
}
