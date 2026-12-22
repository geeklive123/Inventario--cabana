<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\PrintDeviceSecurity;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class Release01PrintAndPermissionsTest extends TestCase
{
    use RefreshDatabase;

    public function test_cash_qr_and_mixed_sales_enqueue_single_print_job_isolate_six_registers_and_match_windows_agent_contract(): void
    {
        config([
            'cabana_print.online_enabled' => true,
            'baneco.enabled' => true,
            'baneco.pos_enabled' => true,
            'baneco.base_url' => 'https://bank.simulated.test/',
            'baneco.username' => 'sim-user',
            'baneco.password' => 'sim-pass',
            'baneco.aes_key' => str_repeat('S', 32),
            'baneco.account_credit' => '000111222',
        ]);

        $paidQrMap = [];
        $qrSeq = 0;
        Http::preventStrayRequests();
        Http::fake(function (Request $request) use (&$paidQrMap, &$qrSeq) {
            $url = $request->url();
            if (str_contains($url, 'authentication/encrypt')) {
                return Http::response('"sim-encrypted"', 200);
            }
            if (str_contains($url, 'authentication/authenticate')) {
                return Http::response(['responseCode' => 0, 'token' => 'sim-token'], 200);
            }
            if (str_contains($url, 'generateQR')) {
                $qrSeq++;
                $qrId = 'sim-qr-'.$qrSeq;
                $decoded = json_decode($request->body(), true);
                $paidQrMap[$qrId] = [
                    'amount' => number_format((float) $decoded['amount'], 2, '.', ''),
                    'tx' => 'sim-tx-'.(5000 + $qrSeq),
                ];
                $png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
                return Http::response(['responseCode' => 0, 'qrId' => $qrId, 'qrImage' => $png], 200);
            }
            if (str_contains($url, 'statusQR/')) {
                $qrId = basename((string) parse_url($url, PHP_URL_PATH));
                $info = $paidQrMap[$qrId];
                return Http::response([
                    'responseCode' => 0,
                    'statusQRCode' => '1',
                    'paymentQR' => [[
                        'qrId' => $qrId,
                        'transactionId' => $info['tx'],
                        'currency' => 'BOB',
                        'amount' => $info['amount'],
                        'senderName' => 'CLIENTE QR SIMULADO',
                        'senderBankCode' => '1014',
                        'senderAccount' => '9988776655',
                        'paymentDate' => now()->timezone('America/La_Paz')->format('Y-m-d'),
                        'paymentTime' => '16:30:00',
                    ]],
                ], 200);
            }
            return Http::response([], 404);
        });

        $admin = User::factory()->create(['role' => 'admin', 'name' => 'Admin Central']);
        $branchId = DB::table('branches')->insertGetId(['name' => 'Sucursal Central']);
        DB::table('branch_user')->insert(['branch_id' => $branchId, 'user_id' => $admin->id]);

        $security = app(PrintDeviceSecurity::class);
        $registers = [];
        $cashiers = [];
        $sessions = [];
        $devices = [];

        for ($i = 1; $i <= 6; $i++) {
            $registers[$i] = DB::table('registers')->insertGetId([
                'branch_id' => $branchId,
                'name' => 'Caja '.$i,
            ]);
            $cashiers[$i] = User::factory()->create([
                'role' => 'cashier',
                'name' => 'Cajera '.$i,
            ]);
            DB::table('branch_user')->insert(['branch_id' => $branchId, 'user_id' => $cashiers[$i]->id]);
            $sessions[$i] = DB::table('register_sessions')->insertGetId([
                'register_id' => $registers[$i],
                'user_id' => $cashiers[$i]->id,
                'opening_cents' => 10000,
                'opened_at' => now(),
            ]);
            $devices[$i] = $security->provision($admin->id, $registers[$i], 'Equipo Caja '.$i);
        }

        $productId = DB::table('products')->insertGetId([
            'sku' => '001A',
            'name' => 'Bloques Cabana',
            'cost_usd_cents' => 500,
            'retail_usd_cents' => 900,
            'wholesale_usd_cents' => 900,
            'cost_cents' => 6100,
            'retail_cents' => 12300,
            'wholesale_cents' => 11200,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);
        DB::table('stocks')->insert([
            'branch_id' => $branchId,
            'product_id' => $productId,
            'mode' => 'unlimited',
            'units' => 0,
        ]);

        // 1) Caja 1: Venta en efectivo con descuento -10% (12300 -> -1230 = 11070) + replay idempotente -> UNA sola impresión
        $cashKey = (string) Str::uuid();
        $cashBody = [
            'session_id' => $sessions[1],
            'payment_method' => 'cash',
            'received_cents' => 12000,
            'items' => [['sku' => '001A', 'presentation' => 'unit', 'quantity' => 1, 'apply_discount' => true]],
        ];
        $cashSaleId = $this->actingAs($cashiers[1])
            ->postJson('/api/sales', $cashBody, ['Idempotency-Key' => $cashKey])
            ->assertCreated()
            ->assertJsonPath('total_cents', 11070)
            ->json('sale_id');
        $this->actingAs($cashiers[1])
            ->postJson('/api/sales', $cashBody, ['Idempotency-Key' => $cashKey])
            ->assertCreated()
            ->assertHeader('Idempotent-Replay', 'true');

        // 2) Caja 3: Venta QR pura (Bs 123.00) + doble check -> UNA sola venta y UNA sola impresión
        $qrAttemptId = $this->actingAs($cashiers[3])
            ->postJson('/api/qr-attempts', [
                'session_id' => $sessions[3],
                'items' => [['sku' => '001A', 'presentation' => 'unit', 'quantity' => 1]],
            ], ['Idempotency-Key' => (string) Str::uuid()])
            ->assertCreated()
            ->json('id');
        $this->actingAs($cashiers[3])->postJson("/api/qr-attempts/{$qrAttemptId}/generate")->assertOk();
        $qrSaleId = $this->actingAs($cashiers[3])->postJson("/api/qr-attempts/{$qrAttemptId}/check")
            ->assertOk()
            ->assertJsonPath('status', 'completed')
            ->json('sale_id');
        $this->actingAs($cashiers[3])->postJson("/api/qr-attempts/{$qrAttemptId}/check")
            ->assertOk()
            ->assertJsonPath('sale_id', $qrSaleId);

        // 3) Caja 6: Venta mixta Efectivo (Bs 50.00) + QR (Bs 73.00) -> UNA sola venta y UNA sola impresión
        $mixAttemptId = $this->actingAs($cashiers[6])
            ->postJson('/api/qr-attempts', [
                'session_id' => $sessions[6],
                'cash_amount_cents' => 5000,
                'items' => [['sku' => '001A', 'presentation' => 'unit', 'quantity' => 1]],
            ], ['Idempotency-Key' => (string) Str::uuid()])
            ->assertCreated()
            ->assertJsonPath('total_cents', 7300)
            ->json('id');
        $this->actingAs($cashiers[6])->postJson("/api/qr-attempts/{$mixAttemptId}/generate")->assertOk();
        $mixSaleId = $this->actingAs($cashiers[6])->postJson("/api/qr-attempts/{$mixAttemptId}/check")
            ->assertOk()
            ->assertJsonPath('status', 'completed')
            ->json('sale_id');

        // Exactamente 3 ventas y 3 trabajos originales en cola online (1 por venta).
        $this->assertDatabaseCount('sales', 3);
        $this->assertDatabaseCount('online_print_jobs', 3);

        // Aislamiento estricto entre las 6 cajas: Cajas 2, 4 y 5 no tienen trabajos ni pueden reclamar los de Cajas 1, 3 y 6.
        foreach ([2, 4, 5] as $idleBox) {
            $claimHex = bin2hex(random_bytes(32));
            $this->postJson('/api/print-agent/claim', ['claim' => $claimHex], [
                'Authorization' => 'Bearer '.$devices[$idleBox]['credential'],
            ])->assertNoContent();
        }

        // Caja 1 reclama únicamente su venta en efectivo; Caja 2 recibe 403 si intenta pedir el documento de Caja 1.
        $claim1 = bin2hex(random_bytes(32));
        $job1 = $this->postJson('/api/print-agent/claim', ['claim' => $claim1], [
            'Authorization' => 'Bearer '.$devices[1]['credential'],
        ])->assertOk()->json('id');

        $this->postJson("/api/print-agent/jobs/{$job1}/document", ['claim' => $claim1], [
            'Authorization' => 'Bearer '.$devices[2]['credential'],
        ])->assertForbidden();

        // Contrato exacto esperado por CabanaPrint.exe (Windows) para efectivo con descuento y mixto.
        $doc1 = $this->postJson("/api/print-agent/jobs/{$job1}/document", ['claim' => $claim1], [
            'Authorization' => 'Bearer '.$devices[1]['credential'],
        ])->assertOk();
        $doc1->assertJsonPath('sale.id', $cashSaleId)
            ->assertJsonPath('sale.register_name', 'Caja 1')
            ->assertJsonPath('sale.payment_method', 'cash')
            ->assertJsonPath('sale.discount_cents', 1230)
            ->assertJsonPath('sale.total_cents', 11070)
            ->assertJsonPath('lines.0.base_unit_price_cents', 12300)
            ->assertJsonPath('kind', 'sale_original');
        $this->assertArrayNotHasKey('base_usd_cents', $doc1->json('lines.0'));

        $this->postJson("/api/print-agent/jobs/{$job1}/transition", ['claim' => $claim1, 'state' => 'dispatching'], [
            'Authorization' => 'Bearer '.$devices[1]['credential'],
        ])->assertOk();
        $this->postJson("/api/print-agent/jobs/{$job1}/transition", ['claim' => $claim1, 'state' => 'spooled'], [
            'Authorization' => 'Bearer '.$devices[1]['credential'],
        ])->assertOk();

        // Caja 6 reclama únicamente su venta mixta y recibe desglose Efectivo + QR para el ticket físico.
        $claim6 = bin2hex(random_bytes(32));
        $job6 = $this->postJson('/api/print-agent/claim', ['claim' => $claim6], [
            'Authorization' => 'Bearer '.$devices[6]['credential'],
        ])->assertOk()->json('id');

        $this->postJson("/api/print-agent/jobs/{$job6}/document", ['claim' => $claim6], [
            'Authorization' => 'Bearer '.$devices[6]['credential'],
        ])->assertOk()
            ->assertJsonPath('sale.id', $mixSaleId)
            ->assertJsonPath('sale.register_name', 'Caja 6')
            ->assertJsonPath('sale.payment_method', 'mixed')
            ->assertJsonPath('sale.cash_amount_cents', 5000)
            ->assertJsonPath('sale.qr_amount_cents', 7300);

        // Aislamiento entre cajeras: Cajera 2 NO puede consultar sesiones ni pagos QR de Cajera 3, pero Admin sí supervisa todos.
        $this->actingAs($cashiers[2])
            ->getJson("/api/branches/{$branchId}/register-sessions")
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $sessions[2]);

        $this->actingAs($cashiers[2])->getJson("/api/register-sessions/{$sessions[3]}")->assertForbidden();
        $this->actingAs($cashiers[2])->getJson("/api/register-sessions/{$sessions[3]}/qr-attempts")->assertForbidden();
        $this->actingAs($cashiers[2])->getJson("/api/qr-attempts/{$qrAttemptId}")->assertForbidden();
        $this->actingAs($cashiers[2])->get("/api/qr-attempts/{$qrAttemptId}/image")->assertForbidden();
        $this->actingAs($cashiers[2])->getJson("/api/sales/{$qrSaleId}")->assertForbidden();

        // Administrador supervisa todas las sesiones de las 6 cajas y los cobros QR autorizados con datos del pagador.
        $this->actingAs($admin)
            ->getJson("/api/branches/{$branchId}/register-sessions")
            ->assertOk()
            ->assertJsonCount(6, 'data');

        $this->actingAs($admin)
            ->getJson("/api/register-sessions/{$sessions[3]}/qr-attempts")
            ->assertOk()
            ->assertJsonPath('data.0.public_id', $qrAttemptId)
            ->assertJsonPath('data.0.status', 'completed')
            ->assertJsonPath('data.0.payer_info.sender_name', 'CLIENTE QR SIMULADO')
            ->assertJsonPath('data.0.payer_info.sender_bank_name', 'Banco Unión');
    }

    public function test_inventory_role_can_load_usd_prices_and_stock_without_access_to_bank_users_print_or_pos_sessions(): void
    {
        $admin = User::factory()->create([
            'role' => 'admin',
            'name' => 'Admin Principal',
            'can_manage_bank_settings' => true,
        ]);
        $cashier = User::factory()->create(['role' => 'cashier', 'name' => 'Cajera 1']);

        $branchId = DB::table('branches')->insertGetId(['name' => 'Sucursal Central']);
        DB::table('branch_user')->insert([
            ['branch_id' => $branchId, 'user_id' => $admin->id],
            ['branch_id' => $branchId, 'user_id' => $cashier->id],
        ]);
        $registerId = DB::table('registers')->insertGetId(['branch_id' => $branchId, 'name' => 'Caja 1']);
        $cashierSessionId = DB::table('register_sessions')->insertGetId([
            'register_id' => $registerId,
            'user_id' => $cashier->id,
            'opening_cents' => 0,
            'opened_at' => now(),
        ]);

        // Admin crea cuenta de Almacén con permiso de precios y le asigna Sucursal Central.
        foreach (['edit-prices', 'bulk-prices'] as $section) app(\App\Services\RoleSections::class)->set('warehouse', $section, true);
        $createdInv = $this->actingAs($admin)->postJson('/api/admin/users', [
            'name' => 'Encargada Inventario',
            'email' => 'inventario.central@cabana.bo',
            'role' => 'warehouse',
            'password' => 'ClaveSeguraInventario2026!',
        ])->assertCreated()->assertJsonPath('role', 'warehouse')->json();

        $this->actingAs($admin)
            ->putJson('/api/admin/users/'.$createdInv['id'].'/branches', ['branch_ids' => [$branchId]])
            ->assertOk();

        $inventoryUser = User::findOrFail($createdInv['id']);

        $productId = DB::table('products')->insertGetId([
            'sku' => '00927',
            'name' => 'Muñeca Importada Sin Precio',
            'cost_cents' => null,
            'retail_cents' => null,
            'wholesale_cents' => null,
            'pricing_version' => 1,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);
        DB::table('stocks')->insert([
            'branch_id' => $branchId,
            'product_id' => $productId,
            'mode' => 'unlimited',
            'units' => 0,
        ]);

        // Antes de asignar precios, el POS bloquea su venta (422).
        $this->actingAs($cashier)->postJson('/api/sales', [
            'session_id' => $cashierSessionId,
            'payment_method' => 'cash',
            'received_cents' => 20000,
            'items' => [['sku' => '00927', 'presentation' => 'unit', 'quantity' => 1]],
        ], ['Idempotency-Key' => (string) Str::uuid()])->assertUnprocessable();

        // Almacén con precios PUEDE leer tipos de cambio, cargar precios USD individuales/masivos, exportar Excel y recibir mercadería.
        $this->actingAs($inventoryUser)->getJson('/api/admin/exchange-rates')->assertOk();

        $this->actingAs($inventoryUser)->putJson('/api/admin/product-prices/bulk', [
            'items' => [[
                'product_id' => $productId,
                'expected_pricing_version' => 1,
                'cost_usd_cents' => 500,
                'retail_usd_cents' => 900,
                'wholesale_usd_cents' => 900,
            ]],
            'note' => 'Carga inicial precios USD',
        ])->assertOk()->assertJsonPath('updated_count', 1);

        $this->actingAs($inventoryUser)->get('/api/admin/product-prices/export')->assertOk();
        $this->actingAs($inventoryUser)->getJson("/api/admin/products?branch_id={$branchId}")->assertOk()
            ->assertJsonPath('data.0.retail_cents', 12300)
            ->assertJsonPath('data.0.wholesale_cents', 11200);

        // Con precios USD cargados por almacén, la cajera ya puede vender el producto en Bs.
        $this->actingAs($cashier)->postJson('/api/sales', [
            'session_id' => $cashierSessionId,
            'payment_method' => 'cash',
            'received_cents' => 12300,
            'items' => [['sku' => '00927', 'presentation' => 'unit', 'quantity' => 1]],
        ], ['Idempotency-Key' => (string) Str::uuid()])->assertCreated()->assertJsonPath('total_cents', 12300);

        // Almacén recibe 403 en banco, usuarios, tipos de cambio globales, Cabana Print, cobros QR, reportes financieros y caja POS.
        $this->actingAs($inventoryUser)->getJson('/api/admin/bank-settings')->assertForbidden();
        $this->actingAs($inventoryUser)->putJson('/api/admin/bank-settings', [])->assertForbidden();
        $this->actingAs($inventoryUser)->getJson('/api/admin/users')->assertForbidden();
        $this->actingAs($inventoryUser)->postJson('/api/admin/users', [])->assertForbidden();
        $this->actingAs($inventoryUser)->putJson('/api/admin/exchange-rates', [
            'purchase_rate' => '12.50',
            'retail_rate' => '14.00',
            'wholesale_rate' => '13.00',
        ])->assertForbidden();
        $this->actingAs($inventoryUser)->getJson('/api/admin/print-devices')->assertForbidden();
        $this->actingAs($inventoryUser)->getJson('/api/admin/print-jobs')->assertForbidden();
        $this->actingAs($inventoryUser)->getJson("/api/admin/branches/{$branchId}/qr-incidents")->assertForbidden();
        $this->actingAs($inventoryUser)->getJson('/api/admin/audit-logs')->assertForbidden();
        $this->actingAs($inventoryUser)->getJson("/api/branches/{$branchId}/reports/sales?from=2026-12-01&to=2026-12-21")->assertForbidden();
        $this->actingAs($inventoryUser)->getJson("/api/branches/{$branchId}/register-sessions")->assertForbidden();
        $this->actingAs($inventoryUser)->getJson("/api/register-sessions/{$cashierSessionId}")->assertForbidden();
        $this->actingAs($inventoryUser)->postJson('/api/register-sessions', [
            'register_id' => $registerId,
            'opening_cents' => 0,
        ], ['Idempotency-Key' => (string) Str::uuid()])->assertForbidden();
    }

    public function test_normalization_execution_lock_prevents_second_destructive_run_across_migration_and_command(): void
    {
        $p1 = DB::table('products')->insertGetId([
            'sku' => '0010',
            'name' => 'Producto Importado 10',
            'cost_cents' => 0,
            'retail_cents' => 0,
            'wholesale_cents' => 0,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);

        $tmpDir = storage_path('imports');
        if (!is_dir($tmpDir)) {
            mkdir($tmpDir, 0775, true);
        }
        $tmpJson = $tmpDir.'/test_catalogo_cabana_'.Str::random(8).'.json';
        file_put_contents($tmpJson, json_encode([['sku' => '0010']], JSON_THROW_ON_ERROR));

        try {
            $relativeFromRepoRoot = 'backend/storage/imports/'.basename($tmpJson);

            // Primera ejecución con ruta estilo raíz del repositorio: convierte 0 -> NULL y graba candado en pricing_settings.
            $this->artisan('cabana:normalizar-precios-importados', [
                'json' => $relativeFromRepoRoot,
                '--expect-count' => '1',
            ])->assertExitCode(0);

            $this->assertNull(DB::table('products')->where('id', $p1)->value('retail_cents'));
            $this->assertDatabaseHas('pricing_settings', [
                'setting_key' => 'imported_catalog_zero_prices_normalized',
                'value_cents' => 1,
            ]);

            // Incluso si artificialmente volviera a aparecer 0, una segunda corrida (comando o migración) es bloqueada por el candado.
            DB::table('products')->where('id', $p1)->update(['cost_cents' => 0]);

            $this->artisan('cabana:normalizar-precios-importados', [
                'json' => $relativeFromRepoRoot,
                '--expect-count' => '1',
            ])->assertExitCode(0);

            $this->assertSame(0, (int) DB::table('products')->where('id', $p1)->value('cost_cents'));
            $this->assertSame(1, DB::table('product_price_audits')->where('source', 'imported_zero_cleanup')->count());
        } finally {
            @unlink($tmpJson);
        }
    }
}
