<?php
namespace App\Services;

use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** Recepción de mercadería: suma stock por línea y deja un movimiento «entry» por producto. */
class ReceiptService {
    private const MAX_UNITS = 4294967295;
    public const MAX_LINES = 300;

    private function fail(string $message, string $field='receipt'): never {
        throw ValidationException::withMessages([$field=>$message]);
    }

    /**
     * @param array{supplier:?string,container:?string,document:?string,note:?string} $header
     * @param list<array{sku:string,units:int,unit_cost_cents:?int}> $lines
     * @return int id de la recepción
     */
    public function receive(int $user, int $branch, array $header, array $lines, bool $updateCost): int {
        if (!$lines) $this->fail('Agrega al menos un producto.','lines');
        if (count($lines) > self::MAX_LINES) $this->fail('Una recepción admite hasta '.self::MAX_LINES.' productos.','lines');
        return DB::transaction(function () use ($user,$branch,$header,$lines,$updateCost) {
            $actor=DB::table('users')->where('id',$user)->lockForUpdate()->first();
            if (!$actor || !$actor->active || $actor->role !== 'admin'
                || !DB::table('branch_user')->where('user_id',$user)->where('branch_id',$branch)->exists()) abort(403);

            // Un SKU repetido en la lista se suma en una sola línea. La clave lleva prefijo:
            // PHP convertiría un SKU solo numérico («7700000000017») en entero y perdería ceros.
            $grouped=[];
            foreach ($lines as $i=>$line) {
                $key='s:'.$line['sku'];
                if (isset($grouped[$key]) && $grouped[$key]['unit_cost_cents'] !== $line['unit_cost_cents'])
                    $this->fail('El SKU '.$line['sku'].' aparece dos veces con costos distintos.','lines.'.$i.'.unit_cost_cents');
                $grouped[$key]=['sku'=>$line['sku'],'units'=>($grouped[$key]['units'] ?? 0)+$line['units'],'unit_cost_cents'=>$line['unit_cost_cents'],'index'=>$grouped[$key]['index'] ?? $i];
            }
            // Orden estable para bloquear productos siempre en el mismo orden.
            ksort($grouped, SORT_STRING);

            $resolved=[]; $totalUnits=0; $totalCost=0; $allCosted=true;
            foreach ($grouped as $line) {
                $sku=$line['sku'];
                $p=DB::table('products')->where('sku',$sku)->lockForUpdate()->first();
                if (!$p || (string)$p->sku !== $sku) $this->fail('No existe un producto con el SKU '.$sku.'.','lines.'.$line['index'].'.sku');
                if ($line['units'] > self::MAX_UNITS) $this->fail('Cantidad fuera de rango para '.$sku.'.','lines.'.$line['index'].'.units');
                $resolved[]=['product'=>$p]+$line;
                $totalUnits+=$line['units'];
                if ($line['unit_cost_cents'] === null) $allCosted=false; else $totalCost+=$line['units']*$line['unit_cost_cents'];
            }

            $now=now();
            $id=DB::table('purchase_receipts')->insertGetId([
                'branch_id'=>$branch,'user_id'=>$user,'supplier'=>$header['supplier'],'container'=>$header['container'],
                'document'=>$header['document'],'note'=>$header['note'],'source'=>'manual','total_units'=>$totalUnits,
                'total_cost_cents'=>$allCosted ? $totalCost : null,'received_at'=>$now,'created_at'=>$now,
            ]);
            $reason='Recepción #'.$id.($header['container'] ? ' · '.$header['container'] : '').($header['supplier'] ? ' · '.$header['supplier'] : '');
            $reason=mb_strimwidth($reason,0,255,'…');

            foreach ($resolved as $line) {
                $p=$line['product'];
                DB::table('purchase_receipt_lines')->insert(['purchase_receipt_id'=>$id,'product_id'=>$p->id,'sku'=>$p->sku,
                    'name'=>$p->name,'units'=>$line['units'],'unit_cost_cents'=>$line['unit_cost_cents']]);
                $stock=DB::table('stocks')->where('branch_id',$branch)->where('product_id',$p->id)->lockForUpdate()->first();
                if (!$stock) {
                    // Primera llegada a esta sucursal: queda controlado con lo recibido.
                    DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$p->id,'mode'=>'controlled','units'=>$line['units']]);
                    $this->movement($user,$branch,$p->id,'initial',$reason,null,'controlled',null,$line['units'],null,$line['units'],$now);
                } elseif ($stock->mode === 'controlled') {
                    $before=(int)$stock->units; $after=$before+$line['units'];
                    if ($after > self::MAX_UNITS) $this->fail('El stock de '.$p->sku.' quedaría fuera de rango.');
                    DB::table('stocks')->where('branch_id',$branch)->where('product_id',$p->id)->update(['units'=>$after]);
                    $this->movement($user,$branch,$p->id,'entry',$reason,'controlled','controlled',$before,$after,$line['units'],$line['units'],$now);
                } else {
                    // Ilimitado: no cuenta unidades, pero la llegada queda en el historial.
                    $this->movement($user,$branch,$p->id,'entry',$reason,'unlimited','unlimited',null,null,null,$line['units'],$now);
                }
                if ($updateCost && $line['unit_cost_cents'] !== null && (int)($p->cost_cents ?? -1) !== $line['unit_cost_cents']) {
                    DB::table('products')->where('id',$p->id)->update(['cost_cents'=>$line['unit_cost_cents'],'updated_at'=>$now]);
                    ProductHistory::record($p->id,$user,'receipt_cost',['cost_cents'=>[$p->cost_cents === null ? null : (int)$p->cost_cents,$line['unit_cost_cents']]],'Recepción #'.$id);
                }
            }
            return $id;
        },3);
    }

    /**
     * Corrige las cantidades (y opcionalmente el costo) de líneas de una recepción ya registrada.
     * La diferencia se aplica al stock de la sucursal; si ya se vendió lo recibido de más, se rechaza.
     * @param list<array{sku:string,units:int,unit_cost_cents?:?int}> $lines
     */
    public function correct(int $user, int $branch, int $receipt, string $reason, array $lines): int {
        $reason=trim($reason);
        if ($reason === '' || mb_strlen($reason) > 500) $this->fail('Indica el motivo de la corrección.','reason');
        if (!$lines) $this->fail('No hay cambios para guardar.','lines');
        return DB::transaction(function () use ($user,$branch,$receipt,$reason,$lines) {
            $actor=DB::table('users')->where('id',$user)->lockForUpdate()->first();
            if (!$actor || !$actor->active || $actor->role !== 'admin'
                || !DB::table('branch_user')->where('user_id',$user)->where('branch_id',$branch)->exists()) abort(403);
            $r=DB::table('purchase_receipts')->where('id',$receipt)->where('branch_id',$branch)->lockForUpdate()->first();
            if (!$r) abort(404);
            // Las importadas del sistema anterior no sumaron stock aquí: corregirlas descuadraría el inventario.
            if ($r->source === 'migrated') $this->fail('Esta recepción viene del sistema anterior y no se corrige aquí. Ajusta el stock desde Inventario.','lines');
            $current=DB::table('purchase_receipt_lines')->where('purchase_receipt_id',$receipt)->get()->keyBy(fn($l)=>'s:'.$l->sku);

            $changes=[]; $seen=[];
            foreach ($lines as $i=>$line) {
                $key='s:'.$line['sku'];
                if (isset($seen[$key])) $this->fail('El SKU '.$line['sku'].' está repetido.','lines.'.$i.'.sku');
                $seen[$key]=true;
                $old=$current->get($key);
                if (!$old) $this->fail('El SKU '.$line['sku'].' no está en esta recepción.','lines.'.$i.'.sku');
                if ($line['units'] < 0 || $line['units'] > self::MAX_UNITS) $this->fail('Cantidad fuera de rango.','lines.'.$i.'.units');
                $costAfter=array_key_exists('unit_cost_cents',$line) ? $line['unit_cost_cents'] : ($old->unit_cost_cents === null ? null : (int)$old->unit_cost_cents);
                $costBefore=$old->unit_cost_cents === null ? null : (int)$old->unit_cost_cents;
                if ((int)$old->units === $line['units'] && $costBefore === $costAfter) continue;
                $changes[]=['old'=>$old,'units'=>$line['units'],'cost_before'=>$costBefore,'cost_after'=>$costAfter];
            }
            if (!$changes) $this->fail('Las cantidades y costos son iguales a los registrados.','lines');
            usort($changes,fn($a,$b)=>strcmp($a['old']->sku,$b['old']->sku));

            $now=now(); $delta=0;
            $id=DB::table('purchase_receipt_corrections')->insertGetId(['purchase_receipt_id'=>$receipt,'user_id'=>$user,
                'reason'=>$reason,'delta_units'=>0,'created_at'=>$now]);
            $movementReason=mb_strimwidth('Corrección de recepción #'.$receipt.': '.$reason,0,255,'…');
            foreach ($changes as $c) {
                $old=$c['old']; $diff=$c['units']-(int)$old->units; $delta+=$diff;
                DB::table('purchase_receipt_correction_lines')->insert(['purchase_receipt_correction_id'=>$id,'product_id'=>$old->product_id,
                    'sku'=>$old->sku,'name'=>$old->name,'units_before'=>(int)$old->units,'units_after'=>$c['units'],
                    'cost_before_cents'=>$c['cost_before'],'cost_after_cents'=>$c['cost_after']]);
                DB::table('purchase_receipt_lines')->where('id',$old->id)->update(['units'=>$c['units'],'unit_cost_cents'=>$c['cost_after']]);
                if ($diff === 0) continue;
                DB::table('products')->where('id',$old->product_id)->lockForUpdate()->first();
                $stock=DB::table('stocks')->where('branch_id',$branch)->where('product_id',$old->product_id)->lockForUpdate()->first();
                if (!$stock || $stock->mode !== 'controlled') {
                    // Sin stock controlado no hay unidades que ajustar; la corrección queda en el historial.
                    $this->movement($user,$branch,(int)$old->product_id,'adjustment',$movementReason,$stock->mode ?? null,$stock->mode ?? null,null,null,null,$diff,$now);
                    continue;
                }
                $before=(int)$stock->units; $after=$before+$diff;
                if ($after < 0) $this->fail('No se puede bajar '.$old->sku.' en '.(-$diff).' u.: solo quedan '.$before.' en stock (el resto ya se vendió o se ajustó).','lines');
                if ($after > self::MAX_UNITS) $this->fail('El stock de '.$old->sku.' quedaría fuera de rango.','lines');
                DB::table('stocks')->where('branch_id',$branch)->where('product_id',$old->product_id)->update(['units'=>$after]);
                $this->movement($user,$branch,(int)$old->product_id,'adjustment',$movementReason,'controlled','controlled',$before,$after,$diff,null,$now);
            }
            DB::table('purchase_receipt_corrections')->where('id',$id)->update(['delta_units'=>$delta]);
            $totals=DB::table('purchase_receipt_lines')->where('purchase_receipt_id',$receipt)
                ->selectRaw('coalesce(sum(units),0) u, sum(case when unit_cost_cents is null then 1 else 0 end) missing, coalesce(sum(units*unit_cost_cents),0) c')->first();
            DB::table('purchase_receipts')->where('id',$receipt)->update(['total_units'=>(int)$totals->u,
                'total_cost_cents'=>(int)$totals->missing > 0 ? null : (int)$totals->c]);
            return $id;
        },3);
    }

    private function movement(int $user,int $branch,int $product,string $type,string $reason,?string $modeBefore,?string $modeAfter,?int $before,?int $after,?int $delta,?int $quantity,$at): void {
        DB::table('inventory_movements')->insert(['branch_id'=>$branch,'product_id'=>$product,'user_id'=>$user,'sale_id'=>null,
            'type'=>$type,'reason'=>$reason,'mode_before'=>$modeBefore,'mode_after'=>$modeAfter,'units_before'=>$before,
            'units_after'=>$after,'delta_units'=>$delta,'quantity_units'=>$quantity,'created_at'=>$at]);
    }
}
