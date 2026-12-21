<?php
namespace App\Services;

use App\Models\QrPaymentAttempt;
use Illuminate\Support\Facades\DB;

class QrManualReconciliation {
    public function __construct(private readonly BancoEconomicoAdapter $bank) {}
    public function run(int $user,int $branch,string $date,string $reason): array {
        abort_unless((app()->environment('testing') && config('baneco.enabled')) || app(QrRuntimeGate::class)->isRealQrResolutionAllowed(),503,'La integración bancaria está deshabilitada.');
        abort_unless(DB::table('users')->where('id',$user)->where('role','admin')->where('active',true)->exists(),403);
        abort_unless(DB::table('branch_user')->where('user_id',$user)->where('branch_id',$branch)->exists(),403);
        // paidQR es de cuenta, no de sucursal. Exigir acceso a todas evita filtrar pagos de otra sucursal.
        abort_if(DB::table('branches')->whereNotExists(function ($q) use ($user) {
            $q->selectRaw('1')->from('branch_user')->whereColumn('branch_user.branch_id','branches.id')->where('branch_user.user_id',$user);
        })->exists(),403,'Se requiere acceso a todas las sucursales de la cuenta.');
        $payments=$this->bank->paidOn($date);
        $counts=[]; foreach ($payments as $payment) $counts[$payment['transactionId']]=($counts[$payment['transactionId']] ?? 0)+1;
        $items=[];
        foreach ($payments as $payment) {
            $attempt=QrPaymentAttempt::where('bank_qr_id',$payment['qrId'])->first();
            $collision=QrPaymentAttempt::where('bank_payment_scope','baneco')->where('bank_payment_id',$payment['transactionId'])
                ->when($attempt,fn($q)=>$q->where('id','!=',$attempt->id))->exists();
            [$whole,$fraction]=array_pad(explode('.',$payment['amount'],2),2,'');
            $cents=ltrim($whole.str_pad($fraction,2,'0'),'0'); $cents=$cents==='' ? '0' : $cents;
            $paidAt=\Carbon\CarbonImmutable::createFromFormat('!Y-m-d H:i:s',substr($payment['paymentDate'],0,10).' '.$payment['paymentTime'],'America/La_Paz')->utc();
            if ($counts[$payment['transactionId']]>1 || $collision) $kind='duplicate';
            elseif (!$attempt) $kind='unassociated';
            elseif ($attempt->currency!==$payment['currency'] || (string)$attempt->total_cents!==$cents) $kind='mismatch';
            elseif ($attempt->sale()->exists()) $kind='registered';
            elseif ($attempt->expires_at && $paidAt->greaterThan($attempt->expires_at)) $kind='late';
            else $kind='pending';
            $items[]=['qr_id'=>$payment['qrId'],'bank_payment_id'=>$payment['transactionId'],'currency'=>$payment['currency'],
                'amount'=>$payment['amount'],'attempt_id'=>$attempt?->public_id,'classification'=>$kind];
        }
        return DB::transaction(function () use ($user,$branch,$date,$reason,$items) {
            $id=DB::table('qr_reconciliation_runs')->insertGetId(['user_id'=>$user,'branch_id'=>$branch,'bank_date'=>substr($date,0,4).'-'.substr($date,4,2).'-'.substr($date,6,2),
                'reason'=>$reason,'results'=>json_encode($items,JSON_THROW_ON_ERROR),'created_at'=>now()]);
            return ['id'=>$id,'items'=>$items];
        },3);
    }
}