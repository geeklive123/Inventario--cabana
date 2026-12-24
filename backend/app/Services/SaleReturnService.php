<?php
namespace App\Services;

use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Anulación (venta completa), devolución (productos sueltos) y cambio (devolución + venta nueva) de ventas ya cobradas.
 * La venta original no cambia. El dinero devuelto en efectivo sale de una caja abierta hoy:
 * un turno ya cerrado conserva sus totales.
 */
class SaleReturnService {
    public const SECTION='returns';
    private const MAX_UNITS=4294967295;

    public function __construct(private readonly PosService $pos) {}

    private function fail(string $message, string $field='return'): never { throw ValidationException::withMessages([$field=>$message]); }
    private static function bs(int $cents): string { return 'Bs '.number_format($cents/100,2,',','.'); }

    /** La cajera solo alcanza las ventas de sus propios turnos; administración, las de sus sucursales. */
    public function authorize(int $user, int $sale): object {
        $row=DB::table('sales')->where('id',$sale)->first(); abort_unless($row,404);
        $session=$this->pos->sessionForRead($user,(int)$row->register_session_id);
        abort_unless(app(RoleSections::class)->userAllows(\App\Models\User::find($user),self::SECTION),403,'Tu rol no tiene activada esta sección.');
        return $session;
    }

    /**
     * Importe de las unidades $from+1..$from+$units de una línea. Es la resta de dos acumulados,
     * así la suma de varias devoluciones parciales siempre da exactamente lo cobrado.
     */
    public static function amount(int $subtotal, int $lineUnits, int $from, int $units): int {
        $upTo=fn(int $n)=>intdiv($subtotal,$lineUnits)*$n+intdiv(($subtotal%$lineUnits)*$n,$lineUnits);
        return $upTo($from+$units)-$upTo($from);
    }

