<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\RoleSections;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

class WarehouseRoleTest extends TestCase
{
    use RefreshDatabase;

    /** Todo lo que el rol almacén puede usar. Cualquier otra ruta autenticada debe responder 403. */
    private const ALLOWED = [
        'POST api/logout',
        'GET api/me',
        'PUT api/me/password',
        'GET api/pos-capabilities',
        'GET api/admin/exchange-rates',
        'GET api/admin/product-categories', 'GET api/admin/product-labels/{type}',
        'GET api/admin/products',
        'GET api/admin/products/{product}',
        'POST api/admin/products',
        'PUT api/admin/products/{product}',
        'POST api/admin/product-images',
        'GET api/admin/products/{product}/stocks',
        'GET api/admin/products/{product}/audit-logs',
        'GET api/branches',
        'GET api/branches/{branch}/inventory',
        'GET api/branches/{branch}/stocks/{product}',
        'PUT api/branches/{branch}/stocks/{product}/configure',
        'PUT api/branches/{branch}/stocks/{product}/mode',
        'GET api/branches/{branch}/stocks/{product}/movements',
        'POST api/branches/{branch}/stocks/{product}/movements',
        'GET api/branches/{branch}/stocks/{product}/sales',
        'GET api/branches/{branch}/stocks/{product}/mode-changes',
        'GET api/branches/{branch}/reports/inventory-movements',
        'GET api/admin/branches/{branch}/receipts', 'POST api/admin/branches/{branch}/receipts',
        'GET api/admin/branches/{branch}/receipts/{receipt}',
        'GET api/admin/branches/{branch}/stock-count', 'POST api/admin/branches/{branch}/stock-count',
        'GET api/admin/branches/{branch}/transfers', 'POST api/admin/branches/{branch}/transfers',
        'GET api/admin/branches/{branch}/transfers/{transfer}',
        'POST api/admin/product-labels/{type}', 'PUT api/admin/product-labels/{type}', 'POST api/admin/product-labels/{type}/remove',
    ];

    private function warehouse(?int $branch = null): User
    {
        $user = User::factory()->create(['role' => 'warehouse']);
        if ($branch !== null) DB::table('branch_user')->insert(['branch_id' => $branch, 'user_id' => $user->id]);

        return $user;
    }

    private function productPayload(array $changes = []): array
    {
        return $changes + [
            'sku' => '00451', 'name' => 'Camión de madera',
            'image_urls' => [], 'sell_unit' => true, 'sell_dozen' => false, 'sell_box' => false, 'active' => true,
        ];
    }

    public function test_admin_can_create_warehouse_account_and_switch_a_user_to_and_from_that_role(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $user = $this->actingAs($admin)->postJson('/api/admin/users', [
            'name' => 'Almacén Central', 'email' => 'almacen@example.test',
            'role' => 'warehouse', 'password' => 'ClaveSeguraAlmacen2026!',
        ])->assertCreated()->assertJsonPath('role', 'warehouse')->json();

        foreach (['cashier', 'warehouse'] as $role) {
            $this->putJson('/api/admin/users/'.$user['id'], [
                'name' => $user['name'], 'email' => $user['email'], 'role' => $role, 'active' => true,
            ])->assertOk()->assertJsonPath('role', $role);
            $this->assertDatabaseHas('users', ['id' => $user['id'], 'role' => $role]);
        }
    }

    public function test_warehouse_can_create_and_edit_products_with_photos(): void
    {
        $warehouse = User::factory()->create(['role' => 'warehouse']);
        $this->actingAs($warehouse);

        $this->getJson('/api/me')->assertOk()->assertJsonPath('role', 'warehouse');
        $id = $this->postJson('/api/admin/products', $this->productPayload())->assertCreated()->json('id');
        $this->getJson('/api/admin/products')->assertOk()->assertJsonPath('data.0.id', $id);
        $this->getJson("/api/admin/products/{$id}")->assertOk()->assertJsonPath('sku', '00451');
        $this->getJson('/api/admin/product-categories')->assertOk();
        $this->getJson('/api/admin/exchange-rates')->assertOk();
        $this->putJson("/api/admin/products/{$id}", $this->productPayload(['name' => 'Camión azul']))
            ->assertOk()->assertJsonPath('name', 'Camión azul');

        $this->assertDatabaseHas('products', ['id' => $id, 'name' => 'Camión azul']);
        // La ruta de fotos está abierta: responde validación, no 403.
        $this->postJson('/api/admin/product-images', [])->assertUnprocessable();
        $this->assertDatabaseCount('stocks', 0);
    }

