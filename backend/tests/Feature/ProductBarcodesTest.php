<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ProductBarcodesTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;
    private int $branch;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = User::factory()->create(['role' => 'admin']);
        $this->branch = (int) DB::table('branches')->insertGetId(['name' => 'Central']);
        DB::table('branch_user')->insert(['branch_id' => $this->branch, 'user_id' => $this->admin->id]);
        $this->actingAs($this->admin);
    }

    private function body(array $over = []): array
    {
        return $over + ['sku' => 'CUAD-1', 'name' => 'Cuaderno', 'cost_cents' => 500, 'retail_cents' => 1000, 'wholesale_cents' => 900,
            'sell_unit' => true, 'sell_dozen' => false, 'sell_box' => false, 'active' => true];
    }

    public function test_any_code_finds_the_same_product_and_sales_use_one_stock(): void
    {
        $id = $this->postJson('/api/admin/products', $this->body(['barcodes' => [' 0071 ', '0072', '0072']]))
            ->assertCreated()->assertJsonPath('barcodes', ['0071', '0072'])->json('id');
        DB::table('stocks')->insert(['branch_id' => $this->branch, 'product_id' => $id, 'mode' => 'controlled', 'units' => 10]);

        foreach (['CUAD-1', '0071', '0072'] as $code) {
            $this->getJson("/api/products?branch_id={$this->branch}&sku={$code}")->assertOk()
                ->assertJsonPath('id', $id)->assertJsonPath('sku', 'CUAD-1')->assertJsonPath('stock_units', 10);
        }
        $this->getJson("/api/products?branch_id={$this->branch}&sku=71")->assertNotFound();

        foreach (["/api/catalog/products?branch_id={$this->branch}&q=0072", '/api/admin/products?q=0072', "/api/branches/{$this->branch}/inventory?q=0072"] as $url) {
            $this->getJson($url)->assertOk()->assertJsonPath('total', 1)->assertJsonPath('data.0.sku', 'CUAD-1');
        }
        $this->getJson('/api/admin/product-prices?sku=0072')->assertOk()->assertJsonPath('products.total', 1);
    }

    public function test_a_code_belongs_to_a_single_product(): void
    {
        $this->postJson('/api/admin/products', $this->body(['barcodes' => ['ABC']]))->assertCreated();
        $other = $this->body(['sku' => 'OTRO', 'name' => 'Otro']);
        $this->postJson('/api/admin/products', ['barcodes' => ['abc']] + $other)->assertJsonValidationErrors('barcodes');
        $this->postJson('/api/admin/products', ['barcodes' => ['cuad-1']] + $other)->assertJsonValidationErrors('barcodes');
        $this->postJson('/api/admin/products', ['barcodes' => ['OTRO']] + $other)->assertJsonValidationErrors('barcodes');
        $this->postJson('/api/admin/products', ['sku' => 'abc'] + $other)->assertJsonValidationErrors('sku');
        $this->assertSame(1, DB::table('products')->count());
    }

    public function test_editing_keeps_replaces_and_logs_the_codes(): void
    {
        $id = $this->postJson('/api/admin/products', $this->body(['barcodes' => ['A1', 'A2']]))->json('id');
        $url = "/api/admin/products/{$id}";
        // Quien no envía la lista no la borra.
        $this->putJson($url, $this->body(['name' => 'Cuaderno rayado']))->assertOk()->assertJsonPath('barcodes', ['A1', 'A2']);
        $this->putJson($url, $this->body(['barcodes' => ['A2', 'a3']]))->assertOk()->assertJsonPath('barcodes', ['A2', 'a3']);
        $this->putJson($url, $this->body(['barcodes' => ['A2', 'A3']]))->assertOk()->assertJsonPath('barcodes', ['A2', 'A3']);
        $log = DB::table('audit_logs')->where('action', 'product.updated')->orderByDesc('id')->first();
        $this->assertStringContainsString('barcodes', json_encode($log));
        // Un código pasa a ser el SKU y el SKU anterior queda como código.
        $this->putJson($url, $this->body(['sku' => 'A2', 'barcodes' => ['A3', 'CUAD-1']]))->assertOk()->assertJsonPath('barcodes', ['A3', 'CUAD-1']);
        $this->putJson($url, $this->body(['sku' => 'A3']))->assertOk()->assertJsonPath('barcodes', ['CUAD-1']);
        $this->putJson($url, $this->body(['sku' => 'A3', 'barcodes' => []]))->assertOk()->assertJsonPath('barcodes', []);
    }
}
