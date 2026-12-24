<?php
namespace Tests\Feature;

use App\Models\User;
use App\Services\RoleSections;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class RoleSectionsTest extends TestCase {
    use RefreshDatabase;

    private function as(string $role): User {
        $user=User::factory()->create(['role'=>$role]);
        $this->actingAs($user);
        return $user;
    }

    private function register(User $user, string $name='Caja'): int {
        $branch=DB::table('branches')->where('name','Central')->value('id') ?? DB::table('branches')->insertGetId(['name'=>'Central']);
        DB::table('branch_user')->insertOrIgnore(['branch_id'=>$branch,'user_id'=>$user->id]);
        return DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>$name]);
    }

    private function open(int $register, string $key) {
        return $this->withHeader('Idempotency-Key',$key)->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>1000]);
    }

    public function test_defaults_and_only_admin_can_change_them(): void {
        $this->as('admin');
        $this->assertEqualsCanonicalizing(['catalog','edit-prices','users','dashboard','pos-quick-price','returns','bulk-prices','product-labels','reports','exchange-rates','qr-review','branches','audit-log','print'],$this->getJson('/api/me')->json('sections'));
        $matrix=$this->getJson('/api/admin/role-sections')->assertOk();
        $this->assertSame(['admin','warehouse','cashier'],array_column($matrix->json('roles'),'key'));
        $this->assertCount(17,$matrix->json('views'));
        $this->assertCount(17,$matrix->json('roles.0.cells'));
        foreach (['cashier','warehouse'] as $role) {
            $this->as($role);
            $this->getJson('/api/admin/role-sections')->assertForbidden();
            $this->putJson('/api/admin/role-sections',['role'=>$role,'section'=>'audit-log','enabled'=>true])->assertForbidden();
        }
        $this->assertDatabaseCount('role_sections',0);
    }

    public function test_only_listed_sections_can_change(): void {
        $this->as('admin');
        foreach ([['cashier','users'],['cashier','reports'],['warehouse','pos'],['admin','edit-prices'],['cashier','pos'],['admin','users'],['admin','catalog'],['otro','pos'],['custom-99','pos']] as [$role,$section])
            $this->putJson('/api/admin/role-sections',['role'=>$role,'section'=>$section,'enabled'=>true])->assertUnprocessable();
        $this->putJson('/api/admin/role-sections',['role'=>'admin','section'=>'pos'])->assertUnprocessable();
        // Una fila ajena a la lista no da acceso.
        DB::table('role_sections')->insert(['role'=>'cashier','section'=>'users','enabled'=>true]);
        $this->assertFalse(app(RoleSections::class)->allows('cashier','users'));
    }

    public function test_server_enforces_what_is_turned_on_and_off(): void {
        $sections=app(RoleSections::class);
        $label=['name'=>'Mattel'];
        $this->as('warehouse');
        $this->getJson('/api/admin/audit-logs')->assertForbidden();
        $this->postJson('/api/admin/exchange-rates/preview',[])->assertForbidden();
        $this->getJson('/api/admin/product-prices')->assertForbidden();
        $this->postJson('/api/admin/product-labels/brand',$label)->assertCreated();
        foreach (['audit-log','exchange-rates','bulk-prices'] as $view) $sections->set('warehouse',$view,true);
        $sections->set('warehouse','product-labels',false);
        DB::table('audit_logs')->update(['ip'=>'10.0.0.9']);
        $this->getJson('/api/admin/audit-logs')->assertOk()->assertJsonPath('data.0.ip',null);
        $this->postJson('/api/admin/exchange-rates/preview',[])->assertUnprocessable();
        $this->getJson('/api/admin/product-prices')->assertOk();
        $this->postJson('/api/admin/product-labels/brand',['name'=>'Lego'])->assertForbidden();
        $this->getJson('/api/admin/product-labels/brand')->assertOk();
        $this->getJson('/api/admin/users')->assertForbidden();

        $this->as('admin');
        $this->getJson('/api/admin/print-devices')->assertOk();
        $sections->set('admin','print',false);
        $this->getJson('/api/admin/print-devices')->assertForbidden();
        $this->getJson('/api/admin/role-sections')->assertOk();
    }

    public function test_admin_opens_a_register_only_with_pos_on_and_can_always_close_it(): void {
        $admin=$this->as('admin');
        $register=$this->register($admin);
        $this->open($register,'abrir-0001')->assertForbidden();
        $this->putJson('/api/admin/role-sections',['role'=>'admin','section'=>'pos','enabled'=>true])->assertOk();
        $this->assertDatabaseHas('audit_logs',['action'=>'role.section_enabled','subject_label'=>'Punto de venta para Administrador']);
        $session=$this->open($register,'abrir-0002')->assertCreated()->json('session_id');
        $this->putJson('/api/admin/role-sections',['role'=>'admin','section'=>'pos','enabled'=>false])->assertOk();
        $this->getJson('/api/me')->assertJsonPath('has_open_register',true)->assertJsonMissing(['pos']);
        $this->withHeader('Idempotency-Key','cerrar-0001')->postJson("/api/register-sessions/{$session}/close",['counted_cents'=>1000])->assertSuccessful();
        $this->getJson('/api/me')->assertJsonPath('has_open_register',false);

        $cashier=$this->as('cashier');
        $this->open($this->register($cashier,'Caja 2'),'abrir-0003')->assertCreated();
    }

    public function test_pending_migration_does_not_block_anyone(): void {
        Schema::drop('role_sections');
        Schema::drop('custom_roles');
        $this->as('cashier');
        $this->getJson('/api/me')->assertOk()->assertJsonPath('sections',['pos','shift','qr-payments','catalog']);
    }

    private function custom(string $name, string $base): string {
        $this->postJson('/api/admin/roles',['name'=>$name,'base'=>$base])->assertCreated();
        return 'custom-'.DB::table('custom_roles')->where('name',$name)->value('id');
    }

    public function test_custom_role_starts_like_its_base_and_changes_apart(): void {
        $this->as('admin');
        $this->putJson('/api/admin/role-sections',['role'=>'cashier','section'=>'audit-log','enabled'=>true])->assertOk();
        $key=$this->custom('Supervisora','cashier');
        $this->putJson('/api/admin/role-sections',['role'=>$key,'section'=>'qr-payments','enabled'=>false])->assertOk();
        $this->postJson('/api/admin/role-sections/reset')->assertOk();
        $sections=app(RoleSections::class);
        $this->assertFalse($sections->allows('cashier','audit-log'));
        $this->assertTrue($sections->allows('cashier','qr-payments'));
        $this->assertTrue($sections->allows($key,'audit-log'));
        $this->assertFalse($sections->allows($key,'qr-payments'));

        $user=$this->postJson('/api/admin/users',['name'=>'Ana Flores','email'=>'ana@example.test','role'=>$key,'password'=>'cuatro palabras al azar'])
            ->assertCreated()->assertJsonPath('role','cashier')->assertJsonPath('role_name','Supervisora')->json('id');
        $id=(int)substr($key,7);
        $this->deleteJson("/api/admin/roles/$id")->assertUnprocessable();
        $this->actingAs(User::find($user));
        $this->getJson('/api/me')->assertJsonPath('role_name','Supervisora');
        $this->getJson('/api/admin/audit-logs')->assertOk();
        $this->getJson('/api/admin/exchange-rates')->assertForbidden();
        $this->getJson('/api/admin/products')->assertForbidden();

        $this->as('admin');
        $this->putJson("/api/admin/roles/$id",['name'=>'Jefa de caja'])->assertOk();
        $this->putJson("/api/admin/users/$user",['name'=>'Ana Flores','email'=>'ana@example.test','role'=>'cashier','active'=>true])
            ->assertOk()->assertJsonPath('custom_role_id',null)->assertJsonPath('role_name','Cajera');
        $this->deleteJson("/api/admin/roles/$id")->assertOk();
        $this->assertDatabaseMissing('role_sections',['role'=>$key]);
        $this->putJson("/api/admin/users/$user",['name'=>'Ana Flores','email'=>'ana@example.test','role'=>$key,'active'=>true])->assertUnprocessable();
        foreach (['role.created','role.renamed','role.deleted','role.reset'] as $action) $this->assertDatabaseHas('audit_logs',['action'=>$action]);
    }

    public function test_custom_role_names_are_checked(): void {
        $this->as('admin');
        $this->custom('Supervisora','cashier');
        foreach ([['supervisora','cashier'],['CAJERA','cashier'],['','cashier'],['Otro rol','dueño']] as [$name,$base])
            $this->postJson('/api/admin/roles',['name'=>$name,'base'=>$base])->assertUnprocessable();
    }

    public function test_role_based_on_admin_never_manages_accounts(): void {
        $admin=$this->as('admin');
        $key=$this->custom('Encargada de tienda','admin');
        $this->putJson('/api/admin/role-sections',['role'=>$key,'section'=>'users','enabled'=>true])->assertUnprocessable();
        foreach (['dashboard','reports','branches','qr-review'] as $view)
            $this->putJson('/api/admin/role-sections',['role'=>$key,'section'=>$view,'enabled'=>false])->assertOk();
        // El único Administrador no puede pasarse a un rol creado.
        $this->putJson("/api/admin/users/{$admin->id}",['name'=>$admin->name,'email'=>$admin->email,'role'=>$key,'active'=>true])->assertUnprocessable();

        $user=User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Central']);
        DB::table('users')->where('id',$user->id)->update(['custom_role_id'=>(int)substr($key,7)]);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$user->id]);
        $this->actingAs($user->fresh());
        $day='from=2026-12-01&to=2026-12-02';
        $this->postJson('/api/admin/users',[])->assertForbidden();
        $this->putJson("/api/admin/users/{$user->id}",[])->assertForbidden();
        $this->putJson("/api/admin/users/{$admin->id}/password",[])->assertForbidden();
        $this->putJson('/api/admin/role-sections',['role'=>$key,'section'=>'reports','enabled'=>true])->assertForbidden();
        $this->postJson('/api/admin/role-sections/reset')->assertForbidden();
        $this->postJson('/api/admin/branches',['name'=>'Otra'])->assertForbidden();
        $this->getJson('/api/admin/bank-settings')->assertForbidden();
        $this->getJson("/api/branches/$branch/reports/sales?$day")->assertForbidden();
        $this->getJson('/api/admin/products')->assertOk();

        // Si su rol desapareciera, se queda sin vistas: no recupera las de administración.
        DB::table('custom_roles')->delete();
        $this->getJson('/api/me')->assertJsonPath('sections',[]);
        $this->getJson('/api/admin/audit-logs')->assertForbidden();
    }

    public function test_warehouse_sees_sales_reports_only_with_the_view_on(): void {
        $user=$this->as('warehouse');
        $branch=DB::table('branches')->insertGetId(['name'=>'Central']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$user->id]);
        $url="/api/branches/$branch/reports/stagnant-products?from=2026-12-01&to=2026-12-02";
        $this->getJson($url)->assertForbidden();
        app(RoleSections::class)->set('warehouse','reports',true);
        $this->getJson($url)->assertOk();
    }

    public function test_cashier_gets_exchange_rates_only_with_the_view_on(): void {
        $this->as('cashier');
        $this->getJson('/api/admin/exchange-rates')->assertForbidden();
        app(RoleSections::class)->set('cashier','exchange-rates',true);
        $this->getJson('/api/admin/exchange-rates')->assertOk();
        $this->getJson('/api/admin/products')->assertForbidden();
    }
}
