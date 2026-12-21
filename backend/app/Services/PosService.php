<?php
namespace App\Services;

use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PosService {
    public const MAX_CENTS = 100000000000000;
    private const MAX_JSON_INTEGER = 9007199254740991;
    private function fail(string $message): never { throw ValidationException::withMessages(['pos' => $message]); }
    private function authorized(int $user, int $branch): void {
        if (!DB::table('branch_user')->where('user_id',$user)->where('branch_id',$branch)->exists()) $this->fail('Sucursal no autorizada.');
    }
    public function open(int $user, int $register, int $opening): int {
        if ($opening < 0 || $opening > self::MAX_CENTS) $this->fail('Monto inicial inválido.');
        return DB::transaction(function () use ($user,$register,$opening) {
            // Serializar aperturas de una misma cajera y de la misma caja.
            $cashier=DB::table('users')->where('id',$user)->lockForUpdate()->first();
            if (!$cashier || !$cashier->active) $this->fail('Usuario inactivo.');
            $r=DB::table('registers')->where('id',$register)->lockForUpdate()->first();
            if (!$r) $this->fail('Caja inexistente.');
            $this->authorized($user,$r->branch_id);
            // Lectura bloqueante: en MySQL una lectura normal puede usar una instantánea anterior a la espera por la caja.
            if (DB::table('register_sessions')->whereNull('closed_at')->where(fn($q)=>$q->where('register_id',$register)->orWhere('user_id',$user))->lockForUpdate()->first()) $this->fail('Caja o cajera ya tiene una sesión abierta.');
            return DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$user,'opening_cents'=>$opening,'opened_at'=>now()]);
        });
    }
    public function quote(int $branch, array $items, bool $lockProducts=false): array {
        if (!$items) $this->fail('La venta está vacía.');
        $group=[];
        foreach ($items as $item) {
            if (!is_array($item)) $this->fail('Línea inválida.');
            $sku=$item['sku'] ?? null; $quantity=$item['quantity'] ?? null; $presentation=$item['presentation'] ?? null;
            if (!is_string($sku) || $sku === '' || !is_int($quantity) || $quantity < 1 || $quantity > 100000 || !in_array($presentation,['unit','dozen','box'],true)) $this->fail('Línea inválida.');
        }
        // Orden estable para bloquear productos antes de sus existencias al confirmar.
        if ($lockProducts) usort($items, fn($a,$b)=>strcmp($a['sku'],$b['sku']));
        foreach ($items as $item) {
            $sku=$item['sku']; $quantity=$item['quantity']; $presentation=$item['presentation'];
            $query=DB::table('products')->where('sku',$sku);
            if ($lockProducts) $query->lockForUpdate();
            $p=$query->first();
            if (!$p || $p->sku !== $sku || !$p->active) $this->fail('SKU no disponible.');
            $factor=match($presentation) { 'unit'=>$p->sell_unit ? 1 : 0, 'dozen'=>$p->sell_dozen ? 12 : 0, 'box'=>$p->sell_box ? (int)$p->units_per_box : 0 };
            if ($factor < 1) $this->fail('Presentación no disponible o sin equivalencia.');
            $id=$p->id; $group[$id] ??= ['product'=>$p,'units'=>0]; $group[$id]['units'] += $quantity*$factor;
            if ($group[$id]['units'] > 1000000) $this->fail('Cantidad excedida.');
        }
        ksort($group); $lines=[]; $total=0;
        foreach ($group as $id=>$entry) {
            $p=$entry['product']; $units=$entry['units']; $price=(int)($units >= 3 ? $p->wholesale_cents : $p->retail_cents);
            if ($price < 0 || $price > intdiv(PHP_INT_MAX,$units)) $this->fail('Total excedido.');
            $subtotal=$units*$price;
            if ($subtotal > self::MAX_CENTS-$total) $this->fail('Total excedido.');
            $total += $subtotal;
            $stock=DB::table('stocks')->where('branch_id',$branch)->where('product_id',$id)->first();
            $mode=$stock->mode ?? 'controlled';
            $lines[]=['product_id'=>$id,'sku'=>$p->sku,'name'=>$p->name,'units'=>$units,'unit_price_cents'=>$price,'subtotal_cents'=>$subtotal,'stock_mode'=>$mode,'stock_units'=>$mode === 'unlimited' ? null : ($stock->units ?? 0),'stock_label'=>$mode === 'unlimited' ? 'Ilimitado' : (string)($stock->units ?? 0)];
        }
        return ['lines'=>$lines,'total_cents'=>$total];
    }
    public function sell(int $user, int $session, array $items, int $received): int {
        if ($received < 0 || $received > self::MAX_CENTS) $this->fail('Monto recibido inválido.');
        return DB::transaction(function () use ($user,$session,$items,$received) {
            $s=DB::table('register_sessions')->where('id',$session)->lockForUpdate()->first();
            if (!$s || (int)$s->user_id !== $user || $s->closed_at !== null) $this->fail('Sesión de caja no disponible.');
            if (DB::table('qr_payment_attempts')->where('active_session_id',$session)->whereIn('status',['generating','pending','unknown','review'])->exists()) $this->fail('Hay un cobro QR sin resolver en esta caja.');
            $r=DB::table('registers')->where('id',$s->register_id)->first(); $this->authorized($user,$r->branch_id);
            $quote=$this->quote($r->branch_id,$items,true);
            if ($received < $quote['total_cents']) $this->fail('El efectivo recibido es insuficiente.');
            $totals=$this->totals($s);
            if ($quote['total_cents'] > self::MAX_CENTS-$totals['expected_cash_cents'] || $quote['total_cents'] > self::MAX_JSON_INTEGER-$totals['cash_sales_cents']) $this->fail('Total de caja excedido.');
            return $this->recordSale($user,$session,(int)$r->branch_id,$quote['lines'],$quote['total_cents'],'cash',$received);
        }, 3);
    }
    /** El llamador mantiene la transacción y bloquea sesión y productos. */
    public function recordSale(int $user,int $session,int $branch,array $lines,int $total,string $method,?int $received=null,?int $attemptId=null): int {
            if (DB::transactionLevel()===0 || !in_array($method,['cash','qr'],true) || ($method==='cash' && $received===null) || ($method==='qr' && (!$attemptId || (!app()->environment('testing') && !app(QrRuntimeGate::class)->isRealQrActive())))) $this->fail('Operación de venta inválida.');
            if ($method==='qr') {
                $attempt=\App\Models\QrPaymentAttempt::whereKey($attemptId)->lockForUpdate()->first();
                $e=$attempt?->bank_evidence ?? [];
                if (!$attempt || $attempt->status!=='review' || !in_array($attempt->issue_code,['payment_verified_simulated','sale_finalize_failed'],true)
                    || (int)$attempt->register_session_id!==$session || (int)$attempt->user_id!==$user || (int)$attempt->branch_id!==$branch
                    || (int)$attempt->total_cents!==$total || ($e['confirmed'] ?? false)!==true || ($e['reference_verified'] ?? false)!==true)
                    $this->fail('Pago QR no verificado.');
            }
            $movements=[];
            foreach ($lines as $line) {
                // La actualización condicional impide vender existencias ya consumidas.
                $stock=DB::table('stocks')->where('branch_id',$branch)->where('product_id',$line['product_id'])->lockForUpdate()->first();
                if (!$stock) $this->fail('Stock insuficiente.');
                if ($method==='qr' && $stock->mode !== $line['stock_mode']) $this->fail('La modalidad de inventario cambió.');
                if ($stock->mode === 'controlled') {
                    $changed=DB::table('stocks')->where('branch_id',$branch)->where('product_id',$line['product_id'])->where('mode','controlled')->where('units','>=',$line['units'])->decrement('units',$line['units']);
                    if (!$changed) $this->fail('Stock insuficiente.');
                } elseif ($stock->mode !== 'unlimited') $this->fail('Modalidad de inventario inválida.');
                $before=$stock->mode === 'controlled' ? (int)$stock->units : null;
                $movements[]=['branch_id'=>$branch,'product_id'=>$line['product_id'],'user_id'=>$user,'type'=>'sale',
                    'reason'=>$method==='cash' ? 'Venta en efectivo' : 'Venta QR','mode_before'=>$stock->mode,'mode_after'=>$stock->mode,
                    'units_before'=>$before,'units_after'=>$before === null ? null : $before-$line['units'],
                    'delta_units'=>$before === null ? null : -$line['units'],'quantity_units'=>$line['units'],'created_at'=>now()];
            }
            $sale=DB::table('sales')->insertGetId(['register_session_id'=>$session,'total_cents'=>$total,'received_cents'=>$received,'change_cents'=>$received===null ? null : $received-$total,'payment_method'=>$method,'qr_payment_attempt_id'=>$attemptId,'created_at'=>now(),'updated_at'=>now()]);
            foreach ($lines as $line) { unset($line['stock_units'], $line['stock_mode'], $line['stock_label']); $line['sale_id']=$sale; DB::table('sale_lines')->insert($line); }
            foreach ($movements as $movement) { $movement['sale_id']=$sale; DB::table('inventory_movements')->insert($movement); }
            app(LocalPrintPilot::class)->enqueue((int)$sale);
            if ($method==='qr') DB::afterCommit(function () use ($sale) {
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
        if ((int)$s->user_id !== $user && $role !== 'admin') abort(403);
        return $s;
    }
    private function amount($amount): int {
        $value=(string)$amount; $max=(string)PHP_INT_MAX;
        if (!ctype_digit($value) || strlen($value)>strlen($max) || (strlen($value)===strlen($max) && strcmp($value,$max)>0)) $this->fail('Total de caja excedido.');
        return (int)$value;
    }
    public function totals(object $s): array {
        $cash=$this->amount(DB::table('sales')->where('register_session_id',$s->id)->where('payment_method','cash')->sum('total_cents'));
        $qr=$this->amount(DB::table('sales')->where('register_session_id',$s->id)->where('payment_method','qr')->sum('total_cents'));
        $in=$this->amount(DB::table('cash_movements')->where('register_session_id',$s->id)->where('type','in')->sum('amount_cents'));
        $out=$this->amount(DB::table('cash_movements')->where('register_session_id',$s->id)->where('type','out')->sum('amount_cents'));
        $opening=$this->amount($s->opening_cents);
        if ($cash>self::MAX_JSON_INTEGER || $qr>self::MAX_JSON_INTEGER || $in>self::MAX_JSON_INTEGER || $out>self::MAX_JSON_INTEGER) $this->fail('Total de caja excedido.');
        if ($opening>PHP_INT_MAX-$cash || $opening+$cash>PHP_INT_MAX-$in) $this->fail('Total de caja excedido.');
        $expected=$opening+$cash+$in-$out;
        if ($expected<0 || $expected>self::MAX_CENTS) $this->fail('Total de caja inconsistente o excedido.');
        return ['cash_sales_cents'=>$cash,'qr_sales_cents'=>$qr,'cash_in_cents'=>$in,'cash_out_cents'=>$out,'expected_cash_cents'=>$expected];
    }
    public function cashMovement(int $user, int $session, string $type, int $amount, string $reason): int {
        if (!in_array($type,['in','out'],true) || $amount<1 || $amount>self::MAX_CENTS || trim($reason)==='' || mb_strlen($reason)>255) $this->fail('Movimiento de efectivo inválido.');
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
    public function close(int $user, int $session, int $counted): array {
        if ($counted < 0 || $counted > self::MAX_CENTS) $this->fail('Conteo inválido.');
        return DB::transaction(function () use ($user,$session,$counted) {
            $s=DB::table('register_sessions')->where('id',$session)->lockForUpdate()->first();
            if (!$s || (int)$s->user_id !== $user || $s->closed_at !== null) $this->fail('Sesión de caja no disponible.');
            $r=DB::table('registers')->where('id',$s->register_id)->first(); $this->authorized($user,$r->branch_id);
            if (DB::table('qr_payment_attempts')->where('active_session_id',$session)->exists()) abort(409,'Hay un intento QR pendiente de resolución.');
            $totals=$this->totals($s); $difference=$counted-$totals['expected_cash_cents'];
            DB::table('register_sessions')->where('id',$session)->update(['closed_at'=>now(),'counted_cents'=>$counted,'expected_cents'=>$totals['expected_cash_cents'],'difference_cents'=>$difference]);
            return $totals+['counted_cents'=>$counted,'difference_cents'=>$difference];
        });
    }
}
