<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/** Bitácora: los cambios de datos quedan con quién, cuándo y el valor anterior y nuevo. */
class AuditLogTest extends TestCase {
    use RefreshDatabase;

    private function product(array $c=[]): array {
        return array_replace(['sku'=>'BIT-1','name'=>'Pelota ficticia','retail_cents'=>8300,'wholesale_cents'=>7300,'cost_cents'=>6700,
            'sell_unit'=>true,'sell_dozen'=>true,'sell_box'=>false,'active'=>true],$c);
    }

    public function test_price_change_is_logged_with_before_and_after(): void {
        $admin=User::factory()->create(['role'=>'admin','name'=>'Admin Uno']);
        $this->actingAs($admin);
        $id=$this->postJson('/api/admin/products',$this->product())->assertCreated()->json('id');
        $this->assertDatabaseHas('audit_logs',['action'=>'product.created','subject_type'=>'product','subject_id'=>$id,'user_id'=>$admin->id,'user_name'=>'Admin Uno']);

        // Guardar sin cambios no ensucia la bitácora.
        $this->putJson('/api/admin/products/'.$id,$this->product())->assertOk();
        $this->assertSame(1,DB::table('audit_logs')->where('subject_id',$id)->count());

        $this->putJson('/api/admin/products/'.$id,$this->product(['retail_cents'=>7900,'name'=>'Pelota ficticia grande']))->assertOk();
        $rows=$this->getJson('/api/admin/products/'.$id.'/audit-logs')->assertOk()->json('data');
        $this->assertCount(2,$rows);
        $this->assertSame('product.updated',$rows[0]['action']);
        $this->assertSame('Admin Uno',$rows[0]['user_name']);
        $this->assertContains(['field'=>'retail_cents','from'=>8300,'to'=>7900],$rows[0]['changes']);
        $this->assertContains(['field'=>'name','from'=>'Pelota ficticia','to'=>'Pelota ficticia grande'],$rows[0]['changes']);

        $this->putJson('/api/admin/products/'.$id,$this->product(['retail_cents'=>7900,'name'=>'Pelota ficticia grande','active'=>false]))->assertOk();
        $this->assertSame('product.deactivated',$this->getJson('/api/admin/products/'.$id.'/audit-logs')->json('data.0.action'));

        $this->getJson('/api/admin/audit-logs?category=products&q=grande')->assertOk()->assertJsonCount(2,'data');
        $this->getJson('/api/admin/audit-logs?category=users')->assertOk()->assertJsonCount(0,'data');
    }

    public function test_failed_login_records_email_but_never_password(): void {
        User::factory()->create(['email'=>'cajera@example.test','password'=>Hash::make('Contrasena-correcta-1'),'role'=>'cashier']);
        $this->postJson('/api/login',['email'=>'Cajera@example.test','password'=>'secreto-que-no-debe-quedar'])->assertUnprocessable();
        $this->postJson('/api/login',['email'=>'cajera@example.test','password'=>'Contrasena-correcta-1'])->assertOk();
        $failed=DB::table('audit_logs')->where('action','auth.login_failed')->first();
        $this->assertNotNull($failed);
        $this->assertSame('cajera@example.test',json_decode($failed->meta,true)['email']);
        $this->assertStringNotContainsString('secreto',json_encode(DB::table('audit_logs')->get()));
        $this->assertDatabaseHas('audit_logs',['action'=>'auth.login','subject_type'=>'user']);
        $admin=User::factory()->create(['role'=>'admin']);
        $this->actingAs($admin);
        // La lista general muestra el intento fallido pero no los ingresos normales; el filtro "access" muestra todo.
        $this->assertSame(['auth.login_failed'],array_column($this->getJson('/api/admin/audit-logs')->json('data'),'action'));
        $this->assertCount(2,$this->getJson('/api/admin/audit-logs?category=access')->json('data'));
    }

    public function test_user_changes_and_password_reset_are_logged_without_secrets(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $branchA=DB::table('branches')->insertGetId(['name'=>'Sucursal A']);
        $branchB=DB::table('branches')->insertGetId(['name'=>'Sucursal B']);
        $this->actingAs($admin);
        $id=$this->postJson('/api/admin/users',['name'=>'Cajera Demo','email'=>'demo@example.test','password'=>'Clave-de-prueba-2026','role'=>'cashier'])->assertCreated()->json('id');
        $this->putJson('/api/admin/users/'.$id.'/branches',['branch_ids'=>[$branchA]])->assertOk();
        $this->putJson('/api/admin/users/'.$id.'/branches',['branch_ids'=>[$branchA,$branchB]])->assertOk();
        $this->putJson('/api/admin/users/'.$id,['name'=>'Cajera Demo','email'=>'demo@example.test','role'=>'cashier','active'=>false])->assertOk();
        $this->putJson('/api/admin/users/'.$id.'/password',['password'=>'Otra-clave-de-prueba-2026'])->assertNoContent();

        $actions=DB::table('audit_logs')->where('subject_type','user')->where('subject_id',$id)->orderBy('id')->pluck('action')->all();
        $this->assertSame(['user.created','user.branches_changed','user.branches_changed','user.deactivated','user.password_reset'],$actions);
        $last=DB::table('audit_logs')->where('action','user.branches_changed')->orderByDesc('id')->first();
        $this->assertSame([['field'=>'branches','from'=>['Sucursal A'],'to'=>['Sucursal A','Sucursal B']]],json_decode($last->changes,true));
        $dump=json_encode(DB::table('audit_logs')->get());
        $this->assertStringNotContainsString('Clave-de-prueba',$dump);
        $this->assertStringNotContainsString('Otra-clave',$dump);
    }

    public function test_only_admins_read_it_and_branch_events_follow_assignment(): void {
        $admin=User::factory()->create(['role'=>'admin']); $other=User::factory()->create(['role'=>'admin']);
        $cashier=User::factory()->create(['role'=>'cashier']);
        $mine=DB::table('branches')->insertGetId(['name'=>'Mía']); $foreign=DB::table('branches')->insertGetId(['name'=>'Ajena']);
        DB::table('branch_user')->insert([['branch_id'=>$mine,'user_id'=>$admin->id],['branch_id'=>$foreign,'user_id'=>$other->id]]);
        $this->actingAs($other)->putJson('/api/admin/branches/'.$foreign,['name'=>'Ajena renombrada'])->assertOk();
        $this->actingAs($admin)->putJson('/api/admin/branches/'.$mine,['name'=>'Mía renombrada'])->assertOk();

        $this->actingAs($cashier)->getJson('/api/admin/audit-logs')->assertForbidden();
        $rows=$this->actingAs($admin)->getJson('/api/admin/audit-logs?category=branches')->assertOk()->json('data');
        $this->assertCount(1,$rows);
        $this->assertSame('Mía renombrada',$rows[0]['subject_label']);
        $this->assertSame([['field'=>'name','from'=>'Mía','to'=>'Mía renombrada']],$rows[0]['changes']);
        // No hay rutas para modificar la bitácora.
        $this->actingAs($admin)->deleteJson('/api/admin/audit-logs/'.$rows[0]['id'])->assertNotFound();
        $this->actingAs($admin)->getJson('/api/admin/audit-logs?category=nope')->assertUnprocessable();
    }
}
