<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class GlobalExchangeRateRecalculationTest extends TestCase
{
    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->artisan('migrate:fresh')->assertSuccessful();

        $adminId = DB::table('users')->insertGetId([
            'name' => 'Admin Tipos Cambio',
            'email' => 'admin.fx@cabana.test',
            'password' => bcrypt('Secret123456!'),
            'role' => 'admin',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $this->admin = User::findOrFail($adminId);
    }

    public function test_changing_public_rate_updates_only_retail_bs_on_usd_linked_products_atomically(): void
    {
        // 1) Producto vinculado a USD: 9.00 USD en los tres precios
        // Con TC iniciales (Compra 12.20, Público 13.60, Mayorista 12.40):
        // Costo Bs = 109.80 (10980), Público Bs = 123 (12300), Mayorista Bs = 112 (11200).
        $createRes = $this->actingAs($this->admin)->postJson('/api/admin/products', [
            'sku' => 'FX-001',
            'factory_code' => 'FAB-FX1',
            'name' => 'Juguete Vinculado USD',
            'description' => null,
            'category' => 'Didáctico',
            'brand' => 'Cabana',
            'pricing_mode' => 'usd',
            'cost_usd_cents' => 900,
            'retail_usd_cents' => 900,
            'wholesale_usd_cents' => 900,
            'image_urls' => [],
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'units_per_box' => null,
            'active' => true,
        ])->assertCreated();

        $usdProductId = (int) $createRes->json('id');
        $this->assertSame(10980, $createRes->json('cost_cents'));
        $this->assertSame(12300, $createRes->json('retail_cents'));
        $this->assertSame(11200, $createRes->json('wholesale_cents'));

        // 2) Producto histórico en Bs (no vinculado a USD): no debe alterarse
        $legacyId = DB::table('products')->insertGetId([
            'sku' => 'LEG-BS-1',
            'name' => 'Producto Histórico Bs',
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'cost_cents' => 1800,
            'retail_cents' => 2500,
            'wholesale_cents' => 2000,
            'active' => true,
            'pricing_version' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 3) Producto sin precios (pendiente): debe continuar en null, nunca 0
        $unpricedId = DB::table('products')->insertGetId([
            'sku' => 'SIN-PRECIO-FX',
            'name' => 'Producto Sin Precio',
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'cost_cents' => null,
            'retail_cents' => null,
            'wholesale_cents' => null,
            'active' => true,
            'pricing_version' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 4) Vista previa cambiando SOLO Tipo de cambio Público de 13.60 -> 14.00
        $preview = $this->actingAs($this->admin)->postJson('/api/admin/exchange-rates/preview', [
            'purchase_rate' => '12.20',
            'retail_rate' => '14.00',
            'wholesale_rate' => '12.40',
        ])->assertOk();

        $this->assertTrue($preview->json('has_changes'));
        $this->assertSame(['retail'], $preview->json('changed_types'));
        $this->assertSame(1, $preview->json('total_distinct_affected_products'));
        $this->assertSame(0, $preview->json('rates.purchase.affected_products_count'));
        $this->assertSame(1, $preview->json('rates.retail.affected_products_count'));
        $this->assertSame(0, $preview->json('rates.wholesale.affected_products_count'));
        $this->assertSame(12300, $preview->json('rates.retail.samples.0.previous_bs_cents'));
        $this->assertSame(12600, $preview->json('rates.retail.samples.0.new_bs_cents'));

        // 5) Aplicar cambio global con protección optimista
        $apply = $this->actingAs($this->admin)->putJson('/api/admin/exchange-rates', [
            'purchase_rate' => '12.20',
            'retail_rate' => '14.00',
            'wholesale_rate' => '12.40',
            'note' => 'Ajuste comercial dólar público a 14.00',
            'expected_previous_scaled' => $preview->json('expected_previous_scaled'),
        ])->assertOk();

        $this->assertSame(['retail'], $apply->json('updated_types'));
        $this->assertSame(1, $apply->json('total_distinct_updated_products'));
        $this->assertSame('14.00', $apply->json('rates.retail.rate_decimal'));
        $this->assertSame('12.20', $apply->json('rates.purchase.rate_decimal'));
        $this->assertSame('12.40', $apply->json('rates.wholesale.rate_decimal'));

        // Verificar producto USD: Público pasó de Bs 123 a Bs 126; Mayorista (Bs 112) y Costo (Bs 109.80) intactos
        $updatedUsd = DB::table('products')->where('id', $usdProductId)->first();
        $this->assertSame(10980, (int) $updatedUsd->cost_cents);
        $this->assertSame(12600, (int) $updatedUsd->retail_cents);
        $this->assertSame(11200, (int) $updatedUsd->wholesale_cents);
        $this->assertSame(2, (int) $updatedUsd->pricing_version);

        // Verificar producto histórico Bs: intacto
        $legacyAfter = DB::table('products')->where('id', $legacyId)->first();
        $this->assertSame(1800, (int) $legacyAfter->cost_cents);
        $this->assertSame(2500, (int) $legacyAfter->retail_cents);
        $this->assertSame(2000, (int) $legacyAfter->wholesale_cents);
        $this->assertNull($legacyAfter->retail_usd_cents);

        // Verificar producto sin precios: sigue null (no 0)
        $unpricedAfter = DB::table('products')->where('id', $unpricedId)->first();
        $this->assertNull($unpricedAfter->cost_cents);
        $this->assertNull($unpricedAfter->retail_cents);
        $this->assertNull($unpricedAfter->wholesale_cents);

        // Verificar auditoría de tipo de cambio y de precios
        $this->assertSame(1, DB::table('exchange_rate_logs')->where('rate_type', 'retail')->count());
        $this->assertSame(0, DB::table('exchange_rate_logs')->where('rate_type', 'wholesale')->count());
        $this->assertSame(
            1,
            DB::table('product_price_audits')
                ->where('product_id', $usdProductId)
                ->where('source', 'exchange_rate')
                ->count(),
        );

        // 6) Reintentar con expected_previous_scaled desactualizado devuelve 409
        $this->actingAs($this->admin)->putJson('/api/admin/exchange-rates', [
            'purchase_rate' => '12.20',
            'retail_rate' => '14.50',
            'wholesale_rate' => '12.40',
            'expected_previous_scaled' => [
                'purchase' => 122000,
                'retail' => 136000, // obsoleto: vigente es 140000
                'wholesale' => 124000,
            ],
        ])->assertStatus(409);
    }
}
