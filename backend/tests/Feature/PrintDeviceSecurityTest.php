<?php
namespace Tests\Feature;
use App\Services\PrintDeviceSecurity;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;
class PrintDeviceSecurityTest extends TestCase {
    protected function setUp(): void { parent::setUp(); $this->artisan('migrate')->assertSuccessful(); }
    public function test_credentials_are_distinct_rotated_revoked_and_audited(): void {
        $admin=\App\Models\User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Sucursal']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$admin->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $service=new PrintDeviceSecurity();
        $first=$service->provision($admin->id,$register,'PC 1');
        $second=$service->provision($admin->id,$register,'PC 2');
        $this->assertNotSame($first['credential'],$second['credential']);
        $this->assertNotSame($first['credential'],DB::table('print_devices')->where('id',$first['id'])->value('token_hash'));
        $this->assertNotNull($service->authenticate($first['credential']));
        $rotated=$service->change($admin->id,$first['id'],'rotate');
        $this->assertNull($service->authenticate($first['credential']));
        $this->assertNotNull($service->authenticate($rotated));
        $service->change($admin->id,$first['id'],'revoke');
        $this->assertNull($service->authenticate($rotated));
        $this->assertNotNull($service->authenticate($second['credential']));
        $this->assertDatabaseCount('print_device_events',4);
    }
    public function test_admin_endpoint_requires_password_and_never_lists_credential(): void {
        $admin=\App\Models\User::factory()->create(['role'=>'admin','password'=>\Illuminate\Support\Facades\Hash::make('fake-password-123')]);
        $branch=DB::table('branches')->insertGetId(['name'=>'Sucursal']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$admin->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $this->actingAs($admin)->postJson('/api/admin/print-devices',['register_id'=>$register,'name'=>'PC','current_password'=>'incorrecta'])->assertStatus(422);
        $response=$this->postJson('/api/admin/print-devices',['register_id'=>$register,'name'=>'PC','current_password'=>'fake-password-123'])->assertCreated();
        $token=$response->json('credential'); $this->assertIsString($token);
        $this->getJson('/api/admin/print-devices')->assertOk()->assertDontSee($token)->assertDontSee('token_hash');
    }
    public function test_cashier_cannot_provision_even_when_assigned(): void {
        $cashier=\App\Models\User::factory()->create(['role'=>'cashier']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Sucursal']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$cashier->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $this->expectException(\Symfony\Component\HttpKernel\Exception\HttpException::class);
        (new PrintDeviceSecurity())->provision($cashier->id,$register,'PC');
    }
}
