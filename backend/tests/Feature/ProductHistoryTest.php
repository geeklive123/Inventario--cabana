<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ProductHistoryTest extends TestCase {
    use RefreshDatabase;

    public function test_create_and_edit_are_recorded_field_by_field(): void {
        $admin=User::factory()->create(['role'=>'admin','name'=>'Anghy']);
        $payload=['sku'=>'H-1','name'=>'Pelota','retail_cents'=>1000,'wholesale_cents'=>900,'sell_unit'=>true,'sell_dozen'=>false,'sell_box'=>false,'active'=>true];
        $id=$this->actingAs($admin)->postJson('/api/admin/products',$payload)->assertCreated()->json('id');
        $this->actingAs($admin)->putJson("/api/admin/products/{$id}",['retail_cents'=>1200,'name'=>'Pelota grande']+$payload)->assertOk();
        // Guardar sin cambios no agrega una entrada vacía.
        $this->actingAs($admin)->putJson("/api/admin/products/{$id}",['retail_cents'=>1200,'name'=>'Pelota grande']+$payload)->assertOk();

        $res=$this->actingAs($admin)->getJson("/api/admin/products/{$id}/changes")->assertOk();
        $res->assertJsonPath('total',2)->assertJsonPath('data.0.action','update')->assertJsonPath('data.0.user_name','Anghy')
            ->assertJsonPath('data.0.changes.retail_cents',[1000,1200])->assertJsonPath('data.0.changes.name',['Pelota','Pelota grande'])
            ->assertJsonPath('data.1.action','create');
        $this->assertArrayNotHasKey('sku',$res->json('data.0.changes'));
    }

    public function test_cashier_cannot_read_history(): void {
        $cashier=User::factory()->create(['role'=>'cashier']);
        $id=DB::table('products')->insertGetId(['sku'=>'H-2','name'=>'X','retail_cents'=>1,'wholesale_cents'=>1]);
        $this->actingAs($cashier)->getJson("/api/admin/products/{$id}/changes")->assertForbidden();
    }
}
