<?php
namespace Tests\Security;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class MoneyReceiptRobustnessTest extends TestCase {
    use RefreshDatabase;

    private int $branch;
    private User $admin;

    protected function setUp(): void {
        parent::setUp();
        $this->branch=DB::table('branches')->insertGetId(['name'=>'Central']);
        $this->admin=User::factory()->create(['role'=>'admin']);
        DB::table('branch_user')->insert(['branch_id'=>$this->branch,'user_id'=>$this->admin->id]);
    }

    private function product(string $sku): int {
        return DB::table('products')->insertGetId(['sku'=>$sku,'name'=>'Juguete '.$sku,'retail_cents'=>1000,'wholesale_cents'=>800,'sell_unit'=>true]);
    }

    private function url(): string { return "/api/admin/branches/{$this->branch}/receipts"; }

    public function test_receipt_cost_overflow_is_rejected_not_stored_as_float(): void {
        // Ataque: units*unit_cost_cents > PHP_INT_MAX se vuelve float y se guarda un total de costo corrupto.
        $this->product('A-1');
        $this->actingAs($this->admin)->postJson($this->url(),['lines'=>[['sku'=>'A-1','units'=>4000000000,'unit_cost_cents'=>100000000000]]])
            ->assertUnprocessable();
        $this->assertSame(0,DB::table('purchase_receipts')->count());
    }

    public function test_receipt_total_units_beyond_column_range_is_rejected(): void {
        // Ataque: varias líneas válidas suman más que unsignedInteger(total_units) → 500 en MySQL / valor fuera de rango.
        $this->product('A-1'); $this->product('B-2');
        $this->actingAs($this->admin)->postJson($this->url(),['lines'=>[['sku'=>'A-1','units'=>3000000000],['sku'=>'B-2','units'=>3000000000]]])
            ->assertUnprocessable();
        $this->assertSame(0,DB::table('purchase_receipts')->count());
    }

    public function test_receipt_double_submit_with_same_idempotency_key_adds_stock_once(): void {
        // Ataque/fallo: doble clic o reintento de red al registrar una recepción suma el stock dos veces.
        $id=$this->product('A-1');
        DB::table('stocks')->insert(['branch_id'=>$this->branch,'product_id'=>$id,'units'=>0,'mode'=>'controlled']);
        $body=['container'=>'C-1','lines'=>[['sku'=>'A-1','units'=>10]]];
        $headers=['Idempotency-Key'=>'receipt-retry-0001-abcdef'];
        $this->actingAs($this->admin)->postJson($this->url(),$body,$headers)->assertCreated();
        $this->actingAs($this->admin)->postJson($this->url(),$body,$headers);
        $this->assertSame(10,(int)DB::table('stocks')->where('product_id',$id)->value('units'));
        $this->assertSame(1,DB::table('purchase_receipts')->count());
    }
}
