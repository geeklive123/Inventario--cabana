<?php

namespace Tests\Feature;

use App\Models\QrPaymentAttempt;
use App\Models\User;
use App\Services\BancoEconomicoAdapter;
use App\Services\BankAuthenticationProbe;
use App\Services\LocalPrintPilot;
use App\Services\QrRuntimeGate;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Factory;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class DiscountAndMixedPaymentTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $this->artisan('migrate')->assertSuccessful();
        $this->withoutMiddleware(\Illuminate\Routing\Middleware\ThrottleRequests::class);
    }

    private function key(): array
    {
        return ['Idempotency-Key' => (string) Str::uuid()];
    }

    private function setupSimulatedFixture(): array
    {
        $admin = User::factory()->create([
            'name' => 'Admin Ficticio',
            'role' => 'admin',
            'password' => 'clave-admin-ficticia',
            'can_manage_bank_settings' => true,
        ]);
        $cashier = User::factory()->create([
            'name' => 'Cajera Ana',
            'role' => 'cashier',
        ]);
        $cashierTwo = User::factory()->create([
            'name' => 'Cajera Carla',
            'role' => 'cashier',
        ]);

        $branch = DB::table('branches')->insertGetId(['name' => 'Sucursal Simulada']);
        foreach ([$admin, $cashier, $cashierTwo] as $u) {
            DB::table('branch_user')->insert(['branch_id' => $branch, 'user_id' => $u->id]);
        }

        $registerOne = DB::table('registers')->insertGetId(['branch_id' => $branch, 'name' => 'Caja 1']);
        $registerTwo = DB::table('registers')->insertGetId(['branch_id' => $branch, 'name' => 'Caja 2']);

        $session = DB::table('register_sessions')->insertGetId([
            'register_id' => $registerOne,
            'user_id' => $cashier->id,
            'opening_cents' => 10000, // Bs. 100.00
            'opened_at' => now(),
        ]);

        $productA = DB::table('products')->insertGetId([
            'sku' => 'JUG-1500',
            'name' => 'Camión Bombero',
            'retail_cents' => 1500,    // Bs. 15.00
            'wholesale_cents' => 1200, // Bs. 12.00
            'sell_unit' => true,
            'sell_dozen' => true,
            'sell_box' => false,
            'active' => true,
        ]);
        $productB = DB::table('products')->insertGetId([
            'sku' => 'JUG-2500',
            'name' => 'Pista de Carreras',
            'retail_cents' => 2500,    // Bs. 25.00
            'wholesale_cents' => 2000, // Bs. 20.00
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);
        $productOdd = DB::table('products')->insertGetId([
            'sku' => 'JUG-0125',
            'name' => 'Canica Especial',
            'retail_cents' => 125,     // Bs. 1.25
            'wholesale_cents' => 100,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);

        DB::table('stocks')->insert([
            ['branch_id' => $branch, 'product_id' => $productA, 'mode' => 'controlled', 'units' => 20],
            ['branch_id' => $branch, 'product_id' => $productB, 'mode' => 'controlled', 'units' => 20],
            ['branch_id' => $branch, 'product_id' => $productOdd, 'mode' => 'unlimited', 'units' => 0],
        ]);

        return compact(
            'admin',
            'cashier',
            'cashierTwo',
            'branch',
            'registerOne',
            'registerTwo',
            'session',
            'productA',
            'productB',
            'productOdd',
        );
    }

    public function test_cash_sale_without_and_with_10_percent_discount_preserves_catalog_records_user_ticket_and_reports(): void
    {
        $f = $this->setupSimulatedFixture();
        $pilot = new class extends LocalPrintPilot {
            public array $sent = [];
            public function enabled(): bool { return true; }
            protected function send(string $bytes): void { $this->sent[] = $bytes; }
        };
        app()->instance(LocalPrintPilot::class, $pilot);

        $this->actingAs($f['cashier']);

        // 1) Venta en efectivo SIN descuento: 1 x Bs. 15.00 = Bs. 15.00
        $plainSaleId = $this->json('POST', '/api/sales', [
            'session_id' => $f['session'],
            'payment_method' => 'cash',
            'received_cents' => 2000,
            'items' => [['sku' => 'JUG-1500', 'presentation' => 'unit', 'quantity' => 1]],
        ], $this->key())
            ->assertCreated()
            ->assertJsonPath('total_cents', 1500)
            ->assertJsonPath('discount_cents', 0)
            ->assertJsonPath('change_cents', 500)
            ->json('sale_id');

        $this->assertDatabaseHas('sales', [
            'id' => $plainSaleId,
            'subtotal_before_discount_cents' => 1500,
            'discount_cents' => 0,
            'discount_user_id' => null,
            'total_cents' => 1500,
            'cash_amount_cents' => 1500,
            'qr_amount_cents' => 0,
        ]);

        // 2) Venta en efectivo CON descuento fijo del 10% (incluyendo centavos impares 2 x 125 = 250 -> -25 = 225)
        // Línea 1: 2 x 1500 = 3000 -> -10% (300) = 2700
        // Línea 2: 2 x 125  = 250  -> -10% (25)  = 225
        // Total antes: 3250, Descuento: 325, Neto: 2925
        $itemsWithDiscount = [
            ['sku' => 'JUG-1500', 'presentation' => 'unit', 'quantity' => 2, 'apply_discount' => true],
            ['sku' => 'JUG-0125', 'presentation' => 'unit', 'quantity' => 2, 'apply_discount' => true],
        ];

        $this->postJson('/api/quotes', ['branch_id' => $f['branch'], 'items' => $itemsWithDiscount])
            ->assertOk()
            ->assertJsonPath('subtotal_before_discount_cents', 3250)
            ->assertJsonPath('discount_cents', 325)
            ->assertJsonPath('total_cents', 2925);

        $discSaleId = $this->json('POST', '/api/sales', [
            'session_id' => $f['session'],
            'payment_method' => 'cash',
            'received_cents' => 5000,
            'expected_total_cents' => 2925,
            'items' => $itemsWithDiscount,
        ], $this->key())
            ->assertCreated()
            ->assertJsonPath('total_cents', 2925)
            ->assertJsonPath('discount_cents', 325)
            ->assertJsonPath('change_cents', 2075)
            ->json('sale_id');

        // Los precios originales del catálogo permanecen intactos
        $this->assertDatabaseHas('products', ['id' => $f['productA'], 'retail_cents' => 1500, 'wholesale_cents' => 1200]);
        $this->assertDatabaseHas('products', ['id' => $f['productOdd'], 'retail_cents' => 125, 'wholesale_cents' => 100]);

        // Auditoría del descuento y responsable en sales y sale_lines
        $this->assertDatabaseHas('sales', [
            'id' => $discSaleId,
            'subtotal_before_discount_cents' => 3250,
            'discount_cents' => 325,
            'discount_user_id' => $f['cashier']->id,
            'total_cents' => 2925,
        ]);
        $this->assertDatabaseHas('sale_lines', [
            'sale_id' => $discSaleId,
            'sku' => 'JUG-1500',
            'units' => 2,
            'base_unit_price_cents' => 1500,
            'discount_percent' => 10,
            'discount_cents' => 300,
            'discount_user_id' => $f['cashier']->id,
            'subtotal_cents' => 2700,
        ]);
        $this->assertDatabaseHas('sale_lines', [
            'sale_id' => $discSaleId,
            'sku' => 'JUG-0125',
            'units' => 2,
            'base_unit_price_cents' => 125,
            'discount_percent' => 10,
            'discount_cents' => 25,
            'discount_user_id' => $f['cashier']->id,
            'subtotal_cents' => 225,
        ]);

        // Detalle de venta expone el descuento y el nombre del usuario responsable
        $this->getJson("/api/sales/{$discSaleId}")
            ->assertOk()
            ->assertJsonPath('discount_cents', 325)
            ->assertJsonPath('discount_user_id', $f['cashier']->id)
            ->assertJsonPath('discount_user_name', 'Cajera Ana')
            ->assertJsonPath('lines.0.discount_percent', 10);

        // Ticket térmico impreso refleja subtotal, descuento 10% y total neto
        $this->assertCount(2, $pilot->sent);
        $ticketBytes = $pilot->sent[1];
        $this->assertStringContainsString('SUBTOTAL: Bs 32,50', $ticketBytes);
        $this->assertStringContainsString('DESCUENTO 10%: -Bs 3,25', $ticketBytes);
        $this->assertStringContainsString('TOTAL: Bs 29,25', $ticketBytes);
        $this->assertStringContainsString('EFECTIVO: Bs 50,00', $ticketBytes);
        $this->assertStringContainsString('CAMBIO: Bs 20,75', $ticketBytes);

        // Reportes administrativos consolidan el descuento aplicado
        $today = now()->timezone('America/La_Paz')->format('Y-m-d');
        $this->actingAs($f['admin'])
            ->getJson("/api/branches/{$f['branch']}/reports/sales?from={$today}&to={$today}")
            ->assertOk()
            ->assertJsonPath('summary.sales_count', 2)
            ->assertJsonPath('summary.discount_cents', 325)
            ->assertJsonPath('summary.total_cents', 4425)
            ->assertJsonPath('summary.cash_cents', 4425);

        $this->getJson("/api/branches/{$f['branch']}/reports/products?from={$today}&to={$today}")
            ->assertOk()
            ->assertJsonPath('summary.discount_cents', 325)
            ->assertJsonPath('summary.total_cents', 4425);
    }

    public function test_individual_10_percent_discount_rejects_accumulation_with_wholesale_tier(): void
    {
        $f = $this->setupSimulatedFixture();
        $this->actingAs($f['cashier']);

        // 3 unidades directas con apply_discount=true -> rechazado con 422
        $wholesaleThree = [
            ['sku' => 'JUG-1500', 'presentation' => 'unit', 'quantity' => 3, 'apply_discount' => true],
        ];
        $this->postJson('/api/quotes', ['branch_id' => $f['branch'], 'items' => $wholesaleThree])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('discount');

        $this->json('POST', '/api/sales', [
            'session_id' => $f['session'],
            'payment_method' => 'cash',
            'received_cents' => 5000,
            'items' => $wholesaleThree,
        ], $this->key())->assertUnprocessable()->assertJsonValidationErrors('discount');

        // 1 docena (12 u.) con apply_discount=true -> rechazado con 422
        $wholesaleDozen = [
            ['sku' => 'JUG-1500', 'presentation' => 'dozen', 'quantity' => 1, 'apply_discount' => true],
        ];
        $this->json('POST', '/api/qr-attempts', [
            'session_id' => $f['session'],
            'items' => $wholesaleDozen,
        ], $this->key())->assertUnprocessable()->assertJsonValidationErrors('discount');

        $this->assertDatabaseCount('sales', 0);
        $this->assertDatabaseHas('stocks', ['branch_id' => $f['branch'], 'product_id' => $f['productA'], 'units' => 20]);
    }

    public function test_pure_qr_and_mixed_payments_with_and_without_discount_emit_exact_qr_balance_print_once_and_separate_closing(): void
    {
        $f = $this->setupSimulatedFixture();

        config([
            'baneco.enabled' => true,
            'baneco.pos_enabled' => true,
            'baneco.base_url' => 'https://bank.simulated.test/',
            'baneco.username' => 'sim-user',
            'baneco.password' => 'sim-pass',
            'baneco.aes_key' => str_repeat('S', 32),
            'baneco.account_credit' => '000111222',
        ]);

        $generatedPayloads = [];
        $paidQrMap = [];
        $qrSeq = 0;

        Http::preventStrayRequests();
        Http::fake(function (Request $request) use (&$generatedPayloads, &$paidQrMap, &$qrSeq) {
            $url = $request->url();
            if (str_contains($url, 'authentication/encrypt')) {
                return Http::response('"sim-encrypted"', 200);
            }
            if (str_contains($url, 'authentication/authenticate')) {
                return Http::response(['responseCode' => 0, 'token' => 'sim-token'], 200);
            }
            if (str_contains($url, 'generateQR')) {
                $qrSeq++;
                $qrId = 'sim-qr-' . $qrSeq;
                $decoded = json_decode($request->body(), true);
                $generatedPayloads[$qrId] = $decoded;
                $paidQrMap[$qrId] = [
                    'amount' => number_format((float) $decoded['amount'], 2, '.', ''),
                    'tx' => 'sim-tx-' . (1000 + $qrSeq),
                ];
                $png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
                return Http::response(['responseCode' => 0, 'qrId' => $qrId, 'qrImage' => $png], 200);
            }
            if (str_contains($url, 'statusQR/')) {
                $qrId = basename(parse_url($url, PHP_URL_PATH));
                $info = $paidQrMap[$qrId] ?? null;
                return Http::response([
                    'responseCode' => 0,
                    'statusQRCode' => '1',
                    'paymentQR' => [[
                        'qrId' => $qrId,
                        'transactionId' => $info['tx'],
                        'currency' => 'BOB',
                        'amount' => $info['amount'],
                        'senderName' => 'PAGADOR SIMULADO',
                        'senderBankCode' => '1014',
                        'senderAccount' => '9988776655',
                        'paymentDate' => now()->timezone('America/La_Paz')->format('Y-m-d'),
                        'paymentTime' => '14:20:00',
                    ]],
                ], 200);
            }
            return Http::response([], 404);
        });

        $pilot = new class extends LocalPrintPilot {
            public array $sent = [];
            public function enabled(): bool { return true; }
            protected function send(string $bytes): void { $this->sent[] = $bytes; }
        };
        app()->instance(LocalPrintPilot::class, $pilot);

        $this->actingAs($f['cashier']);

        // A) Cobro QR puro SIN descuento: 1 x Bs. 15.00 = Bs. 15.00 (1500)
        $qrPlainId = $this->json('POST', '/api/qr-attempts', [
            'session_id' => $f['session'],
            'items' => [['sku' => 'JUG-1500', 'presentation' => 'unit', 'quantity' => 1]],
        ], $this->key())->assertCreated()->assertJsonPath('total_cents', 1500)->json('id');

        $this->postJson("/api/qr-attempts/{$qrPlainId}/generate")->assertOk()->assertJsonPath('status', 'pending');
        $this->assertEquals(15.00, (float) $generatedPayloads['sim-qr-1']['amount']);
        $saleQrPlain = $this->postJson("/api/qr-attempts/{$qrPlainId}/check")->assertOk()->assertJsonPath('status', 'completed')->json('sale_id');
        $this->assertDatabaseHas('sales', ['id' => $saleQrPlain, 'payment_method' => 'qr', 'total_cents' => 1500, 'cash_amount_cents' => 0, 'qr_amount_cents' => 1500]);

        // B) Cobro QR puro CON descuento 10%: 1 x Bs. 25.00 -> -10% (-Bs. 2.50) = Bs. 22.50 (2250)
        $qrDiscId = $this->json('POST', '/api/qr-attempts', [
            'session_id' => $f['session'],
            'items' => [['sku' => 'JUG-2500', 'presentation' => 'unit', 'quantity' => 1, 'apply_discount' => true]],
        ], $this->key())->assertCreated()->assertJsonPath('total_cents', 2250)->json('id');

        $this->postJson("/api/qr-attempts/{$qrDiscId}/generate")->assertOk()->assertJsonPath('status', 'pending');
        $this->assertEquals(22.50, (float) $generatedPayloads['sim-qr-2']['amount']);
        $saleQrDisc = $this->postJson("/api/qr-attempts/{$qrDiscId}/check")->assertOk()->assertJsonPath('status', 'completed')->json('sale_id');
        $this->assertDatabaseHas('sales', [
            'id' => $saleQrDisc,
            'payment_method' => 'qr',
            'subtotal_before_discount_cents' => 2500,
            'discount_cents' => 250,
            'discount_user_id' => $f['cashier']->id,
            'total_cents' => 2250,
            'cash_amount_cents' => 0,
            'qr_amount_cents' => 2250,
        ]);

        // C) Pago MIXTO SIN descuento: 2 x Bs. 25.00 = Bs. 50.00 (5000); Efectivo = Bs. 20.00 (2000) -> Saldo QR = Bs. 30.00 (3000)
        $mixedPlainRes = $this->json('POST', '/api/qr-attempts', [
            'session_id' => $f['session'],
            'cash_amount_cents' => 2000,
            'items' => [['sku' => 'JUG-2500', 'presentation' => 'unit', 'quantity' => 2]],
        ], $this->key())
            ->assertCreated()
            ->assertJsonPath('payment_mode', 'mixed')
            ->assertJsonPath('sale_total_cents', 5000)
            ->assertJsonPath('cash_amount_cents', 2000)
            ->assertJsonPath('total_cents', 3000); // QR generado exclusivamente por el saldo!
        $mixedPlainId = $mixedPlainRes->json('id');

        // Antes de confirmar el QR: ninguna venta mixta creada, stock sin descontar por este intento y efectivo esperado intacto
        $this->postJson("/api/qr-attempts/{$mixedPlainId}/generate")->assertOk()->assertJsonPath('status', 'pending');
        $this->assertEquals(30.00, (float) $generatedPayloads['sim-qr-3']['amount']);
        $this->assertDatabaseCount('sales', 2); // solo las dos ventas QR previas
        $this->assertDatabaseHas('stocks', ['branch_id' => $f['branch'], 'product_id' => $f['productB'], 'units' => 19]);
        $this->getJson("/api/register-sessions/{$f['session']}")->assertOk()->assertJsonPath('expected_cash_cents', 10000);

        // Al confirmar el banco: UNA única venta, stock descontado UNA sola vez y UN único ticket
        $saleMixedPlain = $this->postJson("/api/qr-attempts/{$mixedPlainId}/check")
            ->assertOk()
            ->assertJsonPath('status', 'completed')
            ->json('sale_id');

        $this->assertDatabaseCount('sales', 3);
        $this->assertDatabaseHas('sales', [
            'id' => $saleMixedPlain,
            'payment_method' => 'mixed',
            'total_cents' => 5000,
            'cash_amount_cents' => 2000,
            'qr_amount_cents' => 3000,
            'received_cents' => 2000,
            'change_cents' => 0,
        ]);
        $this->assertDatabaseHas('stocks', ['branch_id' => $f['branch'], 'product_id' => $f['productB'], 'units' => 17]);
        $this->assertSame(1, DB::table('local_print_jobs')->where('sale_id', $saleMixedPlain)->count());
        $this->assertStringContainsString('Metodo: MIXTO (EFECTIVO + QR)', $pilot->sent[2]);
        $this->assertStringContainsString('TOTAL: Bs 50,00', $pilot->sent[2]);
        $this->assertStringContainsString('EFECTIVO: Bs 20,00', $pilot->sent[2]);
        $this->assertStringContainsString('QR: Bs 30,00', $pilot->sent[2]);

        // D) Pago MIXTO CON descuento 10%: 2 x Bs. 25.00 = Bs. 50.00 -> -10% (-Bs. 5.00) = Bs. 45.00 (4500);
        // Efectivo = Bs. 15.00 (1500) -> Saldo QR = Bs. 30.00 (3000)
        $mixedDiscId = $this->json('POST', '/api/qr-attempts', [
            'session_id' => $f['session'],
            'cash_amount_cents' => 1500,
            'items' => [['sku' => 'JUG-2500', 'presentation' => 'unit', 'quantity' => 2, 'apply_discount' => true]],
        ], $this->key())
            ->assertCreated()
            ->assertJsonPath('payment_mode', 'mixed')
            ->assertJsonPath('sale_total_cents', 4500)
            ->assertJsonPath('cash_amount_cents', 1500)
            ->assertJsonPath('total_cents', 3000)
            ->json('id');

        $this->postJson("/api/qr-attempts/{$mixedDiscId}/generate")->assertOk();
        $this->assertEquals(30.00, (float) $generatedPayloads['sim-qr-4']['amount']);
        $saleMixedDisc = $this->postJson("/api/qr-attempts/{$mixedDiscId}/check")->assertOk()->assertJsonPath('status', 'completed')->json('sale_id');

        $this->assertDatabaseHas('sales', [
            'id' => $saleMixedDisc,
            'payment_method' => 'mixed',
            'subtotal_before_discount_cents' => 5000,
            'discount_cents' => 500,
            'discount_user_id' => $f['cashier']->id,
            'total_cents' => 4500,
            'cash_amount_cents' => 1500,
            'qr_amount_cents' => 3000,
        ]);
        $this->assertStringContainsString('SUBTOTAL: Bs 50,00', $pilot->sent[3]);
        $this->assertStringContainsString('DESCUENTO 10%: -Bs 5,00', $pilot->sent[3]);
        $this->assertStringContainsString('TOTAL: Bs 45,00', $pilot->sent[3]);
        $this->assertStringContainsString('EFECTIVO: Bs 15,00', $pilot->sent[3]);
        $this->assertStringContainsString('QR: Bs 30,00', $pilot->sent[3]);

        // E) Verificación de separación exacta en arqueo y cierre de caja:
        // Apertura: 10000
        // Porciones en efectivo: 0 (QR1) + 0 (QR2) + 2000 (Mixto1) + 1500 (Mixto2) = 3500
        // Porciones por QR: 1500 (QR1) + 2250 (QR2) + 3000 (Mixto1) + 3000 (Mixto2) = 9750
        // Efectivo esperado en gaveta: 10000 + 3500 = 13500
        $this->getJson("/api/register-sessions/{$f['session']}")
            ->assertOk()
            ->assertJsonPath('cash_sales_cents', 3500)
            ->assertJsonPath('qr_sales_cents', 9750)
            ->assertJsonPath('expected_cash_cents', 13500);

        $this->json('POST', "/api/register-sessions/{$f['session']}/close", [
            'counted_cents' => 13500,
        ], $this->key())
            ->assertOk()
            ->assertJsonPath('cash_sales_cents', 3500)
            ->assertJsonPath('qr_sales_cents', 9750)
            ->assertJsonPath('expected_cash_cents', 13500)
            ->assertJsonPath('difference_cents', 0);

        // F) Reportes consolidan por separado efectivo, QR y descuentos
        $today = now()->timezone('America/La_Paz')->format('Y-m-d');
        $this->actingAs($f['admin'])
            ->getJson("/api/branches/{$f['branch']}/reports/sales?from={$today}&to={$today}")
            ->assertOk()
            ->assertJsonPath('summary.sales_count', 4)
            ->assertJsonPath('summary.discount_cents', 750)  // 250 + 500
            ->assertJsonPath('summary.cash_cents', 3500)     // 2000 + 1500
            ->assertJsonPath('summary.qr_cents', 9750)       // 1500 + 2250 + 3000 + 3000
            ->assertJsonPath('summary.total_cents', 13250);  // 3500 + 9750

        $this->getJson("/api/branches/{$f['branch']}/reports/cash?from={$today}&to={$today}")
            ->assertOk()
            ->assertJsonPath('summary.cash_sale.known_amount_cents', 3500)
            ->assertJsonPath('summary.qr_sale.known_amount_cents', 9750)
            ->assertJsonPath('summary.closing.known_difference_cents', 0);
    }

    public function test_mixed_payment_recovery_cancellation_and_uncertain_network_do_not_duplicate_charges(): void
    {
        $f = $this->setupSimulatedFixture();
        config([
            'baneco.enabled' => true,
            'baneco.pos_enabled' => true,
            'baneco.base_url' => 'https://bank.simulated.test/',
            'baneco.username' => 'sim-user',
            'baneco.password' => 'sim-pass',
            'baneco.aes_key' => str_repeat('S', 32),
            'baneco.account_credit' => '000111222',
            'baneco.poll_seconds' => 0,
        ]);

        $bankStatus = '0';
        $failNetwork = false;
        $genSeq = 0;

        Http::preventStrayRequests();
        Http::fake(function (Request $request) use (&$bankStatus, &$failNetwork, &$genSeq) {
            $url = $request->url();
            if (str_contains($url, 'authentication/encrypt')) return Http::response('"sim-enc"', 200);
            if (str_contains($url, 'authentication/authenticate')) return Http::response(['responseCode' => 0, 'token' => 'sim-tok'], 200);
            if (str_contains($url, 'generateQR')) {
                $genSeq++;
                $png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
                return Http::response(['responseCode' => 0, 'qrId' => 'qr-mix-rec-' . $genSeq, 'qrImage' => $png], 200);
            }
            if (str_contains($url, 'cancelQR')) {
                $bankStatus = '9';
                return Http::response(['responseCode' => 0], 200);
            }
            if (str_contains($url, 'statusQR/')) {
                if ($failNetwork) throw new ConnectionException('corte simulado');
                $qrId = basename(parse_url($url, PHP_URL_PATH));
                if ($bankStatus === '0') return Http::response(['responseCode' => 0, 'statusQRCode' => '0'], 200);
                if ($bankStatus === '9') return Http::response(['responseCode' => 0, 'statusQRCode' => '9'], 200);
                return Http::response([
                    'responseCode' => 0,
                    'statusQRCode' => '1',
                    'paymentQR' => [[
                        'qrId' => $qrId,
                        'transactionId' => 'tx-mix-rec-' . $genSeq,
                        'currency' => 'BOB',
                        'amount' => '10.00',
                        'paymentDate' => now()->timezone('America/La_Paz')->format('Y-m-d'),
                        'paymentTime' => '15:00:00',
                    ]],
                ], 200);
            }
            return Http::response([], 404);
        });

        $this->actingAs($f['cashier']);

        // Efectivo igual o mayor al total se rechaza con 422
        $this->json('POST', '/api/qr-attempts', [
            'session_id' => $f['session'],
            'cash_amount_cents' => 1500,
            'items' => [['sku' => 'JUG-1500', 'presentation' => 'unit', 'quantity' => 1]],
        ], $this->key())->assertUnprocessable()->assertJsonValidationErrors('cash_amount_cents');

        // Idempotencia al crear intento mixto (Bs. 15.00 total = Bs. 5.00 efectivo + Bs. 10.00 QR)
        $idem = $this->key();
        $mixedPayload = [
            'session_id' => $f['session'],
            'cash_amount_cents' => 500,
            'items' => [['sku' => 'JUG-1500', 'presentation' => 'unit', 'quantity' => 1]],
        ];
        $attemptId = $this->json('POST', '/api/qr-attempts', $mixedPayload, $idem)->assertCreated()->json('id');
        $this->json('POST', '/api/qr-attempts', $mixedPayload, $idem)->assertCreated()->assertHeader('Idempotent-Replay', 'true')->assertJsonPath('id', $attemptId);
        // Reutilizar misma clave con otro monto en efectivo devuelve 409
        $this->json('POST', '/api/qr-attempts', array_replace($mixedPayload, ['cash_amount_cents' => 600]), $idem)->assertStatus(409);

        // Cancelación bancaria libera la sesión sin afectar caja ni stock
        $this->postJson("/api/qr-attempts/{$attemptId}/generate")->assertOk()->assertJsonPath('status', 'pending');
        $this->postJson("/api/qr-attempts/{$attemptId}/cancel-bank")->assertOk()->assertJsonPath('status', 'cancelled');
        $this->assertDatabaseCount('sales', 0);
        $this->getJson("/api/register-sessions/{$f['session']}")->assertOk()->assertJsonPath('expected_cash_cents', 10000);

        // Nuevo intento mixto con fallo de red durante check -> bloquea cobros duplicados y finaliza una sola vez al recuperar
        $bankStatus = '0';
        $attemptTwoId = $this->json('POST', '/api/qr-attempts', $mixedPayload, $this->key())->assertCreated()->json('id');
        $this->postJson("/api/qr-attempts/{$attemptTwoId}/generate")->assertOk();

        $failNetwork = true;
        $this->postJson("/api/qr-attempts/{$attemptTwoId}/check")->assertOk()->assertJsonPath('issue_code', 'bank_unreachable');
        // Mientras está sin resolver, bloquea otro QR, bloquea venta en efectivo y bloquea cierre
        $this->json('POST', '/api/qr-attempts', $mixedPayload, $this->key())->assertStatus(409);
        $this->json('POST', '/api/sales', [
            'session_id' => $f['session'],
            'payment_method' => 'cash',
            'received_cents' => 1500,
            'items' => $mixedPayload['items'],
        ], $this->key())->assertStatus(422);
        $this->json('POST', "/api/register-sessions/{$f['session']}/close", ['counted_cents' => 10000], $this->key())->assertStatus(409);

        // Se restablece conexión y el banco confirma pago: finaliza UNA sola venta
        $failNetwork = false;
        $bankStatus = '1';
        $saleId = $this->postJson("/api/qr-attempts/{$attemptTwoId}/check")->assertOk()->assertJsonPath('status', 'completed')->json('sale_id');
        // Repetir check es seguro y no duplica venta
        $this->postJson("/api/qr-attempts/{$attemptTwoId}/check")->assertOk()->assertJsonPath('status', 'completed')->assertJsonPath('sale_id', $saleId);
        $this->assertDatabaseCount('sales', 1);
    }

    public function test_disabling_new_qr_charges_blocks_new_qrs_without_blocking_pending_reconciliation(): void
    {
        $f = $this->setupSimulatedFixture();

        $sessionTwo = DB::table('register_sessions')->insertGetId([
            'register_id' => $f['registerTwo'],
            'user_id' => $f['cashierTwo']->id,
            'opening_cents' => 5000,
            'opened_at' => now(),
        ]);

        // Configurar banco simulado (sin credenciales reales ni red real)
        $this->actingAs($f['admin'])->putJson('/api/admin/bank-settings', [
            'environment' => 'production',
            'base_url' => 'https://apimkt.baneco.com.bo/ApiGateway/',
            'username' => 'usuario-simulado',
            'password' => 'clave-simulada',
            'aes_key' => str_repeat('M', 32),
            'account_credit' => '1234567890',
            'branch_code' => 'S01',
            'current_password' => 'clave-admin-ficticia',
        ])->assertOk();

        $todayYmd = now()->timezone('America/La_Paz')->format('Ymd');
        $todayIso = now()->timezone('America/La_Paz')->format('Y-m-d');
        $qrState = [
            'qr-pend-mixto' => ['status' => '1', 'amount' => '17.00', 'tx' => 'tx-mix-901'],
            'qr-pend-cancel' => ['status' => '0', 'amount' => '15.00', 'tx' => 'tx-can-902'],
        ];
        $seq = 0;
        $idsToAssign = ['qr-pend-mixto', 'qr-pend-cancel'];

        $fakeFactory = (new Factory())->preventStrayRequests()->fake(function (Request $request) use (&$qrState, &$seq, $idsToAssign, $todayYmd, $todayIso) {
            $url = $request->url();
            if (str_contains($url, 'authentication/encrypt')) return Http::response('"cifrado-sim"', 200);
            if (str_contains($url, 'authentication/authenticate')) return Http::response(['responseCode' => 0, 'token' => 'token-sim'], 200);
            if (str_contains($url, 'generateQR')) {
                $qrId = $idsToAssign[$seq++] ?? ('qr-extra-' . $seq);
                $png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
                return Http::response(['responseCode' => 0, 'qrId' => $qrId, 'qrImage' => $png], 200);
            }
            if (str_contains($url, 'cancelQR')) {
                $decoded = json_decode($request->body(), true);
                $targetQr = $decoded['qrId'] ?? '';
                if (isset($qrState[$targetQr])) $qrState[$targetQr]['status'] = '9';
                return Http::response(['responseCode' => 0], 200);
            }
            if (str_contains($url, 'statusQR/')) {
                $qrId = basename(parse_url($url, PHP_URL_PATH));
                $entry = $qrState[$qrId] ?? ['status' => '0', 'amount' => '0.00', 'tx' => ''];
                if ($entry['status'] !== '1') {
                    return Http::response(['responseCode' => 0, 'statusQRCode' => $entry['status']], 200);
                }
                return Http::response([
                    'responseCode' => 0,
                    'statusQRCode' => '1',
                    'paymentQR' => [[
                        'qrId' => $qrId,
                        'transactionId' => $entry['tx'],
                        'currency' => 'BOB',
                        'amount' => $entry['amount'],
                        'paymentDate' => $todayIso,
                        'paymentTime' => '16:10:00',
                    ]],
                ], 200);
            }
            if (str_contains($url, "paidQR/{$todayYmd}")) {
                return Http::response([
                    'responseCode' => 0,
                    'paymentList' => [[
                        'qrId' => 'qr-pend-mixto',
                        'transactionId' => 'tx-mix-901',
                        'currency' => 'BOB',
                        'amount' => '17.00',
                        'paymentDate' => $todayIso,
                        'paymentTime' => '16:10:00',
                    ]],
                ], 200);
            }
            return Http::response([], 404);
        });

        app()->instance(QrRuntimeGate::class, new class extends QrRuntimeGate {
            protected function isAllowedDatabase(): bool { return true; }
        });
        app()->instance(BankAuthenticationProbe::class, new class($fakeFactory) extends BankAuthenticationProbe {
            public function __construct(private Factory $factory) {}
            protected function makeHttpFactory(): Factory { return $this->factory; }
        });
        app()->instance(BancoEconomicoAdapter::class, new class($fakeFactory) extends BancoEconomicoAdapter {
            public function __construct(private Factory $factory) {}
            protected function makeHttpFactory(): Factory { return $this->factory; }
        });

        $this->app['env'] = 'local';
        config(['baneco.real_pilot_authorized' => true, 'app.debug' => false, 'cache.default' => 'database', 'baneco.poll_seconds' => 0]);

        try {
            // 1) Validar y habilitar QR
            $this->actingAs($f['admin'])->withSession(['_token' => 'csrf-a'])->withHeader('X-CSRF-TOKEN', 'csrf-a')
                ->postJson('/api/admin/bank-settings/test', ['current_password' => 'clave-admin-ficticia', 'confirmed' => true])
                ->assertOk()->assertJsonPath('validation_status', 'success');

            $this->withSession(['_token' => 'csrf-a'])->withHeader('X-CSRF-TOKEN', 'csrf-a')
                ->postJson('/api/admin/bank-settings/enable', ['current_password' => 'clave-admin-ficticia', 'enabled' => true])
                ->assertOk()->assertJsonPath('enabled', true);

            // 2) Emitir un QR mixto con descuento en Caja 1: 2 x Bs. 15.00 = Bs. 30.00 -> -10% = Bs. 27.00; Efectivo Bs. 10.00 + QR Bs. 17.00
            $mixedAttemptId = $this->actingAs($f['cashier'])->withSession(['_token' => 'csrf-1'])->withHeader('X-CSRF-TOKEN', 'csrf-1')
                ->withHeader('Idempotency-Key', (string) Str::uuid())
                ->postJson('/api/qr-attempts', [
                    'session_id' => $f['session'],
                    'cash_amount_cents' => 1000,
                    'items' => [['sku' => 'JUG-1500', 'presentation' => 'unit', 'quantity' => 2, 'apply_discount' => true]],
                ])->assertCreated()->assertJsonPath('total_cents', 1700)->json('id');

            $this->withSession(['_token' => 'csrf-1'])->withHeader('X-CSRF-TOKEN', 'csrf-1')
                ->postJson("/api/qr-attempts/{$mixedAttemptId}/generate")->assertOk()->assertJsonPath('status', 'pending');

            // Emitir un segundo QR en Caja 2 que quedará sin pagar para probar cancelación
            $cancelAttemptId = $this->actingAs($f['cashierTwo'])->withSession(['_token' => 'csrf-2'])->withHeader('X-CSRF-TOKEN', 'csrf-2')
                ->withHeader('Idempotency-Key', (string) Str::uuid())
                ->postJson('/api/qr-attempts', [
                    'session_id' => $sessionTwo,
                    'items' => [['sku' => 'JUG-1500', 'presentation' => 'unit', 'quantity' => 1]],
                ])->assertCreated()->json('id');

            $this->withSession(['_token' => 'csrf-2'])->withHeader('X-CSRF-TOKEN', 'csrf-2')
                ->postJson("/api/qr-attempts/{$cancelAttemptId}/generate")->assertOk()->assertJsonPath('status', 'pending');

            // 3) Administración DESHABILITA nuevos cobros QR (enabled = false)
            $this->actingAs($f['admin'])->withSession(['_token' => 'csrf-a'])->withHeader('X-CSRF-TOKEN', 'csrf-a')
                ->postJson('/api/admin/bank-settings/enable', ['current_password' => 'clave-admin-ficticia', 'enabled' => false])
                ->assertOk()->assertJsonPath('enabled', false);

            // 4) Nuevos cobros QR quedan bloqueados inmediatamente (qr_checkout_enabled=false y POST /api/qr-attempts responde 503),
            // pero qr_reconciliation_enabled permanece en true!
            $this->actingAs($f['cashier'])->getJson('/api/pos-capabilities')
                ->assertOk()
                ->assertJsonPath('qr_checkout_enabled', false)
                ->assertJsonPath('qr_reconciliation_enabled', true);

            $this->withSession(['_token' => 'csrf-1'])->withHeader('X-CSRF-TOKEN', 'csrf-1')
                ->withHeader('Idempotency-Key', (string) Str::uuid())
                ->postJson('/api/qr-attempts', [
                    'session_id' => $f['session'],
                    'items' => [['sku' => 'JUG-1500', 'presentation' => 'unit', 'quantity' => 1]],
                ])->assertStatus(503);

            // 5) El QR mixto pendiente emitido ANTES de deshabilitar SÍ se puede verificar y finalizar!
            $saleId = $this->withSession(['_token' => 'csrf-1'])->withHeader('X-CSRF-TOKEN', 'csrf-1')
                ->postJson("/api/qr-attempts/{$mixedAttemptId}/check")
                ->assertOk()
                ->assertJsonPath('status', 'completed')
                ->json('sale_id');

            $this->assertNotNull($saleId);
            $this->assertDatabaseHas('sales', [
                'id' => $saleId,
                'payment_method' => 'mixed',
                'discount_cents' => 300,
                'total_cents' => 2700,
                'cash_amount_cents' => 1000,
                'qr_amount_cents' => 1700,
            ]);

            // 6) El QR sin pagar en Caja 2 SÍ se puede cancelar en el banco para destrabar el cierre!
            $this->actingAs($f['cashierTwo'])->withSession(['_token' => 'csrf-2'])->withHeader('X-CSRF-TOKEN', 'csrf-2')
                ->postJson("/api/qr-attempts/{$cancelAttemptId}/cancel-bank")
                ->assertOk()
                ->assertJsonPath('status', 'cancelled');

            // 7) La conciliación administrativa paidQR también sigue operativa aunque nuevos QR estén deshabilitados
            $this->actingAs($f['admin'])->withSession(['_token' => 'csrf-a'])->withHeader('X-CSRF-TOKEN', 'csrf-a')
                ->postJson("/api/admin/branches/{$f['branch']}/qr-reconciliations", [
                    'date' => $todayIso,
                    'reason' => 'Conciliación de cierre con nuevos QR deshabilitados',
                ])
                ->assertOk()
                ->assertJsonPath('items.0.classification', 'registered');
        } finally {
            $this->app['env'] = 'testing';
            config(['baneco.real_pilot_authorized' => false, 'app.debug' => true]);
        }
    }

    /** Banco ficticio que confirma cada QR por el importe con que se generó. */
    private function simulatePayingBank(): void
    {
        config([
            'baneco.enabled' => true,
            'baneco.pos_enabled' => true,
            'baneco.base_url' => 'https://bank.simulated.test/',
            'baneco.username' => 'sim-user',
            'baneco.password' => 'sim-pass',
            'baneco.aes_key' => str_repeat('S', 32),
            'baneco.account_credit' => '000111222',
        ]);
        $amounts = [];
        Http::preventStrayRequests();
        Http::fake(function (Request $request) use (&$amounts) {
            $url = $request->url();
            if (str_contains($url, 'authentication/encrypt')) return Http::response('"sim-encrypted"', 200);
            if (str_contains($url, 'authentication/authenticate')) return Http::response(['responseCode' => 0, 'token' => 'sim-token'], 200);
            if (str_contains($url, 'generateQR')) {
                $qrId = 'sim-qr-min-' . (count($amounts) + 1);
                $amounts[$qrId] = number_format((float) json_decode($request->body(), true)['amount'], 2, '.', '');
                $png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
                return Http::response(['responseCode' => 0, 'qrId' => $qrId, 'qrImage' => $png], 200);
            }
            if (str_contains($url, 'statusQR/')) {
                $qrId = basename(parse_url($url, PHP_URL_PATH));
                return Http::response(['responseCode' => 0, 'statusQRCode' => '1', 'paymentQR' => [[
                    'qrId' => $qrId, 'transactionId' => 'tx-' . $qrId, 'currency' => 'BOB', 'amount' => $amounts[$qrId],
                    'senderName' => 'PAGADOR SIMULADO', 'senderBankCode' => '1014', 'senderAccount' => '9988776655',
                    'paymentDate' => now()->timezone('America/La_Paz')->format('Y-m-d'), 'paymentTime' => '14:20:00',
                ]]], 200);
            }
            return Http::response([], 404);
        });
    }

    /** Cobra por QR el producto A con 10% de descuento; $editLine altera la línea guardada antes de confirmar el pago. */
    private function payDiscountedQr(array $f, int $quantity, int $expectedCents, ?callable $editLine = null): \Illuminate\Testing\TestResponse
    {
        $id = $this->actingAs($f['cashier'])->json('POST', '/api/qr-attempts', [
            'session_id' => $f['session'],
            'items' => [['sku' => 'JUG-1500', 'presentation' => 'unit', 'quantity' => $quantity, 'apply_discount' => true]],
        ], $this->key())->assertCreated()->assertJsonPath('total_cents', $expectedCents)->json('id');
        $this->postJson("/api/qr-attempts/{$id}/generate")->assertOk()->assertJsonPath('status', 'pending');
        if ($editLine) {
            $attempt = QrPaymentAttempt::where('public_id', $id)->firstOrFail();
            $snapshot = $attempt->cart_snapshot;
            $snapshot['lines'][0] = $editLine($snapshot['lines'][0]);
            $attempt->cart_snapshot = $snapshot;
            $attempt->save();
        }
        return $this->postJson("/api/qr-attempts/{$id}/check")->assertOk();
    }

    private function assertDiscountedQrRejected(array $f, \Illuminate\Testing\TestResponse $response, int $salesBefore, int $unitsBefore): void
    {
        $response->assertJsonPath('status', 'review')->assertJsonPath('issue_code', 'sale_finalize_failed');
        $this->assertDatabaseHas('qr_attempt_events', ['event' => 'sale_finalize_failed', 'reason' => 'Carrito guardado inválido.']);
        $this->assertDatabaseCount('sales', $salesBefore);
        $this->assertDatabaseHas('stocks', ['branch_id' => $f['branch'], 'product_id' => $f['productA'], 'units' => $unitsBefore]);
    }

    public function test_discounted_qr_sale_respects_the_product_wholesale_minimum(): void
    {
        $f = $this->setupSimulatedFixture();
        DB::table('products')->where('id', $f['productA'])->update(['wholesale_min_units' => 5]);
        $this->simulatePayingBank();

        // 4 x Bs. 15.00 = Bs. 60.00, menos 10% = Bs. 54.00: bajo el mínimo de 5 sigue siendo precio público.
        $sale = $this->payDiscountedQr($f, 4, 5400)->assertJsonPath('status', 'completed')->json('sale_id');

        $this->assertDatabaseHas('sales', ['id' => $sale, 'payment_method' => 'qr', 'discount_cents' => 600, 'total_cents' => 5400]);
        $this->assertDatabaseHas('stocks', ['branch_id' => $f['branch'], 'product_id' => $f['productA'], 'units' => 16]);
    }

    public function test_discounted_qr_sale_is_rejected_at_the_saved_wholesale_minimum(): void
    {
        $f = $this->setupSimulatedFixture();
        DB::table('products')->where('id', $f['productA'])->update(['wholesale_min_units' => 5]);
        $this->simulatePayingBank();

        // La cotización ya impide llegar aquí: solo una línea guardada incoherente alcanza el mínimo con descuento.
        $response = $this->payDiscountedQr($f, 4, 5400, fn (array $line) => ['wholesale_min_units' => 4] + $line);

        $this->assertDiscountedQrRejected($f, $response, 0, 20);
    }

    public function test_discounted_qr_attempt_without_saved_minimum_uses_three_units(): void
    {
        $f = $this->setupSimulatedFixture();
        DB::table('products')->where('id', $f['productA'])->update(['wholesale_min_units' => 5]);
        $this->simulatePayingBank();
        $withoutMinimum = function (array $line): array {
            $this->assertArrayHasKey('wholesale_min_units', $line);
            unset($line['wholesale_min_units']);
            return $line;
        };

        $this->payDiscountedQr($f, 2, 2700, $withoutMinimum)->assertJsonPath('status', 'completed');
        $this->assertDatabaseCount('sales', 1);
        $this->assertDatabaseHas('stocks', ['branch_id' => $f['branch'], 'product_id' => $f['productA'], 'units' => 18]);

        $this->assertDiscountedQrRejected($f, $this->payDiscountedQr($f, 3, 4050, $withoutMinimum), 1, 18);
    }
}
