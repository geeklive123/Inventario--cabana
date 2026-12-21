<?php
namespace Tests\Security;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AuthAccessBankTakeoverTest extends TestCase {
    use RefreshDatabase;
    protected function setUp(): void { parent::setUp(); $this->withoutMiddleware(\Illuminate\Routing\Middleware\ThrottleRequests::class); }

    // Attack: an admin without the CLI-granted bank flag resets the password of the flagged admin, logs in as them and manages bank credentials.
    public function test_admin_without_bank_flag_cannot_reset_password_of_bank_admin(): void {
        $bankAdmin=User::factory()->create(['role'=>'admin','password'=>'clave-original-larga','can_manage_bank_settings'=>true]);
        $plainAdmin=User::factory()->create(['role'=>'admin','password'=>'otra-clave-larga']);
        $this->actingAs($plainAdmin)->putJson("/api/admin/users/{$bankAdmin->id}/password",['password'=>'tomada-por-atacante'])->assertForbidden();
        $this->assertTrue(\Illuminate\Support\Facades\Hash::check('clave-original-larga',$bankAdmin->fresh()->password));
    }

    // Attack: same actor changes the bank admin's email/role/active through updateUser (demote or lock out the bank operator).
    public function test_admin_without_bank_flag_cannot_modify_bank_admin_account(): void {
        $bankAdmin=User::factory()->create(['role'=>'admin','can_manage_bank_settings'=>true]);
        User::factory()->create(['role'=>'admin']);
        $plainAdmin=User::factory()->create(['role'=>'admin']);
        $this->actingAs($plainAdmin)->putJson("/api/admin/users/{$bankAdmin->id}",
            ['name'=>$bankAdmin->name,'email'=>'atacante@example.test','role'=>'admin','active'=>true])->assertForbidden();
        $this->assertSame($bankAdmin->email,$bankAdmin->fresh()->email);
    }
}
