<?php
namespace Tests\Feature;
use App\Models\BankSetting;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class BankSettingTest extends TestCase {
    use RefreshDatabase;
    private function payload(): array { return ['environment'=>'production','base_url'=>'https://apimkt.baneco.com.bo/ApiGateway/',
        'username'=>'usuario-falso','password'=>'clave-banco-falsa','aes_key'=>str_repeat('K',32),'account_credit'=>'cuenta-falsa',
        'branch_code'=>'A01','current_password'=>'identidad-falsa']; }
    public function test_admin_saves_encrypted_and_blank_fields_preserve_secrets(): void {
        Http::preventStrayRequests(); Http::fake();
        $admin=User::factory()->create(['role'=>'admin','password'=>'identidad-falsa','can_manage_bank_settings'=>true]);
        $payload=$this->payload();
        $this->actingAs($admin)->putJson('/api/admin/bank-settings',$payload)->assertOk()->assertJsonPath('enabled',false)
            ->assertJsonMissing(['password'=>'clave-banco-falsa'])->assertJsonMissingPath('credentials');
        $raw=(string)DB::table('bank_settings')->where('id',1)->value('credentials');
        foreach (['usuario-falso','clave-banco-falsa',str_repeat('K',32),'cuenta-falsa'] as $secret) $this->assertStringNotContainsString($secret,$raw);
        $this->getJson('/api/admin/bank-settings')->assertOk()->assertJsonMissingPath('credentials')->assertJsonPath('has_password',true);
        $payload['password']=''; $payload['aes_key']=''; $payload['username']=''; $payload['account_credit']='';
        $this->putJson('/api/admin/bank-settings',$payload)->assertOk();
        $this->assertSame('clave-banco-falsa',BankSetting::findOrFail(1)->credentials['password']);
        $this->assertDatabaseCount('bank_settings_audits',2); Http::assertNothingSent();
    }
    public function test_saving_configuration_invalidates_cached_old_token(): void {
        $admin=User::factory()->create(['role'=>'admin','password'=>'identidad-falsa','can_manage_bank_settings'=>true]);
        $payload=$this->payload();
        $this->actingAs($admin)->putJson('/api/admin/bank-settings',$payload)->assertOk();
        $key='cabana:baneco:token:'.hash('sha256',$payload['base_url'].'|'.$payload['username'].'|'.$payload['password'].'|'.$payload['aes_key']);
        \Illuminate\Support\Facades\Cache::put($key,'token-ficticio',600);
        $payload['password']='nueva-clave-ficticia';
        $this->putJson('/api/admin/bank-settings',$payload)->assertOk();
        $this->assertFalse(\Illuminate\Support\Facades\Cache::has($key));
    }
    public function test_explicit_permission_grant_requires_administrator_password_and_is_audited(): void {
        $admin=User::factory()->create(['role'=>'admin','password'=>'identidad-falsa']);
        $this->artisan('baneco:autorizar-administrador',['email'=>$admin->email])
            ->expectsQuestion('Confirma la contraseña de ese administrador','incorrecta')->assertExitCode(1);
        $this->assertFalse((bool)$admin->fresh()->can_manage_bank_settings);
        $this->artisan('baneco:autorizar-administrador',['email'=>$admin->email])
            ->expectsQuestion('Confirma la contraseña de ese administrador','identidad-falsa')->assertExitCode(0);
        $this->assertTrue((bool)$admin->fresh()->can_manage_bank_settings);
        $this->assertDatabaseHas('bank_settings_audits',['user_id'=>$admin->id,'action'=>'permission_granted_cli']);
    }
    public function test_access_identity_environment_and_network_are_protected(): void {
        Http::preventStrayRequests(); Http::fake();
        $cashier=User::factory()->create(['role'=>'cashier']); $admin=User::factory()->create(['role'=>'admin','password'=>'identidad-falsa','can_manage_bank_settings'=>true]);
        $otherAdmin=User::factory()->create(['role'=>'admin']);
        $this->actingAs($otherAdmin)->getJson('/api/admin/bank-settings')->assertForbidden();
        $this->actingAs($cashier)->getJson('/api/admin/bank-settings')->assertForbidden();
        $this->putJson('/api/admin/bank-settings',$this->payload())->assertForbidden();
        $bad=$this->payload(); $bad['current_password']='incorrecta';
        $this->actingAs($admin)->putJson('/api/admin/bank-settings',$bad)->assertUnprocessable();
        $bad=$this->payload(); $bad['aes_key']='corta';
        $this->putJson('/api/admin/bank-settings',$bad)->assertUnprocessable();
        $bad=$this->payload(); $bad['base_url']='https://ejemplo.invalid/';
        $this->putJson('/api/admin/bank-settings',$bad)->assertUnprocessable();
        $this->postJson('/api/admin/bank-settings/test',['current_password'=>'identidad-falsa'])->assertStatus(503);
        $this->postJson('/api/admin/bank-settings/enable',['current_password'=>'identidad-falsa'])->assertStatus(503);
        $this->assertDatabaseCount('bank_settings',0); Http::assertNothingSent();
    }
}