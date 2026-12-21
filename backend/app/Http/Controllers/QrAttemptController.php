<?php
namespace App\Http\Controllers;

use App\Services\PosIdempotency;
use App\Services\QrAttemptService;
use App\Services\QrBankOperations;
use Illuminate\Http\Request;

class QrAttemptController extends Controller {
    public function store(Request $request, QrAttemptService $attempts, PosIdempotency $idempotency) {
        abort_unless(app()->environment('testing') || app(\App\Services\QrRuntimeGate::class)->isRealQrActive(),503,'El cobro QR real permanece bloqueado.');
        $data=$request->validate(['session_id'=>'required|integer','items'=>'required|array|min:1|max:100',
            'items.*'=>'required|array:sku,presentation,quantity,apply_discount','items.*.sku'=>'required|string',
            'items.*.presentation'=>'required|in:unit,dozen,box','items.*.quantity'=>['required',function ($attribute,$value,$fail) {
                if (!is_int($value) || $value<1 || $value>100000) $fail('La cantidad debe ser un entero positivo.');
            }],
            'items.*.apply_discount'=>['sometimes',function ($attribute,$value,$fail) {
                if (!is_bool($value)) $fail('El indicador de descuento debe ser booleano.');
            }],
            'cash_amount_cents'=>['sometimes',function ($attribute,$value,$fail) {
                if (!is_int($value) || $value<0 || $value>\App\Services\PosService::MAX_CENTS) {
                    $fail('El monto en efectivo debe ser un entero JSON de centavos dentro del rango permitido.');
                }
            }],
            'expected_total_cents'=>['sometimes','nullable',function ($attribute,$value,$fail) {
                if ($value !== null && (!is_int($value) || $value<0 || $value>\App\Services\PosService::MAX_CENTS)) {
                    $fail('El total esperado debe ser un entero JSON de centavos dentro del rango permitido.');
                }
            }]]);
        $cashAmountCents=(int)($data['cash_amount_cents'] ?? 0);
        $expectedTotalCents=array_key_exists('expected_total_cents',$data) && $data['expected_total_cents'] !== null ? (int)$data['expected_total_cents'] : null;
        $payload=['session_id'=>(int)$data['session_id'],'items'=>$data['items']];
        if (array_key_exists('cash_amount_cents',$data)) $payload['cash_amount_cents']=$cashAmountCents;
        if ($expectedTotalCents !== null) $payload['expected_total_cents']=$expectedTotalCents;
        return $idempotency->execute($request,'qr_attempt',$payload,201,function () use ($request,$attempts,$payload,$cashAmountCents,$expectedTotalCents) {
            $attempt=$attempts->create((int)$request->user()->id,$payload['session_id'],$payload['items'],$request->header('Idempotency-Key'),$cashAmountCents,$expectedTotalCents);
            $base=['id'=>$attempt->public_id,'status'=>$attempt->status,'total_cents'=>(int)$attempt->total_cents,'currency'=>$attempt->currency];
            if ($cashAmountCents > 0) {
                $base['payment_mode']='mixed';
                $base['sale_total_cents']=(int)($attempt->sale_total_cents ?? ($attempt->total_cents+$cashAmountCents));
                $base['cash_amount_cents']=(int)($attempt->cash_amount_cents ?? $cashAmountCents);
            }
            return $base;
        });
    }
    public function show(Request $request,QrAttemptService $attempts,string $id) {
        $attempt=$attempts->getForUser((int)$request->user()->id,$id);
        return response()->json($attempts->presentForCashier($attempt));
    }
    public function index(Request $request,QrAttemptService $attempts,int $session) {
        return response()->json($attempts->listForUser((int)$request->user()->id,$session));
    }
    public function events(Request $request,QrAttemptService $attempts,string $id) {
        $attempt=$attempts->getForUser((int)$request->user()->id,$id);
        return response()->json($attempt->events()->orderBy('id')->paginate(25));
    }
    public function generate(Request $request,QrBankOperations $bank,string $id) {
        $a=$bank->generate((int)$request->user()->id,$id);
        return response()->json(['id'=>$a->public_id,'status'=>$a->status,'issue_code'=>$a->issue_code,'image_available'=>(bool)$a->qr_image,'expires_at'=>$a->expires_at?->toISOString()]);
    }
    public function check(Request $request,QrBankOperations $bank,string $id) {
        $a=$bank->check((int)$request->user()->id,$id);
        return response()->json(['id'=>$a->public_id,'status'=>$a->status,'issue_code'=>$a->issue_code,'bank_payment_confirmed'=>(bool)($a->bank_evidence['confirmed'] ?? false),'bank_reported_paid'=>(bool)($a->bank_evidence['bank_reported_paid'] ?? false),'sale_id'=>$a->sale()->value('id')]);
    }
    public function cancelBank(Request $request,QrBankOperations $bank,string $id) {
        $a=$bank->cancelBank((int)$request->user()->id,$id);
        return response()->json(['id'=>$a->public_id,'status'=>$a->status,'issue_code'=>$a->issue_code]);
    }
    public function image(Request $request,QrAttemptService $attempts,string $id) {
        $a=$attempts->getForUser((int)$request->user()->id,$id);
        abort_unless(is_string($a->qr_image) && preg_match('#^data:image/(png|jpeg);base64,(.+)$#s',$a->qr_image,$m),404);
        $bytes=base64_decode($m[2],true); abort_if($bytes===false,404);
        return response($bytes,200,['Content-Type'=>'image/'.$m[1],'Cache-Control'=>'private, no-store','X-Content-Type-Options'=>'nosniff']);
    }
    public function cancelPrepared(Request $request,QrAttemptService $attempts,PosIdempotency $idempotency,string $id) {
        $attempt=$attempts->getForUser((int)$request->user()->id,$id);
        abort_unless((int)$attempt->user_id === (int)$request->user()->id,403);
        $payload=['session_id'=>(int)$attempt->register_session_id,'attempt_id'=>$id];
        return $idempotency->execute($request,'qr_cancel_prepared',$payload,200,function () use ($request,$attempts,$id) {
            $attempt=$attempts->transition((int)$request->user()->id,$id,'cancelled','Cancelación local antes de emitir');
            return ['id'=>$attempt->public_id,'status'=>$attempt->status];
        });
    }
}
