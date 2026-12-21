<?php
namespace App\Services;

use App\Models\QrAttemptEvent;
use App\Models\QrPaymentAttempt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class QrAttemptService {
    private const TRANSITIONS = [
        'prepared'=>['generating','cancelled'],
        'generating'=>['pending','unknown','cancelled'],
        'pending'=>['unknown','review','cancelled','completed'],
        'unknown'=>['pending','review','cancelled'],
        'review'=>['cancelled','completed'],
        'cancelled'=>['review'],
        'completed'=>['review'],
    ];

    public function __construct(private readonly PosService $pos) {}

    public function create(int $user, int $session, array $items, string $key, int $cashAmountCents=0, ?int $expectedTotalCents=null): QrPaymentAttempt {
        return DB::transaction(function () use ($user,$session,$items,$key,$cashAmountCents,$expectedTotalCents) {
            abort_unless(DB::table('users')->where('id',$user)->where('active',true)->exists(),403);
            $s=DB::table('register_sessions')->where('id',$session)->lockForUpdate()->first();
            if (!$s || (int)$s->user_id !== $user || $s->closed_at !== null) abort(403);
            $register=DB::table('registers')->where('id',$s->register_id)->first();
            abort_unless($register && DB::table('branch_user')->where('user_id',$user)->where('branch_id',$register->branch_id)->exists(),403);
            if (QrPaymentAttempt::where('active_session_id',$session)->exists()) abort(409,'Ya existe un intento QR sin resolver en esta caja.');
            $quote=$this->pos->quote((int)$register->branch_id,$items,true,true);
            $saleTotalCents=(int)$quote['total_cents'];
            if ($expectedTotalCents !== null && $expectedTotalCents !== $saleTotalCents) {
                throw new \App\Exceptions\PriceChangedException(PosService::stripInternalQuoteFields($quote));
            }
            if ($saleTotalCents < 1) throw ValidationException::withMessages(['items'=>'El total QR debe ser positivo.']);
            if ($cashAmountCents < 0) throw ValidationException::withMessages(['cash_amount_cents'=>'El monto en efectivo no puede ser negativo.']);
            if ($cashAmountCents > 0) {
                if ($cashAmountCents >= $saleTotalCents) {
                    throw ValidationException::withMessages(['cash_amount_cents'=>'El efectivo asignado cubre el total de la venta; utiliza el cobro directo en efectivo.']);
                }
                $totals=$this->pos->totals($s);
                if ($cashAmountCents > PosService::MAX_CENTS-$totals['expected_cash_cents'] || $cashAmountCents > 9007199254740991-$totals['cash_sales_cents']) {
                    throw ValidationException::withMessages(['cash_amount_cents'=>'Total de efectivo de caja excedido.']);
                }
                $paymentMode='mixed';
                $qrBalanceCents=$saleTotalCents-$cashAmountCents;
            } else {
                $paymentMode='qr';
                $qrBalanceCents=$saleTotalCents;
            }
            foreach ($quote['lines'] as $line) {
                $stock=DB::table('stocks')->where('branch_id',$register->branch_id)->where('product_id',$line['product_id'])->lockForUpdate()->first();
                if (!$stock || !in_array($stock->mode,['controlled','unlimited'],true) || ($stock->mode === 'controlled' && (int)$stock->units < $line['units']))
                    throw ValidationException::withMessages(['items'=>'Stock insuficiente o sin configurar.']);
            }
            $snapshotLines=array_map(function (array $line) use ($user): array {
                if ((int)($line['discount_cents'] ?? 0) > 0) $line['discount_user_id']=$user;
                return $line;
            },$quote['lines']);
            $payloadForHash=$cashAmountCents > 0
                ? ['session_id'=>$session,'items'=>$items,'cash_amount_cents'=>$cashAmountCents]
                : ['session_id'=>$session,'items'=>$items];
            if ($expectedTotalCents !== null) {
                $payloadForHash['expected_total_cents']=$expectedTotalCents;
            }
            // Referencia numérica de 16 dígitos, siguiendo el formato observado en el POS de referencia.
            $reference=now()->format('ymdHis').str_pad((string)random_int(0,9999),4,'0',STR_PAD_LEFT);
            $attempt=QrPaymentAttempt::create([
                'public_id'=>(string)Str::uuid(),'register_session_id'=>$session,'active_session_id'=>$session,
                'register_id'=>$register->id,'branch_id'=>$register->branch_id,'user_id'=>$user,
                'request_key'=>hash('sha256',$key),'payload_hash'=>hash('sha256',json_encode($payloadForHash,JSON_THROW_ON_ERROR)),
                'cart_snapshot'=>[
                    'items'=>$items,'lines'=>$snapshotLines,
                    'subtotal_before_discount_cents'=>$quote['subtotal_before_discount_cents'] ?? $saleTotalCents,
                    'discount_cents'=>$quote['discount_cents'] ?? 0,
                    'payment_mode'=>$paymentMode,
                    'sale_total_cents'=>$saleTotalCents,
                    'cash_amount_cents'=>$cashAmountCents,
                    'qr_amount_cents'=>$qrBalanceCents,
                ],
                'payment_mode'=>$paymentMode,'sale_total_cents'=>$saleTotalCents,'cash_amount_cents'=>$cashAmountCents,
                'total_cents'=>$qrBalanceCents,'currency'=>'BOB',
                'commercial_reference'=>$reference,'status'=>'prepared','send_phase'=>'prepared',
            ]);
            QrAttemptEvent::create(['qr_payment_attempt_id'=>$attempt->id,'user_id'=>$user,'event'=>'created','from_status'=>null,'to_status'=>'prepared','created_at'=>now()]);
            return $attempt;
        },3);
    }

    public function getForUser(int $user,string $publicId): QrPaymentAttempt {
        abort_unless(DB::table('users')->where('id',$user)->where('active',true)->exists(),403);
        $attempt=QrPaymentAttempt::where('public_id',$publicId)->firstOrFail();
        $this->pos->sessionForRead($user,(int)$attempt->register_session_id);
        return $attempt;
    }

    private const BOLIVIAN_BANKS = [
        '1001'=>'Banco Nacional de Bolivia (BNB)',
        '1003'=>'Banco Mercantil Santa Cruz',
        '1005'=>'Banco de Crédito BCP',
        '1009'=>'Banco BISA',
        '1014'=>'Banco Unión',
        '1016'=>'Banco Económico',
        '1017'=>'BancoSol',
        '1018'=>'Banco Ganadero',
        '1033'=>'Banco FIE',
        '1034'=>'Banco Fortaleza',
        '1036'=>'Banco Prodem',
    ];

    private function resolveBankName(?string $code): ?string {
        if ($code===null || $code==='') return null;
        return self::BOLIVIAN_BANKS[$code] ?? ('Entidad cód. '.$code);
    }

    public function presentForCashier(QrPaymentAttempt $attempt): array {
        $attempt->loadMissing('sale:id,qr_payment_attempt_id');
        $e=is_array($attempt->bank_evidence) ? $attempt->bank_evidence : [];
        $payer=is_array($e['payer'] ?? null) ? $e['payer'] : [];
        $txId=$e['bank_payment_id'] ?? $e['observed_payment_id'] ?? $attempt->getRawOriginal('bank_payment_id') ?? null;
        $bankCode=is_string($payer['sender_bank_code'] ?? null) && $payer['sender_bank_code']!=='' ? $payer['sender_bank_code'] : null;
        $hasPayerData=!empty($payer) || (is_string($txId) && $txId!=='');
        $payerInfo=$hasPayerData ? [
            'sender_name'=>$payer['sender_name'] ?? null,
            'sender_bank_code'=>$bankCode,
            'sender_bank_name'=>$this->resolveBankName($bankCode),
            'sender_account_masked'=>$payer['sender_account_masked'] ?? null,
            'payment_date'=>$payer['payment_date'] ?? null,
            'payment_time'=>$payer['payment_time'] ?? null,
            'transaction_id'=>is_string($txId) && $txId!=='' ? $txId : null,
        ] : null;
        $rawArray=$attempt->toArray();
        if (isset($rawArray['cart_snapshot']['lines']) && is_array($rawArray['cart_snapshot']['lines'])) {
            $rawArray['cart_snapshot']['lines']=array_map(function ($line) {
                if (is_array($line)) {
                    unset($line['base_usd_cents'],$line['exchange_rate_scaled']);
                }
                return $line;
            },$rawArray['cart_snapshot']['lines']);
        }
        return array_replace($rawArray,[
            'payment_mode'=>$attempt->payment_mode ?? 'qr',
            'sale_total_cents'=>(int)($attempt->sale_total_cents ?? $attempt->total_cents),
            'cash_amount_cents'=>(int)($attempt->cash_amount_cents ?? 0),
            'bank_payment_confirmed'=>(bool)($e['confirmed'] ?? false),
            'bank_reported_paid'=>(bool)($e['bank_reported_paid'] ?? false),
            'payer_info'=>$payerInfo,
        ]);
    }

    public function listForUser(int $user,int $session) {
        abort_unless(DB::table('users')->where('id',$user)->where('active',true)->exists(),403);
        $this->pos->sessionForRead($user,$session);
        return QrPaymentAttempt::with('sale:id,qr_payment_attempt_id')
            ->where('register_session_id',$session)
            ->orderByDesc('id')
            ->paginate(25)
            ->through(fn(QrPaymentAttempt $a)=>$this->presentForCashier($a));
    }

    /** Internal state machine; no HTTP endpoint may assert bank confirmation in this phase. */
    public function transition(int $user,string $publicId,string $to,?string $reason=null): QrPaymentAttempt {
        return DB::transaction(function () use ($user,$publicId,$to,$reason) {
            $candidate=$this->getForUser($user,$publicId);
            $session=DB::table('register_sessions')->where('id',$candidate->register_session_id)->lockForUpdate()->first();
            $attempt=QrPaymentAttempt::whereKey($candidate->id)->lockForUpdate()->firstOrFail();
            $this->pos->sessionForRead($user,(int)$attempt->register_session_id);
            $from=$attempt->status;
            if ((int)$attempt->user_id !== $user && $to !== 'review') abort(403);
            if (!in_array($to,self::TRANSITIONS[$from] ?? [],true)) throw ValidationException::withMessages(['status'=>'Transición QR no permitida.']);
            if ($to === 'pending' && !$attempt->bank_qr_id) throw ValidationException::withMessages(['status'=>'Falta el identificador bancario del QR.']);
            if ($to === 'cancelled' && $from !== 'prepared') throw ValidationException::withMessages(['status'=>'La cancelación bancaria requiere evidencia; aún no está implementada.']);
            if ($to === 'completed' && ((!app()->environment('testing') && !app(QrRuntimeGate::class)->isRealQrResolutionAllowed()) || !$session || $session->closed_at !== null || !$attempt->sale()->exists() || empty($attempt->bank_evidence['confirmed']) || empty($attempt->bank_evidence['reference_verified'])))
                throw ValidationException::withMessages(['status'=>'La finalización requiere venta y confirmación bancaria verificadas.']);
            if (in_array($to,['review','cancelled'],true) && (!is_string($reason) || trim($reason)==='' || mb_strlen($reason)>255))
                throw ValidationException::withMessages(['reason'=>'Se requiere motivo de hasta 255 caracteres.']);
            $attempt->status=$to;
            if ($to==='generating') $attempt->send_phase='send_armed';
            if ($to==='unknown') $attempt->send_phase='unknown';
            if ($to==='pending') $attempt->send_phase='generated';
            if (in_array($to,['cancelled','completed'],true)) $attempt->active_session_id=null;
            if ($to==='review') $attempt->issue_code='manual_review';
            $attempt->save();
            QrAttemptEvent::create(['qr_payment_attempt_id'=>$attempt->id,'user_id'=>$user,'event'=>'transition','from_status'=>$from,'to_status'=>$to,'reason'=>$reason,'created_at'=>now()]);
            return $attempt;
        },3);
    }
}
