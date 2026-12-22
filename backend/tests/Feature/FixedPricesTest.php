<?php
namespace Tests\Feature;

use App\Models\User;
use App\Services\ExchangeRateService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Precio unitario en USD con precios fijados a mano en Bs para casos especiales. */
class FixedPricesTest extends TestCase {
    use RefreshDatabase;

    private function payload(array $extra=[]): array {
        return $extra+['sku'=>'FIJO-1','name'=>'Producto fijo','pricing_mode'=>'usd','cost_usd_cents'=>900,'retail_usd_cents'=>900,'wholesale_usd_cents'=>900,
            'sell_unit'=>true,'sell_dozen'=>false,'sell_box'=>false,'units_per_box'=>null,'active'=>true];
    }

    public function test_fixed_price_survives_rate_change_and_can_return_to_automatic(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $this->actingAs($admin);
        (new ExchangeRateService())->ensureInitialized();
        $id=$this->postJson('/api/admin/products',$this->payload(['retail_fixed_cents'=>13050]))->assertCreated()
            ->assertJsonPath('retail_cents',13050)->assertJsonPath('retail_usd_cents',null)
            ->assertJsonPath('cost_cents',10980)->assertJsonPath('wholesale_cents',11200)
            ->assertJsonPath('price_status','configured')->json('id');
        $this->getJson('/api/admin/product-prices?price_status=configured')->assertOk()->assertJsonPath('status_counts.configured',1);

        (new ExchangeRateService())->applyChanges($admin->id,['retail'=>140000,'wholesale'=>130000]);
        $p=DB::table('products')->find($id);
        $this->assertSame(13050,(int)$p->retail_cents);
        $this->assertSame(11700,(int)$p->wholesale_cents);

        $this->putJson("/api/admin/products/$id",$this->payload())->assertOk()->assertJsonPath('retail_cents',12600)->assertJsonPath('retail_usd_cents',900);
    }

    public function test_fixed_prices_are_validated(): void {
        $this->actingAs(User::factory()->create(['role'=>'admin']));
        $this->postJson('/api/admin/products',$this->payload(['retail_fixed_cents'=>0]))->assertJsonValidationErrors('retail_fixed_cents');
        $this->postJson('/api/admin/products',$this->payload(['cost_fixed_cents'=>'100']))->assertJsonValidationErrors('cost_fixed_cents');
        $this->postJson('/api/admin/products',$this->payload(['wholesale_fixed_cents'=>20000]))->assertJsonValidationErrors('wholesale_usd_cents');
        $this->assertSame(0,DB::table('products')->count());
    }

    public function test_bulk_edit_fixes_one_price_and_keeps_the_rest_automatic(): void {
        $this->actingAs(User::factory()->create(['role'=>'admin']));
        $id=$this->postJson('/api/admin/products',$this->payload())->assertCreated()->json('id');
        $item=['product_id'=>$id,'expected_pricing_version'=>1,'cost_usd_cents'=>1000,'retail_usd_cents'=>1000,'wholesale_usd_cents'=>1000];
        $this->putJson('/api/admin/product-prices/bulk',['items'=>[$item+['wholesale_fixed_cents'=>-1]]])->assertJsonValidationErrors('items.0.wholesale_fixed_cents');
        $this->putJson('/api/admin/product-prices/bulk',['items'=>[$item+['wholesale_fixed_cents'=>12500]]])->assertOk()
            ->assertJsonPath('products.0.wholesale_cents',12500)->assertJsonPath('products.0.wholesale_usd_cents',null)
            ->assertJsonPath('products.0.retail_cents',13600)->assertJsonPath('products.0.cost_cents',12200);
    }
}