    public function test_every_other_authenticated_route_is_forbidden_for_warehouse_even_with_an_assigned_branch(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $warehouse = User::factory()->create(['role' => 'warehouse']);
        $branch = DB::table('branches')->insertGetId(['name' => 'Central']);
        DB::table('branch_user')->insert(['branch_id' => $branch, 'user_id' => $warehouse->id]);

        $seen = [];
        foreach (Route::getRoutes() as $route) {
            if (!str_starts_with($route->uri(), 'api/') || !in_array('auth', $route->gatherMiddleware(), true)) continue;
            foreach (array_diff($route->methods(), ['HEAD']) as $method) {
                $name = $method.' '.$route->uri();
                $seen[] = $name;
                if (in_array($name, self::ALLOWED, true)) continue;
                $uri = str_replace(['{action}', '{type}'], ['rotate', 'brand'], $route->uri());
                $response = $this->actingAs($warehouse)->json($method, '/'.preg_replace('/\{[^}]+\}/', '1', $uri));
                $this->assertSame(403, $response->status(), "{$name} debe responder 403");
            }
        }

        $this->assertSame([], array_values(array_diff(self::ALLOWED, $seen)), 'La lista permitida nombra rutas inexistentes.');
        $this->assertGreaterThan(50, count($seen));
    }

    public function test_warehouse_reads_branch_stock_in_the_product_list(): void
    {
        $branch = DB::table('branches')->insertGetId(['name' => 'Central']);
        $product = DB::table('products')->insertGetId(['sku' => '00451', 'name' => 'Camión', 'sell_unit' => true, 'active' => true]);
        DB::table('stocks')->insert(['branch_id' => $branch, 'product_id' => $product, 'mode' => 'controlled', 'units' => 77]);

        foreach (['warehouse' => 200, 'cashier' => 403, 'admin' => 200] as $role => $status) {
            $user = User::factory()->create(['role' => $role]);
            DB::table('branch_user')->insert(['branch_id' => $branch, 'user_id' => $user->id]);
            $response = $this->actingAs($user)->getJson("/api/admin/products?branch_id={$branch}")->assertStatus($status);
            if ($status === 200) $response->assertJsonPath('data.0.stock.units', 77);
            if ($status === 200) $this->getJson('/api/admin/products')->assertOk()->assertJsonMissingPath('data.0.stock');
        }
    }

