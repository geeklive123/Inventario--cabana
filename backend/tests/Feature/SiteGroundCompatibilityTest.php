<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class SiteGroundCompatibilityTest extends TestCase
{
    use RefreshDatabase;

    public function test_local_print_jobs_migration_has_no_sqlite_or_path_lock_and_is_idempotent(): void
    {
        $this->assertTrue(Schema::hasTable('local_print_jobs'));
        $this->assertTrue(Schema::hasColumns('local_print_jobs', [
            'id', 'sale_id', 'copy_type', 'status', 'error_code', 'created_at', 'updated_at',
        ]));

        // Reejecutar up() cuando la tabla ya existe en SiteGround debe ser un no-op seguro.
        $migration = require database_path('migrations/2026_12_21_000010_create_local_print_jobs.php');
        $migration->up();
        $this->assertTrue(Schema::hasTable('local_print_jobs'));
    }

    public function test_sales_and_products_reports_group_and_paginate_cleanly_under_strict_grouping_rules(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'name' => 'Admin Central']);
        $cashier1 = User::factory()->create(['role' => 'cashier', 'name' => 'Cajera 1']);
        $cashier2 = User::factory()->create(['role' => 'cashier', 'name' => 'Cajera 2']);

        $branchId = DB::table('branches')->insertGetId(['name' => 'Sucursal Central']);
        DB::table('branch_user')->insert([
            ['branch_id' => $branchId, 'user_id' => $admin->id],
            ['branch_id' => $branchId, 'user_id' => $cashier1->id],
            ['branch_id' => $branchId, 'user_id' => $cashier2->id],
        ]);

        $reg1 = DB::table('registers')->insertGetId(['branch_id' => $branchId, 'name' => 'Caja 1']);
        $reg2 = DB::table('registers')->insertGetId(['branch_id' => $branchId, 'name' => 'Caja 2']);

        $sess1 = DB::table('register_sessions')->insertGetId([
            'register_id' => $reg1,
            'user_id' => $cashier1->id,
            'opening_cents' => 10000,
            'opened_at' => '2026-12-20 13:00:00',
        ]);
        $sess2 = DB::table('register_sessions')->insertGetId([
            'register_id' => $reg2,
            'user_id' => $cashier2->id,
            'opening_cents' => 5000,
            'opened_at' => '2026-12-21 13:00:00',
        ]);

        $prodA = DB::table('products')->insertGetId([
            'sku' => '001A',
            'name' => 'Bloques Cabana',
            'retail_cents' => 10000,
            'wholesale_cents' => 9000,
            'active' => true,
        ]);

        $sale1 = DB::table('sales')->insertGetId([
            'register_session_id' => $sess1,
            'payment_method' => 'cash',
            'subtotal_before_discount_cents' => 10000,
            'discount_cents' => 1000,
            'discount_user_id' => $cashier1->id,
            'total_cents' => 9000,
            'cash_amount_cents' => 9000,
            'qr_amount_cents' => 0,
            'received_cents' => 10000,
            'change_cents' => 1000,
            'created_at' => '2026-12-20 15:00:00',
            'updated_at' => '2026-12-20 15:00:00',
        ]);
        $sale2 = DB::table('sales')->insertGetId([
            'register_session_id' => $sess2,
            'payment_method' => 'mixed',
            'subtotal_before_discount_cents' => 18000,
            'discount_cents' => 0,
            'total_cents' => 18000,
            'cash_amount_cents' => 8000,
            'qr_amount_cents' => 10000,
            'received_cents' => 8000,
            'change_cents' => 0,
            'created_at' => '2026-12-21 16:30:00',
            'updated_at' => '2026-12-21 16:30:00',
        ]);

        DB::table('sale_lines')->insert([
            [
                'sale_id' => $sale1,
                'product_id' => $prodA,
                'sku' => '001A',
                'name' => 'Bloques Cabana',
                'units' => 1,
                'base_unit_price_cents' => 10000,
                'discount_percent' => 10,
                'discount_cents' => 1000,
                'discount_user_id' => $cashier1->id,
                'unit_price_cents' => 9000,
                'subtotal_cents' => 9000,
            ],
            [
                'sale_id' => $sale2,
                'product_id' => $prodA,
                'sku' => '001A',
                'name' => 'Bloques Cabana',
                'units' => 2,
                'base_unit_price_cents' => 9000,
                'discount_percent' => 0,
                'discount_cents' => 0,
                'discount_user_id' => null,
                'unit_price_cents' => 9000,
                'subtotal_cents' => 18000,
            ],
        ]);

        $salesRes = $this->actingAs($admin)
            ->getJson("/api/branches/{$branchId}/reports/sales?from=2026-12-20&to=2026-12-21&per_page=1&page=1")
            ->assertOk();

        $salesRes->assertJsonPath('summary.sales_count', 2)
            ->assertJsonPath('summary.discount_cents', 1000)
            ->assertJsonPath('summary.cash_cents', 17000)
            ->assertJsonPath('summary.qr_cents', 10000)
            ->assertJsonPath('summary.total_cents', 27000)
            ->assertJsonPath('details.total', 2)
            ->assertJsonPath('details.last_page', 2)
            ->assertJsonPath('details.data.0.sale_date', '2026-12-20')
            ->assertJsonPath('details.data.0.total_cents', 9000);

        $productsRes = $this->actingAs($admin)
            ->getJson("/api/branches/{$branchId}/reports/products?from=2026-12-20&to=2026-12-21")
            ->assertOk();

        $productsRes->assertJsonPath('summary.units', 3)
            ->assertJsonPath('summary.discount_cents', 1000)
            ->assertJsonPath('summary.total_cents', 27000)
            ->assertJsonPath('details.data.0.sku', '001A')
            ->assertJsonPath('details.data.0.name', 'Bloques Cabana');
    }

    public function test_existing_external_https_product_image_urls_and_csp_are_preserved_on_update(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $externalUrl = 'https://cdn.cabana-catalogo.example/productos/001A-foto.webp';

        $productId = DB::table('products')->insertGetId([
            'sku' => '001A',
            'name' => 'Juguete Importado Foto Externa',
            'image_urls' => json_encode([$externalUrl], JSON_THROW_ON_ERROR),
            'retail_cents' => 0,
            'wholesale_cents' => 0,
            'cost_cents' => 0,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);

        // Editar precio USD del producto importado conserva su URL HTTPS externa sin recortar el dominio.
        $res = $this->actingAs($admin)->putJson("/api/admin/products/{$productId}", [
            'sku' => '001A',
            'factory_code' => 'FAB-001',
            'name' => 'Juguete Importado Foto Externa',
            'description' => null,
            'category' => 'Didáctico',
            'brand' => 'Cabana',
            'pricing_mode' => 'usd',
            'cost_usd_cents' => 500,
            'retail_usd_cents' => 900,
            'wholesale_usd_cents' => 900,
            'wholesale_min_units' => 3,
            'image_urls' => [$externalUrl],
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'units_per_box' => null,
            'active' => true,
        ])->assertOk();

        $res->assertJsonPath('image_urls.0', $externalUrl)
            ->assertJsonPath('retail_cents', 12300)
            ->assertJsonPath('wholesale_cents', 11200);

        // Pero inyectar una URL externa nueva no existente sigue bloqueado con 422.
        $this->actingAs($admin)->putJson("/api/admin/products/{$productId}", [
            'sku' => '001A',
            'factory_code' => 'FAB-001',
            'name' => 'Juguete Importado Foto Externa',
            'description' => null,
            'category' => 'Didáctico',
            'brand' => 'Cabana',
            'pricing_mode' => 'usd',
            'cost_usd_cents' => 500,
            'retail_usd_cents' => 900,
            'wholesale_usd_cents' => 900,
            'image_urls' => ['https://otro-sitio-no-autorizado.example/x.jpg'],
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'units_per_box' => null,
            'active' => true,
        ])->assertUnprocessable()->assertJsonValidationErrors('image_urls.0');

        // La cabecera CSP de la SPA permite cargar miniaturas https: del catálogo importado.
        $csp = (string) $this->get('/')->assertOk()->headers->get('Content-Security-Policy');
        $this->assertStringContainsString("img-src 'self' data: blob: https:", $csp);
    }

    public function test_controlled_json_normalization_converts_only_exact_imported_zero_prices_to_null_and_blocks_pos_until_priced(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $cashier = User::factory()->create(['role' => 'cashier']);

        $branchId = DB::table('branches')->insertGetId(['name' => 'Sucursal Central']);
        DB::table('branch_user')->insert([
            ['branch_id' => $branchId, 'user_id' => $admin->id],
            ['branch_id' => $branchId, 'user_id' => $cashier->id],
        ]);
        $registerId = DB::table('registers')->insertGetId(['branch_id' => $branchId, 'name' => 'Caja 1']);
        $sessionId = DB::table('register_sessions')->insertGetId([
            'register_id' => $registerId,
            'user_id' => $cashier->id,
            'opening_cents' => 0,
            'opened_at' => now(),
        ]);

        // 1) Dos productos importados con precios provisionales 0 (incluyendo SKU con ceros iniciales y numérico largo).
        $imp1 = DB::table('products')->insertGetId([
            'sku' => '000927',
            'name' => 'Muñeca Importada Ceros Iniciales',
            'image_urls' => json_encode(['https://cdn.cabana.example/000927.jpg'], JSON_THROW_ON_ERROR),
            'cost_cents' => 0,
            'retail_cents' => 0,
            'wholesale_cents' => 0,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);
        $imp2 = DB::table('products')->insertGetId([
            'sku' => '7700000000017',
            'name' => 'Pista Importada Numérica',
            'cost_cents' => 0,
            'retail_cents' => 0,
            'wholesale_cents' => 0,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);

        // 2) Producto importado que YA recibió precios reales después del despliegue -> debe conservarse intacto.
        $impAlreadyPriced = DB::table('products')->insertGetId([
            'sku' => '001A',
            'name' => 'Auto Importado Ya Precio Asignado',
            'cost_usd_cents' => 400,
            'retail_usd_cents' => 500,
            'wholesale_usd_cents' => 500,
            'cost_cents' => 4880,
            'retail_cents' => 6800,
            'wholesale_cents' => 6200,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);

        // 3) Producto de prueba Bs 1 en SiteGround (fuera del JSON) -> debe conservarse intacto.
        $testProduct = DB::table('products')->insertGetId([
            'sku' => 'PRUEBA-QR-1BS',
            'name' => 'Producto Prueba QR 1 Bs',
            'cost_cents' => 0,
            'retail_cents' => 100,
            'wholesale_cents' => 100,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);

        // 4) Otro producto con precio 0 cuyo SKU NO está en el JSON -> NO debe tocarse indiscriminadamente.
        $unlistedZero = DB::table('products')->insertGetId([
            'sku' => 'OTRO-CERO-NO-JSON',
            'name' => 'Producto Externo No Listado',
            'cost_cents' => 0,
            'retail_cents' => 0,
            'wholesale_cents' => 0,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);

        foreach ([$imp1, $imp2, $impAlreadyPriced, $testProduct, $unlistedZero] as $pid) {
            DB::table('stocks')->insert([
                'branch_id' => $branchId,
                'product_id' => $pid,
                'mode' => 'unlimited',
                'units' => 0,
            ]);
        }

        $tmpJson = tempnam(sys_get_temp_dir(), 'cabana_import_json_');
        file_put_contents($tmpJson, json_encode([
            'products' => [
                ['sku' => '000927', 'name' => 'Muñeca Importada Ceros Iniciales'],
                ['sku' => '7700000000017', 'name' => 'Pista Importada Numérica'],
                ['sku' => '001A', 'name' => 'Auto Importado Ya Precio Asignado'],
            ],
        ], JSON_THROW_ON_ERROR));

        try {
            // Si --expect-count no coincide, aborta sin tocar nada.
            $this->artisan('cabana:normalizar-precios-importados', [
                'json' => $tmpJson,
                '--expect-count' => '927',
            ])->assertExitCode(1);

            $this->assertSame(0, (int) DB::table('products')->where('id', $imp1)->value('retail_cents'));

            // --dry-run informa el impacto exacto sin modificar la BD.
            $this->artisan('cabana:normalizar-precios-importados', [
                'json' => $tmpJson,
                '--dry-run' => true,
                '--expect-count' => '3',
            ])->assertExitCode(0);

            $this->assertSame(0, (int) DB::table('products')->where('id', $imp1)->value('retail_cents'));

            // Ejecución controlada mediante la migración 000060 con la ruta configurada.
            config([
                'pos.imported_catalog_json_path' => $tmpJson,
                'pos.imported_catalog_expected_count' => 3,
            ]);
            $migration = require database_path('migrations/2026_12_21_000060_normalize_provisional_imported_zero_prices.php');
            $migration->up();

            // Los 2 productos importados provisionales quedan con precios pendientes NULL (y conservan stock e imagen).
            $row1 = DB::table('products')->where('id', $imp1)->first();
            $this->assertNull($row1->cost_cents);
            $this->assertNull($row1->retail_cents);
            $this->assertNull($row1->wholesale_cents);
            $this->assertSame('["https:\/\/cdn.cabana.example\/000927.jpg"]', $row1->image_urls);
            $this->assertDatabaseHas('stocks', ['branch_id' => $branchId, 'product_id' => $imp1, 'mode' => 'unlimited']);

            $row2 = DB::table('products')->where('id', $imp2)->first();
            $this->assertNull($row2->cost_cents);
            $this->assertNull($row2->retail_cents);
            $this->assertNull($row2->wholesale_cents);

            // El producto importado ya configurado conserva sus precios reales.
            $pricedRow = DB::table('products')->where('id', $impAlreadyPriced)->first();
            $this->assertSame(6800, (int) $pricedRow->retail_cents);
            $this->assertSame(6200, (int) $pricedRow->wholesale_cents);
            $this->assertSame(500, (int) $pricedRow->retail_usd_cents);

            // El producto de prueba Bs 1 permanece intacto (incluyendo su cost_cents = 0 original).
            $testRow = DB::table('products')->where('id', $testProduct)->first();
            $this->assertSame(100, (int) $testRow->retail_cents);
            $this->assertSame(100, (int) $testRow->wholesale_cents);
            $this->assertSame(0, (int) $testRow->cost_cents);

            // El producto en 0 fuera del JSON permanece intacto en 0.
            $unlistedRow = DB::table('products')->where('id', $unlistedZero)->first();
            $this->assertSame(0, (int) $unlistedRow->retail_cents);
            $this->assertSame(0, (int) $unlistedRow->wholesale_cents);

            // Reejecutar el comando es idempotente (0 nuevos normalizados, 2 ya pendientes).
            $this->artisan('cabana:normalizar-precios-importados', [
                'json' => $tmpJson,
                '--expect-count' => '3',
            ])->assertExitCode(0);
            $this->assertSame(2, DB::table('product_price_audits')->where('source', 'imported_zero_cleanup')->count());

            // En administración aparecen claramente como pendientes ('unpriced') y listos para asignar precios USD.
            $this->actingAs($admin)
                ->getJson('/api/admin/products?q=000927')
                ->assertOk()
                ->assertJsonPath('data.0.sku', '000927')
                ->assertJsonPath('data.0.price_status', 'unpriced')
                ->assertJsonPath('data.0.retail_cents', null)
                ->assertJsonPath('data.0.wholesale_cents', null);

            $this->actingAs($admin)
                ->getJson('/api/admin/product-prices?price_status=unpriced')
                ->assertOk()
                ->assertJsonPath('status_counts.unpriced', 2);

            // En el POS NO pueden cotizarse ni venderse hasta configurar sus precios, mientras que el producto de prueba Bs 1 sí se vende normal.
            $this->actingAs($cashier)
                ->postJson('/api/quotes', [
                    'branch_id' => $branchId,
                    'items' => [['sku' => '000927', 'presentation' => 'unit', 'quantity' => 1]],
                ])
                ->assertUnprocessable();

            $this->actingAs($cashier)
                ->postJson('/api/sales', [
                    'session_id' => $sessionId,
                    'payment_method' => 'cash',
                    'received_cents' => 5000,
                    'items' => [['sku' => '000927', 'presentation' => 'unit', 'quantity' => 1]],
                ])
                ->assertUnprocessable();

            $this->actingAs($cashier)
                ->postJson('/api/sales', [
                    'session_id' => $sessionId,
                    'payment_method' => 'cash',
                    'received_cents' => 100,
                    'items' => [['sku' => 'PRUEBA-QR-1BS', 'presentation' => 'unit', 'quantity' => 1]],
                ])
                ->assertCreated()
                ->assertJsonPath('total_cents', 100);
        } finally {
            config([
                'pos.imported_catalog_json_path' => null,
                'pos.imported_catalog_expected_count' => null,
            ]);
            @unlink($tmpJson);
        }
    }
}
