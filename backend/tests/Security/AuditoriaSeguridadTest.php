<?php
namespace Tests\Security;

use App\Http\Controllers\AdminController;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/** Regresiones de la auditoría de seguridad del 21/12/2026. */
class AuditoriaSeguridadTest extends TestCase {
    use RefreshDatabase;

    private function admin(): User { return User::factory()->create(['role'=>'admin']); }

    public function test_login_with_non_text_email_is_rejected_without_server_error(): void {
        foreach ([['a','b'],['x'=>1],7,true] as $email)
            $this->postJson('/api/login',['email'=>$email,'password'=>'x'])->assertUnprocessable();
    }

    public function test_outsider_cannot_lock_a_cashier_out_of_the_store(): void {
        config(['pos.login_account_failed_per_hour'=>3]);
        User::factory()->create(['email'=>'cajera@example.test','password'=>Hash::make('ClaveSegura2026')]);
        $from=fn(string $ip,string $password)=>$this->withServerVariables(['REMOTE_ADDR'=>$ip])->postJson('/api/login',['email'=>'cajera@example.test','password'=>$password]);
        $from('10.1.1.1','ClaveSegura2026')->assertOk();
        for ($i=1; $i<=3; $i++) $from("10.9.9.$i",'mala')->assertUnprocessable();
        $from('10.9.9.50','ClaveSegura2026')->assertStatus(429); // el ataque repartido sigue frenado
        $from('10.1.1.1','ClaveSegura2026')->assertOk();         // la tienda sigue entrando
    }

    public function test_writes_are_limited_per_user_and_reads_are_not(): void {
        config(['pos.writes_per_minute'=>3]);
        $a=User::factory()->create(['role'=>'cashier']); $b=User::factory()->create(['role'=>'cashier']);
        for ($i=0; $i<3; $i++) $this->actingAs($a)->postJson('/api/quotes',[])->assertUnprocessable();
        $this->postJson('/api/quotes',[])->assertStatus(429);
        $this->getJson('/api/me')->assertOk();
        $this->actingAs($b)->postJson('/api/quotes',[])->assertUnprocessable();
    }

    public function test_sensitive_limits_do_not_share_one_counter(): void {
        $this->actingAs($this->admin());
        for ($i=0; $i<10; $i++) $this->putJson('/api/me/password',[])->assertUnprocessable();
        $this->putJson('/api/me/password',[])->assertStatus(429);
        $this->postJson('/api/admin/users',[])->assertUnprocessable();
    }

    public function test_guessable_and_published_passwords_are_rejected(): void {
        $this->actingAs($this->admin());
        $user=User::factory()->create();
        foreach ([AdminController::PUBLIC_DEMO_PASSWORD,'demolocal2026!','aaaaaaaaaaaa','121212121212','password1234','1234567890123'] as $weak)
            $this->putJson("/api/admin/users/{$user->id}/password",['password'=>$weak])->assertUnprocessable()->assertJsonValidationErrors('password');
        $this->putJson("/api/admin/users/{$user->id}/password",['password'=>'mesa nube tambor kiwi'])->assertNoContent();
    }

    public function test_deactivating_or_changing_role_closes_saved_sessions(): void {
        config(['session.driver'=>'database']);
        $this->actingAs($this->admin());
        foreach ([['active'=>false],['role'=>'admin']] as $change) {
            $user=User::factory()->create(['role'=>'cashier']);
            DB::table('sessions')->insert(['id'=>'s'.$user->id,'user_id'=>$user->id,'payload'=>'','last_activity'=>time()]);
            $same=['name'=>$user->name,'email'=>$user->email,'role'=>'cashier','active'=>true];
            $this->putJson("/api/admin/users/{$user->id}",$same)->assertOk();
            $this->assertDatabaseHas('sessions',['id'=>'s'.$user->id]);
            $this->putJson("/api/admin/users/{$user->id}",$change+$same)->assertOk();
            $this->assertDatabaseMissing('sessions',['id'=>'s'.$user->id]);
        }
    }

    public function test_api_responses_are_not_stored_and_private_disk_has_no_url(): void {
        $this->assertStringContainsString('no-store',$this->actingAs($this->admin())->getJson('/api/me')->headers->get('Cache-Control'));
        $this->get('/storage/cualquiera.txt')->assertNotFound();
    }

    public function test_forwarded_headers_only_count_from_declared_proxies(): void {
        $ip=fn()=>DB::table('audit_logs')->orderByDesc('id')->value('ip');
        $try=fn()=>$this->withServerVariables(['REMOTE_ADDR'=>'10.0.0.2'])->withHeader('X-Forwarded-For','200.87.1.1')
            ->postJson('/api/login',['email'=>'nadie@example.test','password'=>'x'])->assertUnprocessable();
        $try(); $this->assertSame('10.0.0.2',$ip());
        TrustProxies::at(['10.0.0.2']);
        try { $try(); $this->assertSame('200.87.1.1',$ip()); } finally { TrustProxies::flushState(); }
    }

    public function test_security_check_command_reports_and_passes(): void {
        $demo=User::factory()->create(['email'=>'admin.demo@example.test','password'=>Hash::make(AdminController::PUBLIC_DEMO_PASSWORD)]);
        $this->artisan('cabana:seguridad')->expectsOutputToContain('contraseña publicada')->assertExitCode(1);
        $demo->delete();
        User::factory()->create(['email'=>'duena@cabana.invalid','password'=>Hash::make('mesa nube tambor kiwi')]);
        config(['app.debug'=>false,'app.key'=>'base64:'.base64_encode(str_repeat('k',32)),'app.url'=>'https://cabana.invalid','session.secure'=>true,'session.encrypt'=>true,
            'session.driver'=>'database','logging.channels.single.level'=>'warning']);
        $this->app['env']='production';
        $this->artisan('cabana:seguridad')->expectsOutputToContain('Todo en orden')->assertExitCode(0);
    }
}