    /**
     * El llamador mantiene la transacción (PosIdempotency).
     * @param array{kind:string,refund_method:?string,register_session_id:?int,reason:string,
     *     items:list<array{sale_line_id:int,units:int,restock:bool}>,new_items?:array,expected_total_cents?:int,payment_method?:?string,received_cents?:?int} $data
     *     Al anular, items va vacío: se revierte todo.
     */
    public function register(int $user, int $sale, array $data): array {
        ['kind'=>$kind,'refund_method'=>$method,'register_session_id'=>$session,'reason'=>$reason,'items'=>$items]=$data;
        if (DB::transactionLevel()===0) $this->fail('Operación de devolución inválida.');
        $origin=$this->authorize($user,$sale);
        // Un cambio siempre necesita caja: la venta nueva pertenece a un turno abierto.
        $till=$method==='cash' || $kind==='exchange' ? $this->lockTill($user,(int)$origin->branch_id,$session) : null;
        DB::table('sales')->where('id',$sale)->lockForUpdate()->first();
        $lines=DB::table('sale_lines')->where('sale_id',$sale)->orderBy('id')->get()->keyBy('id');
        // Lectura bloqueante: en MySQL una lectura normal no vería una devolución confirmada durante la espera.
        $returned=DB::table('sale_return_lines')->whereIn('sale_line_id',$lines->keys())->lockForUpdate()->get()
            ->groupBy('sale_line_id')->map(fn($rows)=>(int)$rows->sum('units'));

        if ($kind==='void') {
            if ($returned->isNotEmpty()) $this->fail('Esta venta ya tiene devoluciones. Devuelve los productos que faltan en lugar de anularla.');
            $items=$lines->map(fn($l)=>['sale_line_id'=>(int)$l->id,'units'=>(int)$l->units,'restock'=>true])->values()->all();
        }
        if ($items===[]) $this->fail('Elige al menos un producto para devolver.','items');

        $rows=$this->returnRows($lines,$returned,$items);
        $total=array_sum(array_column($rows,'amount'));

        $label=match($kind) { 'void'=>'Anulación', 'exchange'=>'Cambio', default=>'Devolución' }.' de venta #'.$sale;
        $back=array_filter($rows,fn($r)=>$r['restock']);
        $new=null; $refund=$total;
        if ($kind==='exchange') {
            $this->lockProducts([...array_map(fn($r)=>$r['line']->product_id,$back),
                ...DB::table('products')->whereIn('sku',array_column($data['new_items'],'sku'))->pluck('id')->all()]);
            // Primero vuelve lo devuelto: se puede cambiar un producto fallado por otro igual.
            $this->restock($user,(int)$origin->branch_id,$sale,$label,$back);
            $new=$this->sellNew($till,(int)$origin->branch_id,$rows,$total,$data);
            $refund=max(0,$total-$new['total_cents']);
            if ($refund===0) $method='none';
            elseif ($method===null) $this->fail('Elige cómo se devuelve la diferencia.','refund_method');
        }
        $movement=$method==='cash' && $refund>0 ? $this->payFromTill($till,$user,$refund,$label.': '.$reason) : null;
        $id=DB::table('sale_returns')->insertGetId(['sale_id'=>$sale,'user_id'=>$user,'kind'=>$kind,'refund_method'=>$method,
            'total_cents'=>$total,'refund_cents'=>$refund,'new_sale_id'=>$new['sale_id'] ?? null,'reason'=>$reason,'cash_movement_id'=>$movement,'created_at'=>now()]);
        foreach ($rows as $row) DB::table('sale_return_lines')->insert(['sale_return_id'=>$id,'sale_line_id'=>$row['line']->id,
            'units'=>$row['units'],'amount_cents'=>$row['amount'],'restocked'=>$row['restock']]);
        if ($kind!=='exchange') $this->restock($user,(int)$origin->branch_id,$sale,$label,$back);

        AuditLog::record(match($kind) { 'void'=>'sale.voided', 'exchange'=>'sale.exchanged', default=>'sale.returned' },['type'=>'sale','id'=>$sale,'label'=>'Venta #'.$sale],[],
            ['reason'=>$reason,'refund_cents'=>$refund,'refund_method'=>$method,'units'=>array_sum(array_column($rows,'units'))]
                +($new ? ['new_sale_id'=>$new['sale_id'],'charged_cents'=>$new['charged_cents']] : [])+($till ? ['session_id'=>(int)$till->id] : []),(int)$origin->branch_id,$user);
        return ['return_id'=>$id,'sale_id'=>$sale,'kind'=>$kind,'refund_method'=>$method,'total_cents'=>$total,'refund_cents'=>$refund,
            'new_sale_id'=>$new['sale_id'] ?? null,'charged_cents'=>$new['charged_cents'] ?? 0,'change_cents'=>$new['change_cents'] ?? 0];
    }

    /** Valida las unidades pedidas contra lo que queda por devolver y calcula el importe de cada línea. */
    private function returnRows(Collection $lines, Collection $returned, array $items): array {
        $rows=[];
        foreach ($items as $item) {
            $line=$lines->get($item['sale_line_id']);
            if (!$line) $this->fail('Un producto no pertenece a esta venta.','items');
            $before=$returned->get($line->id,0); $left=(int)$line->units-$before;
            if ($item['units']<1 || $item['units']>$left)
                $this->fail($left===0 ? $line->name.' ya se devolvió por completo.' : $line->name.': quedan '.$left.' u. por devolver.','items');
            $rows[]=['line'=>$line,'units'=>$item['units'],'amount'=>self::amount((int)$line->subtotal_cents,(int)$line->units,$before,$item['units']),'restock'=>$item['restock'] ?? true];
        }
        return $rows;
    }

