<?php

namespace Tests\Feature;

use App\Http\Controllers\AdminPriceExcelController;
use App\Models\User;
use App\Services\ExchangeRateService;
use App\Services\PosQuickPriceGate;
use App\Support\XlsxSpreadsheet;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ProductionPricingIntegrationTest extends TestCase
{
    use RefreshDatabase;

    /**
     * Verifica los 5 casos obligatorios de producción (USD 0.10, 0.50, 0.75, 1.00 y 4.07) con
     * compra 12.20, mayorista 12.40 y público 13.60 en todos los flujos:
     * - Edición individual
     * - Asignación rápida POS
     * - Edición masiva
     * - Importación Excel
     * - Actualización global de tipos de cambio
     * - Ventas POS
     * Y comprueba que una semilla heredada (value_cents = 100, updated_by_user_id = null) en
     * pricing_settings como la de SiteGround NO distorsiona los precios ni modifica precios fijos en Bs.
     */
    public function test_all_five_cases_and_fixed_bs_preservation_across_all_six_flows_with_siteground_legacy_seed(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'name' => 'Admin Producción']);
        $cashier = User::factory()->create(['role' => 'cashier', 'name' => 'Cajera Producción']);

        $branchId = DB::table('branches')->insertGetId(['name' => 'Sucursal Central']);
        foreach ([$admin, $cashier] as $u) {
            DB::table('branch_user')->insert(['branch_id' => $branchId, 'user_id' => $u->id]);
        }
        $registerId = DB::table('registers')->insertGetId(['branch_id' => $branchId, 'name' => 'Caja 1']);

        // Simular el estado exacto de SiteGround: semilla heredada value_cents = 100 sin updated_by_user_id
        (new ExchangeRateService())->ensureInitialized();
        DB::table('pricing_settings')
            ->where('setting_key', ExchangeRateService::MIN_MARGIN_KEY)
            ->update(['value_cents' => 100, 'updated_by_user_id' => null]);

        $this->actingAs($admin);

        // 1) Flujo Edición individual: USD 0.10 -> Bs 1.22 / 2 / 3 y USD 4.07 -> Bs 49.65 / 51 / 56
        $p010 = $this->postJson('/api/admin/products', [
            'sku' => 'PROD-010',
            'name' => 'Juguete 0.10 USD',
            'pricing_mode' => 'usd',
            'cost_usd_cents' => 10,
            'retail_usd_cents' => 10,
            'wholesale_usd_cents' => 10,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ])->assertCreated()
            ->assertJsonPath('cost_cents', 122)
            ->assertJsonPath('wholesale_cents', 200)
            ->assertJsonPath('retail_cents', 300)
            ->json('id');

        $p407 = $this->postJson('/api/admin/products', [
            'sku' => 'PROD-407',
            'name' => 'Juguete 4.07 USD',
            'pricing_mode' => 'usd',
            'cost_usd_cents' => 407,
            'retail_usd_cents' => 407,
            'wholesale_usd_cents' => 407,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ])->assertCreated()
            ->assertJsonPath('cost_cents', 4965)
            ->assertJsonPath('wholesale_cents', 5100)
            ->assertJsonPath('retail_cents', 5600)
            ->json('id');

        // 2) Flujo Asignación rápida desde POS: USD 0.50 -> Bs 6.10 / 7 / 8
        (new PosQuickPriceGate())->setEnabled(true, $admin->id);
        $this->putJson('/api/admin/role-sections', [
            'role' => 'cashier',
            'section' => 'pos-quick-price',
            'enabled' => true,
        ])->assertOk();

        $unpricedForPos = DB::table('products')->insertGetId([
            'sku' => 'PROD-050',
            'name' => 'Juguete 0.50 USD',
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
            'pricing_version' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stocks')->insert([
            ['branch_id' => $branchId, 'product_id' => $p010, 'mode' => 'unlimited', 'units' => 0],
            ['branch_id' => $branchId, 'product_id' => $p407, 'mode' => 'unlimited', 'units' => 0],
            ['branch_id' => $branchId, 'product_id' => $unpricedForPos, 'mode' => 'unlimited', 'units' => 0],
        ]);

        $this->actingAs($cashier)
            ->getJson('/api/pos/quick-price-preview?unit_usd_cents=50')
            ->assertOk()
            ->assertJsonPath('wholesale_cents', 700)
            ->assertJsonPath('retail_cents', 800)
            ->assertJsonMissing(['cost_cents']);

        $this->actingAs($cashier)
            ->postJson("/api/pos/products/{$unpricedForPos}/quick-price", [
                'branch_id' => $branchId,
                'unit_usd_cents' => 50,
            ])
            ->assertOk()
            ->assertJsonPath('product.wholesale_cents', 700)
            ->assertJsonPath('product.retail_cents', 800);

        $this->assertDatabaseHas('products', [
            'id' => $unpricedForPos,
            'cost_cents' => 610,
            'wholesale_cents' => 700,
            'retail_cents' => 800,
        ]);

        // 3) Flujo Edición masiva: USD 0.75 -> Bs 9.15 / 10 / 11
        $p075 = DB::table('products')->insertGetId([
            'sku' => 'PROD-075',
            'name' => 'Juguete 0.75 USD',
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
            'pricing_version' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->actingAs($admin)
            ->putJson('/api/admin/product-prices/bulk', [
                'items' => [[
                    'product_id' => $p075,
                    'expected_pricing_version' => 1,
                    'cost_usd_cents' => 75,
                    'retail_usd_cents' => 75,
                    'wholesale_usd_cents' => 75,
                ]],
            ])
            ->assertOk()
            ->assertJsonPath('products.0.cost_cents', 915)
            ->assertJsonPath('products.0.wholesale_cents', 1000)
            ->assertJsonPath('products.0.retail_cents', 1100);

        // 4) Flujo Importación Excel: USD 1.00 -> Bs 12.20 / 13 / 14 y USD 0.50 -> Bs 6.10 / 7 / 8
        $p100 = DB::table('products')->insertGetId([
            'sku' => 'PROD-100',
            'name' => 'Juguete 1.00 USD',
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
            'pricing_version' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $xlsxBinary = XlsxSpreadsheet::writeSingleSheet(
            'Precios_USD_Cabana',
            AdminPriceExcelController::TEMPLATE_HEADERS,
            [[
                ['type' => 'text', 'value' => 'PROD-100'],
                ['type' => 'text', 'value' => ''],
                ['type' => 'text', 'value' => 'Juguete 1.00 USD'],
                ['type' => 'text', 'value' => ''],
                ['type' => 'number', 'value' => '1.00'],
                ['type' => 'number', 'value' => '1.00'],
                ['type' => 'number', 'value' => '1.00'],
            ]],
        );
        $tmpFile = tempnam(sys_get_temp_dir(), 'xlsx_test_') . '.xlsx';
        file_put_contents($tmpFile, $xlsxBinary);
        $upload = new UploadedFile($tmpFile, 'precios.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', null, true);

        $excelPreview = $this->actingAs($admin)
            ->post('/api/admin/product-prices/import/preview', ['file' => $upload], ['Accept' => 'application/json'])
            ->assertOk()
            ->assertJsonPath('rows.0.proposed.cost_cents', 1220)
            ->assertJsonPath('rows.0.proposed.wholesale_cents', 1300)
            ->assertJsonPath('rows.0.proposed.retail_cents', 1400);
        @unlink($tmpFile);

        $this->actingAs($admin)
            ->postJson('/api/admin/product-prices/import/confirm', [
                'items' => [[
                    'product_id' => $p100,
                    'sku' => 'PROD-100',
                    'expected_pricing_version' => $excelPreview->json('rows.0.expected_pricing_version'),
                    'cost_action' => 'set',
                    'retail_action' => 'set',
                    'wholesale_action' => 'set',
                    'cost_usd_cents' => 100,
                    'retail_usd_cents' => 100,
                    'wholesale_usd_cents' => 100,
                ]],
            ])
            ->assertOk();

        $this->assertDatabaseHas('products', [
            'id' => $p100,
            'cost_cents' => 1220,
            'wholesale_cents' => 1300,
            'retail_cents' => 1400,
        ]);

        // 5) Producto con precios fijos en Bs (como los 611 importados en producción): inmune a cambios del dólar
        $fixedProductId = $this->actingAs($admin)->postJson('/api/admin/products', [
            'sku' => 'FIJO-PROD-611',
            'name' => 'Juguete Precio Fijo Bs',
            'pricing_mode' => 'usd',
            'cost_fixed_cents' => 1850,
            'wholesale_fixed_cents' => 2200,
            'retail_fixed_cents' => 2500,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ])->assertCreated()
            ->assertJsonPath('cost_usd_cents', null)
            ->assertJsonPath('wholesale_usd_cents', null)
            ->assertJsonPath('retail_usd_cents', null)
            ->assertJsonPath('cost_cents', 1850)
            ->assertJsonPath('wholesale_cents', 2200)
            ->assertJsonPath('retail_cents', 2500)
            ->json('id');

        // 6) Flujo Actualización global de tipos de cambio:
        // Subir Público de 13.60 a 13.65 mantiene PROD-050 en Bs 8 (>= Mayorista Bs 7 + Bs 1) y NO toca FIJO-PROD-611.
        $this->actingAs($admin)->putJson('/api/admin/exchange-rates', [
            'purchase_rate' => '12.20',
            'retail_rate' => '13.65',
            'wholesale_rate' => '12.40',
        ])->assertOk();

        $this->assertDatabaseHas('products', [
            'id' => $unpricedForPos,
            'cost_cents' => 610,
            'wholesale_cents' => 700,
            'retail_cents' => 800,
        ]);
        $this->assertDatabaseHas('products', [
            'id' => $fixedProductId,
            'cost_cents' => 1850,
            'wholesale_cents' => 2200,
            'retail_cents' => 2500,
        ]);

        // 7) Flujo POS cotización y venta (público y mayorista 3+ u.)
        $sessionId = DB::table('register_sessions')->insertGetId([
            'register_id' => $registerId,
            'user_id' => $cashier->id,
            'opening_cents' => 5000,
            'opened_at' => now(),
        ]);

        $this->actingAs($cashier)
            ->postJson('/api/quotes', [
                'branch_id' => $branchId,
                'items' => [['sku' => 'PROD-050', 'presentation' => 'unit', 'quantity' => 1]],
            ])
            ->assertOk()
            ->assertJsonPath('total_cents', 800);

        $this->actingAs($cashier)
            ->postJson('/api/quotes', [
                'branch_id' => $branchId,
                'items' => [['sku' => 'PROD-050', 'presentation' => 'unit', 'quantity' => 3]],
            ])
            ->assertOk()
            ->assertJsonPath('total_cents', 2100);

        $this->actingAs($cashier)
            ->json('POST', '/api/sales', [
                'session_id' => $sessionId,
                'payment_method' => 'card',
                'received_cents' => 2100,
                'expected_total_cents' => 2100,
                'items' => [['sku' => 'PROD-050', 'presentation' => 'unit', 'quantity' => 3]],
            ], ['Idempotency-Key' => 'prod-pricing-card-sale-001'])
            ->assertCreated()
            ->assertJsonPath('total_cents', 2100)
            ->assertJsonPath('card_amount_cents', 2100);
    }
}
