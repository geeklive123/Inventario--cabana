<?php
namespace Tests\Feature;

use App\Services\OnlinePrintQueue;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class OnlinePrintQueueTest extends TestCase {
    protected function setUp(): void { parent::setUp(); $this->artisan('migrate')->assertSuccessful(); }
    public function test_original_is_unique_and_claim_is_isolated_by_register(): void {
        $b=DB::table('branches')->insertGetId(['name'=>'Ficticia']);
        $r1=DB::table('registers')->insertGetId(['name'=>'Caja 1','branch_id'=>$b]);
        $r2=DB::table('registers')->insertGetId(['name'=>'Caja 2','branch_id'=>$b]);
        $u=DB::table('users')->insertGetId(['name'=>'Cajera','email'=>'caja@example.test','password'=>'x','role'=>'cashier','active'=>1]);
        $s=DB::table('register_sessions')->insertGetId(['register_id'=>$r1,'user_id'=>$u,'opening_cents'=>0,'opened_at'=>now()]);
        $sale=DB::table('sales')->insertGetId(['register_session_id'=>$s,'payment_method'=>'cash','total_cents'=>100,'received_cents'=>100,'change_cents'=>0,'created_at'=>now(),'updated_at'=>now()]);
        $d1=DB::table('print_devices')->insertGetId(['register_id'=>$r1,'name'=>'PC 1','token_hash'=>hash('sha256','one'),'created_at'=>now(),'updated_at'=>now()]);
        $d2=DB::table('print_devices')->insertGetId(['register_id'=>$r2,'name'=>'PC 2','token_hash'=>hash('sha256','two'),'created_at'=>now(),'updated_at'=>now()]);
        $q=new OnlinePrintQueue();
        DB::transaction(function () use ($q,$sale) { $this->assertSame($q->enqueueSale($sale),$q->enqueueSale($sale)); });
        $this->assertDatabaseCount('online_print_jobs',1);
        $this->assertNull($q->claim($d2));
        $claim=$q->claim($d1); $this->assertNotNull($claim);
        $this->assertNull($q->claim($d1));
        try { $q->transition($d2,$claim['id'],$claim['claim'],'dispatching'); $this->fail('Otra caja no debe autorizarse.'); }
        catch (\RuntimeException) { $this->assertTrue(true); }
        $q->transition($d1,$claim['id'],$claim['claim'],'dispatching');
        $q->transition($d1,$claim['id'],$claim['claim'],'uncertain');
        $q->transition($d1,$claim['id'],$claim['claim'],'uncertain');
        $this->assertNull($q->claim($d1));
        $this->assertDatabaseHas('online_print_jobs',['id'=>$claim['id'],'status'=>'uncertain']);
        $this->assertDatabaseHas('sales',['id'=>$sale]);
    }
    public function test_revoked_device_cannot_claim(): void {
        $branch=DB::table('branches')->insertGetId(['name'=>'Ficticia']);
        $register=DB::table('registers')->insertGetId(['name'=>'Caja','branch_id'=>$branch]);
        $device=DB::table('print_devices')->insertGetId(['register_id'=>$register,'name'=>'PC','token_hash'=>hash('sha256','revoked'),'revoked_at'=>now(),'created_at'=>now(),'updated_at'=>now()]);
        $this->expectException(\RuntimeException::class);
        (new OnlinePrintQueue())->claim($device);
    }
    public function test_cash_sale_enqueues_once_in_same_transaction(): void {
        config(['cabana_print.online_enabled'=>true]);
        $cashier=\App\Models\User::factory()->create(['role'=>'cashier']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Ficticia']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$cashier->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$cashier->id,'opening_cents'=>0,'opened_at'=>now()]);
        $product=DB::table('products')->insertGetId(['sku'=>'TEST-123','name'=>'Auto','retail_cents'=>2000,'wholesale_cents'=>1500]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>'controlled','units'=>10]);
        $body=['session_id'=>$session,'payment_method'=>'cash','received_cents'=>5000,'items'=>[['sku'=>'TEST-123','presentation'=>'unit','quantity'=>3]]];
        $headers=['Idempotency-Key'=>'cola-test-00000001'];
        $this->actingAs($cashier)->json('POST','/api/sales',$body,$headers)->assertCreated()->assertJsonPath('total_cents',4500);
        $this->json('POST','/api/sales',$body,$headers)->assertCreated()->assertHeader('Idempotent-Replay','true');
        $this->assertDatabaseCount('sales',1); $this->assertDatabaseCount('online_print_jobs',1);
        $this->assertDatabaseHas('stocks',['product_id'=>$product,'units'=>7]);
        $this->assertDatabaseHas('sale_lines',['sale_id'=>DB::table('sales')->value('id'),'unit_price_cents'=>1500]);
    }
    public function test_sale_must_be_enqueued_in_transaction(): void {
        $this->expectException(\LogicException::class);
        (new OnlinePrintQueue())->enqueueSale(1);
    }
}