    /** Cotización de un cambio para mostrarla antes de registrar: mismas reglas que register(), sin bloquear ni guardar. */
    public function previewExchange(int $user, int $sale, array $items, array $newItems): array {
        $origin=$this->authorize($user,$sale);
        $lines=DB::table('sale_lines')->where('sale_id',$sale)->get()->keyBy('id');
        $returned=DB::table('sale_return_lines')->whereIn('sale_line_id',$lines->keys())->groupBy('sale_line_id')
            ->selectRaw('sale_line_id, SUM(units) AS units')->pluck('units','sale_line_id')->map(fn($n)=>(int)$n);
        return PosService::stripInternalQuoteFields($this->exchangeQuote((int)$origin->branch_id,$newItems,$this->returnRows($lines,$returned,$items),false));
    }

    /**
     * Precio de lo que se lleva. El mismo producto respeta lo que el cliente ya pagó, hasta las unidades que devuelve;
     * las unidades de más y los otros productos van a precio de hoy.
     */
    private function exchangeQuote(int $branch, array $newItems, array $rows, bool $lock): array {
        $quote=$this->pos->quote($branch,$newItems,$lock,true);
        $back=[];
        foreach ($rows as $row) {
            $id=(int)$row['line']->product_id;
            $back[$id]??=['units'=>0,'amount'=>0,'tier'=>$row['line']->price_tier];
            $back[$id]['units']+=$row['units']; $back[$id]['amount']+=$row['amount'];
        }
        $lines=[];
        foreach ($quote['lines'] as $line) {
            $paid=$back[(int)$line['product_id']] ?? null;
            if ($paid===null) { $lines[]=$line; continue; }
            $same=min($line['units'],$paid['units']); $extra=$line['units']-$same;
            $amount=self::amount($paid['amount'],$paid['units'],0,$same);
            // Cada línea de venta debe ser unidades × precio exacto: los centavos que no se reparten parejo van en otra línea.
            $odd=$amount%$same; $price=intdiv($amount,$same);
            foreach ([[$same-$odd,$price],[$odd,$price+1]] as [$units,$each]) {
                if ($units===0) continue;
                $keep=$extra===0 && $odd===0;
                $lines[]=['units'=>$units,'presentation'=>$keep ? $line['presentation'] : 'unit','presentation_quantity'=>$keep ? $line['presentation_quantity'] : $units,
                    'price_tier'=>$paid['tier'] ?? $line['price_tier'],'base_unit_price_cents'=>$each,'unit_price_cents'=>$each,'subtotal_cents'=>$units*$each,
                    'discount_percent'=>0,'discount_cents'=>0,'base_usd_cents'=>null,'exchange_rate_scaled'=>null,'paid_price'=>true]+$line;
            }
            if ($extra>0) {
                $before=$extra*$line['base_unit_price_cents'];
                $discount=intdiv($before*$line['discount_percent']+50,100);
                $lines[]=['units'=>$extra,'presentation'=>'unit','presentation_quantity'=>$extra,'discount_cents'=>$discount,'subtotal_cents'=>$before-$discount,
                    'unit_price_cents'=>intdiv($before-$discount,$extra)]+$line;
            }
        }
        $total=array_sum(array_column($lines,'subtotal_cents')); $discount=array_sum(array_column($lines,'discount_cents'));
        if ($total>PosService::MAX_CENTS) $this->fail('Total excedido.','new_items');
        return ['lines'=>$lines,'subtotal_before_discount_cents'=>$total+$discount,'discount_cents'=>$discount,'total_cents'=>$total];
    }

