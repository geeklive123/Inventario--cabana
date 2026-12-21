<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class PinLoginTest extends TestCase {
    use RefreshDatabase;

    private function authorizedDevice(User $admin): string {
        $res=$this->actingAs($admin)->postJson('/api/admin/devices',['name'=>'Caja 1 Central'])->assertCreated();
        $cookie=collect($res->headers->getCookies())->first(fn($c)=>$c->getName()==='cabana_device');
        $this->assertNotNull($cookie); $this->assertTrue($cookie->isHttpOnly());
        $value=$cookie->getValue();
        try { $value=\Illuminate\Cookie\CookieValuePrefix::remove(decrypt($value,false)); } catch (\Throwable) {}
        return $value;
    }

    public function test_cashier_enters_with_pin_only_from_authorized_device(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $cashier=User::factory()->create(['role'=>'cashier','name'=>'Cajera 1']);
        $this->actingAs($admin)->putJson("/api/admin/users/{$cashier->id}/pin",['pin'=>'4826'])->assertOk()->assertJson(['has_pin'=>true]);
        $this->actingAs($admin)->getJson('/api/admin/users')->assertJsonFragment(['id'=>$cashier->id,'has_pin'=>true]);
        $token=$this->authorizedDevice($admin);
        auth()->logout(); $this->flushSession();

        // Sin equipo autorizado el PIN no sirve.
        $this->postJson('/api/login-pin',['pin'=>'4826'])->assertUnprocessable();
        $this->withCredentials()->withCookie('cabana_device',$token)->getJson('/api/device')->assertJson(['authorized'=>true,'name'=>'Caja 1 Central']);
        $this->withCredentials()->withCookie('cabana_device',$token)->postJson('/api/login-pin',['pin'=>'4826'])->assertOk()->assertJsonPath('user.name','Cajera 1');
        $this->assertAuthenticatedAs($cashier);
    }

    public function test_pin_rules_and_lockout(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $a=User::factory()->create(['role'=>'cashier']); $b=User::factory()->create(['role'=>'cashier']);
        foreach (['1234','1111','12a4','123'] as $bad)
            $this->actingAs($admin)->putJson("/api/admin/users/{$a->id}/pin",['pin'=>$bad])->assertUnprocessable();
        $this->actingAs($admin)->putJson("/api/admin/users/{$a->id}/pin",['pin'=>'5071'])->assertOk();
        $this->actingAs($admin)->putJson("/api/admin/users/{$b->id}/pin",['pin'=>'5071'])->assertUnprocessable()->assertJsonValidationErrors('pin');
        $this->actingAs($admin)->putJson("/api/admin/users/{$admin->id}/pin",['pin'=>'6083'])->assertUnprocessable();

        $token=$this->authorizedDevice($admin);
        auth()->logout(); $this->flushSession();
        for ($i=0; $i<5; $i++) $this->withCredentials()->withCookie('cabana_device',$token)->postJson('/api/login-pin',['pin'=>'9'.str_pad((string)$i,3,'0',STR_PAD_LEFT)])->assertUnprocessable();
        $this->withCredentials()->withCookie('cabana_device',$token)->postJson('/api/login-pin',['pin'=>'5071'])->assertStatus(429);
    }

    public function test_revoked_device_no_longer_accepts_pin(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $cashier=User::factory()->create(['role'=>'cashier']);
        $this->actingAs($admin)->putJson("/api/admin/users/{$cashier->id}/pin",['pin'=>'7392'])->assertOk();
        $token=$this->authorizedDevice($admin);
        $id=$this->actingAs($admin)->getJson('/api/admin/devices')->json('0.id');
        $this->actingAs($admin)->deleteJson("/api/admin/devices/{$id}")->assertNoContent();
        auth()->logout(); $this->flushSession();
        $this->withCredentials()->withCookie('cabana_device',$token)->postJson('/api/login-pin',['pin'=>'7392'])->assertUnprocessable();
    }

    public function test_device_names_are_unique_among_active_devices(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $this->authorizedDevice($admin);
        $this->flushHeaders(); $this->defaultCookies=[]; $this->unencryptedCookies=[];
        $this->actingAs($admin)->postJson('/api/admin/devices',['name'=>'caja 1 central'])->assertUnprocessable()->assertJsonValidationErrors('name');
    }
}