    public function test_warehouse_sees_cost_and_prices_but_sets_them_only_with_the_permission(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $usd = ['pricing_mode' => 'usd', 'cost_usd_cents' => 500, 'retail_usd_cents' => 900, 'wholesale_usd_cents' => 800, 'wholesale_min_units' => 6];
        $linked = $this->actingAs($admin)->postJson('/api/admin/products', $this->productPayload($usd))->assertCreated()->json('id');
        $legacy = $this->postJson('/api/admin/products', $this->productPayload([
            'sku' => '00452', 'cost_cents' => 500, 'retail_cents' => 1000, 'wholesale_cents' => 800,
        ]))->assertCreated()->json('id');
        $audits = DB::table('product_price_audits')->count();

        $this->actingAs($this->warehouse());
        foreach ([$linked => '00451', $legacy => '00452'] as $id => $sku) {
            $before = (array) DB::table('products')->find($id);
            $this->getJson("/api/admin/products/{$id}")->assertOk()
                ->assertJsonPath('cost_cents', $before['cost_cents'])->assertJsonPath('retail_cents', $before['retail_cents']);

            // Editar los datos conserva costo, precios, versión y mínimo mayorista tal como estaban.
            $this->putJson("/api/admin/products/{$id}", $this->productPayload(['sku' => $sku, 'name' => 'Camión azul']))
                ->assertOk()->assertJsonPath('name', 'Camión azul')->assertJsonPath('retail_cents', $before['retail_cents']);
            $after = (array) DB::table('products')->find($id);
            $prices = array_flip(['cost_cents', 'retail_cents', 'wholesale_cents', 'cost_usd_cents', 'retail_usd_cents', 'wholesale_usd_cents',
                'wholesale_min_units', 'pricing_version', 'prices_updated_at', 'prices_updated_by_user_id']);
            $this->assertSame(array_intersect_key($before, $prices), array_intersect_key($after, $prices));
        }

        foreach (['pricing_mode' => 'usd', 'cost_usd_cents' => 1, 'retail_usd_cents' => 1, 'wholesale_usd_cents' => null,
            'cost_cents' => 1, 'retail_cents' => 1, 'wholesale_cents' => null, 'wholesale_min_units' => 1,
            'cost_fixed_cents' => 1, 'retail_fixed_cents' => 1, 'wholesale_fixed_cents' => 1] as $field => $value) {
            $this->putJson("/api/admin/products/{$linked}", $this->productPayload(['name' => 'No guardar', $field => $value]))
                ->assertUnprocessable()->assertJsonValidationErrors($field);
            $this->postJson('/api/admin/products', $this->productPayload(['sku' => 'NUEVO', $field => $value]))
                ->assertUnprocessable()->assertJsonValidationErrors($field);
        }
        $this->assertDatabaseHas('products', ['id' => $linked, 'name' => 'Camión azul']);
        $this->assertDatabaseMissing('products', ['sku' => 'NUEVO']);

        $this->postJson('/api/admin/products', $this->productPayload(['sku' => 'NUEVO']))->assertCreated()
            ->assertJsonPath('cost_cents', null)->assertJsonPath('retail_cents', null)->assertJsonPath('wholesale_cents', null);
        $this->assertSame($audits, DB::table('product_price_audits')->count());

        app(RoleSections::class)->set('warehouse', 'edit-prices', true);
        $this->postJson('/api/admin/products', $this->productPayload($usd + ['sku' => 'CON-PRECIO']))->assertCreated()->assertJsonPath('cost_usd_cents', 500);
        // La edición masiva es otro permiso.
        $this->getJson('/api/admin/product-prices')->assertForbidden();
    }

    public function test_warehouse_manages_stock_only_in_its_branches(): void
    {
        $own = DB::table('branches')->insertGetId(['name' => 'Central']);
        $other = DB::table('branches')->insertGetId(['name' => 'Norte']);
        $product = DB::table('products')->insertGetId(['sku' => '00451', 'name' => 'Camión', 'sell_unit' => true, 'active' => true]);
        $warehouse = $this->warehouse($own);
        $this->actingAs($warehouse);
        $load = fn (int $branch) => $this->putJson("/api/branches/{$branch}/stocks/{$product}/configure",
            ['mode' => 'controlled', 'physical_units' => 24, 'reason' => 'Stock inicial']);
        $move = fn (int $branch, array $body, string $key) => $this->json('POST',
            "/api/branches/{$branch}/stocks/{$product}/movements", $body, ['Idempotency-Key' => $key]);

        $load($other)->assertForbidden();
        $load($own)->assertCreated()->assertJsonPath('units', 24);
        $load($own)->assertUnprocessable();

        $count = ['type' => 'count', 'quantity' => 5, 'reason' => 'Conteo de estante'];
        $move($own, $count, 'almacen-conteo-0001')->assertCreated()->assertJsonPath('units', 5);
        // Reintento tras un corte de red: la misma respuesta, sin mover dos veces.
        $move($own, $count, 'almacen-conteo-0001')->assertCreated()->assertHeader('Idempotent-Replay', 'true');
        $move($own, ['type' => 'entry', 'quantity' => 10, 'reason' => 'Llegó mercadería'], 'almacen-entrada-01')->assertCreated()->assertJsonPath('units', 15);
        $move($other, $count, 'almacen-conteo-0002')->assertForbidden();
        $this->getJson("/api/branches/{$own}/stocks/{$product}/movements")->assertOk()->assertJsonCount(3, 'data')
            ->assertJsonPath('data.0.user_name', $warehouse->name);
        $this->putJson("/api/branches/{$own}/stocks/{$product}/mode", ['mode' => 'unlimited'])->assertNoContent();

        // La cajera sigue solo consultando, y sin nombres de otras personas.
        $cashier = User::factory()->create(['role' => 'cashier']);
        DB::table('branch_user')->insert(['branch_id' => $own, 'user_id' => $cashier->id]);
        $this->actingAs($cashier);
        $move($own, $count, 'cajera-conteo-0001')->assertForbidden();
        $this->getJson("/api/branches/{$own}/stocks/{$product}/movements")->assertOk()->assertJsonMissingPath('data.0.user_name');
    }

