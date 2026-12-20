<?php
namespace App\Http\Controllers;

use App\Services\PosIdempotency;
use App\Services\QrAttemptService;
use Illuminate\Http\Request;

class QrAttemptController extends Controller {
    public function store(Request $request, QrAttemptService $attempts, PosIdempotency $idempotency) {
        $data=$request->validate(['session_id'=>'required|integer','items'=>'required|array|min:1|max:100',
            'items.*'=>'required|array:sku,presentation,quantity','items.*.sku'=>'required|string',
            'items.*.presentation'=>'required|in:unit,dozen,box','items.*.quantity'=>['required',function ($attribute,$value,$fail) {
                if (!is_int($value) || $value<1 || $value>100000) $fail('La cantidad debe ser un entero positivo.');
            }]]);
        $payload=['session_id'=>(int)$data['session_id'],'items'=>$data['items']];
        return $idempotency->execute($request,'qr_attempt',$payload,201,function () use ($request,$attempts,$payload) {
            $attempt=$attempts->create((int)$request->user()->id,$payload['session_id'],$payload['items'],$request->header('Idempotency-Key'));
            return ['id'=>$attempt->public_id,'status'=>$attempt->status,'total_cents'=>$attempt->total_cents,'currency'=>$attempt->currency];
        });
    }
    public function show(Request $request,QrAttemptService $attempts,string $id) {
        $attempt=$attempts->getForUser((int)$request->user()->id,$id);
        return response()->json($attempt->load('sale:id,qr_payment_attempt_id'));
    }
    public function index(Request $request,QrAttemptService $attempts,int $session) {
        return response()->json($attempts->listForUser((int)$request->user()->id,$session));
    }
    public function events(Request $request,QrAttemptService $attempts,string $id) {
        $attempt=$attempts->getForUser((int)$request->user()->id,$id);
        return response()->json($attempt->events()->orderBy('id')->paginate(25));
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
