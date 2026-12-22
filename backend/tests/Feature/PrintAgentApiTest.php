<?php
namespace Tests\Feature;
use App\Services\OnlinePrintQueue;
use App\Services\PrintDeviceSecurity;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;
class PrintAgentApiTest extends TestCase {
    protected function setUp(): void { parent::setUp(); $this->artisan('migrate')->assertSuccessful(); }
    public function test_six_registers_isolate_claims_and_revocation(): void {
        $admin=\App\Models\User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Sucursal']);
        DB::table('branch_user')->insert(['user_id'=>$admin->id,'branch_id'=>$branch]);
        $security=new PrintDeviceSecurity(); $devices=[]; $jobs=[];
        for ($i=1;$i<=6;$i++) {
            $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja '.$i]);
            $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$admin->id,'opening_cents'=>0,'opened_at'=>now()]);
            $sale=DB::table('sales')->insertGetId(['register_session_id'=>$session,'payment_method'=>'cash','total_cents'=>100,'received_cents'=>100,'change_cents'=>0,'created_at'=>now(),'updated_at'=>now()]);
            $devices[]=$security->provision($admin->id,$register,'PC '.$i);
            $jobs[]=DB::transaction(fn()=>(new OnlinePrintQueue())->enqueueSale($sale));
        }
        foreach ($devices as $i=>$device) {
            $headers=['Authorization'=>'Bearer '.$device['credential']];
            $this->getJson('/api/print-agent/connection',$headers)->assertOk();
            $this->getJson('/api/print-agent/jobs',$headers)->assertOk()->assertJsonCount(1)->assertJsonPath('0.id',$jobs[$i]);
            $claim=hash('sha256','claim-'.$i);
            $this->json('POST','/api/print-agent/claim',['claim'=>$claim],$headers)->assertOk()->assertJsonPath('id',$jobs[$i]);
            $this->json('POST','/api/print-agent/claim',['claim'=>$claim],$headers)->assertOk()->assertJsonPath('id',$jobs[$i]);
            $this->json('POST','/api/print-agent/jobs/'.$jobs[$i].'/document',['claim'=>$claim],$headers)->assertOk()->assertJsonPath('sale.total_cents',100);
            $this->json('POST','/api/print-agent/jobs/'.$jobs[$i].'/transition',['claim'=>$claim,'state'=>'dispatching'],$headers)->assertOk();
            $this->json('POST','/api/print-agent/jobs/'.$jobs[$i].'/transition',['claim'=>$claim,'state'=>'uncertain'],$headers)->assertOk();
            $this->json('POST','/api/print-agent/claim',['claim'=>hash('sha256','new-'.$i)],$headers)->assertNoContent();
        }
        $security->change($admin->id,$devices[0]['id'],'revoke');
        $this->getJson('/api/print-agent/connection',['Authorization'=>'Bearer '.$devices[0]['credential']])->assertUnauthorized();
        $this->assertDatabaseCount('sales',6); $this->assertDatabaseCount('online_print_jobs',6);
    }
    public function test_reprint_is_authorized_audited_and_idempotent_without_new_sale(): void {
        $admin=\App\Models\User::factory()->create(['role'=>'admin','password'=>\Illuminate\Support\Facades\Hash::make('password-ficticia')]);
        $branch=DB::table('branches')->insertGetId(['name'=>'Sucursal']);
        DB::table('branch_user')->insert(['user_id'=>$admin->id,'branch_id'=>$branch]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$admin->id,'opening_cents'=>0,'opened_at'=>now()]);
        $sale=DB::table('sales')->insertGetId(['register_session_id'=>$session,'payment_method'=>'cash','total_cents'=>100,'received_cents'=>100,'change_cents'=>0,'created_at'=>now(),'updated_at'=>now()]);
        $original=DB::transaction(fn()=>(new OnlinePrintQueue())->enqueueSale($sale));
        $body=['reason'=>'Papel revisado','current_password'=>'password-ficticia']; $headers=['Idempotency-Key'=>'reprint-test-0000001'];
        $this->actingAs($admin)->json('POST','/api/admin/print-jobs/'.$original.'/reprints',$body,$headers)->assertStatus(409);
        DB::table('online_print_jobs')->where('id',$original)->update(['status'=>'uncertain']);
        $this->actingAs($admin)->json('POST','/api/admin/print-jobs/'.$original.'/reprints',$body,$headers)->assertCreated();
        $this->json('POST','/api/admin/print-jobs/'.$original.'/reprints',$body,$headers)->assertCreated();
        $this->json('POST','/api/admin/print-jobs/'.$original.'/reprints',['reason'=>'Otro motivo','current_password'=>'password-ficticia'],$headers)->assertStatus(409);
        $this->assertDatabaseCount('sales',1); $this->assertDatabaseCount('online_print_jobs',2); $this->assertDatabaseCount('online_print_reprints',1);
    }

    public function test_six_devices_share_an_ip_without_colliding_on_sixty_request_limit(): void {
        $admin=\App\Models\User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Sucursal']);
        DB::table('branch_user')->insert(['user_id'=>$admin->id,'branch_id'=>$branch]);
        $security=new PrintDeviceSecurity(); $devices=[];
        for ($i=1;$i<=6;$i++) {
            $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja '.$i]);
            $devices[]=$security->provision($admin->id,$register,'Equipo '.$i);
        }
        foreach ($devices as $device) {
            $headers=['Authorization'=>'Bearer '.$device['credential']];
            for ($i=0;$i<12;$i++) $this->getJson('/api/print-agent/connection',$headers)->assertOk();
        }
        $headers=['Authorization'=>'Bearer '.$devices[0]['credential']];
        for ($i=0;$i<78;$i++) $this->getJson('/api/print-agent/connection',$headers)->assertOk();
        $this->getJson('/api/print-agent/connection',$headers)->assertStatus(429);
        $this->getJson('/api/print-agent/connection',['Authorization'=>'Bearer '.$devices[1]['credential']])->assertOk();
    }

}
