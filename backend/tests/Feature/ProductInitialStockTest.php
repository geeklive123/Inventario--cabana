<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ProductInitialStockTest extends TestCase
{
    use RefreshDatabase;

    private int $branch;

    protected function setUp(): void
    {
        parent::setUp();
        $admin = User::factory()->create(['role' => 'admin']);
        $this->branch = (int) DB::table('branches')->insertGetId(['name' => 'Central']);
        DB::table('branch_user')->insert(['branch_id' => $this->branch, 'user_id' => $admin->id]);
        $this->actingAs($admin);
    }

    private function body(mixed $stock): array
    {
        return ['sku' => 'NUEVO-1', 'name' => 'Producto nuevo', 'cost_cents' => 500, 'retail_cents' => 1000, 'wholesale_cents' => 900,
            'sell_unit' => true, 'sell_dozen' => false, 'sell_box' => false, 'active' => true, 'initial_stock' => $stock];
    }

    public function test_creates_the_product_with_its_stock_and_movement(): void
    {
        $id = $this->postJson('/api/admin/products', $this->body(['branch_id' => $this->branch, 'units' => 24]))->assertCreated()->json('id');
        $this->assertDatabaseHas('stocks', ['product_id' => $id, 'branch_id' => $this->branch, 'mode' => 'controlled', 'units' => 24]);
        $this->assertDatabaseHas('inventory_movements', ['product_id' => $id, 'type' => 'initial', 'units_after' => 24, 'reason' => 'Stock inicial']);
    }

    public function test_without_stock_it_stays_unconfigured(): void
    {
        $this->postJson('/api/admin/products', $this->body(null))->assertCreated();
        $this->assertDatabaseCount('stocks', 0);
    }

    public function test_invalid_or_foreign_stock_creates_nothing(): void
    {
        $other = (int) DB::table('branches')->insertGetId(['name' => 'Ajena']);
        $this->postJson('/api/admin/products', $this->body(['branch_id' => $other, 'units' => 5]))->assertForbidden();
        foreach ([-1, '5', 1.5, 999999999] as $units) {
            $this->postJson('/api/admin/products', $this->body(['branch_id' => $this->branch, 'units' => $units]))->assertJsonValidationErrors('initial_stock.units');
        }
        $this->postJson('/api/admin/products', $this->body(['branch_id' => $this->branch]))->assertJsonValidationErrors('initial_stock.units');
        $this->assertDatabaseCount('products', 0);
        $this->assertDatabaseCount('stocks', 0);
    }
}
