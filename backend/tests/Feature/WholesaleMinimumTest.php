<?php
namespace Tests\Feature;

use App\Models\User;
use App\Services\PosService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** El mínimo mayorista es propio de cada producto: 3 por defecto, 12 en otros. */
class WholesaleMinimumTest extends TestCase {
    use RefreshDatabase;

    private function product(string $sku, ?int $min=null): int {
        $row=['sku'=>$sku,'name'=>'Producto '.$sku,'retail_cents'=>1000,'wholesale_cents'=>800,'sell_unit'=>true,'sell_dozen'=>true];
        if ($min !== null) $row['wholesale_min_units']=$min;
        return DB::table('products')->insertGetId($row);
    }

    public function test_quote_uses_each_product_minimum(): void {
        $b=DB::table('branches')->insertGetId(['name'=>'Central']);
        $this->product('POR-DEFECTO');
        $this->product('DESDE-12',12);
        $pos=app(PosService::class);
        $line=fn($sku,$n,$presentation='unit')=>[['sku'=>$sku,'presentation'=>$presentation,'quantity'=>$n]];

        $default=$pos->quote($b,$line('POR-DEFECTO',3))['lines'][0];
        $this->assertSame('wholesale',$default['price_tier']);
        $this->assertSame(3,$default['wholesale_min_units']);
        $this->assertSame(800,$default['unit_price_cents']);

        $eleven=$pos->quote($b,$line('DESDE-12',11))['lines'][0];
        $this->assertSame('retail',$eleven['price_tier']);
        $this->assertSame(12,$eleven['wholesale_min_units']);
        $this->assertSame(11000,$eleven['subtotal_cents']);

        $dozen=$pos->quote($b,$line('DESDE-12',1,'dozen'))['lines'][0];
        $this->assertSame('wholesale',$dozen['price_tier']);
        $this->assertSame(9600,$dozen['subtotal_cents']);
    }

    public function test_admin_saves_and_reads_the_minimum(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $payload=['sku'=>'NUEVO-1','name'=>'Pelota','retail_cents'=>1000,'wholesale_cents'=>900,'sell_unit'=>true,'sell_dozen'=>false,'sell_box'=>false,'active'=>true,'wholesale_min_units'=>12];
        $created=$this->actingAs($admin)->postJson('/api/admin/products',$payload)->assertCreated()->json();
        $this->assertSame(12,$created['wholesale_min_units']);

        // Una edición sin el campo conserva el mínimo guardado.
        unset($payload['wholesale_min_units']);
        $this->actingAs($admin)->putJson('/api/admin/products/'.$created['id'],$payload)->assertOk()->assertJsonPath('wholesale_min_units',12);

        $this->actingAs($admin)->postJson('/api/admin/products',['sku'=>'NUEVO-2','wholesale_min_units'=>0]+$payload)
            ->assertUnprocessable()->assertJsonValidationErrors('wholesale_min_units');
    }
}
