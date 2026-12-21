<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\LocalPrintPilot;
use Illuminate\Http\Client\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class PosUsdPricingRulesAndSecurityTest extends TestCase
{
    private User $admin;
    private User $cashier;
    private int $branchId;
    private int $registerId;
    private int $sessionId;
    private int $productAId;
    private int $productBId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->artisan('migrate:fresh')->assertSuccessful();
        $this->withoutMiddleware(\Illuminate\Routing\Middleware\ThrottleRequests::class);

        $this->admin = User::factory()->create([
            'name' => 'Admin Seguridad',
            'role' => 'admin',
            'active' => true,
        ]);
        $this->cashier = User::factory()->create([
            'name' => 'Cajera Lucía',
            'role' => 'cashier',
            'active' => true,
        ]);

        $this->branchId = DB::table('branches')->insertGetId([
            'name' => 'Sucursal Centro',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        foreach ([$this->admin, $this->cashier] as $u) {
            DB::table('branch_user')->insert(['branch_id' => $this->branchId, 'user_id' => $u->id]);
        }

        $this->registerId = DB::table('registers')->insertGetId([
            'branch_id' => $this->branchId,
            'name' => 'Caja Principal',
        ]);
        $this->sessionId = DB::table('register_sessions')->insertGetId([
            'register_id' => $this->registerId,
            'user_id' => $this->cashier->id,
            'opening_cents' => 10000,
            'opened_at' => now(),
        ]);

        // Producto A: 9.00 USD -> Costo Bs 109.80 (10980), Público Bs 123 (12300), Mayorista Bs 112 (11200)
        $resA = $this->actingAs($this->admin)->postJson('/api/admin/products', [
            'sku' => 'PROD-A',
            'factory_code' => 'FA-1',
            'name' => 'Producto A',
            'description' => null,
            'category' => 'Didáctico',
            'brand' => 'Cabana',
            'pricing_mode' => 'usd',
            'cost_usd_cents' => 900,
            'retail_usd_cents' => 900,
            'wholesale_usd_cents' => 900,
            'image_urls' => [],
            'sell_unit' => true,
            'sell_dozen' => true,
            'sell_box' => false,
            'units_per_box' => null,
            'active' => true,
        ])->assertCreated();
        $this->productAId = (int) $resA->json('id');

        // Producto B: 5.00 USD público (Bs 68 = 6800) y 5.00 USD mayorista (Bs 62 = 6200)
        $resB = $this->actingAs($this->admin)->postJson('/api/admin/products', [
            'sku' => 'PROD-B',
            'factory_code' => 'FB-2',
            'name' => 'Producto B',
            'description' => null,
            'category' => 'Vehículos',
            'brand' => 'Cabana',
            'pricing_mode' => 'usd',
            'cost_usd_cents' => 400,
            'retail_usd_cents' => 500,
            'wholesale_usd_cents' => 500,
            'image_urls' => [],
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'units_per_box' => null,
            'active' => true,
        ])->assertCreated();
        $this->productBId = (int) $resB->json('id');

        DB::table('stocks')->insert([
            ['branch_id' => $this->branchId, 'product_id' => $this->productAId, 'mode' => 'controlled', 'units' => 100],
            ['branch_id' => $this->branchId, 'product_id' => $this->productBId, 'mode' => 'unlimited', 'units' => 0],
        ]);
    }

    private function key(): array
    {
        return ['Idempotency-Key' => (string) Str::uuid()];
    }

    public function test_cashier_is_blocked_from_all_admin_pricing_endpoints_and_never_receives_costs_usd_or_fx(): void
    {
        $this->actingAs($this->cashier);

        $this->getJson('/api/admin/exchange-rates')->assertForbidden();
        $this->postJson('/api/admin/exchange-rates/preview', [
            'purchase_rate' => '12.20',
            'retail_rate' => '14.00',
            'wholesale_rate' => '12.40',
        ])->assertForbidden();
        $this->putJson('/api/admin/exchange-rates', [
            'purchase_rate' => '12.20',
            'retail_rate' => '14.00',
            'wholesale_rate' => '12.40',
        ])->assertForbidden();
        $this->getJson('/api/admin/product-prices')->assertForbidden();
        $this->putJson('/api/admin/product-prices/bulk', ['items' => []])->assertForbidden();
        $this->get('/api/admin/product-prices/export')->assertForbidden();
        $this->post('/api/admin/product-prices/import/preview', [
            'file' => UploadedFile::fake()->create('x.xlsx', 10),
        ], ['Accept' => 'application/json'])->assertForbidden();
        $this->postJson('/api/admin/product-prices/import/confirm', ['items' => []])->assertForbidden();
        $this->getJson('/api/admin/product-price-audits')->assertForbidden();

        // Ninguna respuesta para cajera expone cost_cents, *_usd_cents ni exchange_rate_scaled
        $skuLookup = $this->getJson("/api/products?branch_id={$this->branchId}&sku=PROD-A")->assertOk()->json();
        $this->assertSame(12300, $skuLookup['retail_cents']);
        $this->assertSame(11200, $skuLookup['wholesale_cents']);
        foreach (['cost_cents', 'cost_usd_cents', 'retail_usd_cents', 'wholesale_usd_cents', 'pricing_version'] as $forbiddenKey) {
            $this->assertArrayNotHasKey($forbiddenKey, $skuLookup);
        }

        $catalogItem = $this->getJson("/api/catalog/products?branch_id={$this->branchId}")->assertOk()->json('data.0');
        foreach (['cost_cents', 'cost_usd_cents', 'retail_usd_cents', 'wholesale_usd_cents'] as $forbiddenKey) {
            $this->assertArrayNotHasKey($forbiddenKey, $catalogItem);
        }

        $quoteRes = $this->postJson('/api/quotes', [
            'branch_id' => $this->branchId,
            'items' => [['sku' => 'PROD-A', 'presentation' => 'unit', 'quantity' => 1]],
        ])->assertOk()->json('lines.0');
        $this->assertArrayNotHasKey('base_usd_cents', $quoteRes);
        $this->assertArrayNotHasKey('exchange_rate_scaled', $quoteRes);
        $this->assertArrayNotHasKey('cost_cents', $quoteRes);
    }

    public function test_three_unit_rule_per_sku_quantity_reduction_and_existing_10_percent_discount(): void
    {
        $this->actingAs($this->cashier);

        // Tabla obligatoria §12 para PROD-A (Público Bs 123 = 12300, Mayorista Bs 112 = 11200):
        $expectedTotals = [
            1 => ['tier' => 'retail', 'unit' => 12300, 'total' => 12300],
            2 => ['tier' => 'retail', 'unit' => 12300, 'total' => 24600],
            3 => ['tier' => 'wholesale', 'unit' => 11200, 'total' => 33600],
            4 => ['tier' => 'wholesale', 'unit' => 11200, 'total' => 44800],
            5 => ['tier' => 'wholesale', 'unit' => 11200, 'total' => 56000],
            10 => ['tier' => 'wholesale', 'unit' => 11200, 'total' => 112000],
        ];

        foreach ($expectedTotals as $qty => $exp) {
            $q = $this->postJson('/api/quotes', [
                'branch_id' => $this->branchId,
                'items' => [['sku' => 'PROD-A', 'presentation' => 'unit', 'quantity' => $qty]],
            ])->assertOk();
            $this->assertSame($exp['tier'], $q->json('lines.0.price_tier'));
            $this->assertSame($exp['unit'], $q->json('lines.0.unit_price_cents'));
            $this->assertSame($exp['total'], $q->json('total_cents'));
        }

        // Reducir de 3 a 2 unidades vuelve automáticamente a Precio público (Bs 246)
        $reduced = $this->postJson('/api/quotes', [
            'branch_id' => $this->branchId,
            'items' => [['sku' => 'PROD-A', 'presentation' => 'unit', 'quantity' => 2]],
        ])->assertOk();
        $this->assertSame('retail', $reduced->json('lines.0.price_tier'));
        $this->assertSame(24600, $reduced->json('total_cents'));

        // Diferentes SKUs NO se suman para mayorista: PROD-A (2 u.) + PROD-B (1 u.) -> ambos Público (24600 + 6800 = 31400)
        $mixedSkusRetail = $this->postJson('/api/quotes', [
            'branch_id' => $this->branchId,
            'items' => [
                ['sku' => 'PROD-A', 'presentation' => 'unit', 'quantity' => 2],
                ['sku' => 'PROD-B', 'presentation' => 'unit', 'quantity' => 1],
            ],
        ])->assertOk();
        $linesBySku = collect($mixedSkusRetail->json('lines'))->keyBy('sku');
        $this->assertSame('retail', $linesBySku['PROD-A']['price_tier']);
        $this->assertSame('retail', $linesBySku['PROD-B']['price_tier']);
        $this->assertSame(31400, $mixedSkusRetail->json('total_cents'));

        // PROD-A (3 u.) + PROD-B (2 u.) -> PROD-A Mayorista (33600) y PROD-B Público (13600) = 47200
        $mixedSkusHybrid = $this->postJson('/api/quotes', [
            'branch_id' => $this->branchId,
            'items' => [
                ['sku' => 'PROD-A', 'presentation' => 'unit', 'quantity' => 3],
                ['sku' => 'PROD-B', 'presentation' => 'unit', 'quantity' => 2],
            ],
        ])->assertOk();
        $linesBySku2 = collect($mixedSkusHybrid->json('lines'))->keyBy('sku');
        $this->assertSame('wholesale', $linesBySku2['PROD-A']['price_tier']);
        $this->assertSame('retail', $linesBySku2['PROD-B']['price_tier']);
        $this->assertSame(47200, $mixedSkusHybrid->json('total_cents'));

        // Descuento individual del 10% sigue funcionando en 1-2 u. (1 x 12300 - 1230 = 11070) y es incompatible con mayorista (3+ u.)
        $discounted = $this->postJson('/api/quotes', [
            'branch_id' => $this->branchId,
            'items' => [['sku' => 'PROD-A', 'presentation' => 'unit', 'quantity' => 1, 'apply_discount' => true]],
        ])->assertOk();
        $this->assertSame(1230, $discounted->json('discount_cents'));
        $this->assertSame(11070, $discounted->json('total_cents'));

        $this->postJson('/api/quotes', [
            'branch_id' => $this->branchId,
            'items' => [['sku' => 'PROD-A', 'presentation' => 'unit', 'quantity' => 3, 'apply_discount' => true]],
        ])->assertUnprocessable()->assertJsonValidationErrors('discount');
    }

    public function test_unpriced_and_partial_priced_products_block_missing_tier_without_leaking_costs(): void
    {
        $unpricedId = DB::table('products')->insertGetId([
            'sku' => 'SIN-P',
            'name' => 'Muñeca Sin Precio',
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'cost_cents' => null,
            'retail_cents' => null,
            'wholesale_cents' => null,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $partialId = DB::table('products')->insertGetId([
            'sku' => 'SOLO-PUB',
            'name' => 'Auto Solo Público',
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'cost_usd_cents' => 500,
            'retail_usd_cents' => 900,
            'wholesale_usd_cents' => null,
            'cost_cents' => 6100,
            'retail_cents' => 12300,
            'wholesale_cents' => null,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stocks')->insert([
            ['branch_id' => $this->branchId, 'product_id' => $unpricedId, 'mode' => 'unlimited', 'units' => 0],
            ['branch_id' => $this->branchId, 'product_id' => $partialId, 'mode' => 'unlimited', 'units' => 0],
        ]);

        $this->actingAs($this->cashier);

        $errUnpriced = $this->postJson('/api/quotes', [
            'branch_id' => $this->branchId,
            'items' => [['sku' => 'SIN-P', 'presentation' => 'unit', 'quantity' => 1]],
        ])->assertUnprocessable();
        $msg1 = (string) $errUnpriced->json('errors.price.0');
        $this->assertStringContainsString('Precio público', $msg1);
        $this->assertStringNotContainsStringIgnoringCase('costo', $msg1);
        $this->assertStringNotContainsStringIgnoringCase('usd', $msg1);

        // SOLO-PUB permite vender 2 unidades a Precio público (Bs 246), pero bloquea 3 unidades (falta Precio mayorista)
        $this->postJson('/api/quotes', [
            'branch_id' => $this->branchId,
            'items' => [['sku' => 'SOLO-PUB', 'presentation' => 'unit', 'quantity' => 2]],
        ])->assertOk()->assertJsonPath('total_cents', 24600);

        $errWholesale = $this->postJson('/api/quotes', [
            'branch_id' => $this->branchId,
            'items' => [['sku' => 'SOLO-PUB', 'presentation' => 'unit', 'quantity' => 3]],
        ])->assertUnprocessable();
        $msg2 = (string) $errWholesale->json('errors.price.0');
        $this->assertStringContainsString('Precio mayorista', $msg2);
        $this->assertStringNotContainsStringIgnoringCase('costo', $msg2);
    }

    public function test_stale_cart_409_historical_sales_immutability_pending_qr_immutability_and_mixed_payments(): void
    {
        $pilot = new class extends LocalPrintPilot {
            public array $sent = [];
            public function enabled(): bool { return true; }
            protected function send(string $bytes): void { $this->sent[] = $bytes; }
        };
        app()->instance(LocalPrintPilot::class, $pilot);

        config([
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
                $qrId = 'sim-fx-qr-' . $qrSeq;
                $decoded = json_decode($request->body(), true);
                $paidQrMap[$qrId] = [
                    'amount' => number_format((float) $decoded['amount'], 2, '.', ''),
                    'tx' => 'sim-fx-tx-' . (500 + $qrSeq),
                ];
                $png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
                return Http::response(['responseCode' => 0, 'qrId' => $qrId, 'qrImage' => $png], 200);
            }
            if (str_contains($url, 'statusQR/')) {
                $qrId = basename(parse_url($url, PHP_URL_PATH));
                $info = $paidQrMap[$qrId];
                return Http::response([
                    'responseCode' => 0,
                    'statusQRCode' => '1',
                    'paymentQR' => [[
                        'qrId' => $qrId,
                        'transactionId' => $info['tx'],
                        'currency' => 'BOB',
                        'amount' => $info['amount'],
                        'senderName' => 'CLIENTE SIMULADO',
                        'senderBankCode' => '1014',
                        'senderAccount' => '1234567890',
                        'paymentDate' => now()->timezone('America/La_Paz')->format('Y-m-d'),
                        'paymentTime' => '15:00:00',
                    ]],
                ], 200);
            }
            return Http::response([], 404);
        });

        // 1) Registrar una venta histórica en efectivo a TC Público 13.60 (1 x PROD-A = Bs 123 = 12300)
        $historicalSaleId = $this->actingAs($this->cashier)->json('POST', '/api/sales', [
            'session_id' => $this->sessionId,
            'payment_method' => 'cash',
            'received_cents' => 15000,
            'expected_total_cents' => 12300,
            'items' => [['sku' => 'PROD-A', 'presentation' => 'unit', 'quantity' => 1]],
        ], $this->key())->assertCreated()->json('sale_id');

        // Verificar trazabilidad histórica guardada en sale_lines y oculta a la cajera
        $this->assertDatabaseHas('sale_lines', [
            'sale_id' => $historicalSaleId,
            'sku' => 'PROD-A',
            'price_tier' => 'retail',
            'base_usd_cents' => 900,
            'exchange_rate_scaled' => 136000,
            'unit_price_cents' => 12300,
            'subtotal_cents' => 12300,
        ]);

        $cashierSaleView = $this->actingAs($this->cashier)
            ->getJson("/api/sales/{$historicalSaleId}")
            ->assertOk()
            ->json('lines.0');
        $this->assertSame('retail', $cashierSaleView['price_tier']);
        $this->assertArrayNotHasKey('base_usd_cents', $cashierSaleView);
        $this->assertArrayNotHasKey('exchange_rate_scaled', $cashierSaleView);

        // 2) Generar un intento QR mixto (3 x PROD-A = Mayorista Bs 336 [33600]; Efectivo Bs 100 [10000] + QR Bs 236 [23600])
        $pendingMixedQrId = $this->actingAs($this->cashier)->json('POST', '/api/qr-attempts', [
            'session_id' => $this->sessionId,
            'cash_amount_cents' => 10000,
            'items' => [['sku' => 'PROD-A', 'presentation' => 'unit', 'quantity' => 3]],
        ], $this->key())->assertCreated()
            ->assertJsonPath('total_cents', 23600)
            ->assertJsonPath('sale_total_cents', 33600)
            ->json('id');

        $this->actingAs($this->cashier)
            ->postJson("/api/qr-attempts/{$pendingMixedQrId}/generate")
            ->assertOk()
            ->assertJsonPath('status', 'pending');

        // 3) Mientras el QR está pendiente, administración sube TC Público a 14.00 (Bs 126) y TC Mayorista a 13.00 (Bs 117)
        $this->actingAs($this->admin)->putJson('/api/admin/exchange-rates', [
            'purchase_rate' => '12.20',
            'retail_rate' => '14.00',
            'wholesale_rate' => '13.00',
        ])->assertOk();

        // El intento QR pendiente conserva intacto su saldo QR original (23600) y sus precios originales (33600)
        $qrShow = $this->actingAs($this->cashier)
            ->getJson("/api/qr-attempts/{$pendingMixedQrId}")
            ->assertOk();
        $this->assertSame(23600, $qrShow->json('total_cents'));
        $this->assertSame(33600, $qrShow->json('sale_total_cents'));
        $this->assertArrayNotHasKey('base_usd_cents', $qrShow->json('cart_snapshot.lines.0'));

        // Al confirmarse el pago bancario del QR pendiente, se registra con los importes y TC originales (Mayorista 12.40 -> 11200)
        $mixedSaleId = $this->actingAs($this->cashier)
            ->postJson("/api/qr-attempts/{$pendingMixedQrId}/check")
            ->assertOk()
            ->assertJsonPath('status', 'completed')
            ->json('sale_id');

        $this->assertDatabaseHas('sales', [
            'id' => $mixedSaleId,
            'payment_method' => 'mixed',
            'total_cents' => 33600,
            'cash_amount_cents' => 10000,
            'qr_amount_cents' => 23600,
        ]);
        $this->assertDatabaseHas('sale_lines', [
            'sale_id' => $mixedSaleId,
            'sku' => 'PROD-A',
            'price_tier' => 'wholesale',
            'base_usd_cents' => 900,
            'exchange_rate_scaled' => 124000, // TC original al momento de generar el QR
            'unit_price_cents' => 11200,
            'subtotal_cents' => 33600,
        ]);

        // Y la venta histórica en efectivo #1 permanece 100% inalterada (12300 centavos)
        $this->assertDatabaseHas('sales', ['id' => $historicalSaleId, 'total_cents' => 12300]);
        $this->assertDatabaseHas('sale_lines', ['sale_id' => $historicalSaleId, 'subtotal_cents' => 12300]);

        // 4) Un carrito abierto que intenta cobrar con el precio anterior (12300 en vez del nuevo 12600) recibe 409 PRICE_CHANGED sin filtrar USD/TC
        $staleCash = $this->actingAs($this->cashier)->json('POST', '/api/sales', [
            'session_id' => $this->sessionId,
            'payment_method' => 'cash',
            'received_cents' => 15000,
            'expected_total_cents' => 12300,
            'items' => [['sku' => 'PROD-A', 'presentation' => 'unit', 'quantity' => 1]],
        ], $this->key())->assertStatus(409);

        $this->assertSame('PRICE_CHANGED', $staleCash->json('code'));
        $this->assertSame(12600, $staleCash->json('quote.total_cents'));
        $this->assertArrayNotHasKey('base_usd_cents', $staleCash->json('quote.lines.0'));
        $this->assertArrayNotHasKey('exchange_rate_scaled', $staleCash->json('quote.lines.0'));
    }
}