    public function test_receipts_change_costs_only_with_the_price_permission(): void
    {
        $branch = DB::table('branches')->insertGetId(['name' => 'Central']);
        DB::table('products')->insert(['sku' => '00451', 'name' => 'Camión', 'cost_cents' => 500, 'sell_unit' => true, 'active' => true]);
        $this->actingAs($this->warehouse($branch));
        $receive = fn (bool $cost, string $key) => $this->json('POST', "/api/admin/branches/{$branch}/receipts",
            ['update_cost' => $cost, 'lines' => [['sku' => '00451', 'units' => 3, 'unit_cost_cents' => 700]]], ['Idempotency-Key' => $key]);
        $receive(true, 'recepcion-costo-0001')->assertForbidden();
        $receive(false, 'recepcion-sin-costo1')->assertCreated();
        $this->assertDatabaseHas('products', ['sku' => '00451', 'cost_cents' => 500]);
        $this->assertDatabaseHas('stocks', ['branch_id' => $branch, 'units' => 3]);
    }

    public function test_inventory_accounts_move_to_warehouse_keeping_their_access(): void
    {
        $user = User::factory()->create(['role' => 'inventory']);
        $custom = DB::table('custom_roles')->insertGetId(['name' => 'Jefa de depósito', 'base' => 'inventory']);
        $other = User::factory()->create(['role' => 'inventory']);
        DB::table('users')->where('id', $other->id)->update(['custom_role_id' => $custom]);
        DB::table('role_sections')->insert(['role' => 'inventory', 'section' => 'audit-log', 'enabled' => true]);

        $migration = require database_path('migrations/2026_12_22_000040_merge_inventory_role_into_warehouse.php');
        $migration->up();
        $migration->up();

        $this->assertDatabaseMissing('users', ['role' => 'inventory']);
        $this->assertDatabaseMissing('role_sections', ['role' => 'inventory']);
        $this->assertDatabaseCount('custom_roles', 2);
        $me = $this->actingAs($user->fresh())->getJson('/api/me')->assertOk()
            ->assertJsonPath('role', 'warehouse')->assertJsonPath('role_name', 'Encargada de inventario');
        $this->assertEqualsCanonicalizing(['catalog', 'edit-prices', 'bulk-prices', 'product-labels', 'audit-log'], $me->json('sections'));
        $this->getJson('/api/admin/product-prices')->assertOk();
        $this->assertContains('edit-prices', $this->actingAs($other->fresh())->getJson('/api/me')->assertJsonPath('role_name', 'Jefa de depósito')->json('sections'));
        // Almacén, en cambio, sigue sin precios.
        $this->assertFalse(app(RoleSections::class)->allows('warehouse', 'edit-prices'));
    }

    public function test_warehouse_reads_a_product_history_but_not_the_general_log(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'name' => 'Ana Admin']);
        $id = $this->actingAs($admin)->postJson('/api/admin/products', $this->productPayload())->assertCreated()->json('id');
        $this->getJson("/api/admin/products/{$id}/audit-logs")->assertOk()->assertJsonPath('data.0.ip', '127.0.0.1');

        $this->actingAs($this->warehouse());
        $this->getJson("/api/admin/products/{$id}/audit-logs")->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.action', 'product.created')->assertJsonPath('data.0.user_name', 'Ana Admin')
            ->assertJsonPath('data.0.ip', null);
        $this->getJson('/api/admin/audit-logs')->assertForbidden();
    }

    public function test_existing_roles_keep_their_access(): void
    {
        $this->actingAs(User::factory()->create(['role' => 'cashier']));
        $this->getJson('/api/branches')->assertOk();
        $this->getJson('/api/admin/products')->assertForbidden();

        $this->actingAs(User::factory()->create(['role' => 'warehouse']));
        $this->getJson('/api/admin/product-prices')->assertForbidden();
        $this->getJson('/api/admin/users')->assertForbidden();

        $this->actingAs(User::factory()->create(['role' => 'admin']));
        $this->getJson('/api/admin/users')->assertOk();
    }
}
