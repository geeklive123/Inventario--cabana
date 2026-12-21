<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class PurchaseReceiptTest extends TestCase {
    use RefreshDatabase;

    private int $branch;
    private User $admin;

    protected function setUp(): void {
        parent::setUp();
        $this->branch=DB::table('branches')->insertGetId(['name'=>'Central']);
        $this->admin=User::factory()->create(['role'=>'admin']);
        DB::table('branch_user')->insert(['branch_id'=>$this->branch,'user_id'=>$this->admin->id]);
    }

    private function product(string $sku, ?int $units=null, string $mode='controlled'): int {
        $id=DB::table('products')->insertGetId(['sku'=>$sku,'name'=>'Juguete '.$sku,'retail_cents'=>1000,'wholesale_cents'=>800,'sell_unit'=>true]);
        if ($units !== null) DB::table('stocks')->insert(['branch_id'=>$this->branch,'product_id'=>$id,'units'=>$units,'mode'=>$mode]);
        return $id;
    }

    public function test_receipt_adds_stock_records_movements_and_lists(): void {
        $a=$this->product('A-1',10); $b=$this->product('B-2'); $c=$this->product('C-3',0,'unlimited');
        $res=$this->actingAs($this->admin)->postJson("/api/admin/branches/{$this->branch}/receipts",[
            'supplier'=>' Importadora ','container'=>'2026-12','document'=>'PO-1247','update_cost'=>true,
            'lines'=>[
                ['sku'=>'A-1','units'=>40,'unit_cost_cents'=>500],
                ['sku'=>'B-2','units'=>12,'unit_cost_cents'=>300],
                ['sku'=>'A-1','units'=>10,'unit_cost_cents'=>500],
                ['sku'=>'C-3','units'=>5,'unit_cost_cents'=>null],
            ],
        ])->assertCreated();
        $res->assertJsonPath('supplier','Importadora')->assertJsonPath('total_units',67)->assertJsonPath('total_cost_cents',null)->assertJsonCount(3,'lines');

        $this->assertSame(60,(int)DB::table('stocks')->where('product_id',$a)->value('units'));
        $this->assertSame(12,(int)DB::table('stocks')->where('product_id',$b)->value('units'));
        $this->assertSame('unlimited',DB::table('stocks')->where('product_id',$c)->value('mode'));
        $this->assertSame(500,(int)DB::table('products')->where('id',$a)->value('cost_cents'));
        $this->assertSame(['entry','initial','entry'],DB::table('inventory_movements')->orderBy('product_id')->pluck('type')->all());
        $this->assertStringContainsString('2026-12',DB::table('inventory_movements')->where('product_id',$a)->value('reason'));

        $this->actingAs($this->admin)->getJson("/api/admin/branches/{$this->branch}/receipts?q=B-2")
            ->assertOk()->assertJsonPath('total',1)->assertJsonPath('data.0.line_count',3)->assertJsonPath('totals.units',67);
    }

    public function test_numeric_skus_keep_leading_zeros(): void {
        $a=$this->product('7700000000017',0); $b=$this->product('000457',5);
        $this->actingAs($this->admin)->postJson("/api/admin/branches/{$this->branch}/receipts",[
            'lines'=>[['sku'=>'7700000000017','units'=>3],['sku'=>'000457','units'=>2],['sku'=>'000457','units'=>1]],
        ])->assertCreated()->assertJsonPath('total_units',6);
        $this->assertSame(3,(int)DB::table('stocks')->where('product_id',$a)->value('units'));
        $this->assertSame(8,(int)DB::table('stocks')->where('product_id',$b)->value('units'));
        $this->actingAs($this->admin)->postJson("/api/admin/branches/{$this->branch}/receipts",['lines'=>[['sku'=>'457','units'=>1]]])
            ->assertUnprocessable()->assertJsonValidationErrors('lines.0.sku');
    }

    public function test_unknown_sku_rolls_back_everything(): void {
        $a=$this->product('A-1',10);
        $this->actingAs($this->admin)->postJson("/api/admin/branches/{$this->branch}/receipts",[
            'lines'=>[['sku'=>'A-1','units'=>5],['sku'=>'NO-EXISTE','units'=>1]],
        ])->assertUnprocessable()->assertJsonValidationErrors('lines.1.sku');
        $this->assertSame(10,(int)DB::table('stocks')->where('product_id',$a)->value('units'));
        $this->assertSame(0,DB::table('purchase_receipts')->count());
    }

    public function test_cashier_and_other_branch_are_refused(): void {
        $this->product('A-1',10);
        $cashier=User::factory()->create(['role'=>'cashier']);
        DB::table('branch_user')->insert(['branch_id'=>$this->branch,'user_id'=>$cashier->id]);
        $payload=['lines'=>[['sku'=>'A-1','units'=>1]]];
        $this->actingAs($cashier)->postJson("/api/admin/branches/{$this->branch}/receipts",$payload)->assertForbidden();
        $other=DB::table('branches')->insertGetId(['name'=>'Otra']);
        $this->actingAs($this->admin)->postJson("/api/admin/branches/{$other}/receipts",$payload)->assertForbidden();
    }
}
