<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Productos e Inventario son una sola vista: el listado trae el stock de la sucursal activa. */
class ProductsWithStockTest extends TestCase {
    use RefreshDatabase;

    private function product(string $sku): int {
        return DB::table('products')->insertGetId(['sku'=>$sku,'name'=>'Producto '.$sku,'retail_cents'=>1000,'wholesale_cents'=>800,'sell_unit'=>true]);
    }

    public function test_list_includes_branch_stock_and_filters(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $central=DB::table('branches')->insertGetId(['name'=>'Central']);
        $other=DB::table('branches')->insertGetId(['name'=>'Otra']);
        DB::table('branch_user')->insert(['user_id'=>$admin->id,'branch_id'=>$central]);
        $con=$this->product('A-CON'); $sin=$this->product('B-SIN'); $ilim=$this->product('C-ILIM'); $agot=$this->product('D-AGOT');
        DB::table('stocks')->insert([
            ['branch_id'=>$central,'product_id'=>$con,'mode'=>'controlled','units'=>7],
            ['branch_id'=>$central,'product_id'=>$ilim,'mode'=>'unlimited','units'=>0],
            ['branch_id'=>$central,'product_id'=>$agot,'mode'=>'controlled','units'=>0],
            ['branch_id'=>$other,'product_id'=>$sin,'mode'=>'controlled','units'=>50],
        ]);

        $rows=collect($this->actingAs($admin)->getJson("/api/admin/products?branch_id=$central&per_page=100")->assertOk()->json('data'))->keyBy('sku');
        $this->assertSame(['branch_id'=>$central,'configured'=>true,'mode'=>'controlled','units'=>7,'label'=>'7'],$rows['A-CON']['stock']);
        $this->assertFalse($rows['B-SIN']['stock']['configured']);
        $this->assertNull($rows['C-ILIM']['stock']['units']);
        $this->assertSame('Ilimitado',$rows['C-ILIM']['stock']['label']);

        $only=fn(string $f)=>collect($this->actingAs($admin)->getJson("/api/admin/products?branch_id=$central&stock=$f")->assertOk()->json('data'))->pluck('sku')->all();
        $this->assertSame(['D-AGOT'],$only('out'));
        $this->assertSame(['B-SIN'],$only('unconfigured'));
        $this->assertSame(['C-ILIM'],$only('unlimited'));

        // Sin sucursal el listado sigue igual, sin stock.
        $this->assertArrayNotHasKey('stock',$this->actingAs($admin)->getJson('/api/admin/products')->assertOk()->json('data.0'));
    }

    public function test_cannot_read_stock_of_unassigned_branch(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $other=DB::table('branches')->insertGetId(['name'=>'Otra']);
        $this->actingAs($admin)->getJson("/api/admin/products?branch_id=$other")->assertForbidden();
        $this->actingAs($admin)->getJson('/api/admin/products?branch_id=1&stock=raro')->assertUnprocessable();
    }

    public function test_product_stock_in_each_assigned_branch(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $central=DB::table('branches')->insertGetId(['name'=>'Central']);
        $quilla=DB::table('branches')->insertGetId(['name'=>'Quillacollo']);
        $ajena=DB::table('branches')->insertGetId(['name'=>'Ajena']);
        DB::table('branch_user')->insert([['user_id'=>$admin->id,'branch_id'=>$central],['user_id'=>$admin->id,'branch_id'=>$quilla]]);
        $p=$this->product('MULTI');
        DB::table('stocks')->insert([
            ['branch_id'=>$central,'product_id'=>$p,'mode'=>'controlled','units'=>26],
            ['branch_id'=>$ajena,'product_id'=>$p,'mode'=>'controlled','units'=>99],
        ]);
        $rows=$this->actingAs($admin)->getJson("/api/admin/products/$p/stocks")->assertOk()->json();
        $this->assertSame(['Central','Quillacollo'],array_column($rows,'branch_name'));
        $this->assertSame(26,$rows[0]['units']);
        $this->assertFalse($rows[1]['configured']);
        $this->actingAs($admin)->getJson('/api/admin/products/999999/stocks')->assertNotFound();
        $cashier=User::factory()->create(['role'=>'cashier']);
        $this->actingAs($cashier)->getJson("/api/admin/products/$p/stocks")->assertForbidden();
    }
}
