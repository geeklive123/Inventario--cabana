<?php
namespace App\Services;

use App\Models\QrAttemptEvent;
use App\Models\QrPaymentAttempt;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class QrSaleFinalizer {
    public function __construct(private readonly PosService $pos) {}

    public function finalize(int $attemptId,?int $actorId=null): QrPaymentAttempt {
        // La correlación comercial real sigue sin garantías: nunca vender fuera de pruebas.
        if (!app()->environment('testing') && !app(QrRuntimeGate::class)->isRealQrResolutionAllowed()) throw new \LogicException('La finalización QR real permanece bloqueada.');
        try {
            return DB::transaction(function () use ($attemptId,$actorId) {
                $candidate=QrPaymentAttempt::findOrFail($attemptId);
                $session=DB::table('register_sessions')->where('id',$candidate->register_session_id)->lockForUpdate()->first();
                $a=QrPaymentAttempt::whereKey($attemptId)->lockForUpdate()->firstOrFail();
                if ($a->status==='completed' && $a->sale()->exists()) return $a;
                $e=$a->bank_evidence ?? [];
                if ($a->status!=='review' || !in_array($a->issue_code,['payment_verified_simulated','sale_finalize_failed'],true) || ($e['confirmed'] ?? false)!==true || ($e['reference_verified'] ?? false)!==true
                    || ($e['bank_qr_id'] ?? null)!==$a->bank_qr_id || ($e['amount_cents'] ?? null)!==(int)$a->total_cents
                    || ($e['currency'] ?? null)!==$a->currency || ($e['commercial_reference'] ?? null)!==$a->commercial_reference
                    || !is_string($a->bank_payment_id) || $a->bank_payment_id==='' || ($e['bank_payment_id'] ?? null)!==$a->bank_payment_id)
                    throw ValidationException::withMessages(['qr'=>'La evidencia bancaria no está verificada.']);
                if (!$session || $session->closed_at!==null || (int)$session->user_id!==(int)$a->user_id || (int)$session->register_id!==(int)$a->register_id)
                    throw ValidationException::withMessages(['qr'=>'Sesión de caja no disponible.']);
                if (!$a->expires_at || $a->expires_at->isPast()) throw ValidationException::withMessages(['qr'=>'El pago fuera de plazo requiere conciliación.']);
                $register=DB::table('registers')->where('id',$a->register_id)->first();
                if (!$register || (int)$register->branch_id!==(int)$a->branch_id || !DB::table('users')->where('id',$a->user_id)->where('active',true)->exists() || !DB::table('branch_user')->where('branch_id',$a->branch_id)->where('user_id',$a->user_id)->exists())
                    throw ValidationException::withMessages(['qr'=>'Sucursal o responsable no disponible.']);
                $lines=$a->cart_snapshot['lines'] ?? null;
                if (!is_array($lines) || !$lines) throw ValidationException::withMessages(['qr'=>'Carrito guardado inválido.']);
                $ordered=$lines; usort($ordered,fn($x,$y)=>strcmp((string)($x['sku'] ?? ''),(string)($y['sku'] ?? '')));
                $sum=0;
                foreach ($ordered as $line) {
                    if (!isset($line['product_id'],$line['sku'],$line['name'],$line['units'],$line['unit_price_cents'],$line['subtotal_cents'],$line['stock_mode'])
                        || !is_int($line['units']) || $line['units']<1 || !is_int($line['unit_price_cents']) || $line['unit_price_cents']<0)
                        throw ValidationException::withMessages(['qr'=>'Carrito guardado inválido.']);
                    $baseUnitPrice=array_key_exists('base_unit_price_cents',$line) && $line['base_unit_price_cents']!==null ? $line['base_unit_price_cents'] : $line['unit_price_cents'];
                    $discountPercent=$line['discount_percent'] ?? 0;
                    $discountCents=$line['discount_cents'] ?? 0;
                    // El mínimo mayorista con que se cotizó; los intentos antiguos no lo guardaban.
                    $minWholesale=max(1,(int)($line['wholesale_min_units'] ?? PosService::DEFAULT_WHOLESALE_MIN_UNITS));
                    if (!is_int($baseUnitPrice) || $baseUnitPrice<0 || $baseUnitPrice>intdiv(PosService::MAX_CENTS,$line['units'])
                        || !is_int($discountPercent) || !in_array($discountPercent,[0,PosService::INDIVIDUAL_DISCOUNT_PERCENT],true)
                        || ($discountPercent > 0 && $line['units'] >= $minWholesale)
                        || !is_int($discountCents))
                        throw ValidationException::withMessages(['qr'=>'Carrito guardado inválido.']);
                    $baseSubtotal=$line['units']*$baseUnitPrice;
                    $expectedDiscount=$discountPercent > 0 ? intdiv($baseSubtotal*$discountPercent+50,100) : 0;
                    if ($discountCents!==$expectedDiscount || $line['subtotal_cents']!==$baseSubtotal-$discountCents
                        || $line['subtotal_cents']>PosService::MAX_CENTS-$sum)
                        throw ValidationException::withMessages(['qr'=>'Carrito guardado inválido.']);
                    $sum+=$line['subtotal_cents'];
                    $product=DB::table('products')->where('id',$line['product_id'])->lockForUpdate()->first();
                    if (!$product || !$product->active || $product->sku!==$line['sku']) throw ValidationException::withMessages(['qr'=>'Producto no disponible.']);
                }
                $paymentMode=$a->payment_mode ?? 'qr';
                if (!in_array($paymentMode,['qr','mixed'],true)) throw ValidationException::withMessages(['qr'=>'Modalidad de pago inválida.']);
                $cashAmount=(int)($a->cash_amount_cents ?? 0);
                $qrAmount=(int)$a->total_cents;
                $expectedSaleTotal=$a->sale_total_cents !== null ? (int)$a->sale_total_cents : ($cashAmount+$qrAmount);
                if ($paymentMode==='qr' && ($cashAmount!==0 || $expectedSaleTotal!==$qrAmount)) {
                    throw ValidationException::withMessages(['qr'=>'Importes QR inconsistentes.']);
                }
                if ($paymentMode==='mixed' && ($cashAmount<1 || $qrAmount<1 || $expectedSaleTotal!==$cashAmount+$qrAmount)) {
                    throw ValidationException::withMessages(['qr'=>'Importes de pago mixto inconsistentes.']);
                }
                if ($sum!==$expectedSaleTotal) throw ValidationException::withMessages(['qr'=>'El total guardado no coincide.']);
                $sessionTotals=$this->pos->totals($session);
                if ($qrAmount>9007199254740991-$sessionTotals['qr_sales_cents']) throw ValidationException::withMessages(['qr'=>'Total QR de caja excedido.']);
                if ($cashAmount>0 && ($cashAmount>PosService::MAX_CENTS-$sessionTotals['expected_cash_cents'] || $cashAmount>9007199254740991-$sessionTotals['cash_sales_cents'])) {
                    throw ValidationException::withMessages(['qr'=>'Total de efectivo de caja excedido.']);
                }
                $sale=$this->pos->recordSale((int)$a->user_id,(int)$a->register_session_id,(int)$a->branch_id,$lines,$sum,$paymentMode,$paymentMode==='mixed' ? $cashAmount : null,$a->id);
                $a->status='completed'; $a->issue_code=null; $a->active_session_id=null; $a->save();
                QrAttemptEvent::create(['qr_payment_attempt_id'=>$a->id,'user_id'=>$actorId,'event'=>'sale_completed','from_status'=>'review','to_status'=>'completed','reason'=>null,'created_at'=>now()]);
                return $a->refresh();
            },3);
        } catch (ValidationException $e) {
            // El pago y su evidencia ya fueron guardados en una transacción anterior.
            DB::transaction(function () use ($attemptId,$actorId,$e) {
                $a=QrPaymentAttempt::whereKey($attemptId)->lockForUpdate()->firstOrFail();
                if ($a->status!=='review' || !in_array($a->issue_code,['payment_verified_simulated','sale_finalize_failed'],true)) return;
                $a->status='review';
                if ($a->issue_code==='payment_verified_simulated') $a->issue_code='sale_finalize_failed';
                $a->save();
                QrAttemptEvent::create(['qr_payment_attempt_id'=>$a->id,'user_id'=>$actorId,'event'=>'sale_finalize_failed','from_status'=>'review','to_status'=>'review','reason'=>mb_substr($e->getMessage(),0,255),'created_at'=>now()]);
            });
            return QrPaymentAttempt::findOrFail($attemptId);
        }
    }
}
