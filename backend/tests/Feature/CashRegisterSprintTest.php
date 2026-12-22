<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class CashRegisterSprintTest extends TestCase {
    use RefreshDatabase;
    private function setupPos(): array {
        $cashier=User::factory()->create(['role'=>'cashier']); $other=User::factory()->create(['role'=>'cashier']);
        $admin=User::factory()->create(['role'=>'admin']); $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        foreach ([$cashier,$other,$admin] as $u) DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$u->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja 1']);
        $product=DB::table('products')->insertGetId(['sku'=>'001A','name'=>'Prueba','retail_cents'=>1000,'wholesale_cents'=>800]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'units'=>10,'mode'=>'controlled']);
        return [$cashier,$other,$admin,$branch,$register,$product];
    }
    private function key(): array { return ['Idempotency-Key'=>(string)Str::uuid()]; }
    public function test_cash_flow_change_receipts_cash_movements_and_close_are_idempotent(): void {
        [$user,$other,$admin,$branch,$register,$product]=$this->setupPos(); $this->actingAs($user);
        $this->json('POST','/api/register-sessions',['register_id'=>$register,'opening_cents'=>1000])->assertUnprocessable();
        $key=$this->key(); $opening=['register_id'=>$register,'opening_cents'=>1000];
        $opened=$this->json('POST','/api/register-sessions',$opening,$key)->assertCreated()->assertHeader('Idempotent-Replay','false');
        $session=$opened->json('session_id');
        $this->json('POST','/api/register-sessions',$opening,$key)->assertCreated()->assertHeader('Idempotent-Replay','true')->assertJsonPath('session_id',$session);
        $this->json('POST',"/api/register-sessions/$session/movements",['type'=>'in','amount_cents'=>1,'reason'=>'Conflicto'],$key)->assertStatus(409);
        $this->json('POST','/api/register-sessions',['register_id'=>$register,'opening_cents'=>1],$key)->assertStatus(409);
        $this->getJson("/api/register-sessions/current?branch_id=$branch")->assertOk()->assertJsonPath('id',$session)->assertJsonPath('expected_cash_cents',1000);
        $items=[['sku'=>'001A','presentation'=>'unit','quantity'=>3]];
        $saleBody=['session_id'=>$session,'payment_method'=>'cash','received_cents'=>3000,'items'=>$items];
        $missing=$saleBody; unset($missing['received_cents']);
        $this->json('POST','/api/sales',$missing,$this->key())->assertUnprocessable();
        $this->json('POST','/api/sales',$saleBody)->assertUnprocessable();
        $this->postJson('/api/sales',array_replace($saleBody,['received_cents'=>2399]))->assertUnprocessable();
        $this->postJson('/api/sales',array_replace($saleBody,['received_cents'=>2400.5]))->assertUnprocessable();
        $this->assertDatabaseHas('stocks',['branch_id'=>$branch,'product_id'=>$product,'units'=>10]);
        $saleKey=$this->key();
        $sale=$this->json('POST','/api/sales',$saleBody,$saleKey)->assertCreated()->assertJsonPath('total_cents',2400)->assertJsonPath('change_cents',600)->json('sale_id');
        $this->json('POST','/api/sales',$saleBody,$saleKey)->assertCreated()->assertHeader('Idempotent-Replay','true')->assertJsonPath('sale_id',$sale);
        $this->json('POST','/api/sales',array_replace($saleBody,['received_cents'=>3100]),$saleKey)->assertStatus(409);
        $this->assertDatabaseHas('stocks',['branch_id'=>$branch,'product_id'=>$product,'units'=>7]);
        $this->assertDatabaseCount('sales',1); $this->assertDatabaseCount('inventory_movements',1);
        $in=['type'=>'in','amount_cents'=>500,'reason'=>'Fondo adicional']; $inKey=$this->key();
        $this->json('POST',"/api/register-sessions/$session/movements",$in,$inKey)->assertCreated();
        $this->json('POST',"/api/register-sessions/$session/movements",$in,$inKey)->assertCreated()->assertHeader('Idempotent-Replay','true');
        $this->postJson("/api/register-sessions/$session/movements",['type'=>'out','amount_cents'=>3901,'reason'=>'Excede'])->assertUnprocessable();
        $this->postJson("/api/register-sessions/$session/movements",['type'=>'out','amount_cents'=>200,'reason'=>'Retiro'])->assertCreated();
        $this->assertDatabaseCount('cash_movements',2);
        $this->getJson("/api/register-sessions/$session")->assertOk()->assertJsonPath('cash_sales_cents',2400)->assertJsonPath('cash_in_cents',500)
            ->assertJsonPath('cash_out_cents',200)->assertJsonPath('expected_cash_cents',3700)->assertJsonPath('closed_at',null);
        $this->getJson("/api/register-sessions/$session/movements")->assertOk()->assertJsonPath('total',2);
        $this->getJson("/api/register-sessions/$session/sales")->assertOk()->assertJsonPath('total',1);
        $this->getJson("/api/sales/$sale")->assertOk()->assertJsonPath('received_cents',3000)->assertJsonPath('lines.0.sku','001A');
        $this->actingAs($other)->getJson("/api/register-sessions/$session")->assertForbidden();
        $this->postJson("/api/register-sessions/$session/movements",['type'=>'in','amount_cents'=>1,'reason'=>'Ajeno'])->assertUnprocessable();
        $this->actingAs($admin)->getJson("/api/register-sessions/$session")->assertOk();
        $this->getJson("/api/branches/$branch/register-sessions?status=open")->assertOk()->assertJsonPath('total',1)->assertJsonPath('data.0.qr_count',0);
        $this->actingAs($user); $closeKey=$this->key(); $close=['counted_cents'=>3600,'difference_note'=>'Faltó Bs 1 al contar'];
        $this->json('POST',"/api/register-sessions/$session/close",$close,$closeKey)->assertOk()->assertJsonPath('expected_cash_cents',3700)->assertJsonPath('difference_cents',-100);
        $this->json('POST',"/api/register-sessions/$session/close",$close,$closeKey)->assertOk()->assertHeader('Idempotent-Replay','true');
        $this->json('POST','/api/sales',$saleBody,$saleKey)->assertCreated()->assertHeader('Idempotent-Replay','true');
        $this->postJson('/api/sales',$saleBody)->assertUnprocessable();
        $this->postJson("/api/register-sessions/$session/movements",$in)->assertUnprocessable();
        $this->getJson("/api/register-sessions/$session")->assertOk()->assertJsonPath('expected_cash_cents',3700)->assertJsonPath('counted_cents',3600)->assertJsonPath('difference_cents',-100);
        $this->getJson("/api/register-sessions/current?branch_id=$branch")->assertOk()->assertContent('null');
        DB::table('branch_user')->where('branch_id',$branch)->where('user_id',$user->id)->delete();
        $this->json('POST','/api/sales',$saleBody,$saleKey)->assertForbidden();
    }
    public function test_invalid_retries_do_not_reserve_the_key_and_legacy_fields_remain_unknown(): void {
        [$user,,$admin,$branch,$register,$product]=$this->setupPos(); $this->actingAs($user);
        $session=$this->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>0])->assertCreated()->json('session_id');
        $body=['session_id'=>$session,'payment_method'=>'cash','received_cents'=>1000,'items'=>[['sku'=>'001A','presentation'=>'unit','quantity'=>1]]];
        $key=$this->key();
        DB::table('stocks')->where('branch_id',$branch)->where('product_id',$product)->update(['units'=>0]);
        $this->json('POST','/api/sales',$body,$key)->assertUnprocessable();
        DB::table('stocks')->where('branch_id',$branch)->where('product_id',$product)->update(['units'=>1]);
        $this->json('POST','/api/sales',$body,$key)->assertCreated();
        $this->assertDatabaseCount('sales',1);
        $this->postJson("/api/register-sessions/$session/close",['counted_cents'=>1000])->assertOk();
        $legacy=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$user->id,'opening_cents'=>0,'opened_at'=>now(),'closed_at'=>now(),'counted_cents'=>0]);
        $oldSale=DB::table('sales')->insertGetId(['register_session_id'=>$legacy,'total_cents'=>100,'payment_method'=>'cash','created_at'=>now(),'updated_at'=>now()]);
        $this->getJson("/api/register-sessions/$legacy")->assertOk()->assertJsonPath('expected_cash_cents',null)->assertJsonPath('difference_cents',null);
        $this->getJson("/api/sales/$oldSale")->assertOk()->assertJsonPath('received_cents',null)->assertJsonPath('change_cents',null);
    }
    public function test_failure_to_record_idempotency_rolls_back_sale_and_stock(): void {
        [$user,,$admin,$branch,$register,$product]=$this->setupPos(); $this->actingAs($user);
        $session=$this->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>0])->assertCreated()->json('session_id');
        DB::unprepared("CREATE TRIGGER fail_pos_request BEFORE INSERT ON pos_requests BEGIN SELECT RAISE(ABORT, 'request failure'); END");
        $this->postJson('/api/sales',['session_id'=>$session,'payment_method'=>'cash','received_cents'=>1000,'items'=>[['sku'=>'001A','presentation'=>'unit','quantity'=>1]]])->assertStatus(500);
        $this->assertDatabaseHas('stocks',['branch_id'=>$branch,'product_id'=>$product,'units'=>10]);
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseCount('inventory_movements',0);
    }
    public function test_multiple_cashiers_only_see_their_own_sessions_unless_admin_is_assigned(): void {
        [$user,$other,$admin,$branch,$register]=$this->setupPos();
        $second=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja 2']);
        $one=$this->actingAs($user)->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>100])->assertCreated()->json('session_id');
        $two=$this->actingAs($other)->postJson('/api/register-sessions',['register_id'=>$second,'opening_cents'=>200])->assertCreated()->json('session_id');
        $this->getJson("/api/branches/$branch/register-sessions")->assertOk()->assertJsonPath('total',1)->assertJsonPath('data.0.id',$two);
        $this->getJson("/api/register-sessions/$one/sales")->assertForbidden();
        $this->actingAs($admin)->getJson("/api/branches/$branch/register-sessions?status=open")->assertOk()->assertJsonPath('total',2);
        $this->getJson("/api/register-sessions/$one")->assertOk()->assertJsonPath('user_id',$user->id);
        DB::table('branch_user')->where('branch_id',$branch)->where('user_id',$admin->id)->delete();
        $this->getJson("/api/register-sessions/$one")->assertForbidden();
    }
    public function test_sale_recalculates_price_after_a_quote_and_rejects_insufficient_cash(): void {
        [$user,,$admin,$branch,$register,$product]=$this->setupPos();
        $session=$this->actingAs($user)->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>0])->assertCreated()->json('session_id');
        $items=[['sku'=>'001A','presentation'=>'unit','quantity'=>3]];
        $this->postJson('/api/quotes',['branch_id'=>$branch,'items'=>$items])->assertJsonPath('total_cents',2400);
        DB::table('products')->where('id',$product)->update(['wholesale_cents'=>900]);
        $body=['session_id'=>$session,'payment_method'=>'cash','received_cents'=>2400,'items'=>$items];
        $this->postJson('/api/sales',$body)->assertUnprocessable();
        $this->assertDatabaseHas('stocks',['branch_id'=>$branch,'product_id'=>$product,'units'=>10]);
        $this->assertDatabaseCount('sales',0);
        $sale=$this->postJson('/api/sales',array_replace($body,['received_cents'=>3000]))->assertCreated()->assertJsonPath('total_cents',2700)->assertJsonPath('change_cents',300)->json('sale_id');
        $this->assertDatabaseHas('sale_lines',['sale_id'=>$sale,'unit_price_cents'=>900,'units'=>3]);
    }
    public function test_quote_rejects_totals_above_the_supported_cash_range(): void {
        [$user,,$admin,$branch,$register,$product]=$this->setupPos();
        DB::table('products')->where('id',$product)->update(['retail_cents'=>100000000000,'wholesale_cents'=>100000000000]);
        $this->actingAs($user)->postJson('/api/quotes',['branch_id'=>$branch,'items'=>[['sku'=>'001A','presentation'=>'unit','quantity'=>1000]]])->assertOk()->assertJsonPath('total_cents',100000000000000);
        $this->postJson('/api/quotes',['branch_id'=>$branch,'items'=>[['sku'=>'001A','presentation'=>'unit','quantity'=>1001]]])->assertUnprocessable();
    }
}
