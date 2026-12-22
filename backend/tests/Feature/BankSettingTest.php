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
    protected function setUp(): void { parent::setUp(); $this->withoutMiddleware(\Illuminate\Routing\Middleware\ThrottleRequests::class); }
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
        $this->getJson('/api/admin/bank-settings')->assertOk()->assertJsonMissingPath('credentials')->assertJsonPath('has_password',true)->assertJsonPath('can_test',true)->assertJsonPath('can_enable',false);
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
    public function test_confirmed_authentication_is_simulated_without_exposing_or_storing_token(): void {
        Http::preventStrayRequests();
        Http::fake(function (\Illuminate\Http\Client\Request $request) {
            if (str_contains($request->url(),'authentication/encrypt')) return Http::response('"cifrado-ficticio"',200);
            if (str_contains($request->url(),'authentication/authenticate')) return Http::response(['responseCode'=>0,'token'=>'token-ficticio-no-guardar'],200);
            return Http::response([],404);
        });
        $admin=User::factory()->create(['role'=>'admin','password'=>'identidad-falsa','can_manage_bank_settings'=>true]);
        $this->actingAs($admin)->putJson('/api/admin/bank-settings',$this->payload())->assertOk();
        $this->postJson('/api/admin/bank-settings/test',['current_password'=>'identidad-falsa'])->assertUnprocessable();
        Http::assertNothingSent();
        $response=$this->postJson('/api/admin/bank-settings/test',['current_password'=>'identidad-falsa','confirmed'=>true])
            ->assertOk()->assertJsonPath('validation_status','success')->assertJsonPath('message','Autenticación verificada.');
        $this->assertNotNull($response->json('validated_at'));
        $this->assertStringNotContainsString('token-ficticio-no-guardar',$response->getContent());
        $this->assertDatabaseHas('bank_settings',['id'=>1,'enabled'=>false,'validation_status'=>'success']);
        $this->assertDatabaseHas('bank_settings_audits',['user_id'=>$admin->id,'action'=>'authentication_success']);
        Http::assertSentCount(2);
        Http::assertSent(fn(\Illuminate\Http\Client\Request $r)=>str_contains($r->url(),'authentication/authenticate')
            && !str_contains($r->url(),'clave-banco-falsa') && !str_contains($r->url(),str_repeat('K',32)));
        Http::assertNotSent(fn(\Illuminate\Http\Client\Request $r)=>str_contains($r->url(),'qrsimple'));
    }
    public function test_changed_credentials_do_not_receive_stale_success(): void {
        Http::preventStrayRequests();
        Http::fake(function (\Illuminate\Http\Client\Request $request) {
            if (str_contains($request->url(),'authentication/encrypt')) return Http::response('"cifrado-ficticio"',200);
            if (str_contains($request->url(),'authentication/authenticate')) {
                $setting=BankSetting::findOrFail(1); $credentials=$setting->credentials;
                $credentials['password']='otra-clave-ficticia'; $setting->credentials=$credentials; $setting->save();
                return Http::response(['responseCode'=>0,'token'=>'token-ficticio'],200);
            }
            return Http::response([],404);
        });
        $admin=User::factory()->create(['role'=>'admin','password'=>'identidad-falsa','can_manage_bank_settings'=>true]);
        $this->actingAs($admin)->putJson('/api/admin/bank-settings',$this->payload())->assertOk();
        $this->postJson('/api/admin/bank-settings/test',['current_password'=>'identidad-falsa','confirmed'=>true])->assertStatus(409);
        $this->assertNull(BankSetting::findOrFail(1)->validation_status);
        $this->assertDatabaseMissing('bank_settings_audits',['user_id'=>$admin->id,'action'=>'authentication_success']);
    }
    public function test_authentication_failure_is_sanitized_and_does_not_enable_qr(): void {
        Http::preventStrayRequests();
        Http::fake(function () { throw new \Illuminate\Http\Client\ConnectionException('exception-ficticia-sensible'); });
        $admin=User::factory()->create(['role'=>'admin','password'=>'identidad-falsa','can_manage_bank_settings'=>true]);
        $this->actingAs($admin)->putJson('/api/admin/bank-settings',$this->payload())->assertOk();
        $response=$this->postJson('/api/admin/bank-settings/test',['current_password'=>'identidad-falsa','confirmed'=>true])
            ->assertOk()->assertJsonPath('validation_status','failed');
        $this->assertStringNotContainsString('exception-ficticia-sensible',$response->getContent());
        $this->assertDatabaseHas('bank_settings',['id'=>1,'enabled'=>false,'validation_status'=>'failed']);
    }
    public function test_authentication_is_blocked_outside_production_even_when_flag_is_set(): void {
        Http::preventStrayRequests(); Http::fake();
        $admin=User::factory()->create(['role'=>'admin','password'=>'identidad-falsa','can_manage_bank_settings'=>true]);
        $this->actingAs($admin)->putJson('/api/admin/bank-settings',$this->payload())->assertOk();
        $this->app['env']='local'; config(['baneco.auth_probe_enabled'=>true]);
        try {
            app(\App\Services\BankAuthenticationProbe::class)->run($admin->id);
            $this->fail('Debe permanecer bloqueado fuera de producción.');
        } catch (\Symfony\Component\HttpKernel\Exception\HttpException $e) { $this->assertSame(503,$e->getStatusCode()); }
        finally { $this->app['env']='testing'; }
        Http::assertNothingSent();
    }
    public function test_production_without_server_authorization_never_contacts_bank(): void {
        Http::preventStrayRequests(); Http::fake();
        $this->app['env']='production';
        config(['app.debug'=>false,'database.default'=>'mysql','baneco.auth_probe_enabled'=>false]);
        try {
            app(\App\Services\BankAuthenticationProbe::class)->run(1);
            $this->fail('La autenticación debe estar bloqueada.');
        } catch (\Symfony\Component\HttpKernel\Exception\HttpException $e) { $this->assertSame(503,$e->getStatusCode()); }
        finally { $this->app['env']='testing'; config(['database.default'=>'sqlite']); }
        Http::assertNothingSent();
    }
    public function test_file_based_simulation_cannot_authenticate_even_with_flag(): void {
        Http::preventStrayRequests(); Http::fake();
        config(['database.connections.sqlite.database'=>'/ruta/ficticia.sqlite','baneco.auth_probe_enabled'=>true]);
        try {
            app(\App\Services\BankAuthenticationProbe::class)->run(1);
            $this->fail('La base de simulación no debe autenticar.');
        } catch (\Symfony\Component\HttpKernel\Exception\HttpException $e) { $this->assertSame(503,$e->getStatusCode()); }
        finally { config(['database.connections.sqlite.database'=>':memory:']); }
        Http::assertNothingSent();
    }
    public function test_simulator_does_not_accept_bank_credentials(): void {
        $admin=User::factory()->create(['role'=>'admin','password'=>'identidad-falsa','can_manage_bank_settings'=>true]);
        putenv('CABANA_QR_BROWSER_DEMO=1');
        try { $this->actingAs($admin)->putJson('/api/admin/bank-settings',$this->payload())->assertForbidden(); }
        finally { putenv('CABANA_QR_BROWSER_DEMO'); }
        $this->assertDatabaseCount('bank_settings',0);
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
        $this->postJson('/api/admin/bank-settings/test',['current_password'=>'identidad-falsa'])->assertUnprocessable();
        $this->postJson('/api/admin/bank-settings/test',['current_password'=>'identidad-falsa','confirmed'=>true])->assertNotFound();
        $this->postJson('/api/admin/bank-settings/enable',['current_password'=>'identidad-falsa'])->assertStatus(503);
        $this->assertDatabaseCount('bank_settings',0); Http::assertNothingSent();
    }
    public function test_real_pilot_gate_requires_validation_and_enables_full_qr_lifecycle_with_mocked_factory(): void {
        $admin=User::factory()->create(['role'=>'admin','password'=>'identidad-falsa','can_manage_bank_settings'=>true]);
        $cashier=User::factory()->create(['role'=>'cashier']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Piloto']);
        DB::table('branch_user')->insert([['branch_id'=>$branch,'user_id'=>$admin->id],['branch_id'=>$branch,'user_id'=>$cashier->id]]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja 1']);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$cashier->id,'opening_cents'=>0,'opened_at'=>now()]);
        $product=DB::table('products')->insertGetId(['sku'=>'PRUEBA-QR-1BS','name'=>'Producto Prueba QR 1 Bs','retail_cents'=>100,'wholesale_cents'=>100]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>'unlimited','units'=>0]);

        $this->actingAs($admin)->putJson('/api/admin/bank-settings',$this->payload())->assertOk();

        // Con :memory: o rutas arbitrarias la compuerta real sigue cerrada aunque el flag esté activo.
        $this->app['env']='local';
        config(['baneco.real_pilot_authorized'=>true,'app.debug'=>false,'cache.default'=>'database']);
        $this->assertFalse(app(\App\Services\QrRuntimeGate::class)->isRealPilotAuthorized());

        $fakeFactory=(new \Illuminate\Http\Client\Factory())->preventStrayRequests()->fake(function (\Illuminate\Http\Client\Request $request) {
            $url=$request->url();
            if (str_contains($url,'authentication/encrypt')) return \Illuminate\Support\Facades\Http::response('"cifrado-piloto"',200);
            if (str_contains($url,'authentication/authenticate')) return \Illuminate\Support\Facades\Http::response(['responseCode'=>0,'token'=>'token-piloto'],200);
            if (str_contains($url,'generateQR')) {
                $png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
                return \Illuminate\Support\Facades\Http::response(['responseCode'=>0,'qrId'=>'qr-piloto-1bs','qrImage'=>$png],200);
            }
            if (str_contains($url,'statusQR')) {
                return \Illuminate\Support\Facades\Http::response([
                    'responseCode'=>0,
                    'statusQRCode'=>'1',
                    'paymentQR'=>[[
                        'qrId'=>'qr-piloto-1bs',
                        'transactionId'=>'tx-piloto-999',
                        'currency'=>'BOB',
                        'amount'=>1,
                        'senderName'=>'CLIENTE PRUEBA CABANA',
                        'senderBankCode'=>'1014',
                        'senderAccount'=>'12345678904321',
                        'paymentDate'=>'2026-12-21T00:00:00',
                        'paymentTime'=>'12:00:15',
                    ]],
                ],200);
            }
            return \Illuminate\Support\Facades\Http::response([],404);
        });

        app()->instance(\App\Services\QrRuntimeGate::class,new class extends \App\Services\QrRuntimeGate {
            protected function isAllowedDatabase(): bool { return true; }
        });
        app()->instance(\App\Services\BankAuthenticationProbe::class,new class($fakeFactory) extends \App\Services\BankAuthenticationProbe {
            public function __construct(private \Illuminate\Http\Client\Factory $factory) {}
            protected function makeHttpFactory(): \Illuminate\Http\Client\Factory { return $this->factory; }
        });
        app()->instance(\App\Services\BancoEconomicoAdapter::class,new class($fakeFactory) extends \App\Services\BancoEconomicoAdapter {
            public function __construct(private \Illuminate\Http\Client\Factory $factory) {}
            protected function makeHttpFactory(): \Illuminate\Http\Client\Factory { return $this->factory; }
        });

        try {
            // No permite habilitar antes de validar conexión.
            $this->withSession(['_token'=>'csrf-p'])->withHeader('X-CSRF-TOKEN','csrf-p')
                ->postJson('/api/admin/bank-settings/enable',['current_password'=>'identidad-falsa','enabled'=>true])->assertUnprocessable();

            // Valida conexión y luego habilita QR.
            $this->withSession(['_token'=>'csrf-p'])->withHeader('X-CSRF-TOKEN','csrf-p')
                ->postJson('/api/admin/bank-settings/test',['current_password'=>'identidad-falsa','confirmed'=>true])
                ->assertOk()->assertJsonPath('validation_status','success');

            $this->withSession(['_token'=>'csrf-p'])->withHeader('X-CSRF-TOKEN','csrf-p')
                ->postJson('/api/admin/bank-settings/enable',['current_password'=>'identidad-falsa','enabled'=>true])
                ->assertOk()->assertJsonPath('enabled',true);
            $this->assertDatabaseHas('bank_settings_audits',['user_id'=>$admin->id,'action'=>'qr_enabled']);

            // Capacidades POS reflejan QR real activo (no simulado) y completan cobro de Bs. 1.00.
            $this->actingAs($cashier)->getJson('/api/pos-capabilities')
                ->assertOk()->assertJsonPath('qr_checkout_enabled',true)->assertJsonPath('qr_simulated',false);

            $attemptId=$this->withSession(['_token'=>'csrf-c'])->withHeader('X-CSRF-TOKEN','csrf-c')
                ->withHeader('Idempotency-Key','piloto-1bs-key-001')
                ->postJson('/api/qr-attempts',['session_id'=>$session,'items'=>[['sku'=>'PRUEBA-QR-1BS','presentation'=>'unit','quantity'=>1]]])
                ->assertCreated()->assertJsonPath('total_cents',100)->json('id');

            $this->withSession(['_token'=>'csrf-c'])->withHeader('X-CSRF-TOKEN','csrf-c')
                ->postJson('/api/qr-attempts/'.$attemptId.'/generate')->assertOk()->assertJsonPath('status','pending');

            $saleId=$this->withSession(['_token'=>'csrf-c'])->withHeader('X-CSRF-TOKEN','csrf-c')
                ->postJson('/api/qr-attempts/'.$attemptId.'/check')->assertOk()->assertJsonPath('status','completed')->json('sale_id');
            $this->assertNotNull($saleId);
            $this->assertDatabaseHas('sales',['id'=>$saleId,'payment_method'=>'qr','total_cents'=>100]);

            $listResponse=$this->getJson('/api/register-sessions/'.$session.'/qr-attempts')
                ->assertOk()
                ->assertJsonPath('data.0.payer_info.sender_name','CLIENTE PRUEBA CABANA')
                ->assertJsonPath('data.0.payer_info.sender_bank_name','Banco Unión')
                ->assertJsonPath('data.0.payer_info.sender_account_masked','••••4321')
                ->assertJsonPath('data.0.payer_info.transaction_id','tx-piloto-999')
                ->assertJsonMissingPath('data.0.bank_evidence');
            $this->assertStringNotContainsString('12345678904321',$listResponse->getContent());

            // Deshabilitar QR apaga inmediatamente la capacidad en POS.
            $this->actingAs($admin)->withSession(['_token'=>'csrf-p'])->withHeader('X-CSRF-TOKEN','csrf-p')
                ->postJson('/api/admin/bank-settings/enable',['current_password'=>'identidad-falsa','enabled'=>false])
                ->assertOk()->assertJsonPath('enabled',false);
            $this->assertDatabaseHas('bank_settings_audits',['user_id'=>$admin->id,'action'=>'qr_disabled']);
            $this->actingAs($cashier)->getJson('/api/pos-capabilities')
                ->assertOk()->assertJsonPath('qr_checkout_enabled',false);
        } finally {
            $this->app['env']='testing';
            config(['baneco.real_pilot_authorized'=>false,'app.debug'=>true]);
        }
    }
}