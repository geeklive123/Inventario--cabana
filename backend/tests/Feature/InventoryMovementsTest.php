<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class InventoryMovementsTest extends TestCase {
    use RefreshDatabase;
    private function fixture(): array {
        $admin=User::factory()->create(['role'=>'admin']); $cashier=User::factory()->create(['role'=>'cashier']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']); $other=DB::table('branches')->insertGetId(['name'=>'Otra']);
        DB::table('branch_user')->insert([['branch_id'=>$branch,'user_id'=>$admin->id],['branch_id'=>$branch,'user_id'=>$cashier->id]]);
        $product=DB::table('products')->insertGetId(['sku'=>'001A','name'=>'Juguete','retail_cents'=>100,'wholesale_cents'=>80]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        return [$admin,$cashier,$branch,$other,$product,$register];
    }
    public function test_initial_count_entries_adjustments_and_history(): void {
        [$admin,$cashier,$branch,$other,$product]=$this->fixture(); $url="/api/branches/$branch/stocks/$product";
        $this->actingAs($admin)->getJson($url)->assertOk()->assertJsonPath('configured',false)->assertJsonPath('mode',null)->assertJsonPath('units',null);
        $this->putJson("$url/configure",['mode'=>'controlled','physical_units'=>5,'reason'=>'Conteo inicial'])->assertCreated()->assertJsonPath('units',5);
        $this->putJson("$url/configure",['mode'=>'controlled','physical_units'=>2,'reason'=>'Duplicado'])->assertUnprocessable();
        $this->postJson("$url/movements",['type'=>'entry','quantity'=>4,'reason'=>'Recepción'])->assertCreated()->assertJsonPath('units',9);
        $this->postJson("$url/movements",['type'=>'adjustment','quantity'=>-3,'reason'=>'Rotura'])->assertCreated()->assertJsonPath('units',6);
        $this->postJson("$url/movements",['type'=>'count','quantity'=>0,'reason'=>'Conteo físico'])->assertCreated()->assertJsonPath('units',0);
        $this->assertDatabaseHas('inventory_movements',['branch_id'=>$branch,'product_id'=>$product,'user_id'=>$admin->id,'type'=>'adjustment','reason'=>'Rotura','units_before'=>9,'units_after'=>6,'delta_units'=>-3]);
        $this->assertNotNull(DB::table('inventory_movements')->where('type','adjustment')->value('created_at'));
        $this->getJson("$url/movements?per_page=2")->assertOk()->assertJsonPath('total',4)->assertJsonPath('data.0.type','count')->assertJsonPath('data.0.quantity_units',0);
        $this->actingAs($cashier)->getJson($url)->assertOk()->assertJsonPath('units',0);
        $this->getJson("$url/movements")->assertOk()->assertJsonPath('total',4);
        $this->postJson("$url/movements",['type'=>'entry','quantity'=>1,'reason'=>'No permitido'])->assertForbidden();
        $this->getJson("/api/branches/$other/stocks/$product")->assertForbidden();
        $this->actingAs($admin)->getJson("/api/branches/$branch/inventory?mode=controlled&q=001A")->assertOk()->assertJsonPath('total',1)->assertJsonPath('data.0.units',0);
    }
    public function test_invalid_movements_do_not_change_stock_or_log(): void {
        [$admin,,$branch,,$product]=$this->fixture(); $url="/api/branches/$branch/stocks/$product";
        $this->actingAs($admin)->putJson("$url/configure",['mode'=>'controlled','physical_units'=>2,'reason'=>'Inicial'])->assertCreated();
        foreach ([['type'=>'entry','quantity'=>0,'reason'=>'Sin unidades'],['type'=>'entry','quantity'=>-1,'reason'=>'Inválido'],
            ['type'=>'adjustment','quantity'=>-3,'reason'=>'Excede'],['type'=>'adjustment','quantity'=>0,'reason'=>'Sin cambio'],
            ['type'=>'count','quantity'=>-1,'reason'=>'Inválido'],['type'=>'count','quantity'=>4294967296,'reason'=>'Excede'],
            ['type'=>'entry','quantity'=>1.5,'reason'=>'Decimal'],['type'=>'entry','quantity'=>'2','reason'=>'Texto'],
            ['type'=>'entry','quantity'=>1,'reason'=>' ']] as $invalid)
            $this->postJson("$url/movements",$invalid)->assertUnprocessable();
        $this->assertDatabaseHas('stocks',['branch_id'=>$branch,'product_id'=>$product,'units'=>2]);
        $this->assertDatabaseCount('inventory_movements',1);
    }
    public function test_modes_unlimited_sales_and_return_to_controlled_with_count(): void {
        app(\App\Services\RoleSections::class)->set('admin','pos',true);
        [$admin,,$branch,,$product,$register]=$this->fixture(); $url="/api/branches/$branch/stocks/$product";
        $this->actingAs($admin)->putJson("$url/configure",['mode'=>'unlimited','reason'=>'Sin control'])->assertCreated()->assertJsonPath('units',null)->assertJsonPath('label','Ilimitado');
        $this->postJson("$url/movements",['type'=>'entry','quantity'=>1,'reason'=>'No aplica'])->assertUnprocessable();
        $session=$this->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>0])->assertCreated()->json('session_id');
        $sale=$this->postJson('/api/sales',['session_id'=>$session,'payment_method'=>'cash','received_cents'=>200000,'items'=>[['sku'=>'001A','presentation'=>'unit','quantity'=>4]]])->assertCreated()->json('sale_id');
        $this->assertDatabaseHas('inventory_movements',['sale_id'=>$sale,'user_id'=>$admin->id,'type'=>'sale','quantity_units'=>4,'units_before'=>null,'units_after'=>null,'delta_units'=>null]);
        $this->putJson("$url/mode",['mode'=>'controlled'])->assertUnprocessable();
        $this->putJson("$url/mode",['mode'=>'controlled','physical_units'=>7,'reason'=>'Conteo en sucursal'])->assertNoContent();
        $this->assertDatabaseHas('stock_mode_changes',['product_id'=>$product,'user_id'=>$admin->id,'physical_units'=>7]);
        $this->getJson("$url/mode-changes")->assertOk()->assertJsonPath('total',1)->assertJsonPath('data.0.physical_units',7);
        $this->assertDatabaseHas('inventory_movements',['product_id'=>$product,'type'=>'mode_change','mode_before'=>'unlimited','mode_after'=>'controlled','units_before'=>null,'units_after'=>7,'quantity_units'=>7]);
        $this->postJson('/api/sales',['session_id'=>$session,'payment_method'=>'cash','received_cents'=>200000,'items'=>[['sku'=>'001A','presentation'=>'unit','quantity'=>3]]])->assertCreated();
        $this->assertDatabaseHas('inventory_movements',['product_id'=>$product,'type'=>'sale','units_before'=>7,'units_after'=>4,'delta_units'=>-3]);
        $this->assertDatabaseHas('sale_lines',['sale_id'=>$sale,'units'=>4]);
        $this->putJson("$url/mode",['mode'=>'unlimited','reason'=>'Modo libre'])->assertNoContent();
        $this->assertDatabaseHas('inventory_movements',['product_id'=>$product,'type'=>'mode_change','mode_before'=>'controlled','mode_after'=>'unlimited','units_before'=>4,'units_after'=>null]);
        $this->getJson($url)->assertJsonPath('units',null)->assertJsonPath('label','Ilimitado');
    }
    public function test_rollback_of_sale_does_not_leave_partial_movements(): void {
        app(\App\Services\RoleSections::class)->set('admin','pos',true);
        [$admin,,$branch,,$product,$register]=$this->fixture();
        $second=DB::table('products')->insertGetId(['sku'=>'002B','name'=>'Otro','retail_cents'=>100,'wholesale_cents'=>80]);
        DB::table('stocks')->insert([['branch_id'=>$branch,'product_id'=>$product,'units'=>2],['branch_id'=>$branch,'product_id'=>$second,'units'=>1]]);
        $session=$this->actingAs($admin)->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>0])->assertCreated()->json('session_id');
        $items=[['sku'=>'001A','presentation'=>'unit','quantity'=>1],['sku'=>'002B','presentation'=>'unit','quantity'=>2]];
        $this->postJson('/api/sales',['session_id'=>$session,'payment_method'=>'cash','received_cents'=>200000,'items'=>$items])->assertUnprocessable();
        $this->assertDatabaseHas('stocks',['branch_id'=>$branch,'product_id'=>$product,'units'=>2]);
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseCount('inventory_movements',0);
    }
    public function test_permissions_unconfigured_and_independent_branches(): void {
        [$admin,$cashier,$branch,$other,$product]=$this->fixture(); $url="/api/branches/$branch/stocks/$product";
        $this->getJson($url)->assertUnauthorized();
        $this->actingAs($cashier)->putJson("$url/configure",['mode'=>'controlled','physical_units'=>1,'reason'=>'Inicial'])->assertForbidden();
        $this->actingAs($admin)->putJson("/api/branches/$other/stocks/$product/configure",['mode'=>'unlimited','reason'=>'No autorizado'])->assertForbidden();
        $this->putJson("$url/configure",['mode'=>'controlled','reason'=>'Falta conteo'])->assertUnprocessable();
        $this->putJson("$url/configure",['mode'=>'unlimited','physical_units'=>0,'reason'=>'Inválido'])->assertUnprocessable();
        $this->postJson("$url/movements",['type'=>'entry','quantity'=>1,'reason'=>'Sin inventario'])->assertUnprocessable();
        $this->getJson("/api/branches/$branch/inventory?mode=unconfigured&q=0")->assertOk()->assertJsonPath('total',1)->assertJsonPath('data.0.units',null);
        DB::table('branch_user')->insert(['branch_id'=>$other,'user_id'=>$admin->id]);
        $this->putJson("/api/branches/$other/stocks/$product/configure",['mode'=>'controlled','physical_units'=>9,'reason'=>'Inicial'])->assertCreated();
        $this->getJson($url)->assertJsonPath('configured',false)->assertJsonPath('units',null);
        $this->getJson("/api/branches/$other/stocks/$product")->assertJsonPath('units',9);
    }
    public function test_sales_history_includes_sales_without_ledger_records(): void {
        [$admin,$cashier,$branch,$other,$product,$register]=$this->fixture();
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$cashier->id,'opening_cents'=>0,'opened_at'=>now(),'closed_at'=>now()]);
        $sale=DB::table('sales')->insertGetId(['register_session_id'=>$session,'total_cents'=>100,'payment_method'=>'cash','created_at'=>now(),'updated_at'=>now()]);
        DB::table('sale_lines')->insert(['sale_id'=>$sale,'product_id'=>$product,'sku'=>'SKU-ANTERIOR','name'=>'Nombre anterior','units'=>1,'unit_price_cents'=>100,'subtotal_cents'=>100]);
        $this->actingAs($cashier)->getJson("/api/branches/$branch/stocks/$product/sales")->assertOk()->assertJsonPath('total',1)
            ->assertJsonPath('data.0.sale_id',$sale)->assertJsonPath('data.0.user_id',$cashier->id)->assertJsonPath('data.0.sku','SKU-ANTERIOR');
        $this->getJson("/api/branches/$branch/stocks/$product/movements")->assertOk()->assertJsonPath('total',0);
        $this->getJson("/api/branches/$other/stocks/$product/sales")->assertForbidden();
    }
    public function test_failed_audit_insert_rolls_back_stock_and_sale(): void {
        app(\App\Services\RoleSections::class)->set('admin','pos',true);
        [$admin,,$branch,,$product,$register]=$this->fixture();
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'units'=>3]);
        $this->actingAs($admin);
        $session=$this->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>0])->assertCreated()->json('session_id');
        DB::unprepared("CREATE TRIGGER fail_inventory_audit BEFORE INSERT ON inventory_movements BEGIN SELECT RAISE(ABORT, 'audit failure'); END");
        $this->postJson('/api/sales',['session_id'=>$session,'payment_method'=>'cash','received_cents'=>200000,'items'=>[['sku'=>'001A','presentation'=>'unit','quantity'=>1]]])->assertStatus(500);
        $this->assertDatabaseHas('stocks',['branch_id'=>$branch,'product_id'=>$product,'units'=>3]);
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseCount('sale_lines',0); $this->assertDatabaseCount('inventory_movements',0);
    }
}
