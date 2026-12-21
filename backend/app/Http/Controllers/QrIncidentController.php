<?php
namespace App\Http\Controllers;

use App\Models\QrAttemptEvent;
use App\Services\QrAttemptService;
use App\Services\QrSaleFinalizer;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class QrIncidentController extends Controller {
    public function reconcile(Request $request,\App\Services\QrManualReconciliation $service,int $branch) {
        $data=$request->validate(['date'=>'required|date_format:Y-m-d','reason'=>['required','string','max:255',\App\Support\TextInput::plain()]]);
        abort_unless(trim($data['reason'])!=='',422);
        return response()->json($service->run((int)$request->user()->id,$branch,str_replace('-','',$data['date']),$data['reason']));
    }
    public function index(Request $request,int $branch) {
        abort_unless(DB::table('branch_user')->where('branch_id',$branch)->where('user_id',$request->user()->id)->exists(),403);
        $data=$request->validate(['page'=>'sometimes|integer|min:1|max:10000','per_page'=>'sometimes|integer|min:1|max:100']);
        return response()->json(\App\Models\QrPaymentAttempt::where('branch_id',$branch)->whereIn('status',['review','unknown'])->orderByDesc('id')->paginate((int)($data['per_page'] ?? 25)));
    }
    public function show(Request $request,QrAttemptService $attempts,string $id) {
        $a=$attempts->getForUser((int)$request->user()->id,$id); $e=$a->bank_evidence ?? [];
        return response()->json(['attempt'=>$a,'sale_id'=>$a->sale()->value('id'),'bank_reported_paid'=>(bool)($e['bank_reported_paid'] ?? false),
            'bank_payment_confirmed'=>(bool)($e['confirmed'] ?? false),'reference_verified'=>(bool)($e['reference_verified'] ?? false),
            'events'=>$a->events()->orderBy('id')->paginate(25)]);
    }
    public function retry(Request $request,QrAttemptService $attempts,QrSaleFinalizer $finalizer,string $id) {
        $data=$request->validate(['reason'=>['required','string','max:255',\App\Support\TextInput::plain()]]);
        abort_unless(trim($data['reason'])!=='',422);
        $a=$attempts->getForUser((int)$request->user()->id,$id);
        abort_unless(app()->environment('testing'),503,'La finalización QR real permanece bloqueada.');
        QrAttemptEvent::create(['qr_payment_attempt_id'=>$a->id,'user_id'=>$request->user()->id,'event'=>'admin_retry','from_status'=>$a->status,'to_status'=>$a->status,'reason'=>$data['reason'],'created_at'=>now()]);
        $a=$finalizer->finalize($a->id,(int)$request->user()->id);
        return response()->json(['id'=>$a->public_id,'status'=>$a->status,'issue_code'=>$a->issue_code,'sale_id'=>$a->sale()->value('id')]);
    }
}
