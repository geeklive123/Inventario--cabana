<?php
namespace Tests\Security;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class AuthAccessHardeningTest extends TestCase {
    use RefreshDatabase;

    public function test_distributed_brute_force_on_one_account_is_limited(): void {
        // Ataque: probar contraseñas de una cuenta rotando IPs para esquivar el límite por correo + IP.
        config(['pos.login_account_failed_per_hour'=>6]);
        User::factory()->create(['email'=>'cajera@example.test','role'=>'cashier']);
        for ($i=1; $i<=6; $i++) {
            $this->withServerVariables(['REMOTE_ADDR'=>"10.0.0.$i"])
                ->postJson('/api/login',['email'=>'cajera@example.test','password'=>'incorrecta-'.$i])->assertUnprocessable();
        }
        $this->withServerVariables(['REMOTE_ADDR'=>'10.0.0.99'])
            ->postJson('/api/login',['email'=>'cajera@example.test','password'=>'otra-mas'])->assertStatus(429);
    }

    public function test_opening_amount_is_capped_like_the_closing_count(): void {
        // Falla: una caja abierta por encima del tope de conteo nunca podría cerrarse cuadrada.
        $branch=DB::table('branches')->insertGetId(['name'=>'Central']);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja 1']);
        $cashier=User::factory()->create(['role'=>'cashier']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$cashier->id]);
        $this->actingAs($cashier)->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>(int)config('pos.max_counted_cents')+1])
            ->assertUnprocessable()->assertJsonValidationErrors('opening_cents');
    }

    public function test_spa_has_csp_without_vite_dev_server(): void {
        $this->get('/')->assertOk()->assertHeader('X-Frame-Options','DENY')
            ->assertHeader('Content-Security-Policy');
        $this->assertStringContainsString("frame-ancestors 'none'",$this->get('/')->headers->get('Content-Security-Policy'));
    }

    /** utf8mb4_unicode_ci iguala «á» con «a»: aquí se imita con LOWER de SQLite, porque las pruebas no usan MySQL. */
    public function test_accented_email_variants_do_not_reach_another_account(): void {
        $pdo=DB::connection()->getPdo();
        $pdo->sqliteCreateFunction('LOWER',
            fn($v)=>$v === null ? null : strtr(mb_strtolower((string)$v,'UTF-8'),['á'=>'a','à'=>'a','ä'=>'a']),1);
        try {
            User::factory()->create(['email'=>'Admin@tienda.test','role'=>'admin','password'=>'clave-correcta-1']);
            foreach (['ádmin','àdmin','ädmin'] as $local) {
                $this->postJson('/api/login',['email'=>$local.'@tienda.test','password'=>'clave-correcta-1'])
                    ->assertUnprocessable()->assertJsonPath('errors.email.0','Credenciales inválidas.');
                $this->assertGuest();
            }
            // Las mayúsculas, propias o de una fila antigua, siguen sin importar.
            $this->postJson('/api/login',['email'=>'ADMIN@tienda.test','password'=>'clave-correcta-1'])->assertOk();
            $this->assertAuthenticated();
        } finally {
            // RefreshDatabase reutiliza esta conexión: se repone el LOWER de SQLite, que solo cambia letras ASCII.
            $pdo->sqliteCreateFunction('LOWER',fn($v)=>$v === null ? null : strtolower((string)$v),1);
        }
    }
}
