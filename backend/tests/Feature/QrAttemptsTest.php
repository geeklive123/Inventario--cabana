<?php
namespace Tests\Feature;

use App\Contracts\QrBankAdapter;
use App\Models\QrAttemptEvent;
use App\Models\QrPaymentAttempt;
use App\Models\User;
use App\Services\QrAttemptService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Tests\Fakes\FakeQrBankAdapter;
use Tests\TestCase;

class QrAttemptsTest extends TestCase {
    use RefreshDatabase;

    private function fixture(): array {
        $cashier=User::factory()->create(['role'=>'cashier']); $other=User::factory()->create(['role'=>'cashier']);
        $admin=User::factory()->create(['role'=>'admin']); $outside=User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Demo']);
        foreach ([$cashier,$other,$admin] as $user) DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$user->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$cashier->id,'opening_cents'=>1000,'opened_at'=>now()]);
        $product=DB::table('products')->insertGetId(['sku'=>'000A','name'=>'Ficticio','retail_cents'=>1000,'wholesale_cents'=>800]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>'controlled','units'=>5]);
        return compact('cashier','other','admin','outside','branch','register','session','product');
    }
    private function body(int $session,int $quantity=3): array {
        return ['session_id'=>$session,'items'=>[['sku'=>'000A','presentation'=>'unit','quantity'=>$quantity]]];
    }
    private function headers(): array { return ['Idempotency-Key'=>(string)Str::uuid()]; }

    public function test_attempt_is_persisted_without_sale_stock_or_income_and_can_be_recovered(): void {
        $f=$this->fixture(); $key=$this->headers(); $body=$this->body($f['session']);
        $this->actingAs($f['cashier']);
        $id=$this->json('POST','/api/qr-attempts',$body,$key)->assertCreated()->assertJsonPath('status','prepared')->assertJsonPath('total_cents',2400)->json('id');
        $this->json('POST','/api/qr-attempts',$body,$key)->assertCreated()->assertHeader('Idempotent-Replay','true')->assertJsonPath('id',$id);
        $this->json('POST','/api/qr-attempts',$this->body($f['session'],2),$key)->assertStatus(409);
        $this->json('POST','/api/qr-attempts',$body,$this->headers())->assertStatus(409);
        $this->assertDatabaseCount('qr_payment_attempts',1); $this->assertDatabaseCount('qr_attempt_events',1);
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseCount('inventory_movements',0);
        $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>5]);
        $this->getJson('/api/register-sessions/'.$f['session'])->assertOk()->assertJsonPath('qr_sales_cents',0)->assertJsonPath('expected_cash_cents',1000);
        auth()->logout();
        $this->actingAs($f['cashier'])->getJson('/api/register-sessions/'.$f['session'].'/qr-attempts')->assertOk()->assertJsonPath('data.0.public_id',$id);
        $this->getJson('/api/qr-attempts/'.$id)->assertOk()->assertJsonPath('cart_snapshot.lines.0.sku','000A')->assertJsonPath('cart_snapshot.lines.0.units',3)->assertJsonPath('cart_snapshot.lines.0.unit_price_cents',800);
        $this->getJson('/api/qr-attempts/'.$id.'/events')->assertOk()->assertJsonPath('data.0.event','created');
        $this->json('POST','/api/register-sessions/'.$f['session'].'/close',['counted_cents'=>1000],$this->headers())->assertStatus(409);
        $cancel=$this->headers();
        $this->json('POST','/api/qr-attempts/'.$id.'/cancel',[],$cancel)->assertOk()->assertJsonPath('status','cancelled');
        $this->json('POST','/api/qr-attempts/'.$id.'/cancel',[],$cancel)->assertOk()->assertHeader('Idempotent-Replay','true');
        $this->json('POST','/api/register-sessions/'.$f['session'].'/close',['counted_cents'=>1000],$this->headers())->assertOk();
    }

    public function test_permissions_and_cross_branch_assignment_are_enforced(): void {
        $f=$this->fixture(); $body=$this->body($f['session']);
        $this->actingAs($f['other'])->json('POST','/api/qr-attempts',$body,$this->headers())->assertForbidden();
        $id=$this->actingAs($f['cashier'])->json('POST','/api/qr-attempts',$body,$this->headers())->assertCreated()->json('id');
        $this->actingAs($f['other'])->getJson('/api/qr-attempts/'.$id)->assertForbidden();
        $this->actingAs($f['outside'])->getJson('/api/qr-attempts/'.$id)->assertForbidden();
        $this->actingAs($f['admin'])->getJson('/api/qr-attempts/'.$id)->assertOk();
        DB::table('branch_user')->where('branch_id',$f['branch'])->where('user_id',$f['cashier']->id)->delete();
        $this->actingAs($f['cashier'])->getJson('/api/qr-attempts/'.$id)->assertForbidden();
    }

    public function test_state_machine_audits_and_does_not_confirm_or_cancel_an_uncertain_payment(): void {
        $f=$this->fixture(); $id=$this->actingAs($f['cashier'])->json('POST','/api/qr-attempts',$this->body($f['session']),$this->headers())->assertCreated()->json('id');
        $service=app(QrAttemptService::class);
        $service->transition($f['cashier']->id,$id,'generating');
        $service->transition($f['cashier']->id,$id,'unknown');
        try { $service->transition($f['cashier']->id,$id,'cancelled','Sin evidencia'); $this->fail('La cancelación incierta debe rechazarse.'); }
        catch (ValidationException) { $this->assertTrue(true); }
        $service->transition($f['cashier']->id,$id,'review','Consultar banco');
        try { $service->transition($f['cashier']->id,$id,'completed'); $this->fail('No hay venta ni pago confirmado.'); }
        catch (ValidationException) { $this->assertTrue(true); }
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseCount('qr_attempt_events',4);
        $this->assertSame('review',QrPaymentAttempt::where('public_id',$id)->value('status'));
        $event=QrAttemptEvent::first();
        try { $event->delete(); $this->fail('Los eventos no se eliminan mediante el modelo.'); }
        catch (\LogicException) { $this->assertTrue(true); }
    }

    public function test_fake_adapter_exists_only_in_tests_and_is_not_registered(): void {
        $this->assertFalse(app()->bound(QrBankAdapter::class));
        $fake=new FakeQrBankAdapter();
        $this->assertInstanceOf(QrBankAdapter::class,$fake);
        $this->assertSame('pending',$fake->generate(new QrPaymentAttempt())['status']);
        $this->assertSame('pending',$fake->check(new QrPaymentAttempt())['status']);
    }

    public function test_unique_sale_link_and_unlimited_stock_snapshot(): void {
        $f=$this->fixture();
        DB::table('stocks')->where('product_id',$f['product'])->update(['mode'=>'unlimited','units'=>0]);
        $id=$this->actingAs($f['cashier'])->json('POST','/api/qr-attempts',$this->body($f['session'],9),$this->headers())->assertCreated()->json('id');
        $this->getJson('/api/qr-attempts/'.$id)->assertOk()->assertJsonPath('cart_snapshot.lines.0.stock_mode','unlimited')->assertJsonPath('cart_snapshot.lines.0.stock_units',null);
        $attempt=QrPaymentAttempt::where('public_id',$id)->firstOrFail();
        $sale=['register_session_id'=>$f['session'],'total_cents'=>7200,'payment_method'=>'qr','qr_payment_attempt_id'=>$attempt->id,'created_at'=>now(),'updated_at'=>now()];
        DB::table('sales')->insert($sale);
        try { DB::table('sales')->insert($sale); $this->fail('La base debe rechazar dos ventas para el mismo intento.'); }
        catch (\Illuminate\Database\QueryException) { $this->assertDatabaseCount('sales',1); }
        $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>0]);
    }

    public function test_existing_cash_sale_works_with_a_pending_qr_and_stock_is_not_reserved(): void {
        $f=$this->fixture(); $this->actingAs($f['cashier']);
        $this->json('POST','/api/qr-attempts',$this->body($f['session']),$this->headers())->assertCreated();
        $this->json('POST','/api/sales',['session_id'=>$f['session'],'payment_method'=>'cash','received_cents'=>3000,'items'=>$this->body($f['session'])['items']],$this->headers())->assertCreated()->assertJsonPath('total_cents',2400);
        $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>2]);
        $this->assertDatabaseHas('sales',['payment_method'=>'cash','qr_payment_attempt_id'=>null]);
    }
}
