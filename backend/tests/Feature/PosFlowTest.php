<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class PosFlowTest extends TestCase
{
    use RefreshDatabase;

    public function test_authenticated_cashier_flow_and_independent_registers(): void
    {
        $password = bin2hex(random_bytes(16));
        $cashier = User::factory()->create(['password' => Hash::make($password)]);
        $other = User::factory()->create();
        $branch = DB::table('branches')->insertGetId(['name' => 'Prueba']);
        DB::table('branch_user')->insert([['branch_id'=>$branch,'user_id'=>$cashier->id], ['branch_id'=>$branch,'user_id'=>$other->id]]);
        $register = DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja 1']);
        $register2 = DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja 2']);
        $product = DB::table('products')->insertGetId(['sku'=>'001A','factory_code'=>'REF-2','name'=>'Juguete','retail_cents'=>1000,'wholesale_cents'=>800,'sell_dozen'=>true,'sell_box'=>true,'units_per_box'=>6]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'units'=>10]);
        $item = fn ($quantity) => [['sku'=>'001A','presentation'=>'unit','quantity'=>$quantity]];

        $this->postJson('/api/login', ['email'=>$cashier->email,'password'=>$password])->assertOk()->assertJsonPath('user.id',$cashier->id);
        $this->getJson('/api/branches')->assertOk()->assertJsonCount(1)->assertJsonPath('0.id',$branch);
        $this->getJson("/api/registers?branch_id=$branch")->assertOk()->assertJsonCount(2)->assertJsonPath('0.is_open',false);
        $this->getJson("/api/products?branch_id=$branch&sku=001A")->assertOk()->assertJsonPath('sku','001A')->assertJsonPath('stock_units',10)->assertJsonPath('factory_code','REF-2');
        $this->getJson("/api/products?branch_id=$branch&sku=01A")->assertNotFound();
        $this->postJson('/api/sales',['session_id'=>999,'payment_method'=>'cash','received_cents'=>200000,'items'=>$item(1)])->assertUnprocessable();
        foreach ([[1,1000],[2,2000],[3,2400],[4,3200],[2,2000]] as [$quantity,$total]) {
            $this->postJson('/api/quotes',['branch_id'=>$branch,'items'=>$item($quantity)])->assertOk()->assertJsonPath('total_cents',$total);
        }
        $this->postJson('/api/quotes',['branch_id'=>$branch,'items'=>[['sku'=>'001A','presentation'=>'box','quantity'=>1]]])->assertJsonPath('lines.0.units',6)->assertJsonPath('total_cents',4800);
        $session=$this->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>500])->assertCreated()->json('session_id');
        $this->getJson("/api/registers?branch_id=$branch")->assertJsonPath('0.is_open',true)->assertJsonPath('0.my_session_id',$session);
        $this->postJson('/api/register-sessions',['register_id'=>$register2,'opening_cents'=>0])->assertUnprocessable();
        $this->actingAs($other)->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>0])->assertUnprocessable();
        $this->getJson("/api/registers?branch_id=$branch")->assertJsonPath('0.my_session_id',null);
        $session2=$this->postJson('/api/register-sessions',['register_id'=>$register2,'opening_cents'=>200])->assertCreated()->json('session_id');
        $this->postJson('/api/sales',['session_id'=>$session,'payment_method'=>'cash','received_cents'=>200000,'items'=>$item(1)])->assertUnprocessable();
        $this->actingAs($cashier);
        $this->postJson('/api/sales',['session_id'=>$session,'payment_method'=>'cash','received_cents'=>200000,'items'=>$item(11)])->assertUnprocessable();
        $sale=$this->postJson('/api/sales',['session_id'=>$session,'payment_method'=>'cash','received_cents'=>200000,'items'=>$item(3)])->assertCreated()->json('sale_id');
        $this->assertDatabaseHas('sale_lines',['sale_id'=>$sale,'sku'=>'001A','units'=>3,'unit_price_cents'=>800]);
        $this->assertDatabaseHas('stocks',['branch_id'=>$branch,'product_id'=>$product,'units'=>7]);
        $this->postJson("/api/register-sessions/$session/close",['counted_cents'=>2900])->assertOk()->assertJsonPath('cash_sales_cents',2400)->assertJsonPath('expected_cash_cents',2900);
        $this->postJson('/api/sales',['session_id'=>$session,'payment_method'=>'cash','received_cents'=>200000,'items'=>$item(1)])->assertUnprocessable();
        $this->actingAs($other)->postJson("/api/register-sessions/$session2/close",['counted_cents'=>200])->assertOk()->assertJsonPath('cash_sales_cents',0)->assertJsonPath('expected_cash_cents',200);
        $this->assertDatabaseHas('sales',['id'=>$sale,'register_session_id'=>$session,'payment_method'=>'cash','total_cents'=>2400]);
    }

    public function test_exact_sku_and_prices_do_not_mix_products(): void
    {
        // Los espacios laterales se recortan; los ceros a la izquierda distinguen SKU.
        $user=User::factory()->create();
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$user->id]);
        foreach (['001','1'] as $sku) {
            DB::table('products')->insert(['sku'=>$sku,'name'=>'Prueba '.$sku,'retail_cents'=>100,'wholesale_cents'=>80]);
        }
        $this->actingAs($user)->getJson('/api/products?branch_id='.$branch.'&sku='.urlencode(' 001 '))->assertOk()->assertJsonPath('sku','001');
        $this->getJson('/api/products?branch_id='.$branch.'&sku=1')->assertOk()->assertJsonPath('sku','1');
        $this->getJson('/api/products?branch_id='.$branch.'&sku=01')->assertNotFound()->assertJsonPath('message','SKU no disponible: «01».');
        $items=[['sku'=>'001','presentation'=>'unit','quantity'=>2],['sku'=>' 1 ','presentation'=>'unit','quantity'=>1]];
        $this->postJson('/api/quotes',['branch_id'=>$branch,'items'=>$items])->assertOk()->assertJsonPath('total_cents',300)->assertJsonCount(2,'lines');
    }

    public function test_sale_rolls_back_all_stock_when_a_line_is_insufficient(): void
    {
        $user=User::factory()->create();
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$user->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        foreach (['A','B'] as $sku) {
            $id=DB::table('products')->insertGetId(['sku'=>$sku,'name'=>$sku,'retail_cents'=>100,'wholesale_cents'=>80]);
            DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$id,'units'=>1]);
        }
        $session=$this->actingAs($user)->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>0])->assertCreated()->json('session_id');
        $items=[['sku'=>'A','presentation'=>'unit','quantity'=>1],['sku'=>'B','presentation'=>'unit','quantity'=>2]];
        $this->postJson('/api/sales',['session_id'=>$session,'payment_method'=>'cash','received_cents'=>200000,'items'=>$items])->assertUnprocessable();
        $this->assertSame(2,(int) DB::table('stocks')->where('branch_id',$branch)->sum('units'));
        $this->assertDatabaseCount('sales',0);
        $this->assertDatabaseCount('sale_lines',0);
    }

    public function test_unlimited_stock_is_scoped_to_branch_and_records_units(): void
    {
        app(\App\Services\RoleSections::class)->set('admin','pos',true);
        $user=User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        $otherBranch=DB::table('branches')->insertGetId(['name'=>'Otra']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$user->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $product=DB::table('products')->insertGetId(['sku'=>'000X','name'=>'Prueba','retail_cents'=>100,'wholesale_cents'=>80]);
        DB::table('stocks')->insert([['branch_id'=>$branch,'product_id'=>$product,'units'=>0,'mode'=>'unlimited'],['branch_id'=>$otherBranch,'product_id'=>$product,'units'=>2,'mode'=>'controlled']]);
        $this->actingAs($user)->getJson("/api/products?branch_id=$branch&sku=000X")->assertOk()->assertJsonPath('stock_mode','unlimited')->assertJsonPath('stock_units',null)->assertJsonPath('stock_label','Ilimitado');
        $this->getJson("/api/registers?branch_id=$otherBranch")->assertForbidden();
        $session=$this->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>0])->assertCreated()->json('session_id');
        $sale=$this->postJson('/api/sales',['session_id'=>$session,'payment_method'=>'cash','received_cents'=>200000,'items'=>[['sku'=>'000X','presentation'=>'unit','quantity'=>9]]])->assertCreated()->json('sale_id');
        $this->assertDatabaseHas('sale_lines',['sale_id'=>$sale,'product_id'=>$product,'units'=>9]);
        $this->assertDatabaseHas('stocks',['branch_id'=>$otherBranch,'product_id'=>$product,'units'=>2,'mode'=>'controlled']);
        $this->putJson("/api/branches/$branch/stocks/$product/mode",['mode'=>'controlled'])->assertUnprocessable();
        $this->putJson("/api/branches/$branch/stocks/$product/mode",['mode'=>'controlled','physical_units'=>4])->assertNoContent();
        $this->assertDatabaseHas('stock_mode_changes',['branch_id'=>$branch,'product_id'=>$product,'user_id'=>$user->id,'physical_units'=>4]);
    }
}
