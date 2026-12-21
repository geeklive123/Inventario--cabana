<?php
namespace Tests\Feature;

use App\Services\LocalPrintPilot;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class LocalPrintPilotTest extends TestCase {
    protected function setUp(): void { parent::setUp(); $this->artisan('migrate')->assertSuccessful(); }
    public function test_pilot_migration_refuses_mysql_even_with_testing_environment(): void {
        $migration=require database_path('migrations/2026_12_21_000010_create_local_print_jobs.php');
        config(['database.default'=>'mysql']);
        try { $migration->up(); $this->fail('MySQL no debe ejecutar la migración de prueba.'); }
        catch (\RuntimeException $e) { $this->assertStringContainsString('SQLite', $e->getMessage()); }
        finally { config(['database.default'=>'sqlite']); }
    }
    private function sale(): int {
        $user=DB::table('users')->insertGetId(['name'=>'Cajera ficticia','email'=>'pilot@example.test','password'=>'x','role'=>'cashier','active'=>1]);
        $branch=DB::table('branches')->insertGetId(['name'=>'Ficticia']);
        $register=DB::table('registers')->insertGetId(['name'=>'Caja 1','branch_id'=>$branch]);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$user,'opening_cents'=>0,'opened_at'=>now()]);
        $product=DB::table('products')->insertGetId(['sku'=>'00001','name'=>'Muñeca ficticia','retail_cents'=>3500,'wholesale_cents'=>3500]);
        $sale=DB::table('sales')->insertGetId(['register_session_id'=>$session,'payment_method'=>'cash','total_cents'=>3500,'received_cents'=>5000,'change_cents'=>1500,'created_at'=>now(),'updated_at'=>now()]);
        DB::table('sale_lines')->insert(['sale_id'=>$sale,'product_id'=>$product,'sku'=>'00001','name'=>'Muñeca ficticia','units'=>1,'unit_price_cents'=>3500,'subtotal_cents'=>3500]);
        return $sale;
    }
    public function test_unique_jobs_render_database_sale_and_never_run_before_commit(): void {
        $sale=$this->sale();
        $pilot=new class extends LocalPrintPilot { public array $sent=[]; public function enabled(): bool { return true; } protected function send(string $bytes): void { $this->sent[]=$bytes; } };
        DB::transaction(function () use ($pilot,$sale) { $pilot->enqueue($sale); $pilot->process($sale); $this->assertCount(0,$pilot->sent); });
        $pilot->process($sale); $pilot->process($sale);
        $this->assertCount(1,$pilot->sent); $this->assertDatabaseCount('local_print_jobs',1);
        $this->assertDatabaseHas('local_print_jobs',['sale_id'=>$sale,'copy_type'=>'cliente','status'=>'spooled']);
        $this->assertStringContainsString('Bs 35,00',$pilot->sent[0]);
        $this->assertStringContainsString(iconv('UTF-8','CP850','Muñeca ficticia'),$pilot->sent[0]);
        $this->assertStringContainsString('COPIA CLIENTE',$pilot->sent[0]);
        $this->assertStringNotContainsString('COPIA CAJA',$pilot->sent[0]);
        $this->assertSame(1,substr_count($pilot->sent[0], "\x1d\x56\x42\x00"));
    }
    public function test_legacy_cash_copy_is_not_processed_or_changed(): void {
        $sale=$this->sale();
        $pilot=new class extends LocalPrintPilot { public array $sent=[]; public function enabled(): bool { return true; } protected function send(string $bytes): void { $this->sent[]=$bytes; } };
        DB::transaction(function () use ($pilot,$sale) {
            $pilot->enqueue($sale);
            DB::table('local_print_jobs')->insert(['sale_id'=>$sale,'copy_type'=>'caja','status'=>'pending','created_at'=>now(),'updated_at'=>now()]);
        });
        $pilot->process($sale);
        $this->assertCount(1,$pilot->sent);
        $this->assertDatabaseHas('local_print_jobs',['sale_id'=>$sale,'copy_type'=>'caja','status'=>'pending']);
    }
    public function test_failure_preserves_sale_without_automatic_retry(): void {
        $sale=$this->sale();
        $pilot=new class extends LocalPrintPilot { public function enabled(): bool { return true; } protected function send(string $bytes): void { throw new \RuntimeException('fake printer failure'); } };
        DB::transaction(fn()=>$pilot->enqueue($sale)); $pilot->process($sale); $pilot->process($sale);
        $this->assertDatabaseHas('sales',['id'=>$sale]);
        $this->assertDatabaseHas('local_print_jobs',['sale_id'=>$sale,'copy_type'=>'cliente','status'=>'uncertain']);
        $this->assertDatabaseMissing('local_print_jobs',['sale_id'=>$sale,'copy_type'=>'caja']);
    }
    public function test_sale_http_replay_prints_once_without_duplicate_sale_or_stock(): void {
        $cashier=\App\Models\User::factory()->create(['role'=>'cashier']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Ficticia']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$cashier->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$cashier->id,'opening_cents'=>0,'opened_at'=>now()]);
        $product=DB::table('products')->insertGetId(['sku'=>'FICT-01','name'=>'Auto ficticio','retail_cents'=>2000,'wholesale_cents'=>2000]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>'controlled','units'=>10]);
        $pilot=new class extends LocalPrintPilot { public array $sent=[]; public function enabled(): bool { return true; } protected function send(string $bytes): void { $this->sent[]=$bytes; } };
        app()->instance(LocalPrintPilot::class,$pilot);
        $body=['session_id'=>$session,'payment_method'=>'cash','received_cents'=>7000,'items'=>[['sku'=>'FICT-01','presentation'=>'unit','quantity'=>3]]];
        $this->actingAs($cashier)->json('POST','/api/sales',$body,['Idempotency-Key'=>'piloto-test-00000001'])->assertCreated()->assertJsonPath('total_cents',6000);
        $this->json('POST','/api/sales',$body,['Idempotency-Key'=>'piloto-test-00000001'])->assertCreated()->assertHeader('Idempotent-Replay','true');
        $this->assertDatabaseCount('sales',1); $this->assertDatabaseCount('inventory_movements',1);
        $this->assertDatabaseHas('stocks',['product_id'=>$product,'units'=>7]);
        $this->assertDatabaseCount('local_print_jobs',1); $this->assertCount(1,$pilot->sent);
    }
}
