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
            if (!$actor || !$actor->active || !in_array($actor->role,['admin','inventory'],true)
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
                // La columna total_units es entera sin signo de 32 bits.
                if ($totalUnits > self::MAX_UNITS) $this->fail('La recepción supera el máximo de unidades permitido.','lines');
                if ($line['unit_cost_cents'] === null) $allCosted=false;
                else {
                    // Sin desbordar a float: un total fuera de rango se rechaza antes de guardar nada.
                    $cost=$line['unit_cost_cents'];
                    if ($cost > 0 && $line['units'] > intdiv(PHP_INT_MAX,$cost)) $this->fail('Costo total fuera de rango para '.$sku.'.','lines.'.$line['index'].'.unit_cost_cents');
                    $lineCost=$line['units']*$cost;
                    if ($lineCost > PHP_INT_MAX-$totalCost) $this->fail('Costo total de la recepción fuera de rango.','lines');
                    $totalCost+=$lineCost;
                }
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
                if ($updateCost && $line['unit_cost_cents'] !== null && !app(UsdPricingService::class)->isUsdLinked($p) && (int)($p->cost_cents ?? -1) !== $line['unit_cost_cents']) {
                    DB::table('products')->where('id',$p->id)->update(['cost_cents'=>$line['unit_cost_cents'],'updated_at'=>$now]);
                    AuditLog::record('product.cost_from_receipt',['type'=>'product','id'=>(int)$p->id,'label'=>$p->name.' ('.$p->sku.')'],
                        [['field'=>'cost_cents','from'=>$p->cost_cents === null ? null : (int)$p->cost_cents,'to'=>$line['unit_cost_cents']]],
                        ['receipt_id'=>$id],$branch,$user);
                }
            }
            AuditLog::record('receipt.created',['type'=>'receipt','id'=>$id,'label'=>'Recepción #'.$id],[],
                array_filter(['units'=>$totalUnits,'lines'=>count($resolved),'supplier'=>$header['supplier'],'container'=>$header['container'],
                    'update_cost'=>$updateCost ?: null],fn($v)=>$v !== null),$branch,$user);
            return $id;
        },3);
    }

    private function movement(int $user,int $branch,int $product,string $type,string $reason,?string $modeBefore,?string $modeAfter,?int $before,?int $after,?int $delta,?int $quantity,$at): void {
        DB::table('inventory_movements')->insert(['branch_id'=>$branch,'product_id'=>$product,'user_id'=>$user,'sale_id'=>null,
            'type'=>$type,'reason'=>$reason,'mode_before'=>$modeBefore,'mode_after'=>$modeAfter,'units_before'=>$before,
            'units_after'=>$after,'delta_units'=>$delta,'quantity_units'=>$quantity,'created_at'=>$at]);
    }
}
