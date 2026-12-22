<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ProductLabelsTest extends TestCase {
    use RefreshDatabase;

    private function product(string $sku, ?string $category=null, ?string $brand=null): int {
        return DB::table('products')->insertGetId(['sku'=>$sku,'name'=>'Producto '.$sku,'retail_cents'=>1000,'wholesale_cents'=>800,'category'=>$category,'brand'=>$brand]);
    }

    public function test_create_lists_unused_labels_and_rejects_duplicates(): void {
        $this->actingAs(User::factory()->create(['role'=>'admin']));
        $this->product('A','Muñecas');
        $this->postJson('/api/admin/product-labels/category',['name'=>' Peluches '])->assertCreated()
            ->assertExactJson([['name'=>'Muñecas','products'=>1,'is_default'=>false],['name'=>'Peluches','products'=>0,'is_default'=>false]]);
        $this->getJson('/api/admin/product-categories')->assertOk()->assertJsonFragment(['name'=>'Peluches','products'=>0]);
        $this->postJson('/api/admin/product-labels/category',['name'=>'munecas'])->assertJsonValidationErrors('name');
        $this->postJson('/api/admin/product-labels/category',['name'=>'  '])->assertJsonValidationErrors('name');
        $this->postJson('/api/admin/product-labels/sku',['name'=>'Otro'])->assertNotFound();
    }

    public function test_rename_and_merge_update_products_and_audit(): void {
        $this->actingAs(User::factory()->create(['role'=>'admin']));
        $a=$this->product('A','Autos'); $b=$this->product('B','Vehículos'); $c=$this->product('C','Peluches');
        $this->putJson('/api/admin/product-labels/category',['name'=>'Autos','new_name'=>'Carros'])->assertOk()->assertJsonPath('moved',1);
        $this->assertSame('Carros',DB::table('products')->find($a)->category);
        $this->putJson('/api/admin/product-labels/category',['name'=>'Carros','new_name'=>'vehiculos'])->assertJsonValidationErrors('new_name');
        $this->assertSame('Carros',DB::table('products')->find($a)->category);
        $this->putJson('/api/admin/product-labels/category',['name'=>'Carros','new_name'=>'vehiculos','merge'=>true])->assertOk()->assertJsonCount(2,'labels');
        $this->assertSame('Vehículos',DB::table('products')->find($a)->category);
        $this->assertSame('Peluches',DB::table('products')->find($c)->category);
        $this->assertSame(['product.category_renamed','product.category_merged'],DB::table('audit_logs')->orderBy('id')->pluck('action')->all());
        $this->putJson('/api/admin/product-labels/category',['name'=>'Vehículos','new_name'=>'VEHÍCULOS'])->assertOk();
        $this->assertSame('VEHÍCULOS',DB::table('products')->find($b)->category);
    }

    public function test_remove_requires_destination_when_in_use(): void {
        $this->actingAs(User::factory()->create(['role'=>'admin']));
        $a=$this->product('A',null,'Mattel');
        $url='/api/admin/product-labels/brand/remove';
        $this->postJson($url,['name'=>'Mattel'])->assertJsonValidationErrors('move_to');
        $this->postJson($url,['name'=>'Mattel','move_to'=>'No existe'])->assertJsonValidationErrors('move_to');
        $this->assertSame('Mattel',DB::table('products')->find($a)->brand);
        $this->postJson($url,['name'=>'Mattel','move_to'=>'Genérico'])->assertOk()
            ->assertExactJson(['moved'=>1,'labels'=>[['name'=>'Genérico','products'=>1,'is_default'=>true]]]);
        $this->assertSame('Genérico',DB::table('products')->find($a)->brand);
        $b=$this->product('B','Autos');
        $this->postJson('/api/admin/product-labels/category/remove',['name'=>'Autos','move_to'=>null])->assertOk();
        $this->assertNull(DB::table('products')->find($b)->category);
    }

    public function test_default_brand_is_protected_and_cashier_has_no_access(): void {
        $this->actingAs(User::factory()->create(['role'=>'admin']));
        $this->putJson('/api/admin/product-labels/brand',['name'=>'Genérico','new_name'=>'Otra'])->assertJsonValidationErrors('name');
        $this->postJson('/api/admin/product-labels/brand/remove',['name'=>'Genérico'])->assertJsonValidationErrors('name');
        $this->actingAs(User::factory()->create(['role'=>'cashier']));
        $this->getJson('/api/admin/product-labels/brand')->assertForbidden();
        $this->postJson('/api/admin/product-labels/brand',['name'=>'Mattel'])->assertForbidden();
    }

    public function test_product_accepts_box_of_one_unit(): void {
        $this->actingAs(User::factory()->create(['role'=>'admin']));
        $this->postJson('/api/admin/products',['sku'=>'CAJA-1','name'=>'Caja de uno','brand'=>'Genérico','pricing_mode'=>'usd','retail_usd_cents'=>900,'wholesale_usd_cents'=>900,'cost_usd_cents'=>900,
            'sell_unit'=>true,'sell_dozen'=>false,'sell_box'=>true,'units_per_box'=>1,'active'=>true])->assertCreated()->assertJsonPath('units_per_box',1);
    }
}
