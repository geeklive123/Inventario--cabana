<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Conteo físico, traslados entre sucursales, pendientes del Panel y filtros de Productos. */
class StockOperationsTest extends TestCase {
    use RefreshDatabase;

    private User $admin; private int $a; private int $b;

    protected function setUp(): void {
        parent::setUp();
        $this->admin=User::factory()->create(['role'=>'admin']);
        $this->a=DB::table('branches')->insertGetId(['name'=>'Origen','created_at'=>now(),'updated_at'=>now()]);
        $this->b=DB::table('branches')->insertGetId(['name'=>'Destino','created_at'=>now(),'updated_at'=>now()]);
        foreach ([$this->a,$this->b] as $branch) DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$this->admin->id]);
        $this->actingAs($this->admin);
    }
    private function product(string $sku, ?int $units=null, array $extra=[], string $mode='controlled'): int {
        $id=DB::table('products')->insertGetId($extra+['sku'=>$sku,'name'=>'Juguete '.$sku,'retail_cents'=>1000,'wholesale_cents'=>800,'active'=>true,'created_at'=>now(),'updated_at'=>now()]);
        if ($units !== null) DB::table('stocks')->insert(['branch_id'=>$this->a,'product_id'=>$id,'mode'=>$mode,'units'=>$units]);
        return $id;
    }
    private function units(int $branch,int $product): ?int {
        $v=DB::table('stocks')->where('branch_id',$branch)->where('product_id',$product)->value('units');
        return $v === null ? null : (int)$v;
    }
    private function send(string $url,array $body,string $key) { return $this->withHeader('Idempotency-Key',$key)->postJson($url,$body); }

    public function test_transfer_moves_stock_once_and_leaves_both_movements(): void {
        $p=$this->product('0045',10);
        $url="/api/admin/branches/{$this->a}/transfers"; $body=['to_branch_id'=>$this->b,'note'=>'Reposición','lines'=>[['sku'=>'0045','units'=>4]]];
        $id=$this->send($url,$body,'traslado-prueba-0001')->assertCreated()->assertJsonPath('lines.0.sku','0045')->json('id');
        $this->send($url,$body,'traslado-prueba-0001')->assertCreated()->assertHeader('Idempotent-Replay','true');
        $this->assertSame(6,$this->units($this->a,$p)); $this->assertSame(4,$this->units($this->b,$p));
        $this->assertDatabaseHas('inventory_movements',['branch_id'=>$this->a,'type'=>'transfer_out','delta_units'=>-4,'units_after'=>6]);
        $this->assertDatabaseHas('inventory_movements',['branch_id'=>$this->b,'type'=>'transfer_in','units_after'=>4]);
        $this->assertDatabaseCount('stock_transfers',1);
        $this->assertDatabaseHas('audit_logs',['action'=>'transfer.created']);
        foreach ([$this->a,$this->b] as $branch) $this->getJson("/api/admin/branches/$branch/transfers")->assertOk()->assertJsonPath('data.0.id',$id);
        $this->getJson("/api/branches/{$this->b}/reports/inventory-movements?from=".now('America/La_Paz')->toDateString().'&to='.now('America/La_Paz')->toDateString().'&type=transfer_in')
            ->assertOk()->assertJsonCount(1,'movements.data');
    }
    public function test_transfer_is_all_or_nothing_and_needs_both_branches(): void {
        $one=$this->product('T-1',10); $two=$this->product('T-2',1);
        $url="/api/admin/branches/{$this->a}/transfers";
        $this->send($url,['to_branch_id'=>$this->b,'lines'=>[['sku'=>'T-1','units'=>5],['sku'=>'T-2','units'=>2]]],'traslado-prueba-0002')
            ->assertUnprocessable()->assertJsonValidationErrors('lines.1.units');
        $this->assertSame(10,$this->units($this->a,$one)); $this->assertNull($this->units($this->b,$one)); $this->assertSame(1,$this->units($this->a,$two));
        $this->assertDatabaseCount('stock_transfers',0);
        $this->send($url,['to_branch_id'=>$this->a,'lines'=>[['sku'=>'T-1','units'=>1]]],'traslado-prueba-0003')->assertUnprocessable();
        DB::table('branch_user')->where('branch_id',$this->b)->delete();
        $this->send($url,['to_branch_id'=>$this->b,'lines'=>[['sku'=>'T-1','units'=>1]]],'traslado-prueba-0004')->assertForbidden();
        $this->actingAs(User::factory()->create(['role'=>'cashier']));
        $this->send($url,['to_branch_id'=>$this->b,'lines'=>[['sku'=>'T-1','units'=>1]]],'traslado-prueba-0005')->assertForbidden();
    }
    public function test_count_sets_stock_reports_progress_and_detects_changes(): void {
        $p=$this->product('C-1',5); $new=$this->product('C-2'); $free=$this->product('C-3',0,[],'unlimited');
        $url="/api/admin/branches/{$this->a}/stock-count"; $since=now('America/La_Paz')->toDateString();
        $this->getJson("$url?since=$since")->assertOk()->assertJsonPath('total',2)->assertJsonPath('counted',0)->assertJsonPath('pending.total',2);
        $this->send($url,['product_id'=>$p,'units'=>7,'expected_units'=>5],'conteo-prueba-000001')->assertCreated()->assertJsonPath('units',7);
        $this->send($url,['product_id'=>$new,'units'=>0,'expected_units'=>null],'conteo-prueba-000002')->assertCreated()->assertJsonPath('configured',true);
        $this->getJson("$url?since=$since")->assertOk()->assertJsonPath('counted',2)->assertJsonPath('pending.total',0)->assertJsonCount(2,'recent');
        $this->send($url,['product_id'=>$p,'units'=>9,'expected_units'=>5],'conteo-prueba-000003')->assertConflict();
        $this->assertSame(7,$this->units($this->a,$p));
        $this->send($url,['product_id'=>$free,'units'=>1,'expected_units'=>null],'conteo-prueba-000004')->assertUnprocessable();
        $this->send($url,['product_id'=>$p,'units'=>-1,'expected_units'=>7],'conteo-prueba-000005')->assertUnprocessable();
    }
    public function test_attention_counts_only_what_belongs_to_the_branch(): void {
        $this->product('P-1',0); $this->product('P-2',3); $this->product('P-3',0,['active'=>false]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$this->a,'name'=>'Caja 1']);
        DB::table('register_sessions')->insert(['register_id'=>$register,'user_id'=>$this->admin->id,'opening_cents'=>0,'opened_at'=>now()->subDays(2),'closed_at'=>now()->subDay(),'counted_cents'=>0,'expected_cents'=>500,'difference_cents'=>-500]);
        DB::table('register_sessions')->insert(['register_id'=>$register,'user_id'=>$this->admin->id,'opening_cents'=>0,'opened_at'=>now()->subDays(2)]);
        $this->getJson("/api/admin/branches/{$this->a}/attention")->assertOk()->assertExactJson(['qr_to_review'=>0,'out_of_stock'=>1,'out_of_stock_selling'=>0,
            'cash_differences'=>['count'=>1,'total_cents'=>-500],'stale_open_sessions'=>1]);
        $this->getJson("/api/admin/branches/{$this->b}/attention")->assertOk()->assertJsonPath('out_of_stock',0)->assertJsonPath('stale_open_sessions',0);
    }
    public function test_products_filter_by_category_sort_and_available_first(): void {
        $this->product('F-1',0,['name'=>'Aaa','category'=>'Autos','retail_cents'=>500]);
        $this->product('F-2',9,['name'=>'Bbb','category'=>'Autos','retail_cents'=>900]);
        $this->product('F-3',null,['name'=>'Ccc','category'=>'Peluches','retail_cents'=>100]);
        $skus=fn(string $qs)=>array_column($this->getJson('/api/admin/products?branch_id='.$this->a.'&'.$qs)->assertOk()->json('data'),'sku');
        $this->assertSame(['F-1','F-2'],$skus('category=Autos'));
        $this->assertSame(['F-2','F-1','F-3'],$skus('sort=price_desc'));
        $this->assertSame(['F-2','F-1','F-3'],$skus('sort=stock_desc'));
        $this->assertSame(['F-1','F-2','F-3'],$skus('sort=stock_asc'));
        $this->getJson('/api/admin/product-categories')->assertOk()->assertExactJson([['name'=>'Autos','products'=>2],['name'=>'Peluches','products'=>1]]);
        $this->assertSame('F-2',$this->getJson('/api/catalog/products?available_first=1&branch_id='.$this->a)->assertOk()->json('data.0.sku'));
        $this->assertSame('F-1',$this->getJson('/api/catalog/products?branch_id='.$this->a)->json('data.0.sku'));
    }

    public function test_warehouse_role_retries_replay_without_moving_stock_twice(): void {
        $p=$this->product('R-1',10);
        $warehouse=User::factory()->create(['role'=>'warehouse']);
        foreach ([$this->a,$this->b] as $branch) DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$warehouse->id]);
        $this->actingAs($warehouse);
        $admin="/api/admin/branches/{$this->a}";
        // json() directo: postJson() de TestCase pone una clave al azar en recepciones y movimientos.
        $send=fn(string $url,array $body,string $key)=>$this->json('POST',$url,$body,['Idempotency-Key'=>$key]);
        foreach ([
            ['receipts',"$admin/receipts",['lines'=>[['sku'=>'R-1','units'=>5]]],15],
            ['transfers',"$admin/transfers",['to_branch_id'=>$this->b,'lines'=>[['sku'=>'R-1','units'=>4]]],11],
            ['stock-count',"$admin/stock-count",['product_id'=>$p,'units'=>9,'expected_units'=>11],9],
            ['movements',"/api/branches/{$this->a}/stocks/$p/movements",['type'=>'entry','quantity'=>2,'reason'=>'Reposición'],11],
        ] as [$name,$url,$body,$units]) {
            $first=$send($url,$body,"reintento-$name-0001")->assertCreated()->assertHeader('Idempotent-Replay','false')->json();
            $this->assertSame($units,$this->units($this->a,$p),$name);
            $movements=DB::table('inventory_movements')->count();
            $send($url,$body,"reintento-$name-0001")->assertCreated()->assertHeader('Idempotent-Replay','true')->assertExactJson($first);
            $this->assertSame($units,$this->units($this->a,$p),$name);
            $this->assertSame($movements,DB::table('inventory_movements')->count(),$name);
        }
        // Sin la sucursal, ni siquiera se repite la respuesta guardada.
        DB::table('branch_user')->where('user_id',$warehouse->id)->where('branch_id',$this->a)->delete();
        $send("$admin/receipts",['lines'=>[['sku'=>'R-1','units'=>5]]],'reintento-receipts-0001')->assertForbidden();
    }
}