    /**
     * Venta nueva de un cambio. Lo devuelto paga hasta donde alcance y solo se cobra la diferencia.
     * @return array{sale_id:int,total_cents:int,charged_cents:int,change_cents:int}
     */
    private function sellNew(object $till, int $branch, array $rows, int $credit, array $data): array {
        if (DB::table('qr_payment_attempts')->where('active_session_id',$till->id)->whereIn('status',['generating','pending','unknown','review'])->exists())
            $this->fail('Hay un cobro QR sin resolver en esta caja. Administración puede revisarlo en Cobros QR.','register_session_id');
        $quote=$this->exchangeQuote($branch,$data['new_items'],$rows,true);
        if ($data['expected_total_cents']!==$quote['total_cents']) throw new \App\Exceptions\PriceChangedException(PosService::stripInternalQuoteFields($quote));
        $total=$quote['total_cents']; $due=max(0,$total-$credit);
        $method=$due>0 ? ($data['payment_method'] ?? null) : 'cash'; $received=$due>0 ? ($data['received_cents'] ?? null) : 0;
        if ($method===null || $received===null) $this->fail('El cliente debe pagar '.self::bs($due).' de diferencia. Elige cómo paga.','payment_method');
        if ($received<$due) $this->fail('El monto recibido no cubre la diferencia de '.self::bs($due).'.','received_cents');
        if ($method==='card' && $received!==$due) $this->fail('El monto cobrado con tarjeta debe ser exactamente '.self::bs($due).'.','received_cents');
        if ($received>$due+(int)config('pos.max_received_over_total_cents',200000)) $this->fail('El efectivo recibido es demasiado alto. Revisa el monto ingresado.','received_cents');
        $totals=$this->pos->totals($till,true);
        if ($due>PosService::MAX_CENTS-$totals['expected_cash_cents']) $this->fail('Total de caja excedido.','register_session_id');
        // La venta queda a nombre de la cajera del turno; la bitácora guarda quién registró el cambio.
        $id=$this->pos->recordSale((int)$till->user_id,(int)$till->id,$branch,$quote['lines'],$total,$method,$received,null,min($credit,$total));
        return ['sale_id'=>$id,'total_cents'=>$total,'charged_cents'=>$due,'change_cents'=>$received-$due];
    }

    public function exchangedFrom(int $sale): ?int {
        $id=DB::table('sale_returns')->where('new_sale_id',$sale)->value('sale_id');
        return $id===null ? null : (int)$id;
    }

    private function lockTill(int $user, int $branch, ?int $session): object {
        if ($session===null) $this->fail('Elige la caja abierta de donde sale el efectivo.','register_session_id');
        $owner=DB::table('register_sessions')->where('id',$session)->value('user_id');
        // Las operaciones de una caja se ordenan por la fila de su cajera (PosIdempotency): administración entra en la misma fila.
        if ($owner!==null) DB::table('users')->where('id',$owner)->lockForUpdate()->first();
        $till=DB::table('register_sessions')->where('id',$session)->lockForUpdate()->first();
        $sameBranch=$till && (int)DB::table('registers')->where('id',$till->register_id)->value('branch_id')===$branch;
        $allowed=$sameBranch && ((int)$till->user_id===$user || DB::table('users')->where('id',$user)->value('role')==='admin');
        if (!$allowed || $till->closed_at!==null) $this->fail('Esa caja no está disponible. Elige una caja abierta de la sucursal de la venta.','register_session_id');
        return $till;
    }

    private function payFromTill(object $till, int $user, int $amount, string $reason): int {
        $available=$this->pos->totals($till,true)['expected_cash_cents'];
        if ($amount>$available) $this->fail('La caja tiene '.self::bs($available).' en efectivo y hay que devolver '.self::bs($amount).'. Registra un ingreso o devuelve por fuera de la caja.','register_session_id');
        return DB::table('cash_movements')->insertGetId(['register_session_id'=>$till->id,'user_id'=>$user,'type'=>'out',
            'amount_cents'=>$amount,'reason'=>$reason,'created_at'=>now()]);
    }

    /** Mismo orden que una venta: primero los productos y después su stock. */
    private function lockProducts(array $ids): void {
        DB::table('products')->whereIn('id',$ids)->orderBy('id')->lockForUpdate()->get(['id']);
    }

