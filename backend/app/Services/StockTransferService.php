<?php
namespace App\Services;

use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** Traslado entre sucursales: todo o nada. Deja «transfer_out» en el origen y «transfer_in» en el destino. */
class StockTransferService {
    private const MAX_UNITS = 4294967295;
    public const MAX_LINES = 300;

    private function fail(string $message, string $field='transfer'): never {
        throw ValidationException::withMessages([$field=>$message]);
    }

    /** @param list<array{sku:string,units:int}> $lines */
    public function transfer(int $user, int $from, int $to, ?string $note, array $lines): int {
        if ($from === $to) $this->fail('Elige una sucursal de destino distinta.','to_branch_id');
        return DB::transaction(function () use ($user,$from,$to,$note,$lines) {
            $actor=DB::table('users')->where('id',$user)->lockForUpdate()->first();
            if (!$actor || !$actor->active || !in_array($actor->role,['admin','warehouse'],true)
                || DB::table('branch_user')->where('user_id',$user)->whereIn('branch_id',[$from,$to])->distinct()->count('branch_id') !== 2) abort(403);
            $names=DB::table('branches')->whereIn('id',[$from,$to])->pluck('name','id');

            // El prefijo evita que PHP convierta un SKU numérico en entero y pierda ceros.
            $grouped=[];
            foreach ($lines as $i=>$line) {
                $key='s:'.$line['sku'];
                $grouped[$key]=['sku'=>$line['sku'],'units'=>($grouped[$key]['units'] ?? 0)+$line['units'],'index'=>$grouped[$key]['index'] ?? $i];
            }
            ksort($grouped,SORT_STRING); // mismo orden de bloqueo que las recepciones

            $now=now(); $total=array_sum(array_column($grouped,'units'));
            if ($total > self::MAX_UNITS) $this->fail('El traslado supera el máximo de unidades permitido.','lines');
            $id=DB::table('stock_transfers')->insertGetId(['from_branch_id'=>$from,'to_branch_id'=>$to,'user_id'=>$user,
                'note'=>$note,'total_units'=>$total,'created_at'=>$now]);
            $suffix=$note ? ' · '.$note : '';
            $reasonOut=mb_strimwidth('Traslado #'.$id.' a '.$names[$to].$suffix,0,255,'…');
            $reasonIn=mb_strimwidth('Traslado #'.$id.' desde '.$names[$from].$suffix,0,255,'…');

            foreach ($grouped as $line) {
                $sku=$line['sku']; $units=$line['units']; $field='lines.'.$line['index'];
                $p=DB::table('products')->where('sku',$sku)->lockForUpdate()->first();
                if (!$p || (string)$p->sku !== $sku) $this->fail('No existe un producto con el SKU '.$sku.'.',$field.'.sku');
                $stocks=DB::table('stocks')->where('product_id',$p->id)->whereIn('branch_id',[$from,$to])->orderBy('branch_id')->lockForUpdate()->get()->keyBy('branch_id');

                $source=$stocks->get($from);
                if (!$source) $this->fail($p->name.' no tiene stock configurado en '.$names[$from].'.',$field.'.units');
                if ($source->mode === 'controlled') {
                    $before=(int)$source->units;
                    if ($before < $units) $this->fail('De '.$p->name.' solo hay '.$before.' u. en '.$names[$from].'.',$field.'.units');
                    DB::table('stocks')->where('branch_id',$from)->where('product_id',$p->id)->update(['units'=>$before-$units]);
                    $this->movement($user,$from,$p->id,'transfer_out',$reasonOut,'controlled','controlled',$before,$before-$units,-$units,$units,$now);
                } else $this->movement($user,$from,$p->id,'transfer_out',$reasonOut,'unlimited','unlimited',null,null,null,$units,$now);

                $target=$stocks->get($to);
                if (!$target) {
                    DB::table('stocks')->insert(['branch_id'=>$to,'product_id'=>$p->id,'mode'=>'controlled','units'=>$units]);
                    $this->movement($user,$to,$p->id,'transfer_in',$reasonIn,null,'controlled',null,$units,null,$units,$now);
                } elseif ($target->mode === 'controlled') {
                    $before=(int)$target->units; $after=$before+$units;
                    if ($after > self::MAX_UNITS) $this->fail('El stock de '.$p->name.' quedaría fuera de rango.',$field.'.units');
                    DB::table('stocks')->where('branch_id',$to)->where('product_id',$p->id)->update(['units'=>$after]);
                    $this->movement($user,$to,$p->id,'transfer_in',$reasonIn,'controlled','controlled',$before,$after,$units,$units,$now);
                } else $this->movement($user,$to,$p->id,'transfer_in',$reasonIn,'unlimited','unlimited',null,null,null,$units,$now);

                DB::table('stock_transfer_lines')->insert(['stock_transfer_id'=>$id,'product_id'=>$p->id,'sku'=>$p->sku,'name'=>$p->name,'units'=>$units]);
            }
            AuditLog::record('transfer.created',['type'=>'transfer','id'=>$id,'label'=>'Traslado #'.$id],[],
                array_filter(['from_branch'=>$names[$from],'to_branch'=>$names[$to],'units'=>$total,'lines'=>count($grouped),'reason'=>$note],fn($v)=>$v !== null),$from,$user);
            return $id;
        },3);
    }

    private function movement(int $user,int $branch,int $product,string $type,string $reason,?string $modeBefore,string $modeAfter,?int $before,?int $after,?int $delta,int $quantity,$at): void {
        DB::table('inventory_movements')->insert(['branch_id'=>$branch,'product_id'=>$product,'user_id'=>$user,'sale_id'=>null,
            'type'=>$type,'reason'=>$reason,'mode_before'=>$modeBefore,'mode_after'=>$modeAfter,'units_before'=>$before,
            'units_after'=>$after,'delta_units'=>$delta,'quantity_units'=>$quantity,'created_at'=>$at]);
    }
}
