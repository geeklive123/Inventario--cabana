<?php

namespace Tests\Feature;

use App\Http\Controllers\AdminPriceExcelController;
use App\Models\User;
use App\Support\XlsxSpreadsheet;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Database\Schema\Grammars\MySqlGrammar;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class BulkPricesAndExcelImportTest extends TestCase
{
    private User $admin;
    private int $branchId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->artisan('migrate:fresh')->assertSuccessful();

        $adminId = DB::table('users')->insertGetId([
            'name' => 'Admin Precios',
            'email' => 'admin.precios@cabana.test',
            'password' => bcrypt('Secret123456!'),
            'role' => 'admin',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $this->admin = User::findOrFail($adminId);

        $this->branchId = DB::table('branches')->insertGetId([
            'name' => 'Sucursal Central',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('branch_user')->insert([
            'branch_id' => $this->branchId,
            'user_id' => $adminId,
        ]);
    }

    public function test_individual_product_supports_pending_prices_locks_direct_bs_when_usd_linked_and_guards_concurrency(): void
    {
        // 1) Registrar producto sin precios (null pendientes, nunca 0)
        $unpriced = $this->actingAs($this->admin)->postJson('/api/admin/products', [
            'sku' => '00123',
            'factory_code' => 'FAB-001',
            'name' => 'Bloques Sin Precio',
            'description' => 'Carga inicial de catálogo',
            'category' => 'Bloques',
            'brand' => 'Cabana',
            'pricing_mode' => 'usd',
            'cost_usd_cents' => null,
            'retail_usd_cents' => null,
            'wholesale_usd_cents' => null,
            'image_urls' => [],
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'units_per_box' => null,
            'active' => true,
        ])->assertCreated();

        $pid = (int) $unpriced->json('id');
        $this->assertNull($unpriced->json('cost_cents'));
        $this->assertNull($unpriced->json('retail_cents'));
        $this->assertNull($unpriced->json('wholesale_cents'));
        $this->assertSame('unpriced', $unpriced->json('price_status'));

        // 2) Asignar precios USD individualmente: 9.00 USD -> Costo 109.80 (10980), Público 123 (12300), Mayorista 112 (11200)
        $updated = $this->actingAs($this->admin)->putJson("/api/admin/products/{$pid}", [
            'sku' => '00123',
            'factory_code' => 'FAB-001',
            'name' => 'Bloques Sin Precio',
            'description' => 'Carga inicial de catálogo',
            'category' => 'Bloques',
            'brand' => 'Cabana',
            'pricing_mode' => 'usd',
            'pricing_version' => 1,
            'cost_usd_cents' => 900,
            'retail_usd_cents' => 900,
            'wholesale_usd_cents' => 900,
            'image_urls' => [],
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'units_per_box' => null,
            'active' => true,
        ])->assertOk();

        $this->assertSame(10980, $updated->json('cost_cents'));
        $this->assertSame(12300, $updated->json('retail_cents'));
        $this->assertSame(11200, $updated->json('wholesale_cents'));
        $this->assertSame('configured', $updated->json('price_status'));
        $this->assertTrue($updated->json('usd_linked'));
        $this->assertSame(2, $updated->json('pricing_version'));

        // 3) Intentar editar precios Bs directamente en producto vinculado a USD -> bloqueado 422
        $this->actingAs($this->admin)->putJson("/api/admin/products/{$pid}", [
            'sku' => '00123',
            'factory_code' => 'FAB-001',
            'name' => 'Bloques Sin Precio',
            'description' => null,
            'category' => 'Bloques',
            'brand' => 'Cabana',
            'cost_cents' => 9000,
            'retail_cents' => 11000,
            'wholesale_cents' => 10000,
            'image_urls' => [],
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'units_per_box' => null,
            'active' => true,
        ])->assertUnprocessable()->assertJsonValidationErrors('retail_cents');

        // 4) Protección contra modificación concurrente individual (versión obsoleta 1 vs actual 2) -> 409
        $this->actingAs($this->admin)->putJson("/api/admin/products/{$pid}", [
            'sku' => '00123',
            'factory_code' => 'FAB-001',
            'name' => 'Bloques Sin Precio',
            'description' => null,
            'category' => 'Bloques',
            'brand' => 'Cabana',
            'pricing_mode' => 'usd',
            'pricing_version' => 1,
            'cost_usd_cents' => 1000,
            'retail_usd_cents' => 1000,
            'wholesale_usd_cents' => 1000,
            'image_urls' => [],
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'units_per_box' => null,
            'active' => true,
        ])->assertStatus(409);
    }

    public function test_bulk_grid_filters_updates_concurrency_409_and_price_audit_history(): void
    {
        $p1 = DB::table('products')->insertGetId([
            'sku' => '00045',
            'factory_code' => 'FC-45',
            'name' => 'Auto Policía',
            'category' => 'Vehículos',
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'cost_cents' => null,
            'retail_cents' => null,
            'wholesale_cents' => null,
            'pricing_version' => 1,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $p2 = DB::table('products')->insertGetId([
            'sku' => '00046',
            'factory_code' => 'FC-46',
            'name' => 'Muñeca Parcial',
            'category' => 'Muñecas',
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'cost_usd_cents' => null,
            'retail_usd_cents' => 500,
            'wholesale_usd_cents' => null,
            'cost_cents' => null,
            'retail_cents' => 6800,
            'wholesale_cents' => null,
            'pricing_version' => 1,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $p3 = DB::table('products')->insertGetId([
            'sku' => '00047',
            'factory_code' => 'FC-47',
            'name' => 'Robot Completo',
            'category' => 'Robots',
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'cost_usd_cents' => 1000,
            'retail_usd_cents' => 1000,
            'wholesale_usd_cents' => 1400, // ojo: aquí solo inicializamos valores válidos
            'cost_cents' => 12200,
            'retail_cents' => 19000,
            'wholesale_cents' => 17400,
            'pricing_version' => 1,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Filtros por estado de precios y paginación 20/50/100
        $listAll = $this->actingAs($this->admin)
            ->getJson('/api/admin/product-prices?per_page=20')
            ->assertOk();
        $this->assertSame(3, $listAll->json('status_counts.all'));
        $this->assertSame(1, $listAll->json('status_counts.unpriced'));
        $this->assertSame(1, $listAll->json('status_counts.incomplete'));
        $this->assertSame(1, $listAll->json('status_counts.configured'));

        $onlyUnpriced = $this->actingAs($this->admin)
            ->getJson('/api/admin/product-prices?price_status=unpriced&per_page=50')
            ->assertOk();
        $this->assertCount(1, $onlyUnpriced->json('products.data'));
        $this->assertSame('00045', $onlyUnpriced->json('products.data.0.sku'));

        $onlyIncomplete = $this->actingAs($this->admin)
            ->getJson('/api/admin/product-prices?price_status=incomplete&per_page=100')
            ->assertOk();
        $this->assertCount(1, $onlyIncomplete->json('products.data'));
        $this->assertSame('00046', $onlyIncomplete->json('products.data.0.sku'));

        // Guardado masivo exitoso
        $bulkRes = $this->actingAs($this->admin)->putJson('/api/admin/product-prices/bulk', [
            'note' => 'Carga masiva inicial lote 1',
            'items' => [
                [
                    'product_id' => $p1,
                    'expected_pricing_version' => 1,
                    'cost_usd_cents' => 900,
                    'retail_usd_cents' => 1000,
                    'wholesale_usd_cents' => 900,
                ],
                [
                    'product_id' => $p2,
                    'expected_pricing_version' => 1,
                    'cost_usd_cents' => 400,
                    'retail_usd_cents' => 500,
                    'wholesale_usd_cents' => 500,
                ],
            ],
        ])->assertOk();

        $this->assertSame(2, $bulkRes->json('updated_count'));
        $this->assertDatabaseHas('products', [
            'id' => $p1,
            'cost_cents' => 10980,
            'retail_cents' => 13600,
            'wholesale_cents' => 11200,
            'pricing_version' => 2,
        ]);
        $this->assertDatabaseHas('products', [
            'id' => $p2,
            'cost_cents' => 4880,
            'retail_cents' => 6800,
            'wholesale_cents' => 6200,
            'pricing_version' => 2,
        ]);

        // Modificación concurrente: reenviar expected_pricing_version = 1 devuelve 409 con conflictos y NO aplica cambios parciales
        $conflictRes = $this->actingAs($this->admin)->putJson('/api/admin/product-prices/bulk', [
            'items' => [
                [
                    'product_id' => $p1,
                    'expected_pricing_version' => 1, // obsoleta (vigente = 2)
                    'cost_usd_cents' => 500,
                    'retail_usd_cents' => 600,
                    'wholesale_usd_cents' => 500,
                ],
                [
                    'product_id' => $p3,
                    'expected_pricing_version' => 1, // vigente
                    'cost_usd_cents' => 800,
                    'retail_usd_cents' => 900,
                    'wholesale_usd_cents' => 900,
                ],
            ],
        ])->assertStatus(409);

        $this->assertSame('CONCURRENT_MODIFICATION', $conflictRes->json('code'));
        $this->assertSame('00045', $conflictRes->json('conflicts.0.sku'));
        // p3 NO se modificó porque toda la operación masiva es transaccional
        $this->assertDatabaseHas('products', ['id' => $p3, 'pricing_version' => 1, 'retail_cents' => 19000]);

        // Consultar historial de auditoría
        $audits = $this->actingAs($this->admin)
            ->getJson('/api/admin/product-price-audits?source=bulk_grid')
            ->assertOk();
        $this->assertSame(2, $audits->json('total'));
    }

    public function test_excel_export_and_import_preserves_leading_zeros_spaces_detects_errors_and_leaves_metadata_and_stock_intact(): void
    {
        $pLeading = DB::table('products')->insertGetId([
            'sku' => '00099',
            'factory_code' => 'ORIG-FC',
            'name' => 'Nombre Original Protegido',
            'category' => 'Didáctico',
            'image_urls' => json_encode(['/media/products/11111111-1111-1111-1111-111111111111.jpg']),
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'cost_usd_cents' => 500,
            'retail_usd_cents' => 500,
            'wholesale_usd_cents' => 500,
            'cost_cents' => 6100,
            'retail_cents' => 6800,
            'wholesale_cents' => 6200,
            'pricing_version' => 1,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $pSpace = DB::table('products')->insertGetId([
            'sku' => '010 A',
            'factory_code' => 'FC-SPACE',
            'name' => 'Pista con Espacio en SKU',
            'category' => 'Vehículos',
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'cost_cents' => null,
            'retail_cents' => null,
            'wholesale_cents' => null,
            'pricing_version' => 1,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stocks')->insert([
            'branch_id' => $this->branchId,
            'product_id' => $pLeading,
            'mode' => 'controlled',
            'units' => 37,
        ]);

        // 1) Exportar plantilla Excel oficial (.xlsx)
        $exportRes = $this->actingAs($this->admin)
            ->get('/api/admin/product-prices/export')
            ->assertOk();
        $this->assertStringContainsString(
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            (string) $exportRes->headers->get('Content-Type'),
        );

        $tmpExport = tempnam(sys_get_temp_dir(), 'exp_');
        file_put_contents($tmpExport, $exportRes->getContent());
        try {
            $exportedSheet = XlsxSpreadsheet::readFirstSheet($tmpExport);
            $this->assertSame(
                AdminPriceExcelController::TEMPLATE_HEADERS,
                array_map(fn ($c) => $c['raw'], $exportedSheet[0]['cells']),
            );
            $skusExported = [
                $exportedSheet[1]['cells'][0]['raw'],
                $exportedSheet[2]['cells'][0]['raw'],
            ];
            $this->assertContains('00099', $skusExported);
            $this->assertContains('010 A', $skusExported);
        } finally {
            @unlink($tmpExport);
        }

        // 2) Vista previa con errores: SKU duplicado, SKU inexistente, valor negativo y texto inválido
        $badXlsxBinary = XlsxSpreadsheet::writeSingleSheet(
            'Precios_USD',
            AdminPriceExcelController::TEMPLATE_HEADERS,
            [
                [
                    ['type' => 'text', 'value' => '00099'],
                    ['type' => 'text', 'value' => ''],
                    ['type' => 'text', 'value' => 'Dup 1'],
                    ['type' => 'text', 'value' => ''],
                    ['type' => 'number', 'value' => '9.00'],
                    ['type' => 'number', 'value' => '9.00'],
                    ['type' => 'number', 'value' => '9.00'],
                ],
                [
                    ['type' => 'text', 'value' => '00099'],
                    ['type' => 'text', 'value' => ''],
                    ['type' => 'text', 'value' => 'Dup 2'],
                    ['type' => 'text', 'value' => ''],
                    ['type' => 'number', 'value' => '-4.00'],
                    ['type' => 'text', 'value' => 'ABC'],
                    ['type' => 'number', 'value' => '9.00'],
                ],
                [
                    ['type' => 'text', 'value' => 'SKU-NO-EXISTE'],
                    ['type' => 'text', 'value' => ''],
                    ['type' => 'text', 'value' => 'Fantasma'],
                    ['type' => 'text', 'value' => ''],
                    ['type' => 'number', 'value' => '5.00'],
                    ['type' => 'number', 'value' => '5.00'],
                    ['type' => 'number', 'value' => '5.00'],
                ],
            ],
        );

        $badFile = UploadedFile::fake()->createWithContent('con_errores.xlsx', $badXlsxBinary);
        $badPreview = $this->actingAs($this->admin)
            ->post('/api/admin/product-prices/import/preview', ['file' => $badFile], ['Accept' => 'application/json'])
            ->assertOk();

        $this->assertFalse($badPreview->json('can_confirm'));
        $this->assertSame(3, $badPreview->json('summary.errors'));
        $this->assertSame(2, $badPreview->json('summary.duplicate_rows'));
        $this->assertSame(1, $badPreview->json('summary.missing_products'));
        // No se creó ningún producto nuevo
        $this->assertSame(2, DB::table('products')->count());

        // 3) Vista previa válida:
        // - En '00099': celda COSTO_COMPRA_USD vacía (debe conservar USD 5.00 / Bs 61.00), PRECIO_PUBLICO_USD = 9.00 (Bs 123), PRECIO_MAYORISTA_USD = BORRAR (elimina explícitamente a null).
        // - En '010 A': intenta cambiar nombre/categoría en columnas de referencia (NO debe modificarlos) y asigna 14.00 USD mayorista y 14.00 USD público.
        $goodXlsxBinary = XlsxSpreadsheet::writeSingleSheet(
            'Precios_USD',
            AdminPriceExcelController::TEMPLATE_HEADERS,
            [
                [
                    ['type' => 'text', 'value' => '00099'],
                    ['type' => 'text', 'value' => 'INTENTO-CAMBIAR-FC'],
                    ['type' => 'text', 'value' => 'INTENTO CAMBIAR NOMBRE'],
                    ['type' => 'text', 'value' => 'OTRA CAT'],
                    ['type' => 'blank', 'value' => null], // conserva 5.00 USD
                    ['type' => 'number', 'value' => '9.00'], // nuevo 9.00 USD -> Bs 123
                    ['type' => 'text', 'value' => 'BORRAR'], // eliminación explícita -> null
                ],
                [
                    ['type' => 'text', 'value' => '010 A'],
                    ['type' => 'text', 'value' => 'FC-SPACE'],
                    ['type' => 'text', 'value' => 'Pista con Espacio en SKU'],
                    ['type' => 'text', 'value' => 'Vehículos'],
                    ['type' => 'number', 'value' => '9.00'],
                    ['type' => 'number', 'value' => '14.00'], // 14 * 13.60 = 190.40 -> Bs 191 (19100)
                    ['type' => 'number', 'value' => '14.00'], // 14 * 12.40 = 173.60 -> Bs 174 (17400)
                ],
            ],
        );

        $goodFile = UploadedFile::fake()->createWithContent('valido.xlsx', $goodXlsxBinary);
        $goodPreview = $this->actingAs($this->admin)
            ->post('/api/admin/product-prices/import/preview', ['file' => $goodFile], ['Accept' => 'application/json'])
            ->assertOk();

        $this->assertTrue($goodPreview->json('can_confirm'));
        $this->assertSame(0, $goodPreview->json('summary.errors'));
        $this->assertSame(2, $goodPreview->json('summary.ready_to_update'));

        // Confirmar importación
        $confirmItems = array_map(fn (array $r) => [
            'product_id' => $r['product_id'],
            'sku' => $r['sku'],
            'expected_pricing_version' => $r['expected_pricing_version'],
            'cost_action' => $r['cost_action'],
            'retail_action' => $r['retail_action'],
            'wholesale_action' => $r['wholesale_action'],
            'cost_usd_cents' => $r['cost_action'] === 'set' ? $r['proposed']['cost_usd_cents'] : null,
            'retail_usd_cents' => $r['retail_action'] === 'set' ? $r['proposed']['retail_usd_cents'] : null,
            'wholesale_usd_cents' => $r['wholesale_action'] === 'set' ? $r['proposed']['wholesale_usd_cents'] : null,
        ], $goodPreview->json('rows'));

        $this->actingAs($this->admin)
            ->postJson('/api/admin/product-prices/import/confirm', [
                'items' => $confirmItems,
                'note' => 'Prueba importación Excel verificada',
            ])
            ->assertOk()
            ->assertJsonPath('updated_count', 2);

        // Verificar '00099': costo conservado (500 USD / 6100 Bs), público actualizado (900 USD / 12300 Bs), mayorista eliminado a null, y nombre/FC/categoría/fotos/stock intactos
        $afterLeading = DB::table('products')->where('id', $pLeading)->first();
        $this->assertSame('00099', $afterLeading->sku);
        $this->assertSame('ORIG-FC', $afterLeading->factory_code);
        $this->assertSame('Nombre Original Protegido', $afterLeading->name);
        $this->assertSame('Didáctico', $afterLeading->category);
        $this->assertSame(500, (int) $afterLeading->cost_usd_cents);
        $this->assertSame(6100, (int) $afterLeading->cost_cents);
        $this->assertSame(900, (int) $afterLeading->retail_usd_cents);
        $this->assertSame(12300, (int) $afterLeading->retail_cents);
        $this->assertNull($afterLeading->wholesale_usd_cents);
        $this->assertNull($afterLeading->wholesale_cents);
        $this->assertDatabaseHas('stocks', ['branch_id' => $this->branchId, 'product_id' => $pLeading, 'units' => 37]);

        // Verificar '010 A': 14.00 USD -> Público Bs 191 (19100), Mayorista Bs 174 (17400)
        $afterSpace = DB::table('products')->where('id', $pSpace)->first();
        $this->assertSame(900, (int) $afterSpace->cost_usd_cents);
        $this->assertSame(10980, (int) $afterSpace->cost_cents);
        $this->assertSame(19100, (int) $afterSpace->retail_cents);
        $this->assertSame(17400, (int) $afterSpace->wholesale_cents);
    }

    public function test_mysql_strict_grammar_compiles_new_tables_and_indexes_cleanly(): void
    {
        $mysqlConn = clone DB::connection();
        $grammar = new MySqlGrammar($mysqlConn);
        $mysqlConn->setSchemaGrammar($grammar);

        $bp = new Blueprint($mysqlConn, 'exchange_rates', function (Blueprint $t) {
            $t->id();
            $t->string('rate_type', 24)->unique('exchange_rates_type_unique');
            $t->unsignedBigInteger('rate_scaled');
            $t->unsignedBigInteger('updated_by_user_id')->nullable();
            $t->timestamp('created_at')->nullable();
            $t->timestamp('updated_at')->nullable();
            $t->index('updated_by_user_id', 'exchange_rates_updated_by_idx');
        });
        $bp->create();

        $statements = $bp->toSql();
        $joinedSql = strtolower(implode(' ; ', $statements));
        $this->assertNotEmpty($statements);
        $this->assertStringContainsString('`exchange_rates`', $joinedSql);
        $this->assertStringContainsString('unsigned not null', $joinedSql);
        foreach (['exchange_rates_type_unique', 'exchange_rates_updated_by_idx', 'prod_price_audits_prod_id_idx', 'prod_price_audits_src_date_idx'] as $idxName) {
            $this->assertLessThanOrEqual(64, strlen($idxName));
        }
    }
}
