<?php
namespace App\Services;

use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PosService {
    public const MAX_CENTS = 100000000000000;
    public const INDIVIDUAL_DISCOUNT_PERCENT = 10;
    /** Mínimo mayorista cuando el producto no define el suyo. */
    public const DEFAULT_WHOLESALE_MIN_UNITS = 3;
    private const MAX_JSON_INTEGER = 9007199254740991;
    private function fail(string $message, string $field='pos'): never { throw ValidationException::withMessages([$field => $message]); }
    /** Texto corto y seguro para mensajes (sin caracteres de control). */
    private static function label(?string $value): string {
        $clean=preg_replace('/[\p{Cc}\p{Cf}]/u','',(string)$value) ?? '';
        return '«'.mb_strimwidth($clean,0,80,'…','UTF-8').'»';
    }
    private function authorized(int $user, int $branch): void {
        if (!DB::table('branch_user')->where('user_id',$user)->where('branch_id',$branch)->exists()) $this->fail('Sucursal no autorizada.');
    }
    public function open(int $user, int $register, int $opening): int {
        if ($opening < 0 || $opening > self::MAX_CENTS) $this->fail('Monto inicial inválido.');
        return DB::transaction(function () use ($user,$register,$opening) {
            // Serializar aperturas de una misma cajera y de la misma caja.
            $cashier=DB::table('users')->where('id',$user)->lockForUpdate()->first();
            if (!$cashier || !$cashier->active) $this->fail('Usuario inactivo.');
            if ($cashier->role === 'warehouse') abort(403,'Las cuentas de almacén no operan cajas de venta.');
            $r=DB::table('registers')->where('id',$register)->lockForUpdate()->first();
            if (!$r) $this->fail('Caja inexistente.');
            $this->authorized($user,$r->branch_id);
            // Lectura bloqueante: en MySQL una lectura normal puede usar una instantánea anterior a la espera por la caja.
            if (DB::table('register_sessions')->whereNull('closed_at')->where(fn($q)=>$q->where('register_id',$register)->orWhere('user_id',$user))->lockForUpdate()->first()) $this->fail('Caja o cajera ya tiene una sesión abierta.');
            return DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$user,'opening_cents'=>$opening,'opened_at'=>now()]);
        });
    }
    public static function stripInternalQuoteFields(array $quote): array {
        if (isset($quote['lines']) && is_array($quote['lines'])) {
            $quote['lines']=array_map(function (array $line): array {
                unset($line['base_usd_cents'],$line['exchange_rate_scaled']);
                return $line;
            },$quote['lines']);
        }
        return $quote;
    }
    public function quote(int $branch, array $items, bool $lockProducts=false, bool $includeInternalSnapshot=false): array {
        if (!$items) $this->fail('La venta está vacía.');
        if (count($items) > (int)config('pos.max_sale_items',100)) $this->fail('La venta supera el máximo de '.(int)config('pos.max_sale_items',100).' líneas.');
        $maxQuantity=(int)config('pos.max_line_quantity',100000);
        $group=[];
        foreach ($items as $item) {
            if (!is_array($item)) $this->fail('Línea inválida.');
            $sku=$item['sku'] ?? null; $quantity=$item['quantity'] ?? null; $presentation=$item['presentation'] ?? null;
            $applyDiscount=$item['apply_discount'] ?? false;
            if (!is_string($sku) || $sku === '' || !is_int($quantity) || $quantity < 1 || $quantity > $maxQuantity || !in_array($presentation,['unit','dozen','box'],true) || !is_bool($applyDiscount)) $this->fail('Línea inválida.');
        }
        // Orden estable para bloquear productos antes de sus existencias al confirmar.
        if ($lockProducts) usort($items, fn($a,$b)=>strcmp($a['sku'],$b['sku']));
        foreach ($items as $item) {
            $sku=$item['sku']; $quantity=$item['quantity']; $presentation=$item['presentation'];
            $applyDiscount=(bool)($item['apply_discount'] ?? false);
            $query=DB::table('products')->where('sku',$sku);
            if ($lockProducts) $query->lockForUpdate();
            $p=$query->first();
            if (!$p || $p->sku !== $sku) $this->fail('SKU no disponible: '.self::label($sku).'.');
            if (!$p->active) $this->fail('SKU no disponible: '.self::label($sku).' ('.self::label($p->name).' está inactivo).');
            $factor=match($presentation) { 'unit'=>$p->sell_unit ? 1 : 0, 'dozen'=>$p->sell_dozen ? 12 : 0, 'box'=>$p->sell_box ? (int)$p->units_per_box : 0 };
            if ($factor < 1) $this->fail('Presentación no disponible o sin equivalencia para '.self::label($p->name).' (SKU '.self::label($p->sku).').');
            $id=$p->id; $group[$id] ??= ['product'=>$p,'units'=>0,'presentations'=>[],'apply_discount'=>false]; $group[$id]['units'] += $quantity*$factor;
            $group[$id]['presentations'][$presentation]=($group[$id]['presentations'][$presentation] ?? 0)+$quantity;
            $group[$id]['apply_discount']=$group[$id]['apply_discount'] || $applyDiscount;
            if ($group[$id]['units'] > 1000000) $this->fail('Cantidad excedida para '.self::label($p->name).'.');
        }
        ksort($group); $lines=[]; $total=0; $totalBeforeDiscount=0; $totalDiscount=0;
        $ratesScaled=$includeInternalSnapshot ? app(ExchangeRateService::class)->getScaledMap() : null;
        foreach ($group as $id=>$entry) {
            $p=$entry['product']; $units=$entry['units'];
            $minWholesale=max(1,(int)($p->wholesale_min_units ?? self::DEFAULT_WHOLESALE_MIN_UNITS));
            $isWholesale=$units >= $minWholesale;
            $applyDiscount=(bool)$entry['apply_discount'];
            $priceTier=$isWholesale ? 'wholesale' : 'retail';
            if ($applyDiscount && $isWholesale) {
                $this->fail('El descuento individual del 10% no se acumula con el precio mayorista ('.$minWholesale.' o más unidades) para '.self::label($p->name).'. Quita el descuento del 10% para aplicar tarifa mayorista.','discount');
            }
            $rawBasePrice=$isWholesale ? $p->wholesale_cents : $p->retail_cents;
            if ($rawBasePrice === null || (int)$rawBasePrice < 1) {
                if ($isWholesale) {
                    $this->fail(self::label($p->name).' (SKU '.self::label($p->sku).') no tiene Precio mayorista configurado para '.$minWholesale.' o más unidades. Solicita a administración configurarlo antes de cobrar.','price');
                }
                $this->fail(self::label($p->name).' (SKU '.self::label($p->sku).') aún no tiene Precio público configurado. Solicita a administración asignarle precio antes de vender.','price');
            }
            $basePrice=(int)$rawBasePrice;
            if ($basePrice < 0 || $basePrice > intdiv(PHP_INT_MAX,$units)) $this->fail('Total excedido.');
            $baseSubtotal=$units*$basePrice;
            if ($baseSubtotal > self::MAX_CENTS-$totalBeforeDiscount) $this->fail('Total excedido.');
            $discountPercent=$applyDiscount ? self::INDIVIDUAL_DISCOUNT_PERCENT : 0;
            $discountCents=$applyDiscount ? intdiv($baseSubtotal*self::INDIVIDUAL_DISCOUNT_PERCENT+50,100) : 0;
            $subtotal=$baseSubtotal-$discountCents;
            $unitPrice=$applyDiscount ? intdiv($subtotal,$units) : $basePrice;
            if ($subtotal > self::MAX_CENTS-$total) $this->fail('Total excedido.');
            $totalBeforeDiscount += $baseSubtotal;
            $totalDiscount += $discountCents;
            $total += $subtotal;
            $stock=DB::table('stocks')->where('branch_id',$branch)->where('product_id',$id)->first();
            $mode=$stock->mode ?? 'controlled';
            // Si la misma línea mezcla presentaciones, se registra en unidades.
            [$presentation,$presentationQuantity]=count($entry['presentations']) === 1 ? [array_key_first($entry['presentations']),reset($entry['presentations'])] : ['unit',$units];
            $line=[
                'product_id'=>$id,'sku'=>$p->sku,'name'=>$p->name,'units'=>$units,
                'presentation'=>$presentation,'presentation_quantity'=>$presentationQuantity,
                'price_tier'=>$priceTier,
                'wholesale_min_units'=>$minWholesale,
                'retail_cents'=>$p->retail_cents === null ? null : (int)$p->retail_cents,
                'wholesale_cents'=>$p->wholesale_cents === null ? null : (int)$p->wholesale_cents,
                'base_unit_price_cents'=>$basePrice,'discount_percent'=>$discountPercent,'discount_cents'=>$discountCents,
                'unit_price_cents'=>$unitPrice,'subtotal_cents'=>$subtotal,
                'stock_mode'=>$mode,'stock_units'=>$mode === 'unlimited' ? null : ($stock->units ?? 0),
                'stock_label'=>$mode === 'unlimited' ? 'Ilimitado' : (string)($stock->units ?? 0),
            ];
            if ($includeInternalSnapshot) {
                $usdCol=$isWholesale ? 'wholesale_usd_cents' : 'retail_usd_cents';
                $baseUsd=property_exists($p,$usdCol) && $p->{$usdCol} !== null ? (int)$p->{$usdCol} : null;
                $line['base_usd_cents']=$baseUsd;
                $line['exchange_rate_scaled']=$baseUsd !== null && isset($ratesScaled[$priceTier]) ? (int)$ratesScaled[$priceTier] : null;
            }
            $lines[]=$line;
        }
        return ['lines'=>$lines,'subtotal_before_discount_cents'=>$totalBeforeDiscount,'discount_cents'=>$totalDiscount,'total_cents'=>$total];
    }
    public function sell(int $user, int $session, array $items, int $received, ?int $expectedTotal=null, string $method='cash'): int {
        if (!in_array($method,['cash','card'],true)) $this->fail('Método de pago inválido.','payment_method');
        if ($received < 0 || $received > self::MAX_CENTS) $this->fail('Monto recibido inválido.');
        return DB::transaction(function () use ($user,$session,$items,$received,$expectedTotal,$method) {
            $s=DB::table('register_sessions')->where('id',$session)->lockForUpdate()->first();
            if (!$s || (int)$s->user_id !== $user || $s->closed_at !== null) $this->fail('Sesión de caja no disponible.');
            if (DB::table('qr_payment_attempts')->where('active_session_id',$session)->whereIn('status',['generating','pending','unknown','review'])->exists()) $this->fail('Hay un cobro QR sin resolver en esta caja. Administración puede revisarlo en Cobros QR.');
            $r=DB::table('registers')->where('id',$s->register_id)->first(); $this->authorized($user,$r->branch_id);
            $quote=$this->quote($r->branch_id,$items,true,true);
            // La excepción revierte la transacción: no se registra la venta ni se reserva la clave idempotente.
            if ($expectedTotal !== null && $expectedTotal !== $quote['total_cents']) throw new \App\Exceptions\PriceChangedException(self::stripInternalQuoteFields($quote));
            $totals=$this->totals($s);
            if ($method === 'card') {
                if ($received < $quote['total_cents']) $this->fail('El monto cobrado con tarjeta es insuficiente. Debe coincidir con el total a cobrar.','received_cents');
                if ($received > $quote['total_cents']) $this->fail('El monto cobrado con tarjeta debe coincidir exactamente con el total de la venta (no genera cambio en efectivo).','received_cents');
                if ($quote['total_cents'] > self::MAX_JSON_INTEGER-$totals['card_sales_cents']) $this->fail('Total de caja excedido.');
                return $this->recordSale($user,$session,(int)$r->branch_id,$quote['lines'],$quote['total_cents'],'card',$received);
            }
            if ($received < $quote['total_cents']) $this->fail('El efectivo recibido es insuficiente.','received_cents');
            $margin=(int)config('pos.max_received_over_total_cents',200000);
            if ($received > $quote['total_cents']+$margin) $this->fail('El efectivo recibido no puede superar el total en más de Bs '.number_format($margin/100,0,',','.').'. Revisa el monto ingresado.','received_cents');
            if ($quote['total_cents'] > self::MAX_CENTS-$totals['expected_cash_cents'] || $quote['total_cents'] > self::MAX_JSON_INTEGER-$totals['cash_sales_cents']) $this->fail('Total de caja excedido.');
            return $this->recordSale($user,$session,(int)$r->branch_id,$quote['lines'],$quote['total_cents'],'cash',$received);
        }, 3);
    }
    /** El llamador mantiene la transacción y bloquea sesión y productos. */
    public function recordSale(int $user,int $session,int $branch,array $lines,int $total,string $method,?int $received=null,?int $attemptId=null,int $credit=0): int {
            // $credit: parte pagada con productos devueltos en un cambio. Solo $due es dinero que entra.
            $due=$total-$credit;
            if (DB::transactionLevel()===0
                || !in_array($method,['cash','card','qr','mixed'],true)
                || $credit<0 || $due<0 || ($credit>0 && !in_array($method,['cash','card'],true))
                || ($method==='cash' && ($received===null || $received<$due || $attemptId!==null))
                || ($method==='card' && ($received===null || $received!==$due || $attemptId!==null))
                || ($method==='qr' && ($received!==null || !$attemptId || (!app()->environment('testing') && !app(QrRuntimeGate::class)->isRealQrResolutionAllowed())))
                || ($method==='mixed' && ($received===null || $received<1 || $received>=$total || !$attemptId || (!app()->environment('testing') && !app(QrRuntimeGate::class)->isRealQrResolutionAllowed())))) {
                $this->fail('Operación de venta inválida.');
            }
            if (in_array($method,['qr','mixed'],true)) {
                $attempt=\App\Models\QrPaymentAttempt::whereKey($attemptId)->lockForUpdate()->first();
                $e=$attempt?->bank_evidence ?? [];
                $attemptMode=$attempt->payment_mode ?? 'qr';
                $attemptCash=(int)($attempt->cash_amount_cents ?? 0);
                $attemptQr=(int)($attempt->total_cents ?? 0);
                $attemptSaleTotal=$attempt && $attempt->sale_total_cents !== null ? (int)$attempt->sale_total_cents : ($attemptCash+$attemptQr);
                if (!$attempt || $attempt->status!=='review' || !in_array($attempt->issue_code,['payment_verified_simulated','sale_finalize_failed'],true)
                    || (int)$attempt->register_session_id!==$session || (int)$attempt->user_id!==$user || (int)$attempt->branch_id!==$branch
                    || $attemptMode!==$method || $attemptSaleTotal!==$total
                    || ($method==='qr' && $attemptCash!==0)
                    || ($method==='mixed' && ($attemptCash!==$received || $attemptQr!==$total-$received))
                    || ($e['confirmed'] ?? false)!==true || ($e['reference_verified'] ?? false)!==true
                    || ($e['amount_cents'] ?? null)!==$attemptQr)
                    $this->fail('Pago QR no verificado.');
            }
            $movements=[];
            $subtotalBeforeDiscount=0;
            $saleDiscountCents=0;
            $saleDiscountUserId=null;
            $sumLines=0;
            foreach ($lines as $line) {
                $lineUnits=(int)$line['units'];
                $lineBaseUnitPrice=isset($line['base_unit_price_cents']) ? (int)$line['base_unit_price_cents'] : (int)$line['unit_price_cents'];
                $lineDiscountPercent=(int)($line['discount_percent'] ?? 0);
                $lineDiscountCents=(int)($line['discount_cents'] ?? 0);
                $lineMinWholesale=max(1,(int)($line['wholesale_min_units'] ?? self::DEFAULT_WHOLESALE_MIN_UNITS));
                $linePriceTier=in_array($line['price_tier'] ?? null,['retail','wholesale'],true)
                    ? $line['price_tier']
                    : ($lineUnits >= $lineMinWholesale ? 'wholesale' : 'retail');
                if (!in_array($lineDiscountPercent,[0,self::INDIVIDUAL_DISCOUNT_PERCENT],true)) $this->fail('Porcentaje de descuento inválido.','discount');
                if ($lineDiscountPercent > 0 && $linePriceTier === 'wholesale') $this->fail('El descuento individual del 10% no se acumula con el precio mayorista.','discount');
                $lineBaseSubtotal=$lineUnits*$lineBaseUnitPrice;
                $expectedDiscount=$lineDiscountPercent > 0 ? intdiv($lineBaseSubtotal*$lineDiscountPercent+50,100) : 0;
                if ($lineDiscountCents !== $expectedDiscount || (int)$line['subtotal_cents'] !== $lineBaseSubtotal-$lineDiscountCents) {
                    $this->fail('Importe de descuento inválido.','discount');
                }
                $subtotalBeforeDiscount += $lineBaseSubtotal;
                $saleDiscountCents += $lineDiscountCents;
                $sumLines += (int)$line['subtotal_cents'];
                if ($lineDiscountCents > 0 && $saleDiscountUserId === null) {
                    $saleDiscountUserId=(int)($line['discount_user_id'] ?? $user);
                }
                // La actualización condicional impide vender existencias ya consumidas.
                $stock=DB::table('stocks')->where('branch_id',$branch)->where('product_id',$line['product_id'])->lockForUpdate()->first();
                if (!$stock) $this->fail(self::label($line['name']).' (SKU '.self::label($line['sku']).') no está configurado en esta sucursal.');
                if (in_array($method,['qr','mixed'],true) && $stock->mode !== $line['stock_mode']) $this->fail('La modalidad de inventario cambió.');
                if ($stock->mode === 'controlled') {
                    $changed=DB::table('stocks')->where('branch_id',$branch)->where('product_id',$line['product_id'])->where('mode','controlled')->where('units','>=',$line['units'])->decrement('units',$line['units']);
                    if (!$changed) $this->fail('Stock insuficiente para '.self::label($line['name']).' (SKU '.self::label($line['sku']).'): disponible '.(int)$stock->units.', solicitado '.(int)$line['units'].' unidades.');
                } elseif ($stock->mode !== 'unlimited') $this->fail('Modalidad de inventario inválida.');
                $before=$stock->mode === 'controlled' ? (int)$stock->units : null;
                $movementReason=match($method) { 'cash'=>'Venta en efectivo', 'card'=>'Venta con tarjeta', 'mixed'=>'Venta mixta (Efectivo + QR)', default=>'Venta QR' };
                $movements[]=['branch_id'=>$branch,'product_id'=>$line['product_id'],'user_id'=>$user,'type'=>'sale',
                    'reason'=>$movementReason,'mode_before'=>$stock->mode,'mode_after'=>$stock->mode,
                    'units_before'=>$before,'units_after'=>$before === null ? null : $before-$line['units'],
                    'delta_units'=>$before === null ? null : -$line['units'],'quantity_units'=>$line['units'],'created_at'=>now()];
            }
            if ($sumLines !== $total) $this->fail('El total de líneas no coincide con el total de la venta.');
            $cashAmountCents=match($method) { 'cash'=>$due, 'mixed'=>(int)$received, default=>0 };
            $qrAmountCents=match($method) { 'qr'=>$total, 'mixed'=>$total-(int)$received, default=>0 };
            $cardAmountCents=$method==='card' ? $due : 0;
            $changeCents=$method==='cash' ? ((int)$received-$due) : (in_array($method,['mixed','card'],true) ? 0 : null);
            $sale=DB::table('sales')->insertGetId([
                'register_session_id'=>$session,'subtotal_before_discount_cents'=>$subtotalBeforeDiscount,
                'discount_cents'=>$saleDiscountCents,'discount_user_id'=>$saleDiscountUserId,
                'total_cents'=>$total,'credit_cents'=>$credit,'cash_amount_cents'=>$cashAmountCents,'qr_amount_cents'=>$qrAmountCents,'card_amount_cents'=>$cardAmountCents,
                'received_cents'=>$received,'change_cents'=>$changeCents,
                'payment_method'=>$method,'qr_payment_attempt_id'=>$attemptId,'created_at'=>now(),'updated_at'=>now(),
            ]);
            foreach ($lines as $line) {
                // Las líneas QR guardadas antes de registrar la presentación quedan sin ella (null).
                $presentation=in_array($line['presentation'] ?? null,['unit','dozen','box'],true) ? $line['presentation'] : null;
                $presentationQuantity=$presentation !== null && is_int($line['presentation_quantity'] ?? null) && $line['presentation_quantity'] > 0 ? $line['presentation_quantity'] : null;
                $lineBaseUnitPrice=isset($line['base_unit_price_cents']) ? (int)$line['base_unit_price_cents'] : (int)$line['unit_price_cents'];
                $lineDiscountPercent=(int)($line['discount_percent'] ?? 0);
                $lineDiscountCents=(int)($line['discount_cents'] ?? 0);
                $lineDiscountUserId=$lineDiscountCents > 0 ? (int)($line['discount_user_id'] ?? $user) : null;
                $lineMinWholesale=max(1,(int)($line['wholesale_min_units'] ?? self::DEFAULT_WHOLESALE_MIN_UNITS));
                $priceTier=in_array($line['price_tier'] ?? null,['retail','wholesale'],true)
                    ? $line['price_tier']
                    : ((int)$line['units'] >= $lineMinWholesale ? 'wholesale' : 'retail');
                $baseUsdCents=isset($line['base_usd_cents']) && is_int($line['base_usd_cents']) ? $line['base_usd_cents'] : null;
                $exchangeRateScaled=isset($line['exchange_rate_scaled']) && is_int($line['exchange_rate_scaled']) ? $line['exchange_rate_scaled'] : null;
                DB::table('sale_lines')->insert(['sale_id'=>$sale,'product_id'=>$line['product_id'],'sku'=>$line['sku'],'name'=>$line['name'],
                    'units'=>$line['units'],'price_tier'=>$priceTier,'base_usd_cents'=>$baseUsdCents,'exchange_rate_scaled'=>$exchangeRateScaled,
                    'base_unit_price_cents'=>$lineBaseUnitPrice,
                    'discount_percent'=>$lineDiscountPercent,'discount_cents'=>$lineDiscountCents,'discount_user_id'=>$lineDiscountUserId,
                    'unit_price_cents'=>$line['unit_price_cents'],'subtotal_cents'=>$line['subtotal_cents'],
                    'presentation'=>$presentation,'presentation_quantity'=>$presentation === null ? null : $presentationQuantity]);
            }
            foreach ($movements as $movement) { $movement['sale_id']=$sale; DB::table('inventory_movements')->insert($movement); }
            if ($method === 'card') {
                $registerName=DB::table('register_sessions as rs')->join('registers as r','r.id','=','rs.register_id')
                    ->where('rs.id',$session)->value('r.name');
                AuditLog::record(
                    'sale.card_confirmed',
                    ['type'=>'sale','id'=>(int)$sale,'label'=>'Venta #'.$sale],
                    [],
                    array_filter([
                        'payment_method'=>'card',
                        'total_cents'=>$total,
                        'received_cents'=>(int)$received,
                        'register'=>$registerName,
                        'session_id'=>$session,
                    ],fn($v)=>$v !== null),
                    $branch,
                    $user,
                );
            }
            // Solo lo que esta venta dejó en cero, no lo que ya estaba agotado.
            PushAlerts::outOfStock($branch,array_values(array_unique(array_map(fn($m)=>(int)$m['product_id'],
                array_filter($movements,fn($m)=>$m['units_before'] !== null && $m['units_before'] > 0 && $m['units_after'] <= 0)))));
            if (config('cabana_print.online_enabled') === true) app(OnlinePrintQueue::class)->enqueueSale((int)$sale);
            app(LocalPrintPilot::class)->enqueue((int)$sale);
            if (in_array($method,['qr','mixed'],true)) DB::afterCommit(function () use ($sale) {
                try { app(LocalPrintPilot::class)->process((int)$sale); } catch (\Throwable) { /* La venta ya está confirmada. */ }
            });
            return $sale;
    }
    public function changeStockMode(int $user, int $branch, int $product, string $mode, ?int $physicalUnits): void {
        app(InventoryService::class)->changeMode($user,$branch,$product,$mode,$physicalUnits);
    }
    public function sessionForRead(int $user, int $session): object {
        $s=DB::table('register_sessions')->join('registers','register_sessions.register_id','=','registers.id')
            ->where('register_sessions.id',$session)->select('register_sessions.*','registers.branch_id','registers.name as register_name')->first();
        abort_unless($s,404);
        if (!DB::table('branch_user')->where('user_id',$user)->where('branch_id',$s->branch_id)->exists()) abort(403);
        $role=DB::table('users')->where('id',$user)->value('role');
        if ($role === 'warehouse') abort(403);
        if ((int)$s->user_id !== $user && $role !== 'admin') abort(403);
        return $s;
    }
    private function amount($amount): int {
        $value=(string)$amount; $max=(string)PHP_INT_MAX;
        if (!ctype_digit($value) || strlen($value)>strlen($max) || (strlen($value)===strlen($max) && strcmp($value,$max)>0)) $this->fail('Total de caja excedido.');
        return (int)$value;
    }
    /** Con $lock lee lo último confirmado: necesario si se esperó por la caja dentro de la misma transacción. */
    public function totals(object $s, bool $lock=false): array {
        $rows=fn(string $table)=>DB::table($table)->where('register_session_id',$s->id)->when($lock,fn($q)=>$q->lockForUpdate());
        $agg=$rows('sales')->selectRaw(
            "COALESCE(SUM(CASE WHEN payment_method='cash' THEN total_cents-credit_cents WHEN payment_method='mixed' THEN COALESCE(cash_amount_cents,0) ELSE 0 END),0) AS cash_cents, ".
            "COALESCE(SUM(CASE WHEN payment_method='card' THEN COALESCE(card_amount_cents,total_cents) ELSE 0 END),0) AS card_cents, ".
            "COALESCE(SUM(CASE WHEN payment_method='qr' THEN total_cents WHEN payment_method='mixed' THEN COALESCE(qr_amount_cents,0) ELSE 0 END),0) AS qr_cents"
        )->first();
        $cash=$this->amount($agg->cash_cents ?? 0);
        $card=$this->amount($agg->card_cents ?? 0);
        $qr=$this->amount($agg->qr_cents ?? 0);
        $in=$this->amount($rows('cash_movements')->where('type','in')->sum('amount_cents'));
        $out=$this->amount($rows('cash_movements')->where('type','out')->sum('amount_cents'));
        $opening=$this->amount($s->opening_cents);
        if ($cash>self::MAX_JSON_INTEGER || $card>self::MAX_JSON_INTEGER || $qr>self::MAX_JSON_INTEGER || $in>self::MAX_JSON_INTEGER || $out>self::MAX_JSON_INTEGER) $this->fail('Total de caja excedido.');
        if ($opening>PHP_INT_MAX-$cash || $opening+$cash>PHP_INT_MAX-$in) $this->fail('Total de caja excedido.');
        // El efectivo esperado solo considera efectivo físico: apertura + ventas efectivo + ingresos - retiros (jamás tarjeta ni QR).
        $expected=$opening+$cash+$in-$out;
        if ($expected<0 || $expected>self::MAX_CENTS) $this->fail('Total de caja inconsistente o excedido.');
        return ['cash_sales_cents'=>$cash,'card_sales_cents'=>$card,'qr_sales_cents'=>$qr,'cash_in_cents'=>$in,'cash_out_cents'=>$out,'expected_cash_cents'=>$expected];
    }
    public function cashMovement(int $user, int $session, string $type, int $amount, string $reason): int {
        if (!in_array($type,['in','out'],true) || $amount<1 || $amount>self::MAX_CENTS || trim($reason)==='' || mb_strlen($reason)>255) $this->fail('Movimiento de efectivo inválido.');
        $max=(int)config('pos.max_cash_movement_cents',10000000);
        if ($amount>$max) $this->fail('El monto máximo por movimiento es Bs '.number_format($max/100,0,',','.').'.','amount_cents');
        return DB::transaction(function () use ($user,$session,$type,$amount,$reason) {
            $s=DB::table('register_sessions')->where('id',$session)->lockForUpdate()->first();
            if (!$s || (int)$s->user_id !== $user || $s->closed_at !== null) $this->fail('Sesión de caja no disponible.');
            $r=DB::table('registers')->where('id',$s->register_id)->first(); $this->authorized($user,$r->branch_id);
            $totals=$this->totals($s);
            $category=$type === 'in' ? 'cash_in_cents' : 'cash_out_cents';
            if ($amount>self::MAX_JSON_INTEGER-$totals[$category]) $this->fail('Total de caja excedido.');
            if ($type==='out' && $amount>$totals['expected_cash_cents']) $this->fail('Efectivo esperado insuficiente.');
            if ($type==='in' && $amount>self::MAX_CENTS-$totals['expected_cash_cents']) $this->fail('Total de caja excedido.');
            return DB::table('cash_movements')->insertGetId(['register_session_id'=>$session,'user_id'=>$user,'type'=>$type,'amount_cents'=>$amount,'reason'=>$reason,'created_at'=>now()]);
        },3);
    }
    public function close(int $user, int $session, int $counted, ?string $note=null): array {
        if ($counted < 0 || $counted > self::MAX_CENTS) $this->fail('Conteo inválido.');
        return DB::transaction(function () use ($user,$session,$counted,$note) {
            $s=DB::table('register_sessions')->where('id',$session)->lockForUpdate()->first();
            if (!$s || (int)$s->user_id !== $user || $s->closed_at !== null) $this->fail('Sesión de caja no disponible.');
            $r=DB::table('registers')->where('id',$s->register_id)->first(); $this->authorized($user,$r->branch_id);
            if (DB::table('qr_payment_attempts')->where('active_session_id',$session)->exists()) abort(409,'Hay un intento QR pendiente de resolución.');
            $totals=$this->totals($s); $difference=$counted-$totals['expected_cash_cents'];
            if ($difference !== 0 && ($note === null || $note === '')) $this->fail('Explica la diferencia entre lo contado y lo esperado.','difference_note');
            $audit=['difference_note'=>$note,'closed_by_user_id'=>$user,'close_reason'=>null,'forced_close'=>false];
            DB::table('register_sessions')->where('id',$session)->update(['closed_at'=>now(),'counted_cents'=>$counted,'expected_cents'=>$totals['expected_cash_cents'],'difference_cents'=>$difference]+$audit);
            if ($difference !== 0) PushAlerts::cashDifference($session);
            return $totals+['counted_cents'=>$counted,'difference_cents'=>$difference]+$audit;
        });
    }
    /** Cierre administrativo de una caja abierta por otra persona (cajera ausente, olvido). Queda auditado. */
    public function forceClose(int $admin, int $session, int $counted, string $reason): array {
        if ($counted < 0 || $counted > self::MAX_CENTS) $this->fail('Conteo inválido.');
        return DB::transaction(function () use ($admin,$session,$counted,$reason) {
            $actor=DB::table('users')->where('id',$admin)->lockForUpdate()->first();
            if (!$actor || !$actor->active || $actor->role !== 'admin') abort(403);
            $s=DB::table('register_sessions')->where('id',$session)->lockForUpdate()->first();
            abort_unless($s,404);
            $r=DB::table('registers')->where('id',$s->register_id)->first(); $this->authorized($admin,$r->branch_id);
            if ($s->closed_at !== null) $this->fail('La caja ya está cerrada.');
            if (DB::table('qr_payment_attempts')->where('active_session_id',$session)->exists()) abort(409,'Hay un intento QR pendiente de resolución.');
            $totals=$this->totals($s,true); $difference=$counted-$totals['expected_cash_cents'];
            $audit=['difference_note'=>$difference !== 0 ? $reason : null,'closed_by_user_id'=>$admin,'close_reason'=>$reason,'forced_close'=>true];
            DB::table('register_sessions')->where('id',$session)->update(['closed_at'=>now(),'counted_cents'=>$counted,'expected_cents'=>$totals['expected_cash_cents'],'difference_cents'=>$difference]+$audit);
            if ($difference !== 0) PushAlerts::cashDifference($session);
            return $totals+['counted_cents'=>$counted,'difference_cents'=>$difference]+$audit;
        });
    }
}
