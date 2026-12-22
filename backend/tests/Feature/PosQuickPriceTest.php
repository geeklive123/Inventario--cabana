<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\ExchangeRateService;
use App\Services\PosQuickPriceGate;
use App\Services\RoleSections;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class PosQuickPriceTest extends TestCase
{
    use RefreshDatabase;

    private function setupBranchAndRegister(User ...$users): array
    {
        $branchId = DB::table('branches')->insertGetId(['name' => 'Central']);
        foreach ($users as $user) {
            DB::table('branch_user')->insertOrIgnore([
                'branch_id' => $branchId,
                'user_id' => $user->id,
            ]);
        }
        $registerId = DB::table('registers')->insertGetId([
            'branch_id' => $branchId,
            'name' => 'Caja 1',
        ]);

        return [$branchId, $registerId];
    }

    private function createUnpricedProduct(int $branchId, array $overrides = []): int
    {
        $productId = DB::table('products')->insertGetId($overrides + [
            'sku' => '00927',
            'factory_code' => 'FAB-927',
            'name' => 'Juguete Importado Sin Precio',
            'category' => 'Didácticos',
            'brand' => 'Genérico',
            'image_urls' => json_encode(['https://cdn.cabana.example/00927.jpg']),
            'cost_usd_cents' => null,
            'retail_usd_cents' => null,
            'wholesale_usd_cents' => null,
            'cost_cents' => null,
            'retail_cents' => null,
            'wholesale_cents' => null,
            'wholesale_min_units' => 3,
            'pricing_version' => 1,
            'sell_unit' => true,
            'sell_dozen' => true,
            'sell_box' => true,
            'units_per_box' => 24,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stocks')->insert([
            'branch_id' => $branchId,
            'product_id' => $productId,
            'mode' => 'unlimited',
            'units' => 0,
        ]);

        return $productId;
    }

    public function test_independent_global_switch_and_role_permission_are_both_off_by_default_and_enforced_immediately(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'name' => 'Admin Central']);
        $cashier = User::factory()->create(['role' => 'cashier']);
        $warehouse = User::factory()->create(['role' => 'warehouse']);
        [$branchId] = $this->setupBranchAndRegister($admin, $cashier, $warehouse);
        $productId = $this->createUnpricedProduct($branchId);
        (new ExchangeRateService())->ensureInitialized();

        // 1) Por defecto: interruptor global DESACTIVADO y permiso por rol de cajera DESACTIVADO.
        $this->actingAs($admin)
            ->getJson('/api/admin/pos-quick-price-setting')
            ->assertOk()
            ->assertJsonPath('enabled', false);

        $this->actingAs($cashier);
        $this->assertFalse($this->getJson('/api/pos-capabilities')->json('pos_quick_price_enabled'));
        $this->assertNotContains('pos-quick-price', $this->getJson('/api/me')->json('sections'));
        $this->getJson('/api/admin/pos-quick-price-setting')->assertForbidden();
        $this->putJson('/api/admin/pos-quick-price-setting', ['enabled' => true])->assertForbidden();
        $this->getJson('/api/pos/quick-price-preview?unit_usd_cents=900')->assertForbidden();
        $this->postJson("/api/pos/products/{$productId}/quick-price", [
            'branch_id' => $branchId,
            'unit_usd_cents' => 900,
        ])->assertForbidden();

        // Almacén nunca puede consultar ni cambiar el interruptor global ni usar rutas POS.
        $this->actingAs($warehouse);
        $this->getJson('/api/admin/pos-quick-price-setting')->assertForbidden();
        $this->putJson('/api/admin/pos-quick-price-setting', ['enabled' => true])->assertForbidden();
        $this->getJson('/api/pos/quick-price-preview?unit_usd_cents=900')->assertForbidden();
        $this->postJson("/api/pos/products/{$productId}/quick-price", [
            'branch_id' => $branchId,
            'unit_usd_cents' => 900,
        ])->assertForbidden();

        // 2) Permiso por rol ACTIVO + Interruptor global DESACTIVADO -> sigue bloqueado en backend (403).
        $this->actingAs($admin)
            ->putJson('/api/admin/role-sections', [
                'role' => 'cashier',
                'section' => 'pos-quick-price',
                'enabled' => true,
            ])
            ->assertOk();

        $this->actingAs($cashier);
        $this->assertContains('pos-quick-price', $this->getJson('/api/me')->json('sections'));
        $this->getJson('/api/pos/quick-price-preview?unit_usd_cents=900')->assertForbidden();
        $this->postJson("/api/pos/products/{$productId}/quick-price", [
            'branch_id' => $branchId,
            'unit_usd_cents' => 900,
        ])->assertForbidden();

        // 3) Interruptor global ACTIVO + Permiso por rol DESACTIVADO -> también bloqueado (403).
        $this->actingAs($admin)
            ->putJson('/api/admin/role-sections', [
                'role' => 'cashier',
                'section' => 'pos-quick-price',
                'enabled' => false,
            ])
            ->assertOk();
        $this->actingAs($admin)
            ->putJson('/api/admin/pos-quick-price-setting', ['enabled' => true])
            ->assertOk()
            ->assertJsonPath('enabled', true)
            ->assertJsonPath('updated_by_user_name', 'Admin Central');

        $this->actingAs($cashier);
        $this->assertTrue($this->getJson('/api/pos-capabilities')->json('pos_quick_price_enabled'));
        $this->getJson('/api/pos/quick-price-preview?unit_usd_cents=900')->assertForbidden();
        $this->postJson("/api/pos/products/{$productId}/quick-price", [
            'branch_id' => $branchId,
            'unit_usd_cents' => 900,
        ])->assertForbidden();

        // 4) Interruptor global ACTIVO + Permiso por rol ACTIVO -> permitido sin exponer costos de compra.
        $this->actingAs($admin)
            ->putJson('/api/admin/role-sections', [
                'role' => 'cashier',
                'section' => 'pos-quick-price',
                'enabled' => true,
            ])
            ->assertOk();

        $this->actingAs($cashier);
        $this->getJson('/api/pos/quick-price-preview?unit_usd_cents=900')
            ->assertOk()
            ->assertJsonPath('retail_cents', 12300)
            ->assertJsonPath('wholesale_cents', 11200)
            ->assertJsonMissingPath('cost_cents')
            ->assertJsonMissingPath('purchase_rate_decimal');

        // 5) Al apagar el interruptor global, la desactivación se valida INMEDIATAMENTE en backend aunque el rol siga con permiso.
        $this->actingAs($admin)
            ->putJson('/api/admin/pos-quick-price-setting', ['enabled' => false])
            ->assertOk()
            ->assertJsonPath('enabled', false);

        $this->assertDatabaseHas('audit_logs', ['action' => 'pos.quick_price_enabled']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'pos.quick_price_disabled']);

        $this->actingAs($cashier);
        $this->assertFalse($this->getJson('/api/pos-capabilities')->json('pos_quick_price_enabled'));
        $this->postJson("/api/pos/products/{$productId}/quick-price", [
            'branch_id' => $branchId,
            'unit_usd_cents' => 900,
        ])->assertForbidden();
    }

    public function test_cashier_assigns_usd_price_reusing_product_rules_hiding_cost_recording_register_audit_and_completing_sale(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $cashier = User::factory()->create(['role' => 'cashier', 'name' => 'María Cajera']);
        [$branchId, $registerId] = $this->setupBranchAndRegister($admin, $cashier);
        $productId = $this->createUnpricedProduct($branchId);

        $fx = new ExchangeRateService();
        $fx->ensureInitialized();
        app(PosQuickPriceGate::class)->setEnabled(true, $admin->id);
        app(RoleSections::class)->set('cashier', 'pos-quick-price', true);

        $this->actingAs($cashier);
        $sessionId = $this->withHeader('Idempotency-Key', 'open-quick-price-01')
            ->postJson('/api/register-sessions', [
                'register_id' => $registerId,
                'opening_cents' => 10000,
            ])
            ->assertCreated()
            ->json('session_id');

        // Verificar que GET /api/products expone price_status = unpriced sin revelar cost_cents.
        $this->getJson("/api/products?branch_id={$branchId}&sku=00927")
            ->assertOk()
            ->assertJsonPath('price_status', 'unpriced')
            ->assertJsonMissingPath('cost_cents');

        // Asignar USD 9.00 (900 centavos): Compra 12.20 -> Bs 109.80, Mayorista 12.40 -> Bs 112.00, Público 13.60 -> Bs 123.00.
        $this->postJson("/api/pos/products/{$productId}/quick-price", [
            'branch_id' => $branchId,
            'session_id' => $sessionId,
            'unit_usd_cents' => 900,
        ])
            ->assertOk()
            ->assertJsonPath('product.id', $productId)
            ->assertJsonPath('product.sku', '00927')
            ->assertJsonPath('product.retail_cents', 12300)
            ->assertJsonPath('product.wholesale_cents', 11200)
            ->assertJsonPath('product.price_status', 'configured')
            ->assertJsonMissingPath('product.cost_cents');

        // En base de datos quedan persistidas las 3 bases USD y los 3 importes calculados en Bs (incluyendo Compra Bs 109.80).
        $saved = DB::table('products')->where('id', $productId)->first();
        $this->assertSame(900, (int) $saved->cost_usd_cents);
        $this->assertSame(900, (int) $saved->retail_usd_cents);
        $this->assertSame(900, (int) $saved->wholesale_usd_cents);
        $this->assertSame(10980, (int) $saved->cost_cents);
        $this->assertSame(11200, (int) $saved->wholesale_cents);
        $this->assertSame(12300, (int) $saved->retail_cents);
        $this->assertSame(2, (int) $saved->pricing_version);
        $this->assertSame($cashier->id, (int) $saved->prices_updated_by_user_id);

        // Auditoría en product_price_audits con usuario, producto, USD, precios calculados y caja/turno.
        $priceAudit = DB::table('product_price_audits')->where('product_id', $productId)->first();
        $this->assertNotNull($priceAudit);
        $this->assertSame($cashier->id, (int) $priceAudit->user_id);
        $this->assertSame('pos_quick', $priceAudit->source);
        $newValues = json_decode((string) $priceAudit->new_values, true);
        $this->assertSame(900, $newValues['retail_usd_cents']);
        $this->assertSame(10980, $newValues['cost_cents']);
        $this->assertSame(11200, $newValues['wholesale_cents']);
        $this->assertSame(12300, $newValues['retail_cents']);
        $snapshot = json_decode((string) $priceAudit->exchange_rates_snapshot, true);
        $this->assertSame($registerId, $snapshot['register_id']);
        $this->assertSame('Caja 1', $snapshot['register_name']);
        $this->assertSame($sessionId, $snapshot['session_id']);

        // Auditoría en audit_logs con acción, usuario, producto, caja, sucursal y fecha.
        $auditLog = DB::table('audit_logs')
            ->where('action', 'product.pos_price_assigned')
            ->where('subject_id', $productId)
            ->first();
        $this->assertNotNull($auditLog);
        $this->assertSame($cashier->id, (int) $auditLog->user_id);
        $this->assertSame($branchId, (int) $auditLog->branch_id);
        $meta = json_decode((string) $auditLog->meta, true);
        $this->assertSame(900, $meta['unit_usd_cents']);
        $this->assertSame($registerId, $meta['register_id']);
        $this->assertSame('Caja 1', $meta['register']);
        $this->assertSame($sessionId, $meta['session_id']);

        // Si a una cajera se le habilitara Bitácora, tampoco se expone cost_cents ni cost_usd_cents en audit_logs.
        app(RoleSections::class)->set('cashier', 'audit-log', true);
        $cashierAuditRows = $this->getJson('/api/admin/audit-logs?category=products')->assertOk()->json('data');
        $productRow = collect($cashierAuditRows)->firstWhere('action', 'product.pos_price_assigned');
        $firstChangesFields = array_column($productRow['changes'] ?? [], 'field');
        $this->assertNotContains('cost_cents', $firstChangesFields);
        $this->assertNotContains('cost_usd_cents', $firstChangesFields);

        // Continuidad de venta inmediata en POS (1 unidad con descuento 10% -> Bs 123.00 - 12.30 = Bs 110.70; y 3 unidades a mayorista Bs 112.00 -> Bs 336.00).
        $this->postJson('/api/quotes', [
            'branch_id' => $branchId,
            'items' => [
                ['sku' => '00927', 'presentation' => 'unit', 'quantity' => 1, 'apply_discount' => true],
            ],
        ])
            ->assertOk()
            ->assertJsonPath('total_cents', 11070);

        $saleId = $this->withHeader('Idempotency-Key', 'sale-after-quick-price-01')
            ->postJson('/api/sales', [
                'session_id' => $sessionId,
                'payment_method' => 'cash',
                'received_cents' => 35000,
                'items' => [
                    ['sku' => '00927', 'presentation' => 'unit', 'quantity' => 3],
                ],
            ])
            ->assertCreated()
            ->assertJsonPath('total_cents', 33600)
            ->assertJsonPath('change_cents', 1400)
            ->json('sale_id');

        // Un cambio posterior de tipos de cambio actualiza el producto pero deja intacta la venta histórica.
        $fx->applyChanges($admin->id, ['retail' => 140000, 'wholesale' => 130000]);
        $this->assertSame(12600, (int) DB::table('products')->where('id', $productId)->value('retail_cents'));
        $this->assertSame(33600, (int) DB::table('sales')->where('id', $saleId)->value('total_cents'));
    }

    public function test_respects_minimum_wholesale_margin_floor_and_rejects_forbidden_override_fields(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $cashier = User::factory()->create(['role' => 'cashier']);
        [$branchId] = $this->setupBranchAndRegister($admin, $cashier);
        $productId = $this->createUnpricedProduct($branchId, ['sku' => 'MARGEN-01']);

        $fx = new ExchangeRateService();
        $fx->ensureInitialized();
        $fx->applyChanges($admin->id, ['purchase' => 123500, 'wholesale' => 124000, 'retail' => 136000], null, null, 200);
        app(PosQuickPriceGate::class)->setEnabled(true, $admin->id);
        app(RoleSections::class)->set('cashier', 'pos-quick-price', true);

        $this->actingAs($cashier);

        foreach ([
            'cost_cents' => 5000,
            'retail_cents' => 9000,
            'wholesale_cents' => 8000,
            'cost_fixed_cents' => 5000,
            'retail_fixed_cents' => 9000,
            'wholesale_fixed_cents' => 8000,
            'cost_usd_cents' => 500,
            'retail_usd_cents' => 900,
            'wholesale_usd_cents' => 800,
            'purchase_rate' => '10.00',
            'min_wholesale_margin_cents' => 0,
            'wholesale_min_units' => 2,
        ] as $forbiddenField => $value) {
            $this->postJson("/api/pos/products/{$productId}/quick-price", [
                'branch_id' => $branchId,
                'unit_usd_cents' => 1000,
                $forbiddenField => $value,
            ])
                ->assertUnprocessable()
                ->assertJsonValidationErrors($forbiddenField);
        }

        $this->assertNull(DB::table('products')->where('id', $productId)->value('retail_cents'));

        $this->postJson("/api/pos/products/{$productId}/quick-price", [
            'branch_id' => $branchId,
            'unit_usd_cents' => 1000,
        ])
            ->assertOk()
            ->assertJsonPath('product.wholesale_cents', 12600)
            ->assertJsonPath('product.retail_cents', 13600);
    }

    public function test_prevents_concurrent_overwrites_between_two_cashiers_and_protects_partial_configurations(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $cashier1 = User::factory()->create(['role' => 'cashier', 'name' => 'Cajera Uno']);
        $cashier2 = User::factory()->create(['role' => 'cashier', 'name' => 'Cajera Dos']);
        [$branchId] = $this->setupBranchAndRegister($admin, $cashier1, $cashier2);

        $sharedProductId = $this->createUnpricedProduct($branchId, ['sku' => 'CONC-01']);
        $partialProductId = $this->createUnpricedProduct($branchId, [
            'sku' => 'PARCIAL-01',
            'cost_cents' => 5000,
        ]);
        $alreadyPricedId = $this->createUnpricedProduct($branchId, [
            'sku' => 'PRECIO-01',
            'cost_usd_cents' => 800,
            'retail_usd_cents' => 800,
            'wholesale_usd_cents' => 800,
            'cost_cents' => 9760,
            'wholesale_cents' => 10000,
            'retail_cents' => 10900,
        ]);

        (new ExchangeRateService())->ensureInitialized();
        app(PosQuickPriceGate::class)->setEnabled(true, $admin->id);
        app(RoleSections::class)->set('cashier', 'pos-quick-price', true);

        // Cajera 1 guarda USD 9.00 primero.
        $this->actingAs($cashier1)
            ->postJson("/api/pos/products/{$sharedProductId}/quick-price", [
                'branch_id' => $branchId,
                'unit_usd_cents' => 900,
            ])
            ->assertOk()
            ->assertJsonPath('product.retail_cents', 12300);

        // Cajera 2 intenta guardar USD 15.00 simultáneamente -> 409 ALREADY_PRICED, sin sobrescribir.
        $this->actingAs($cashier2)
            ->postJson("/api/pos/products/{$sharedProductId}/quick-price", [
                'branch_id' => $branchId,
                'unit_usd_cents' => 1500,
            ])
            ->assertStatus(409)
            ->assertJsonPath('code', 'ALREADY_PRICED')
            ->assertJsonPath('product.retail_cents', 12300)
            ->assertJsonPath('product.wholesale_cents', 11200)
            ->assertJsonMissingPath('product.cost_cents');

        $this->assertSame(900, (int) DB::table('products')->where('id', $sharedProductId)->value('retail_usd_cents'));
        $this->assertSame(12300, (int) DB::table('products')->where('id', $sharedProductId)->value('retail_cents'));
        $this->assertSame(1, DB::table('product_price_audits')->where('product_id', $sharedProductId)->count());

        // Producto ya existente con precios completos tampoco puede modificarse desde POS.
        $this->actingAs($cashier1)
            ->postJson("/api/pos/products/{$alreadyPricedId}/quick-price", [
                'branch_id' => $branchId,
                'unit_usd_cents' => 1100,
            ])
            ->assertStatus(409)
            ->assertJsonPath('code', 'ALREADY_PRICED');
        $this->assertSame(10900, (int) DB::table('products')->where('id', $alreadyPricedId)->value('retail_cents'));

        // Configuración parcial (solo costo configurado): bloquea con 409 PARTIAL_PRICE_LOCKED sin sobrescribir.
        $this->actingAs($cashier1)
            ->postJson("/api/pos/products/{$partialProductId}/quick-price", [
                'branch_id' => $branchId,
                'unit_usd_cents' => 900,
            ])
            ->assertStatus(409)
            ->assertJsonPath('code', 'PARTIAL_PRICE_LOCKED');

        $partialRow = DB::table('products')->where('id', $partialProductId)->first();
        $this->assertSame(5000, (int) $partialRow->cost_cents);
        $this->assertNull($partialRow->retail_cents);
        $this->assertNull($partialRow->cost_usd_cents);
    }
}
