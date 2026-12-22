<?php
namespace App\Services;

use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class InventoryService {
    private const MAX_UNITS = 4294967295;
    private function fail(string $message): never { throw ValidationException::withMessages(['inventory'=>$message]); }
    private const WRITE_ROLES = ['admin','inventory'];
    /** La carga inicial también la hace almacén; el resto de los movimientos no. */
    private const INITIAL_ROLES = ['admin','inventory','warehouse'];
    public function authorizeInitial(int $user, int $branch): void { $this->authorize($user,$branch,true,self::INITIAL_ROLES); }
    public function authorize(int $user, int $branch, bool $write=false, array $writeRoles=self::WRITE_ROLES): void {
        if (!DB::table('branch_user')->where('user_id',$user)->where('branch_id',$branch)->exists()) abort(403);
        if ($write && !in_array(DB::table('users')->where('id',$user)->value('role'),$writeRoles,true)) abort(403);
    }
    private function lockProduct(int $product): void {
        if (!DB::table('products')->where('id',$product)->lockForUpdate()->first()) abort(404);
    }
    private function lockAuthorization(int $user, int $branch, array $roles=self::WRITE_ROLES): object {
        $actor=DB::table('users')->where('id',$user)->lockForUpdate()->first();
        if (!$actor || !$actor->active || !in_array($actor->role,$roles,true)
            || !DB::table('branch_user')->where('user_id',$user)->where('branch_id',$branch)->exists()) abort(403);
        return $actor;
    }
    private function lockStock(int $branch, int $product): ?object {
        return DB::table('stocks')->where('branch_id',$branch)->where('product_id',$product)->lockForUpdate()->first();
    }
    public function read(int $user, int $branch, int $product): array {
        $this->authorize($user,$branch);
        if (!DB::table('products')->where('id',$product)->exists()) abort(404);
        $s=DB::table('stocks')->where('branch_id',$branch)->where('product_id',$product)->first();
        if (!$s) return ['branch_id'=>$branch,'product_id'=>$product,'configured'=>false,'mode'=>null,'units'=>null,'label'=>'Sin configurar'];
        if (!in_array($s->mode,['controlled','unlimited'],true)) $this->fail('Modalidad inválida.');
        return ['branch_id'=>$branch,'product_id'=>$product,'configured'=>true,'mode'=>$s->mode,
            'units'=>$s->mode === 'unlimited' ? null : (int)$s->units,'label'=>$s->mode === 'unlimited' ? 'Ilimitado' : (string)$s->units];
    }
    private function record(int $user,int $branch,int $product,string $type,string $reason,?string $beforeMode,?string $afterMode,?int $before,?int $after,?int $delta,?int $quantity): void {
        DB::table('inventory_movements')->insert(['branch_id'=>$branch,'product_id'=>$product,'user_id'=>$user,'sale_id'=>null,
            'type'=>$type,'reason'=>$reason,'mode_before'=>$beforeMode,'mode_after'=>$afterMode,'units_before'=>$before,
            'units_after'=>$after,'delta_units'=>$delta,'quantity_units'=>$quantity,'created_at'=>now()]);
    }
    private function quantity(?int $quantity): int {
        if ($quantity === null || $quantity < 0 || $quantity > self::MAX_UNITS) $this->fail('Cantidad física inválida.');
        return $quantity;
    }
    public function configure(int $user,int $branch,int $product,string $mode,?int $physical,string $reason): void {
        $this->authorizeInitial($user,$branch);
        if (!in_array($mode,['controlled','unlimited'],true)) $this->fail('Modalidad inválida.');
        if (trim($reason)==='' || mb_strlen($reason)>255) $this->fail('Motivo inválido.');
        if ($mode === 'controlled') $physical=$this->quantity($physical);
        elseif ($physical !== null) $this->fail('No se admite cantidad para inventario ilimitado.');
        DB::transaction(function () use ($user,$branch,$product,$mode,$physical,$reason) {
            $actor=$this->lockAuthorization($user,$branch,self::INITIAL_ROLES);
            // «Ilimitado» deja el producto sin control de existencias: no lo decide almacén.
            if ($actor->role === 'warehouse' && $mode !== 'controlled')
                throw ValidationException::withMessages(['mode'=>'Almacén carga el stock inicial como cantidad.']);
            $this->lockProduct($product);
            if ($this->lockStock($branch,$product)) $this->fail('El inventario ya está configurado.');
            DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>$mode,'units'=>$physical ?? 0]);
            $this->record($user,$branch,$product,'initial',$reason,null,$mode,null,$physical,null,$physical);
        },3);
    }
    public function changeMode(int $user,int $branch,int $product,string $mode,?int $physical,string $reason='Cambio de modalidad'): void {
        $this->authorize($user,$branch,true);
        if (!in_array($mode,['controlled','unlimited'],true)) $this->fail('Modalidad inválida.');
        if (trim($reason)==='' || mb_strlen($reason)>255) $this->fail('Motivo inválido.');
        if ($mode === 'controlled') $physical=$this->quantity($physical);
        elseif ($physical !== null) $this->fail('No se admite cantidad para inventario ilimitado.');
        DB::transaction(function () use ($user,$branch,$product,$mode,$physical,$reason) {
            $this->lockAuthorization($user,$branch);
            $this->lockProduct($product); $stock=$this->lockStock($branch,$product);
            if (!$stock) $this->fail('Inventario no configurado.');
            if (!in_array($stock->mode,['controlled','unlimited'],true)) $this->fail('Modalidad inválida.');
            if ($stock->mode === $mode) $this->fail('La modalidad ya está activa.');
            DB::table('stocks')->where('branch_id',$branch)->where('product_id',$product)->update(['mode'=>$mode,'units'=>$physical ?? 0]);
            DB::table('stock_mode_changes')->insert(['branch_id'=>$branch,'product_id'=>$product,'user_id'=>$user,'previous_mode'=>$stock->mode,'new_mode'=>$mode,'physical_units'=>$physical,'created_at'=>now()]);
            $before=$stock->mode === 'controlled' ? (int)$stock->units : null;
            $this->record($user,$branch,$product,'mode_change',$reason,$stock->mode,$mode,$before,$physical,null,$physical);
        },3);
    }
    public function movement(int $user,int $branch,int $product,string $type,int $quantity,string $reason): void {
        $this->authorize($user,$branch,true);
        if (!in_array($type,['entry','adjustment','count'],true)) $this->fail('Tipo de movimiento inválido.');
        if (trim($reason)==='' || mb_strlen($reason)>255) $this->fail('Motivo inválido.');
        if (($type === 'entry' && $quantity < 1) || ($type === 'adjustment' && $quantity === 0) || ($type === 'count' && $quantity < 0) || abs($quantity)>self::MAX_UNITS) $this->fail('Cantidad inválida.');
        DB::transaction(function () use ($user,$branch,$product,$type,$quantity,$reason) {
            $this->lockAuthorization($user,$branch);
            $this->lockProduct($product); $stock=$this->lockStock($branch,$product);
            if (!$stock || $stock->mode !== 'controlled') $this->fail('Se requiere inventario controlado configurado.');
            $before=(int)$stock->units;
            $after=$type === 'count' ? $quantity : $before+$quantity;
            if ($after < 0 || $after > self::MAX_UNITS) $this->fail('La cantidad resultante está fuera de rango.');
            DB::table('stocks')->where('branch_id',$branch)->where('product_id',$product)->update(['units'=>$after]);
            $this->record($user,$branch,$product,$type,$reason,'controlled','controlled',$before,$after,$after-$before,$type === 'adjustment' ? null : $quantity);
        },3);
    }
    /** Conteo físico: fija lo contado. Si el producto no tenía stock en la sucursal, queda controlado. */
    public function physicalCount(int $user,int $branch,int $product,int $units,?int $expected): void {
        $this->authorize($user,$branch,true);
        $units=$this->quantity($units);
        DB::transaction(function () use ($user,$branch,$product,$units,$expected) {
            $this->lockAuthorization($user,$branch);
            $this->lockProduct($product); $stock=$this->lockStock($branch,$product);
            if ($stock && $stock->mode !== 'controlled') $this->fail('Este producto tiene stock ilimitado: no se cuenta.');
            $before=$stock ? (int)$stock->units : null;
            if ($before !== $expected) abort(409,'El stock cambió mientras contabas: ahora el sistema tiene '.($before ?? 0).' u. Revisa la cantidad y guarda otra vez.');
            if ($stock) DB::table('stocks')->where('branch_id',$branch)->where('product_id',$product)->update(['units'=>$units]);
            else DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>'controlled','units'=>$units]);
            $this->record($user,$branch,$product,'count','Conteo físico',$stock ? 'controlled' : null,'controlled',$before,$units,$before === null ? null : $units-$before,$units);
        },3);
    }
}
