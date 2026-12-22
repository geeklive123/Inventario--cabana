<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\LocalPrintPilot;
use App\Services\PrintDeviceSecurity;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class CardPaymentPosTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $this->artisan('migrate')->assertSuccessful();
        $this->withoutMiddleware(\Illuminate\Routing\Middleware\ThrottleRequests::class);
    }

    private function key(?string $custom = null): array
    {
        return ['Idempotency-Key' => $custom ?? (string) Str::uuid()];
    }

    private function createFixture(): array
    {
        $admin = User::factory()->create([
            'name' => 'Admin Cabana',
            'role' => 'admin',
        ]);
        $cashier = User::factory()->create([
            'name' => 'Cajera Lucía',
            'role' => 'cashier',
        ]);

        $branch = DB::table('branches')->insertGetId(['name' => 'Sucursal Central']);
        foreach ([$admin, $cashier] as $u) {
            DB::table('branch_user')->insert(['branch_id' => $branch, 'user_id' => $u->id]);
        }

        $register = DB::table('registers')->insertGetId([
            'branch_id' => $branch,
            'name' => 'Caja 1',
        ]);

        $session = DB::table('register_sessions')->insertGetId([
            'register_id' => $register,
            'user_id' => $cashier->id,
            'opening_cents' => 10000, // Bs. 100.00
            'opened_at' => now(),
        ]);

        $product = DB::table('products')->insertGetId([
            'sku' => 'CARD-001',
            'name' => 'Pista Acrobática',
            'retail_cents' => 6000,    // Bs. 60.00
            'wholesale_cents' => 5000, // Bs. 50.00 (desde 3 u.)
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);

        $productCash = DB::table('products')->insertGetId([
            'sku' => 'CASH-050',
            'name' => 'Muñeca Clásica',
            'retail_cents' => 5000,    // Bs. 50.00
            'wholesale_cents' => 4500,
            'sell_unit' => true,
            'sell_dozen' => false,
            'sell_box' => false,
            'active' => true,
        ]);

        DB::table('stocks')->insert([
            ['branch_id' => $branch, 'product_id' => $product, 'mode' => 'controlled', 'units' => 20],
            ['branch_id' => $branch, 'product_id' => $productCash, 'mode' => 'controlled', 'units' => 20],
        ]);

        return compact('admin', 'cashier', 'branch', 'register', 'session', 'product', 'productCash');
    }

    public function test_card_sale_validates_exact_amount_records_sale_history_audit_ticket_and_cabana_print(): void
    {
        config(['cabana_print.online_enabled' => true]);
        $f = $this->createFixture();

        $pilot = new class extends LocalPrintPilot {
            public array $sent = [];
            public function enabled(): bool
            {
                return true;
            }
            protected function send(string $bytes): void
            {
                $this->sent[] = $bytes;
            }
        };
        app()->instance(LocalPrintPilot::class, $pilot);

        $device = (new PrintDeviceSecurity())->provision($f['admin']->id, $f['register'], 'PC Caja 1');

        $this->actingAs($f['cashier']);

        // 1) Rechaza monto menor al total (Bs. 59.99 < Bs. 60.00)
        $this->json('POST', '/api/sales', [
            'session_id' => $f['session'],
            'payment_method' => 'card',
            'received_cents' => 5999,
            'items' => [['sku' => 'CARD-001', 'presentation' => 'unit', 'quantity' => 1]],
        ], $this->key())
            ->assertStatus(422)
            ->assertJsonValidationErrors(['received_cents']);

        // 2) Rechaza monto mayor al total (Bs. 100.00 > Bs. 60.00: tarjeta no entrega cambio de gaveta)
        $this->json('POST', '/api/sales', [
            'session_id' => $f['session'],
            'payment_method' => 'card',
            'received_cents' => 10000,
            'items' => [['sku' => 'CARD-001', 'presentation' => 'unit', 'quantity' => 1]],
        ], $this->key())
            ->assertStatus(422)
            ->assertJsonValidationErrors(['received_cents']);

        $this->assertDatabaseCount('sales', 0);
        $this->assertDatabaseHas('stocks', ['product_id' => $f['product'], 'units' => 20]);

        // 3) Confirma cobro exacto con tarjeta: 2 x Bs. 60.00 = Bs. 120.00 (12000 centavos)
        $res = $this->json('POST', '/api/sales', [
            'session_id' => $f['session'],
            'payment_method' => 'card',
            'received_cents' => 12000,
            'expected_total_cents' => 12000,
            'items' => [['sku' => 'CARD-001', 'presentation' => 'unit', 'quantity' => 2]],
        ], $this->key());

        $res->assertCreated()
            ->assertJsonPath('payment_method', 'card')
            ->assertJsonPath('total_cents', 12000)
            ->assertJsonPath('card_amount_cents', 12000)
            ->assertJsonPath('received_cents', 12000)
            ->assertJsonPath('change_cents', 0);

        $saleId = $res->json('sale_id');

        $this->assertDatabaseHas('sales', [
            'id' => $saleId,
            'payment_method' => 'card',
            'total_cents' => 12000,
            'received_cents' => 12000,
            'cash_amount_cents' => 0,
            'qr_amount_cents' => 0,
            'card_amount_cents' => 12000,
            'change_cents' => 0,
        ]);

        // Inventario descontado una sola vez con motivo explícito
        $this->assertDatabaseHas('stocks', ['product_id' => $f['product'], 'units' => 18]);
        $this->assertDatabaseHas('inventory_movements', [
            'sale_id' => $saleId,
            'product_id' => $f['product'],
            'delta_units' => -2,
            'reason' => 'Venta con tarjeta',
        ]);

        // Auditoría registrada y visible bajo categoría Caja
        $this->assertDatabaseHas('audit_logs', [
            'action' => 'sale.card_confirmed',
            'subject_type' => 'sale',
            'subject_id' => $saleId,
            'user_id' => $f['cashier']->id,
        ]);

        $this->actingAs($f['admin'])
            ->getJson('/api/admin/audit-logs?category=cash')
            ->assertOk()
            ->assertJsonFragment(['action' => 'sale.card_confirmed']);

        // Ticket local ESC/POS
        $this->assertCount(1, $pilot->sent);
        $this->assertStringContainsString('Metodo: TARJETA', $pilot->sent[0]);
        $this->assertStringContainsString('TARJETA: Bs 120,00', $pilot->sent[0]);

        // Cola Cabana Print Online: 1 solo trabajo y documento compatible con agentes Windows instalados
        $this->assertDatabaseCount('online_print_jobs', 1);
        $jobId = DB::table('online_print_jobs')->where('sale_id', $saleId)->value('id');
        $claim = hash('sha256', 'card-print-claim-1');
        $agentHeaders = ['Authorization' => 'Bearer ' . $device['credential']];

        $this->json('POST', '/api/print-agent/claim', ['claim' => $claim], $agentHeaders)
            ->assertOk()
            ->assertJsonPath('id', $jobId);

        $this->json('POST', "/api/print-agent/jobs/{$jobId}/document", ['claim' => $claim], $agentHeaders)
            ->assertOk()
            ->assertJsonPath('sale.payment_method', 'card')
            ->assertJsonPath('sale.total_cents', 12000)
            ->assertJsonPath('sale.card_amount_cents', 12000)
            ->assertJsonPath('sale.change_cents', 0);
    }

    public function test_card_sale_rejects_sensitive_card_fields_and_never_stores_them(): void
    {
        $f = $this->createFixture();
        $this->actingAs($f['cashier']);

        $forbiddenSamples = [
            'card_number' => '4532015112830366',
            'pan' => '5412751234123456',
            'cvv' => '987',
            'cvc' => '654',
            'pin' => '4321',
            'expiry' => '12/29',
            'card_holder' => 'JUAN PEREZ',
            'last4' => '0366',
            'voucher_number' => 'VCH-998811',
            'authorization_code' => 'AUTH-772211',
        ];

        foreach ($forbiddenSamples as $field => $secretValue) {
            $this->json('POST', '/api/sales', [
                'session_id' => $f['session'],
                'payment_method' => 'card',
                'received_cents' => 6000,
                $field => $secretValue,
                'items' => [['sku' => 'CARD-001', 'presentation' => 'unit', 'quantity' => 1]],
            ], $this->key())
                ->assertStatus(422)
                ->assertJsonValidationErrors([$field]);

            $this->assertStringNotContainsString(
                $secretValue,
                (string) json_encode(DB::table('audit_logs')->get()),
                "No debe almacenarse {$field} en audit_logs."
            );
            $this->assertStringNotContainsString(
                $secretValue,
                (string) json_encode(DB::table('pos_requests')->get()),
                "No debe almacenarse {$field} en pos_requests."
            );
        }

        $this->assertDatabaseCount('sales', 0);
    }

    public function test_card_sale_preserves_idempotency_price_changed_409_discounts_and_wholesale_tiers(): void
    {
        $f = $this->createFixture();
        $this->actingAs($f['cashier']);

        // 1) Precio desactualizado devuelve 409 PRICE_CHANGED sin cobrar
        $this->json('POST', '/api/sales', [
            'session_id' => $f['session'],
            'payment_method' => 'card',
            'received_cents' => 5500,
            'expected_total_cents' => 5500,
            'items' => [['sku' => 'CARD-001', 'presentation' => 'unit', 'quantity' => 1]],
        ], $this->key())
            ->assertStatus(409)
            ->assertJsonPath('code', 'PRICE_CHANGED');

        // 2) Venta con tarjeta + descuento individual 10%: Bs. 60.00 - 10% = Bs. 54.00 (5400) + Idempotencia
        $idemKey = 'card-idem-key-0001';
        $payload = [
            'session_id' => $f['session'],
            'payment_method' => 'card',
            'received_cents' => 5400,
            'expected_total_cents' => 5400,
            'items' => [['sku' => 'CARD-001', 'presentation' => 'unit', 'quantity' => 1, 'apply_discount' => true]],
        ];

        $first = $this->json('POST', '/api/sales', $payload, $this->key($idemKey))
            ->assertCreated()
            ->assertJsonPath('payment_method', 'card')
            ->assertJsonPath('total_cents', 5400)
            ->assertJsonPath('discount_cents', 600)
            ->assertJsonPath('card_amount_cents', 5400);

        $replay = $this->json('POST', '/api/sales', $payload, $this->key($idemKey))
            ->assertCreated()
            ->assertHeader('Idempotent-Replay', 'true')
            ->assertJsonPath('sale_id', $first->json('sale_id'));

        $this->assertSame($first->json('sale_id'), $replay->json('sale_id'));
        $this->assertDatabaseCount('sales', 1);
        $this->assertDatabaseHas('stocks', ['product_id' => $f['product'], 'units' => 19]);

        // Reutilizar misma clave con otro contenido devuelve 409
        $differentPayload = $payload;
        $differentPayload['items'][0]['apply_discount'] = false;
        $differentPayload['received_cents'] = 6000;
        $differentPayload['expected_total_cents'] = 6000;
        $this->json('POST', '/api/sales', $differentPayload, $this->key($idemKey))
            ->assertStatus(409);

        // 3) Venta con tarjeta aplicando mayorista desde 3 unidades: 3 x Bs. 50.00 = Bs. 150.00 (15000)
        $this->json('POST', '/api/sales', [
            'session_id' => $f['session'],
            'payment_method' => 'card',
            'received_cents' => 15000,
            'expected_total_cents' => 15000,
            'items' => [['sku' => 'CARD-001', 'presentation' => 'unit', 'quantity' => 3]],
        ], $this->key())
            ->assertCreated()
            ->assertJsonPath('total_cents', 15000)
            ->assertJsonPath('card_amount_cents', 15000)
            ->assertJsonPath('change_cents', 0);

        $this->assertDatabaseHas('stocks', ['product_id' => $f['product'], 'units' => 16]);
    }

    public function test_card_revenue_is_separated_in_arqueo_closing_and_reports_without_increasing_expected_physical_cash(): void
    {
        $f = $this->createFixture();
        $this->actingAs($f['cashier']);

        // Apertura = Bs. 100.00 (10000)
        // Venta efectivo = Bs. 50.00 (5000, cliente entrega Bs. 100.00 -> cambio Bs. 50.00)
        $this->json('POST', '/api/sales', [
            'session_id' => $f['session'],
            'payment_method' => 'cash',
            'received_cents' => 10000,
            'items' => [['sku' => 'CASH-050', 'presentation' => 'unit', 'quantity' => 1]],
        ], $this->key())->assertCreated();

        // Venta con tarjeta = 2 x Bs. 60.00 = Bs. 120.00 (12000) -> NO entra a gaveta física
        $cardSaleId = $this->json('POST', '/api/sales', [
            'session_id' => $f['session'],
            'payment_method' => 'card',
            'received_cents' => 12000,
            'items' => [['sku' => 'CARD-001', 'presentation' => 'unit', 'quantity' => 2]],
        ], $this->key())->assertCreated()->json('sale_id');

        // Ingreso de efectivo Bs. 20.00 (2000) y egreso de efectivo Bs. 10.00 (1000)
        $this->actingAs($f['admin']);
        DB::table('cash_movements')->insert([
            [
                'register_session_id' => $f['session'],
                'user_id' => $f['admin']->id,
                'type' => 'in',
                'amount_cents' => 2000,
                'reason' => 'Sencillo adicional',
                'created_at' => now(),
            ],
            [
                'register_session_id' => $f['session'],
                'user_id' => $f['admin']->id,
                'type' => 'out',
                'amount_cents' => 1000,
                'reason' => 'Compra bolsas',
                'created_at' => now(),
            ],
        ]);

        // Efectivo físico esperado = 10000 (apertura) + 5000 (venta efectivo) + 2000 (ingreso) - 1000 (egreso) = 16000
        // Tarjeta = 12000 separado y JAMÁS sumado a expected_cash_cents
        $this->actingAs($f['cashier']);

        $this->getJson('/api/register-sessions/current?branch_id=' . $f['branch'])
            ->assertOk()
            ->assertJsonPath('opening_cents', 10000)
            ->assertJsonPath('cash_sales_cents', 5000)
            ->assertJsonPath('card_sales_cents', 12000)
            ->assertJsonPath('qr_sales_cents', 0)
            ->assertJsonPath('expected_cash_cents', 16000);

        $this->getJson('/api/register-sessions/' . $f['session'])
            ->assertOk()
            ->assertJsonPath('cash_sales_cents', 5000)
            ->assertJsonPath('card_sales_cents', 12000)
            ->assertJsonPath('expected_cash_cents', 16000);

        // Detalle de venta y listado de ventas de la sesión
        $this->getJson('/api/sales/' . $cardSaleId)
            ->assertOk()
            ->assertJsonPath('payment_method', 'card')
            ->assertJsonPath('card_amount_cents', 12000)
            ->assertJsonPath('cash_amount_cents', 0)
            ->assertJsonPath('change_cents', 0);

        $this->getJson('/api/register-sessions/' . $f['session'] . '/sales')
            ->assertOk()
            ->assertJsonFragment([
                'id' => $cardSaleId,
                'payment_method' => 'card',
                'total_cents' => 12000,
                'card_amount_cents' => 12000,
            ]);

        // Cierre de caja contando exactamente los Bs. 160.00 físicos (sin sumar los Bs. 120.00 de tarjeta) -> diferencia 0
        $this->json('POST', '/api/register-sessions/' . $f['session'] . '/close', [
            'counted_cents' => 16000,
            'difference_note' => null,
        ], $this->key())
            ->assertOk()
            ->assertJsonPath('expected_cash_cents', 16000)
            ->assertJsonPath('counted_cents', 16000)
            ->assertJsonPath('difference_cents', 0);

        // Reportes administrativos de ventas y de caja
        $this->actingAs($f['admin']);
        $today = now('America/La_Paz')->toDateString();
        $range = "from={$today}&to={$today}";

        $this->getJson('/api/branches/' . $f['branch'] . "/reports/sales?{$range}")
            ->assertOk()
            ->assertJsonPath('summary.sales_count', 2)
            ->assertJsonPath('summary.total_cents', 17000)
            ->assertJsonPath('summary.cash_cents', 5000)
            ->assertJsonPath('summary.card_cents', 12000)
            ->assertJsonPath('summary.qr_cents', 0)
            ->assertJsonPath('details.data.0.card_cents', 12000);

        $this->getJson('/api/branches/' . $f['branch'] . "/reports/cash?{$range}")
            ->assertOk()
            ->assertJsonPath('summary.cash_sale.known_amount_cents', 5000)
            ->assertJsonPath('summary.card_sale.count', 1)
            ->assertJsonPath('summary.card_sale.known_amount_cents', 12000);

        $this->getJson('/api/branches/' . $f['branch'] . "/reports/cash?{$range}&type=card_sale")
            ->assertOk()
            ->assertJsonCount(1, 'events.data')
            ->assertJsonPath('events.data.0.event_type', 'card_sale')
            ->assertJsonPath('events.data.0.amount_cents', 12000)
            ->assertJsonPath('events.data.0.event_id', $cardSaleId);
    }
}
