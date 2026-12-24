<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ProductSearchTest extends TestCase
{
    use RefreshDatabase;

    private int $branch;

    protected function setUp(): void
    {
        parent::setUp();
        $admin = User::factory()->create(['role' => 'admin']);
        $this->branch = (int) DB::table('branches')->insertGetId(['name' => 'Central']);
        DB::table('branch_user')->insert(['branch_id' => $this->branch, 'user_id' => $admin->id]);
        foreach ([
            ['AA-0259', 'Camión Transportador Tiburón', 'Vehículos', 'Marca Uno'],
            ['AA-0260', 'Camión de Bomberos', 'Vehículos', 'Marca Uno'],
            ['BB-1', 'Garaje Inventado Hot Wheels', 'Vehículos', 'Marca Dos'],
            ['BB-2', 'Muñeca Barbie Apicultora', 'Muñecas', 'Marca Dos'],
            ['BB-3', 'Casa de Muñecas', 'Muñecas', null],
            ['CC-1', 'Zapato 50% algodón', null, null],
            ['AA-02599', 'Dinosaurio con Sonido', null, 'Tiburón'],
        ] as [$sku, $name, $category, $brand]) {
            DB::table('products')->insert(['sku' => $sku, 'name' => $name, 'category' => $category, 'brand' => $brand, 'retail_cents' => 1000,
                'wholesale_cents' => 900, 'cost_cents' => 500, 'sell_unit' => true, 'sell_dozen' => false, 'sell_box' => false, 'active' => true]);
        }
        $this->actingAs($admin);
    }

    private function search(string $q, string $more = ''): array
    {
        return array_column($this->getJson('/api/admin/products?q='.rawurlencode($q).$more)->assertOk()->json('data'), 'sku');
    }

    public function test_finds_products_despite_order_accents_plurals_and_typos(): void
    {
        foreach ([
            'camion tiburon' => ['AA-0259'], 'TIBURÓN camión' => ['AA-0259'], 'tibu cam' => ['AA-0259'], 'tivuron camion' => ['AA-0259'],
            'camion de bombero' => ['AA-0260'], 'bomebros' => ['AA-0260'],
            'hot wels' => ['BB-1'], 'hotwheels' => ['BB-1'], 'jot wils' => ['BB-1'],
            'varvie' => ['BB-2'], 'barbi apicultora' => ['BB-2'], 'barbie astronauta' => ['BB-2'],
            'dinosario' => ['AA-02599'], '%' => ['CC-1'], 'xyzqw' => [],
        ] as $q => $expected) {
            $this->assertSame($expected, $this->search($q), $q);
        }
    }

    public function test_codes_match_without_dashes_and_exact_ones_come_first(): void
    {
        $this->assertSame(['AA-0259', 'AA-02599'], $this->search('aa0259'));
        $this->assertSame(['AA-0259', 'AA-02599'], $this->search('AA-0259'));
        // Un código que no existe no se reemplaza por otro parecido.
        $this->assertSame([], $this->search('AA-0251'));
        $this->assertSame([], $this->search('7750000000017'));
    }

    public function test_orders_by_similarity_unless_another_order_is_requested(): void
    {
        $this->assertSame(['AA-0259', 'AA-02599'], $this->search('tiburon'));
        $this->assertSame(['BB-3', 'BB-2'], $this->search('muñeca', '&sort=name'));
        $this->assertSame('AA-0260', $this->search('camion', '&sort=newest')[0]);
    }

    public function test_catalog_inventory_and_bulk_prices_use_the_same_search(): void
    {
        foreach (["/api/catalog/products?available_first=1&branch_id={$this->branch}&q=", "/api/branches/{$this->branch}/inventory?q="] as $url) {
            $this->getJson($url.'hot%20wels')->assertOk()->assertJsonPath('total', 1)->assertJsonPath('data.0.sku', 'BB-1');
        }
        $bulk = collect($this->app['router']->getRoutes())->first(fn ($r) => str_ends_with($r->getActionName(), 'AdminBulkPriceController@index'))->uri();
        $rows = fn (string $name) => array_column($this->getJson("/{$bulk}?name=".rawurlencode($name))->assertOk()->json('products.data'), 'sku');
        $this->assertSame(['BB-1'], $rows('hot wels'));
        // El filtro «Nombre» no mira marca ni códigos.
        $this->assertSame(['AA-0259'], $rows('tiburon'));
        $this->assertSame([], $rows('AA-0259'));
    }
}
