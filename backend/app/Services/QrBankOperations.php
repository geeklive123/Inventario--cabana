<?php
namespace App\Services;

use App\Models\QrAttemptEvent;
use App\Models\QrPaymentAttempt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Cache;

class QrBankOperations {
    public function __construct(private readonly QrAttemptService $attempts,private readonly BancoEconomicoAdapter $bank,private readonly QrReferenceVerifier $references,private readonly QrSaleFinalizer $finalizer) {}

    private function newCheckoutEnabled(): void {
        abort_unless((app()->environment('testing') && config('baneco.enabled')) || app(QrRuntimeGate::class)->isRealQrActive(),503,'La emisión de nuevos cobros QR está deshabilitada.');
    }
    private function resolutionEnabled(): void {
        abort_unless((app()->environment('testing') && config('baneco.enabled')) || app(QrRuntimeGate::class)->isRealQrResolutionAllowed(),503,'La integración bancaria está deshabilitada.');
    }
    private function owner(int $user,string $id): QrPaymentAttempt {
        $attempt=$this->attempts->getForUser($user,$id);
        abort_unless((int)$attempt->user_id===$user,403);
        return $attempt;
    }
    private function event(QrPaymentAttempt $a,int $user,string $event,string $from,?string $reason=null): void {
        QrAttemptEvent::create(['qr_payment_attempt_id'=>$a->id,'user_id'=>$user,'event'=>$event,'from_status'=>$from,'to_status'=>$a->status,'reason'=>$reason,'created_at'=>now()]);
    }
    public function generate(int $user,string $id): QrPaymentAttempt {
        $this->newCheckoutEnabled(); $candidate=$this->owner($user,$id);
        $claimed=DB::transaction(function () use ($candidate,$user) {
            $session=DB::table('register_sessions')->where('id',$candidate->register_session_id)->lockForUpdate()->first();
            $a=QrPaymentAttempt::whereKey($candidate->id)->lockForUpdate()->firstOrFail();
            $this->owner($user,$a->public_id);
            if ($a->status!=='prepared') return false;
            abort_unless($session && $session->closed_at===null && (int)$session->user_id===$user,409);
            // El stock pudo venderse en efectivo mientras el cobro estaba preparado: no se emite un QR que no podrá cerrarse.
            $need=[];
            foreach ($a->cart_snapshot['lines'] ?? [] as $line) {
                $pid=(int)$line['product_id'];
                $need[$pid]=['units'=>($need[$pid]['units'] ?? 0)+(int)$line['units'],'mode'=>$line['stock_mode'] ?? null];
            }
            ksort($need);
            foreach ($need as $pid=>$n) {
                $stock=DB::table('stocks')->where('branch_id',$a->branch_id)->where('product_id',$pid)->lockForUpdate()->first();
                abort_unless($stock && $stock->mode===$n['mode'] && ($stock->mode==='unlimited' || (int)$stock->units>=$n['units']),409,'Stock insuficiente para este cobro: prepara uno nuevo.');
            }
            abort_unless(is_string($a->commercial_reference) && preg_match('/\A[0-9]{16}\z/D',$a->commercial_reference),409,'La referencia guardada requiere revisión antes de emitir.');
            $a->expires_at=now()->timezone('America/La_Paz')->addDays((int)config('baneco.due_days'))->endOfDay()->utc();
            $a->status='generating'; $a->send_phase='send_armed'; $a->save();
            $this->event($a,$user,'generation_claimed','prepared');
            return true;
        },3);
        if (!$claimed) return $candidate->refresh();
        try {
            $result=$this->bank->generate($candidate->refresh());
            return DB::transaction(function () use ($candidate,$user,$result) {
                $a=QrPaymentAttempt::whereKey($candidate->id)->lockForUpdate()->firstOrFail();
                if ($a->status!=='generating') return $a;
                $collision=QrPaymentAttempt::where('bank_qr_id',$result['bank_qr_id'])->where('id','!=',$a->id)->exists();
                if ($collision) {
                    $a->bank_evidence=['observed_bank_qr_id'=>$result['bank_qr_id']]; $a->status='review'; $a->issue_code='bank_qr_id_collision';
                } else {
                    $a->bank_qr_id=$result['bank_qr_id']; $a->qr_image=$result['qr_image']; $a->status='pending'; $a->send_phase='generated';
                }
                $a->save(); $this->event($a,$user,'generation_result','generating',$a->issue_code);
                return $a;
            },3);
        } catch (QrBankException $e) {
            return DB::transaction(function () use ($candidate,$user,$e) {
                $a=QrPaymentAttempt::whereKey($candidate->id)->lockForUpdate()->firstOrFail();
                if ($a->status!=='generating') return $a;
                if ($e->bankId) {
                    if (!QrPaymentAttempt::where('bank_qr_id',$e->bankId)->where('id','!=',$a->id)->exists()) $a->bank_qr_id=$e->bankId;
                    else $a->bank_evidence=['observed_bank_qr_id'=>$e->bankId];
                }
                // Incluso errores anteriores al envío se mantienen para revisión: no se reemite automáticamente.
                $a->status='unknown'; $a->send_phase='unknown'; $a->issue_code=$e->issue; $a->save();
                $this->event($a,$user,'generation_uncertain','generating',$e->issue);
                return $a;
            },3);
        } catch (\Throwable) {
            // La llamada pudo llegar al banco; conservar la referencia y no reenviar.
            $knownId=$result['bank_qr_id'] ?? null;
            return DB::transaction(function () use ($candidate,$user,$knownId) {
                $a=QrPaymentAttempt::whereKey($candidate->id)->lockForUpdate()->firstOrFail();
                if ($a->status!=='generating') return $a;
                if (is_string($knownId)) $a->bank_evidence=['observed_bank_qr_id'=>$knownId];
                $a->status='unknown'; $a->send_phase='unknown'; $a->issue_code='generation_result_unknown'; $a->save();
                $this->event($a,$user,'generation_uncertain','generating','generation_result_unknown'); return $a;
            },3);
        }
    }
    /** Consulta antes y después de anular; cualquier resultado incierto conserva la caja bloqueada. */
    public function cancelBank(int $user,string $id): QrPaymentAttempt {
        $this->resolutionEnabled(); $candidate=$this->owner($user,$id);
        $lock=Cache::lock('cabana:qr:check:'.$candidate->id,120);
        abort_unless($lock->get(),409,'Existe una operación bancaria en curso.');
        try {
            $a=DB::transaction(function () use ($candidate,$user) {
                $a=QrPaymentAttempt::whereKey($candidate->id)->lockForUpdate()->firstOrFail();
                abort_unless($a->status==='pending' && $a->bank_qr_id,409,'El intento debe estar pendiente; consulte o concilie resultados inciertos.');
                $from=$a->status; $a->status='unknown'; $a->issue_code='cancellation_in_progress'; $a->save();
                $this->event($a,$user,'cancellation_started',$from,'cancellation_in_progress'); return $a;
            },3);
            try {
                $before=$this->bank->check($a);
                if (($before['status'] ?? null)==='pending') {
                    $this->bank->cancel($a);
                    $after=$this->bank->check($a);
                } else $after=$before;
                return DB::transaction(function () use ($a,$user,$after) {
                    $current=QrPaymentAttempt::whereKey($a->id)->lockForUpdate()->firstOrFail();
                    if ($current->status!=='unknown' || $current->issue_code!=='cancellation_in_progress') return $current;
                    $status=$after['status'] ?? 'unknown';
                    if ($status==='cancelled') {
                        $current->status='cancelled'; $current->active_session_id=null; $current->issue_code=null;
                    } elseif ($status==='paid' || $status==='mismatch') {
                        $current->status='review'; $current->issue_code='payment_during_cancellation';
                        $current->bank_evidence=['bank_reported_paid'=>true,'confirmed'=>$status==='paid','observation'=>$after,'reference_verified'=>false];
                    } else $current->issue_code='cancellation_unconfirmed';
                    $current->save(); $this->event($current,$user,'cancellation_checked','unknown',$current->issue_code); return $current;
                },3);
            } catch (\Throwable) {
                return DB::transaction(function () use ($a,$user) {
                    $current=QrPaymentAttempt::whereKey($a->id)->lockForUpdate()->firstOrFail();
                    if ($current->status==='unknown' && $current->issue_code==='cancellation_in_progress') {
                        $current->issue_code='cancellation_unconfirmed'; $current->save();
                        $this->event($current,$user,'cancellation_uncertain','unknown','cancellation_unconfirmed');
                    }
                    return $current;
                },3);
            }
        } finally { $lock->release(); }
    }
    public function check(int $user,string $id): QrPaymentAttempt {
        $this->resolutionEnabled(); $candidate=$this->owner($user,$id);
        $lock=Cache::lock('cabana:qr:check:'.$candidate->id,120);
        if (!$lock->get()) return $candidate->refresh();
        try {
        $claimed=DB::transaction(function () use ($candidate,$user) {
            $a=QrPaymentAttempt::whereKey($candidate->id)->lockForUpdate()->firstOrFail();
            if ($a->status==='generating' && $a->updated_at->lt(now()->subMinutes(3))) {
                $a->status='unknown'; $a->send_phase='unknown'; $a->issue_code='interrupted_generation'; $a->save();
                $this->event($a,$user,'generation_uncertain','generating','interrupted_generation');
            }
            if (!in_array($a->status,['pending','unknown'],true) || !$a->bank_qr_id) return false;
            if ($a->last_checked_at && $a->last_checked_at->gt(now()->subSeconds((int)config('baneco.poll_seconds')))) return false;
            $a->last_checked_at=now(); $a->save(); return true;
        },3);
        if (!$claimed) {
            $candidate->refresh();
            if ($candidate->status==='review' && $candidate->issue_code==='payment_verified_simulated') return $this->finalizer->finalize($candidate->id,$user);
            return $candidate;
        }
        try { $result=$this->bank->check($candidate->refresh()); }
        catch (QrBankException $e) {
            return DB::transaction(function () use ($candidate,$user,$e) {
                $a=QrPaymentAttempt::whereKey($candidate->id)->lockForUpdate()->firstOrFail(); $from=$a->status;
                if (!in_array($from,['pending','unknown'],true)) return $a;
                $a->issue_code=$e->issue;
                if (in_array($e->issue,['bank_payment_mismatch','conflicting_bank_status','unknown_bank_status'],true)) $a->status='review';
                $a->save(); $this->event($a,$user,'bank_check_failed',$from,$e->issue); return $a;
            },3);
        }
        $candidate->refresh();
        $late=$candidate->expires_at && $candidate->expires_at->isPast();
        $correlated=($result['status'] ?? null)==='paid' && (app()->environment('testing') || app(QrRuntimeGate::class)->isRealQrResolutionAllowed()) && $candidate->expires_at && !$late && $this->references->verify($candidate,$result);
        try { $observed=DB::transaction(function () use ($candidate,$user,$result,$correlated,$late) {
            $a=QrPaymentAttempt::whereKey($candidate->id)->lockForUpdate()->firstOrFail(); $from=$a->status;
            if (!in_array($from,['pending','unknown'],true)) return $a;
            if ($result['status']==='paid') {
                // La referencia local permanece asociada al QR; el identificador de pago es independiente.
                $a->bank_evidence=['confirmed'=>true,'bank_reported_paid'=>true,'bank_qr_id'=>$result['bank_qr_id'],'amount_cents'=>$result['amount_cents'],
                    'currency'=>$result['currency'],'bank_payment_id'=>$result['bank_payment_id'],'reference_verified'=>$correlated,
                    'payer'=>$result['payer'] ?? null,
                    'commercial_reference'=>$correlated ? $a->commercial_reference : null];
                $a->status='review'; $a->issue_code=$correlated ? 'payment_verified_simulated' : ($late ? 'late_payment' : 'payment_confirmed_reference_unverified');
                if ($result['bank_payment_id']) {
                    $duplicate=QrPaymentAttempt::where('bank_payment_scope','baneco')->where('bank_payment_id',$result['bank_payment_id'])->where('id','!=',$a->id)->exists();
                    if ($duplicate) $a->issue_code='bank_payment_id_collision';
                    else { $a->bank_payment_scope='baneco'; $a->bank_payment_id=$result['bank_payment_id']; }
                }
            } elseif ($result['status']==='mismatch') {
                $a->bank_evidence=$result; $a->status='review'; $a->issue_code='bank_payment_mismatch';
            } elseif ($result['status']==='cancelled') {
                $a->status='cancelled'; $a->active_session_id=null; $a->issue_code=null;
            } elseif ($a->expires_at && $a->expires_at->isPast()) {
                $a->status='review'; $a->issue_code='expiry_unconfirmed';
            } else { $a->status='pending'; $a->issue_code=null; }
            $a->save(); $this->event($a,$user,'bank_checked',$from,$a->issue_code); return $a;
        },3);
        if ($observed->issue_code==='payment_verified_simulated') return $this->finalizer->finalize($observed->id,$user);
        return $observed;
        } catch (\Illuminate\Database\QueryException $e) {
            $paymentId=$result['bank_payment_id'] ?? null;
            if (($result['status'] ?? null)!=='paid' || !$paymentId || !QrPaymentAttempt::where('bank_payment_scope','baneco')->where('bank_payment_id',$paymentId)->where('id','!=',$candidate->id)->exists()) throw $e;
            return DB::transaction(function () use ($candidate,$user,$result) {
                $a=QrPaymentAttempt::whereKey($candidate->id)->lockForUpdate()->firstOrFail(); $from=$a->status;
                if (!in_array($from,['pending','unknown'],true)) return $a;
                $a->bank_evidence=['confirmed'=>true,'bank_reported_paid'=>true,'bank_qr_id'=>$result['bank_qr_id'],
                    'amount_cents'=>$result['amount_cents'],'currency'=>$result['currency'],'bank_payment_id'=>$result['bank_payment_id'],
                    'payer'=>$result['payer'] ?? null,'reference_verified'=>false];
                $a->status='review'; $a->issue_code='bank_payment_id_collision'; $a->save();
                $this->event($a,$user,'bank_checked',$from,$a->issue_code); return $a;
            },3);
        }
        } finally { $lock->release(); }
    }
}
