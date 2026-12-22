<?php

namespace Tests\Feature;

use App\Models\User;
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
        'GET api/admin/product-categories',
        'GET api/admin/products',
        'GET api/admin/products/{product}',
        'POST api/admin/products',
        'PUT api/admin/products/{product}',
        'POST api/admin/product-images',
    ];

    private function productPayload(array $changes = []): array
    {
        return $changes + [
            'sku' => '00451', 'name' => 'Camión de madera', 'pricing_mode' => 'usd',
            'cost_usd_cents' => 500, 'retail_usd_cents' => 900, 'wholesale_usd_cents' => 800,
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
                $uri = str_replace('{action}', 'rotate', $route->uri());
                $response = $this->actingAs($warehouse)->json($method, '/'.preg_replace('/\{[^}]+\}/', '1', $uri));
                $this->assertSame(403, $response->status(), "{$name} debe responder 403");
            }
        }

        $this->assertSame([], array_values(array_diff(self::ALLOWED, $seen)), 'La lista permitida nombra rutas inexistentes.');
        $this->assertGreaterThan(50, count($seen));
    }

    public function test_warehouse_cannot_read_branch_stock_through_the_product_list(): void
    {
        $branch = DB::table('branches')->insertGetId(['name' => 'Central']);
        $product = DB::table('products')->insertGetId(['sku' => '00451', 'name' => 'Camión', 'sell_unit' => true, 'active' => true]);
        DB::table('stocks')->insert(['branch_id' => $branch, 'product_id' => $product, 'mode' => 'controlled', 'units' => 77]);

        foreach (['warehouse' => 403, 'inventory' => 200, 'admin' => 200] as $role => $status) {
            $user = User::factory()->create(['role' => $role]);
            DB::table('branch_user')->insert(['branch_id' => $branch, 'user_id' => $user->id]);
            $response = $this->actingAs($user)->getJson("/api/admin/products?branch_id={$branch}")->assertStatus($status);
            if ($status === 200) $response->assertJsonPath('data.0.stock.units', 77);
            $this->getJson('/api/admin/products')->assertOk()->assertJsonMissingPath('data.0.stock');
        }
    }

    public function test_existing_roles_keep_their_access(): void
    {
        $this->actingAs(User::factory()->create(['role' => 'cashier']));
        $this->getJson('/api/branches')->assertOk();
        $this->getJson('/api/admin/products')->assertForbidden();

        $this->actingAs(User::factory()->create(['role' => 'inventory']));
        $this->getJson('/api/admin/product-prices')->assertOk();
        $this->getJson('/api/admin/users')->assertForbidden();

        $this->actingAs(User::factory()->create(['role' => 'admin']));
        $this->getJson('/api/admin/users')->assertOk();
    }
}