    private function restock(int $user, int $branch, int $sale, string $label, array $rows): void {
        $this->lockProducts(array_map(fn($r)=>$r['line']->product_id,$rows));
        foreach ($rows as $row) {
            $line=$row['line'];
            $stock=DB::table('stocks')->where('branch_id',$branch)->where('product_id',$line->product_id)->lockForUpdate()->first();
            if (!$stock) $this->fail($line->name.' no está configurado en esta sucursal.','items');
            $before=$stock->mode==='controlled' ? (int)$stock->units : null;
            $after=$before===null ? null : $before+$row['units'];
            if ($after!==null && $after>self::MAX_UNITS) $this->fail('La cantidad resultante está fuera de rango.','items');
            if ($after!==null) DB::table('stocks')->where('branch_id',$branch)->where('product_id',$line->product_id)->update(['units'=>$after]);
            DB::table('inventory_movements')->insert(['branch_id'=>$branch,'product_id'=>$line->product_id,'user_id'=>$user,'sale_id'=>$sale,
                'type'=>'sale_return','reason'=>$label,'mode_before'=>$stock->mode,'mode_after'=>$stock->mode,'units_before'=>$before,
                'units_after'=>$after,'delta_units'=>$before===null ? null : $row['units'],'quantity_units'=>$row['units'],'created_at'=>now()]);
        }
    }

    /**
     * Estado de cada venta: null, "partial", "returned" o "voided".
     * @return Collection<int,array{status:?string,returned_cents:int}>
     */
    public function summaries(array $sales): Collection {
        $returns=DB::table('sale_returns')->whereIn('sale_id',$sales)->get()->groupBy('sale_id');
        $sold=DB::table('sale_lines')->whereIn('sale_id',$returns->keys())->groupBy('sale_id')->selectRaw('sale_id, SUM(units) AS units')->pluck('units','sale_id');
        $back=DB::table('sale_return_lines as rl')->join('sale_returns as sr','sr.id','=','rl.sale_return_id')->whereIn('sr.sale_id',$returns->keys())
            ->groupBy('sr.sale_id')->selectRaw('sr.sale_id, SUM(rl.units) AS units')->pluck('units','sale_id');
        return collect($sales)->mapWithKeys(function ($id) use ($returns,$sold,$back) {
            $rows=$returns->get($id);
            $status=$rows===null ? null : ($rows->contains('kind','void') ? 'voided' : ((int)$back[$id]>=(int)$sold[$id] ? 'returned' : 'partial'));
            return [$id=>['status'=>$status,'returned_cents'=>$rows===null ? 0 : (int)$rows->sum('total_cents')]];
        });
    }

    /** Historial de una venta, con quién, cuándo, cuánto y qué productos. */
    public function history(int $sale): array {
        $lines=DB::table('sale_return_lines as rl')->join('sale_returns as sr','sr.id','=','rl.sale_return_id')->join('sale_lines as l','l.id','=','rl.sale_line_id')
            ->where('sr.sale_id',$sale)->orderBy('rl.id')->get(['rl.sale_return_id','rl.sale_line_id','l.name','rl.units','rl.amount_cents','rl.restocked'])
            ->groupBy('sale_return_id');
        return DB::table('sale_returns as sr')->join('users as u','u.id','=','sr.user_id')->leftJoin('cash_movements as m','m.id','=','sr.cash_movement_id')
            ->where('sr.sale_id',$sale)->orderBy('sr.id')->get(['sr.*','u.name as user_name','m.register_session_id'])
            ->map(fn($r)=>['id'=>(int)$r->id,'kind'=>$r->kind,'refund_method'=>$r->refund_method,'total_cents'=>(int)$r->total_cents,
                'refund_cents'=>(int)$r->refund_cents,'new_sale_id'=>$r->new_sale_id===null ? null : (int)$r->new_sale_id,'reason'=>$r->reason,
                'user_name'=>$r->user_name,'register_session_id'=>$r->register_session_id===null ? null : (int)$r->register_session_id,'created_at'=>$r->created_at,
                'lines'=>($lines->get($r->id) ?? collect())->map(fn($l)=>['sale_line_id'=>(int)$l->sale_line_id,'name'=>$l->name,'units'=>(int)$l->units,
                    'amount_cents'=>(int)$l->amount_cents,'restocked'=>(bool)$l->restocked])->values()->all()])->all();
    }
}
