<?php
namespace Tests\Feature;

use App\Models\User;
use App\Services\PosService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

class InventoryAccessTest extends TestCase {
    use RefreshDatabase;
    public function test_modes_sales_and_audited_transition(): void {
        $user=User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$user->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $product=DB::table('products')->insertGetId(['sku'=>'000A','name'=>'Prueba','retail_cents'=>100,'wholesale_cents'=>80]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'units'=>2,'mode'=>'controlled']);
        $pos=app(PosService::class); $session=$pos->open($user->id,$register,0);
        $items=[['sku'=>'000A','quantity'=>3,'presentation'=>'unit']];
        try { $pos->sell($user->id,$session,$items,10000); $this->fail('Stock insuficiente'); } catch (ValidationException $e) { $this->assertDatabaseCount('sales',0); }
        $pos->changeStockMode($user->id,$branch,$product,'unlimited',null);
        $line=$pos->quote($branch,$items)['lines'][0];
        $this->assertNull($line['stock_units']); $this->assertSame('Ilimitado',$line['stock_label']);
        $sale=$pos->sell($user->id,$session,$items,10000);
        $this->assertDatabaseHas('sale_lines',['sale_id'=>$sale,'units'=>3]);
        try { $pos->changeStockMode($user->id,$branch,$product,'controlled',null); $this->fail('Falta conteo'); } catch (ValidationException $e) { $this->assertDatabaseHas('stocks',['product_id'=>$product,'mode'=>'unlimited']); }
        $pos->changeStockMode($user->id,$branch,$product,'controlled',5);
        $this->assertDatabaseHas('stock_mode_changes',['product_id'=>$product,'user_id'=>$user->id,'new_mode'=>'controlled','physical_units'=>5]);
        $this->assertNotNull(DB::table('stock_mode_changes')->where('new_mode','controlled')->value('created_at'));
        $pos->sell($user->id,$session,$items,10000);
        $this->assertDatabaseHas('stocks',['product_id'=>$product,'mode'=>'controlled','units'=>2]);
        $pos->close($user->id,$session,480);
        try { $pos->sell($user->id,$session,$items,10000); $this->fail('Caja cerrada'); } catch (ValidationException $e) { $this->assertDatabaseCount('sales',2); }
    }
    public function test_http_requires_auth_branch_and_admin(): void {
        $this->getJson('/api/products?branch_id=1&sku=000A')->assertUnauthorized();
        $user=User::factory()->create();
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        $this->actingAs($user)->postJson('/api/quotes',['branch_id'=>$branch,'items'=>[['sku'=>'000A','quantity'=>1,'presentation'=>'unit']]])->assertForbidden();
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$user->id]);
        $product=DB::table('products')->insertGetId(['sku'=>'000A','name'=>'Prueba','retail_cents'=>100,'wholesale_cents'=>80]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'units'=>1]);
        $this->putJson("/api/branches/$branch/stocks/$product/mode",['mode'=>'unlimited'])->assertForbidden();
        $this->postJson('/api/sales',['session_id'=>999,'payment_method'=>'cash','received_cents'=>10000000,'items'=>[['sku'=>'000A','quantity'=>1,'presentation'=>'unit']]])->assertUnprocessable();
        $this->assertDatabaseCount('sales',0);
    }
}
