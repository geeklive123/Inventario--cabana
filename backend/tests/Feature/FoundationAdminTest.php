<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class FoundationAdminTest extends TestCase {
    use RefreshDatabase;

    public function test_admin_creates_and_edits_users_branches_registers_and_assignments(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $this->getJson('/api/admin/users')->assertUnauthorized();
        $this->actingAs($admin);
        $branch=$this->postJson('/api/admin/branches',['name'=>'Norte'])->assertCreated()->json('id');
        $other=$this->postJson('/api/admin/branches',['name'=>'Sur'])->assertCreated()->json('id');
        $this->postJson('/api/admin/branches',['name'=>'Norte'])->assertUnprocessable();
        $this->putJson("/api/admin/branches/$other",['name'=>'Oeste'])->assertOk()->assertJsonPath('name','Oeste');
        $register=$this->postJson("/api/admin/branches/$branch/registers",['name'=>'Caja 1'])->assertCreated()->json('id');
        $this->postJson("/api/admin/branches/$branch/registers",['name'=>'Caja 1'])->assertUnprocessable();
        $this->postJson("/api/admin/branches/$other/registers",['name'=>'Caja 1'])->assertCreated();
        $this->putJson("/api/admin/branches/$other/registers/$register",['name'=>'Caja X'])->assertNotFound();
        $this->putJson("/api/admin/branches/$branch/registers/$register",['name'=>'Caja 2'])->assertOk();
        $this->getJson("/api/admin/branches/$branch/registers")->assertOk()->assertJsonPath('0.name','Caja 2')->assertJsonPath('0.is_open',false);
        $password=bin2hex(random_bytes(16));
        $this->postJson('/api/admin/users',['name'=>'Cajera','email'=>'long@example.test','role'=>'cashier','password'=>str_repeat('x',73)])->assertUnprocessable();
        $response=$this->postJson('/api/admin/users',['name'=>'Cajera','email'=>'cashier@example.test','role'=>'cashier','password'=>$password])->assertCreated();
        $id=$response->json('id');
        $response->assertJsonMissingPath('password')->assertJsonPath('active',true)->assertJsonPath('branch_ids',[]);
        $this->assertTrue(Hash::check($password,DB::table('users')->where('id',$id)->value('password')));
        $this->postJson('/api/admin/users',['name'=>'Cajera','email'=>'cashier@example.test','role'=>'cashier','password'=>$password])->assertUnprocessable();
        $this->putJson("/api/admin/users/$id/branches",['branch_ids'=>[$branch,$other]])->assertOk()->assertJsonPath('branch_ids',[$branch,$other]);
        $this->putJson("/api/admin/users/$id/branches",['branch_ids'=>[$branch,$branch]])->assertUnprocessable();
        $this->putJson("/api/admin/users/$id/branches",['branch_ids'=>[9999]])->assertUnprocessable();
        $this->putJson("/api/admin/users/$id",['name'=>'Editada','email'=>'cashier@example.test','role'=>'cashier','active'=>true])->assertOk()->assertJsonPath('name','Editada');
        $this->putJson("/api/admin/users/$id",['name'=>'Editada','email'=>'cashier@example.test','role'=>'cashier','active'=>true,'password'=>bin2hex(random_bytes(16))])->assertUnprocessable();
        $this->assertTrue(Hash::check($password,DB::table('users')->where('id',$id)->value('password')));
        $this->getJson('/api/admin/users')->assertOk()->assertJsonMissingPath('0.password');
        $this->getJson('/api/admin/branches')->assertOk()->assertJsonCount(2);
        $this->putJson("/api/admin/users/$id/branches",['branch_ids'=>[]])->assertOk()->assertJsonPath('branch_ids',[]);
    }

    public function test_permissions_status_and_existing_sessions_are_enforced(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $cashier=User::factory()->create(['role'=>'cashier']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Norte']);
        $other=DB::table('branches')->insertGetId(['name'=>'Sur']);
        DB::table('branch_user')->insert(['user_id'=>$cashier->id,'branch_id'=>$branch]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $this->actingAs($cashier)->getJson('/api/admin/users')->assertForbidden();
        $this->postJson('/api/admin/branches',['name'=>'No'])->assertForbidden();
        $this->getJson('/api/me')->assertOk()->assertJsonPath('role','cashier')->assertJsonMissingPath('password');
        $this->getJson("/api/registers?branch_id=$other")->assertForbidden();
        $session=$this->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>0])->assertCreated()->json('session_id');
        $this->actingAs($admin)->putJson("/api/admin/users/{$cashier->id}/branches",['branch_ids'=>[]])->assertUnprocessable();
        $this->putJson("/api/admin/users/{$cashier->id}",['name'=>$cashier->name,'email'=>$cashier->email,'role'=>'cashier','active'=>false])->assertUnprocessable();
        $this->putJson("/api/admin/users/{$cashier->id}",['name'=>$cashier->name,'email'=>$cashier->email,'role'=>'admin','active'=>true])->assertUnprocessable();
        $this->assertDatabaseHas('register_sessions',['id'=>$session,'closed_at'=>null]);
        $this->putJson("/api/admin/users/{$admin->id}",['name'=>$admin->name,'email'=>$admin->email,'role'=>'cashier','active'=>true])->assertUnprocessable();
        $this->actingAs($cashier)->postJson("/api/register-sessions/$session/close",['counted_cents'=>0])->assertOk();
        $this->actingAs($admin)->putJson("/api/admin/users/{$cashier->id}/branches",['branch_ids'=>[]])->assertOk();
        $this->putJson("/api/admin/users/{$cashier->id}",['name'=>$cashier->name,'email'=>$cashier->email,'role'=>'cashier','active'=>false])->assertOk()->assertJsonPath('active',false);
        $this->actingAs($cashier->fresh())->getJson('/api/me')->assertUnauthorized();
    }

    public function test_inactive_users_cannot_log_in(): void {
        $password=bin2hex(random_bytes(16));
        $user=User::factory()->create(['password'=>Hash::make($password)]);
        DB::table('users')->where('id',$user->id)->update(['active'=>false]);
        $this->postJson('/api/login',['email'=>$user->email,'password'=>$password])->assertUnprocessable();
    }
}
