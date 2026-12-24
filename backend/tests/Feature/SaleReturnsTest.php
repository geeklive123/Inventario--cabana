<?php
namespace Tests\Feature;

use App\Models\User;
use App\Services\PosService;
use App\Services\RoleSections;
use App\Services\SaleReturnService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class SaleReturnsTest extends TestCase {
    private User $admin; private User $cashier; private int $branch; private int $session; private int $product; private int $free;

    protected function setUp(): void {
        parent::setUp();
        $this->artisan('migrate')->assertSuccessful();
        $this->withoutMiddleware(\Illuminate\Routing\Middleware\ThrottleRequests::class);
        $this->admin=User::factory()->create(['role'=>'admin']);
        $this->cashier=User::factory()->create(['role'=>'cashier']);
        $this->branch=DB::table('branches')->insertGetId(['name'=>'Central']);
        foreach ([$this->admin,$this->cashier] as $u) DB::table('branch_user')->insert(['branch_id'=>$this->branch,'user_id'=>$u->id]);
        $this->session=$this->till($this->cashier,'Caja 1',1000);
        $this->product=$this->item('OSO',1000,'controlled',10);
        $this->free=$this->item('GLOBO',100,'unlimited',0);
    }
    private function till(User $user, string $name, int $opening, ?int $branch=null): int {
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch ?? $this->branch,'name'=>$name]);
        return DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$user->id,'opening_cents'=>$opening,'opened_at'=>now()]);
    }
    private function item(string $sku, int $price, string $mode, int $units): int {
        $id=DB::table('products')->insertGetId(['sku'=>$sku,'name'=>$sku,'retail_cents'=>$price,'wholesale_cents'=>$price,'active'=>true]);
        DB::table('stocks')->insert(['branch_id'=>$this->branch,'product_id'=>$id,'mode'=>$mode,'units'=>$units]);
        return $id;
    }
    private function sell(array $items=['OSO'=>3], string $method='cash'): int {
        $items=array_map(fn($sku,$q)=>['sku'=>$sku,'presentation'=>'unit','quantity'=>$q],array_keys($items),$items);
        $total=array_sum(array_map(fn($i)=>$i['quantity']*($i['sku']==='OSO' ? 1000 : 100),$items));
        return $this->actingAs($this->cashier)->postJson('/api/sales',['session_id'=>$this->session,'payment_method'=>$method,'received_cents'=>$total,'items'=>$items])
            ->assertCreated()->json('sale_id');
    }
    private function send(int $sale, array $data=[], ?string $key=null) {
        return $this->postJson("/api/sales/$sale/returns",$data+['kind'=>'void','refund_method'=>'cash','register_session_id'=>$this->session,'reason'=>'Cliente se arrepintió'],
            ['Idempotency-Key'=>$key ?? (string)Str::uuid()]);
    }
    private function back(int $sale, int $units, bool $restock=true, array $data=[]) {
        $line=DB::table('sale_lines')->where('sale_id',$sale)->value('id');
        return $this->send($sale,$data+['kind'=>'return','items'=>[['sale_line_id'=>$line,'units'=>$units,'restock'=>$restock]]]);
    }
    private function units(): int { return (int)DB::table('stocks')->where('product_id',$this->product)->value('units'); }
    private function expected(?int $session=null): int {
        return app(PosService::class)->totals(DB::table('register_sessions')->find($session ?? $this->session))['expected_cash_cents'];
    }

    public function test_void_restores_stock_and_cash_and_keeps_the_original_sale(): void {
        $sale=$this->sell(['OSO'=>3,'GLOBO'=>2]);
        $this->assertSame([7,4200],[$this->units(),$this->expected()]);
        $before=(array)DB::table('sales')->find($sale);
        $this->actingAs($this->admin);
        $this->send($sale)->assertCreated()->assertJson(['sale_id'=>$sale,'kind'=>'void','total_cents'=>3200]);
        $this->assertSame([10,1000],[$this->units(),$this->expected()]);
        $this->assertSame($before,(array)DB::table('sales')->find($sale));
        $this->assertDatabaseHas('inventory_movements',['sale_id'=>$sale,'product_id'=>$this->product,'type'=>'sale_return','units_before'=>7,'units_after'=>10,'delta_units'=>3,'user_id'=>$this->admin->id]);
        $this->assertDatabaseHas('inventory_movements',['sale_id'=>$sale,'product_id'=>$this->free,'type'=>'sale_return','units_after'=>null,'delta_units'=>null,'quantity_units'=>2]);
        $this->assertDatabaseHas('cash_movements',['register_session_id'=>$this->session,'user_id'=>$this->admin->id,'type'=>'out','amount_cents'=>3200,'reason'=>"Anulación de venta #$sale: Cliente se arrepintió"]);
        $this->assertDatabaseHas('audit_logs',['action'=>'sale.voided','subject_id'=>$sale,'user_id'=>$this->admin->id,'branch_id'=>$this->branch]);
        $this->getJson("/api/sales/$sale")->assertOk()->assertJson(['return_status'=>'voided','returned_cents'=>3200,'branch_id'=>$this->branch,'total_cents'=>3200])
            ->assertJsonPath('lines.0.returned_units',3)->assertJsonPath('returns.0.register_session_id',$this->session)->assertJsonPath('returns.0.lines.0.restocked',true);
        // Ni otra anulación ni una devolución encima.
        $this->send($sale)->assertStatus(422);
        $this->back($sale,1)->assertStatus(422);
        $this->assertSame([10,1000],[$this->units(),$this->expected()]);
    }

    public function test_partial_returns_accumulate_and_never_exceed_what_was_sold(): void {
        $sale=$this->sell();
        $this->actingAs($this->admin);
        $this->back($sale,1)->assertCreated()->assertJson(['total_cents'=>1000]);
        $this->getJson("/api/register-sessions/{$this->session}/sales")->assertJsonPath('data.0.return_status','partial')->assertJsonPath('data.0.returned_cents',1000);
        $this->send($sale)->assertStatus(422); // con devoluciones previas ya no se anula
        $this->back($sale,3)->assertStatus(422)->assertJsonValidationErrors('items');
        // Un producto dañado devuelve el dinero pero no vuelve al stock.
        $this->back($sale,2,false)->assertCreated()->assertJson(['total_cents'=>2000]);
        $this->assertSame([8,1000],[$this->units(),$this->expected()]);
        $this->getJson("/api/sales/$sale")->assertJson(['return_status'=>'returned','returned_cents'=>3000]);
        $this->back($sale,1)->assertStatus(422);
    }

    public function test_uneven_amounts_always_add_up_to_what_was_charged(): void {
        foreach ([[1000,3],[2701,7],[5,9],[0,4]] as [$subtotal,$units]) {
            $parts=array_map(fn($i)=>SaleReturnService::amount($subtotal,$units,$i,1),range(0,$units-1));
            $this->assertSame($subtotal,array_sum($parts));
            $this->assertSame($subtotal,SaleReturnService::amount($subtotal,$units,0,$units));
        }
    }

    public function test_external_refund_does_not_touch_the_register(): void {
        $sale=$this->sell(['OSO'=>2],'card');
        $this->actingAs($this->admin);
        $this->send($sale,['refund_method'=>'external'])->assertStatus(422); // una caja no corresponde
        $this->send($sale,['refund_method'=>'external','register_session_id'=>null])->assertCreated();
        $this->assertSame([10,1000],[$this->units(),$this->expected()]);
        $this->assertDatabaseCount('cash_movements',0);
    }

    public function test_card_sale_can_be_refunded_in_cash_only_if_the_register_has_enough(): void {
        $sale=$this->sell(['OSO'=>2],'card');
        $this->actingAs($this->admin);
        $this->send($sale)->assertStatus(422)->assertJsonValidationErrors('register_session_id');
        $this->assertSame(8,$this->units());
        $this->assertDatabaseCount('sale_returns',0);
        $this->back($sale,1)->assertCreated();
        $this->assertSame(0,$this->expected());
    }

    public function test_closed_shift_keeps_its_totals_and_cash_leaves_from_an_open_one(): void {
        $sale=$this->sell();
        app(PosService::class)->close($this->cashier->id,$this->session,4000);
        $closed=(array)DB::table('register_sessions')->find($this->session);
        $open=$this->till($this->cashier,'Caja 2',5000);
        $this->actingAs($this->admin);
        $this->send($sale)->assertStatus(422)->assertJsonValidationErrors('register_session_id');
        $this->send($sale,['register_session_id'=>$open])->assertCreated();
        $this->assertSame($closed,(array)DB::table('register_sessions')->find($this->session));
        $this->assertSame([4000,2000],[$this->expected(),$this->expected($open)]);
    }

    public function test_cashier_needs_the_permission_and_only_reaches_own_shifts_and_register(): void {
        $sale=$this->sell();
        $this->send($sale)->assertForbidden();
        $this->getJson("/api/branches/{$this->branch}/sales")->assertForbidden();
        app(RoleSections::class)->set('cashier','returns',true);
        $other=User::factory()->create(['role'=>'cashier']);
        DB::table('branch_user')->insert(['branch_id'=>$this->branch,'user_id'=>$other->id]);
        $otherTill=$this->till($other,'Caja 2',9000);
        $this->actingAs($other)->getJson("/api/branches/{$this->branch}/sales")->assertOk()->assertJsonPath('total',0);
        $this->send($sale,['register_session_id'=>$otherTill])->assertForbidden();
        $this->actingAs($this->cashier);
        $this->send($sale,['register_session_id'=>$otherTill])->assertStatus(422)->assertJsonValidationErrors('register_session_id');
        $this->getJson("/api/branches/{$this->branch}/sales?number=$sale")->assertOk()->assertJsonPath('data.0.id',$sale)->assertJsonPath('data.0.return_status',null);
        $this->send($sale)->assertCreated();
        $this->assertSame(9000,$this->expected($otherTill));
        $this->actingAs(User::factory()->create(['role'=>'warehouse']));
        $this->send($sale)->assertForbidden();
    }

    public function test_admin_is_limited_to_assigned_branches(): void {
        $sale=$this->sell();
        $north=DB::table('branches')->insertGetId(['name'=>'Norte']);
        $northTill=$this->till($this->admin,'Caja Norte',9000,$north);
        $this->actingAs($this->admin);
        $this->send($sale,['register_session_id'=>$northTill])->assertStatus(422);
        $this->getJson("/api/branches/$north/sales")->assertForbidden();
        $stranger=User::factory()->create(['role'=>'admin']);
        $this->actingAs($stranger);
        $this->send($sale)->assertForbidden();
    }

    public function test_retry_does_not_refund_twice_and_bad_input_is_rejected(): void {
        $sale=$this->sell(); $foreign=$this->sell(['OSO'=>1]);
        $this->actingAs($this->admin);
        $key=(string)Str::uuid();
        $first=$this->back($sale,1)->assertCreated();
        $this->assertSame(1,DB::table('sale_returns')->count());
        $a=$this->send($foreign,[],$key)->assertCreated(); $b=$this->send($foreign,[],$key)->assertCreated()->assertHeader('Idempotent-Replay','true');
        $this->assertSame($a->json(),$b->json());
        $this->assertSame(2,DB::table('sale_returns')->count());
        $line=DB::table('sale_lines')->where('sale_id',$sale)->value('id');
        $foreignLine=DB::table('sale_lines')->where('sale_id',$foreign)->value('id');
        $row=fn($o=[])=>$o+['sale_line_id'=>$line,'units'=>1,'restock'=>true];
        foreach ([['reason'=>' '],['kind'=>'otro'],['refund_method'=>'qr'],['register_session_id'=>null],['items'=>[$row()]],
            ['kind'=>'return'],['kind'=>'return','items'=>[]],['kind'=>'return','items'=>[$row(['units'=>0])]],['kind'=>'return','items'=>[$row(['units'=>'1'])]],
            ['kind'=>'return','items'=>[$row(),$row()]],['kind'=>'return','items'=>[$row(['sale_line_id'=>$foreignLine])]],['kind'=>'return','items'=>[$row(['restock'=>'si'])]]] as $bad)
            $this->send($sale,$bad)->assertStatus(422);
        $this->assertSame(2,DB::table('sale_returns')->count());
        $this->postJson('/api/sales/999999/returns',[])->assertNotFound();
    }

    public function test_reports_show_returns_apart_on_the_day_they_happen(): void {
        $sale=$this->sell();
        DB::table('sales')->where('id',$sale)->update(['created_at'=>now()->subDays(3)]);
        $this->actingAs($this->admin);
        $this->back($sale,2)->assertCreated();
        $today=now('America/La_Paz')->toDateString(); $past=now('America/La_Paz')->subDays(3)->toDateString();
        $url=fn($report,$from,$to)=>"/api/branches/{$this->branch}/reports/$report?from=$from&to=$to";
        $this->getJson($url('sales',$past,$past))->assertOk()->assertJson(['summary'=>['sales_count'=>1,'total_cents'=>3000,'returned_cents'=>0,'net_cents'=>3000]]);
        $this->getJson($url('sales',$today,$today))->assertOk()
            ->assertJson(['summary'=>['sales_count'=>0,'total_cents'=>0,'returns_count'=>1,'returned_cents'=>2000,'net_cents'=>-2000]])
            ->assertJsonPath('details.data.0.sale_date',$today)->assertJsonPath('details.data.0.sales_count',0)->assertJsonPath('details.data.0.returned_cents',2000);
        $this->getJson($url('sales',$past,$today))->assertJson(['summary'=>['net_cents'=>1000]])->assertJsonPath('details.total',2);
        $this->getJson($url('products',$past,$today))->assertOk()->assertJson(['summary'=>['units'=>3,'total_cents'=>3000,'returned_units'=>2,'returned_cents'=>2000]])
            ->assertJsonPath('details.data.0.units',3)->assertJsonPath('details.data.0.returned_units',2);
        $this->getJson($url('inventory-movements',$today,$today).'&type=sale_return')->assertOk()->assertJsonPath('movements.total',1);
        $this->getJson($url('cash',$today,$today).'&type=out')->assertOk()->assertJsonPath('events.data.0.amount_cents',2000);
    }

    /** Cambia unidades de OSO (Bs 10) por GLOBO (Bs 1) u otros productos nuevos. */
    private function exchange(int $sale, int $units, array $new, int $expected, array $data=[], ?string $key=null) {
        $line=DB::table('sale_lines')->where('sale_id',$sale)->value('id');
        return $this->send($sale,$data+['kind'=>'exchange','refund_method'=>null,'expected_total_cents'=>$expected,
            'items'=>[['sale_line_id'=>$line,'units'=>$units,'restock'=>true]],
            'new_items'=>array_map(fn($sku,$q)=>['sku'=>$sku,'presentation'=>'unit','quantity'=>$q],array_keys($new),$new)],$key);
    }

    public function test_exchange_for_something_dearer_charges_only_the_difference_once(): void {
        $train=$this->item('TREN',2500,'controlled',5);
        $sale=$this->sell(['OSO'=>1]); // caja: 1000 + 1000
        $this->actingAs($this->admin); $key=(string)Str::uuid();
        $pay=['payment_method'=>'cash','received_cents'=>2000];
        $first=$this->exchange($sale,1,['TREN'=>1],2500,$pay,$key)->assertCreated()
            ->assertJson(['kind'=>'exchange','refund_method'=>'none','total_cents'=>1000,'refund_cents'=>0,'charged_cents'=>1500,'change_cents'=>500]);
        $this->exchange($sale,1,['TREN'=>1],2500,$pay,$key)->assertCreated()->assertHeader('Idempotent-Replay','true');
        $new=$first->json('new_sale_id');
        $this->assertSame([10,3500],[$this->units(),$this->expected()]);
        $this->assertDatabaseHas('stocks',['product_id'=>$train,'units'=>4]);
        $this->assertDatabaseCount('cash_movements',0);
        $this->assertDatabaseHas('sales',['id'=>$new,'register_session_id'=>$this->session,'total_cents'=>2500,'credit_cents'=>1000,'cash_amount_cents'=>1500,'received_cents'=>2000,'change_cents'=>500]);
        $this->assertDatabaseHas('audit_logs',['action'=>'sale.exchanged','subject_id'=>$sale,'user_id'=>$this->admin->id]);
        $this->getJson("/api/sales/$sale")->assertJson(['return_status'=>'returned'])->assertJsonPath('returns.0.new_sale_id',$new);
        $this->getJson("/api/sales/$new")->assertJson(['credit_cents'=>1000,'exchanged_from_sale_id'=>$sale,'return_status'=>null]);
        $this->getJson("/api/register-sessions/{$this->session}/sales")->assertJsonPath('data.0.id',$new)->assertJsonPath('data.0.credit_cents',1000);
        $today=now('America/La_Paz')->toDateString();
        $this->getJson("/api/branches/{$this->branch}/reports/sales?from=$today&to=$today")
            ->assertJson(['summary'=>['total_cents'=>3500,'returned_cents'=>1000,'net_cents'=>2500,'cash_cents'=>2500]]);
        $this->getJson("/api/branches/{$this->branch}/reports/cash?from=$today&to=$today")->assertJsonPath('summary.cash_sale.known_amount_cents',2500);
        $this->assertStringContainsString('PAGADO CON DEVOLUCION: -Bs 10,00',app(\App\Services\LocalPrintPilot::class)->render($new,'cliente'));
        // Lo que se llevó en el cambio también se puede devolver, por su valor completo.
        $this->send($new)->assertCreated()->assertJson(['total_cents'=>2500,'refund_cents'=>2500]);
        $this->assertSame(1000,$this->expected());
    }

    public function test_exchange_difference_by_card_does_not_touch_cash(): void {
        $this->item('TREN',2500,'controlled',5); $sale=$this->sell(['OSO'=>1]);
        $this->actingAs($this->admin);
        $this->exchange($sale,1,['TREN'=>1],2500,['payment_method'=>'card','received_cents'=>2500])->assertStatus(422);
        $new=$this->exchange($sale,1,['TREN'=>1],2500,['payment_method'=>'card','received_cents'=>1500])->assertCreated()->json('new_sale_id');
        $this->assertDatabaseHas('sales',['id'=>$new,'card_amount_cents'=>1500,'cash_amount_cents'=>0]);
        $totals=app(PosService::class)->totals(DB::table('register_sessions')->find($this->session));
        $this->assertSame([2000,1500],[$totals['expected_cash_cents'],$totals['card_sales_cents']]);
    }

    public function test_exchange_for_something_cheaper_gives_the_difference_back(): void {
        $a=$this->sell(['OSO'=>1]); $b=$this->sell(['OSO'=>1]); // caja: 3000
        $this->actingAs($this->admin);
        $this->exchange($a,1,['GLOBO'=>4],400)->assertStatus(422)->assertJsonValidationErrors('refund_method');
        $this->assertDatabaseCount('sale_returns',0); $this->assertSame(8,$this->units());
        $this->exchange($a,1,['GLOBO'=>4],400,['refund_method'=>'cash'])->assertCreated()->assertJson(['refund_cents'=>600,'charged_cents'=>0]);
        $this->assertSame([9,2400],[$this->units(),$this->expected()]);
        $this->exchange($b,1,['GLOBO'=>4],400,['refund_method'=>'external'])->assertCreated()->assertJson(['refund_method'=>'external','refund_cents'=>600]);
        $this->assertSame([10,2400],[$this->units(),$this->expected()]);
        $this->assertDatabaseCount('cash_movements',1);
    }

    public function test_even_exchange_of_a_faulty_item_for_the_same_one(): void {
        $sale=$this->sell(['OSO'=>10]); // sin stock
        $line=DB::table('sale_lines')->where('sale_id',$sale)->value('id');
        $this->actingAs($this->admin);
        // Dañado: no vuelve al stock, así que no hay otro para entregar y nada queda registrado.
        $this->exchange($sale,1,['OSO'=>1],1000,['items'=>[['sale_line_id'=>$line,'units'=>1,'restock'=>false]]])->assertStatus(422);
        $this->assertDatabaseCount('sale_returns',0); $this->assertDatabaseCount('sales',1);
        DB::table('stocks')->where('product_id',$this->product)->update(['units'=>1]);
        $this->exchange($sale,1,['OSO'=>1],1000,['items'=>[['sale_line_id'=>$line,'units'=>1,'restock'=>false]]])->assertCreated()
            ->assertJson(['refund_cents'=>0,'charged_cents'=>0,'refund_method'=>'none']);
        $this->assertSame([0,11000],[$this->units(),$this->expected()]);
    }

    private function quoteSwap(int $sale, int $units, array $new) {
        $line=DB::table('sale_lines')->where('sale_id',$sale)->value('id');
        return $this->postJson("/api/sales/$sale/exchange-quote",['items'=>$units ? [['sale_line_id'=>$line,'units'=>$units]] : [],
            'new_items'=>array_map(fn($sku,$q)=>['sku'=>$sku,'presentation'=>'unit','quantity'=>$q],array_keys($new),$new)]);
    }

    public function test_same_product_keeps_the_price_already_paid_and_the_rest_uses_todays_price(): void {
        $sale=$this->sell(['OSO'=>3]); // Bs 10 cada uno
        DB::table('products')->where('id',$this->product)->update(['retail_cents'=>1500,'wholesale_cents'=>1500]);
        $this->actingAs($this->admin);
        $this->quoteSwap($sale,0,['OSO'=>1])->assertOk()->assertJson(['total_cents'=>1500]);
        $this->quoteSwap($sale,1,['OSO'=>1])->assertOk()->assertJson(['total_cents'=>1000])->assertJsonPath('lines.0.paid_price',true)->assertJsonMissingPath('lines.0.base_usd_cents');
        $this->assertDatabaseCount('sale_returns',0);
        $this->exchange($sale,1,['OSO'=>1],1000)->assertCreated()->assertJson(['charged_cents'=>0,'refund_cents'=>0,'refund_method'=>'none']);
        // Devuelve 1 y se lleva 3 más un globo: 1 a Bs 10, 2 a Bs 15 y el globo a Bs 1.
        $this->quoteSwap($sale,1,['OSO'=>3,'GLOBO'=>1])->assertJson(['total_cents'=>4100]);
        $new=$this->exchange($sale,1,['OSO'=>3,'GLOBO'=>1],4100,['payment_method'=>'cash','received_cents'=>3100])->assertCreated()->assertJson(['charged_cents'=>3100])->json('new_sale_id');
        $this->assertSame([[1,1000],[2,3000],[1,100]],DB::table('sale_lines')->where('sale_id',$new)->orderBy('id')->get()->map(fn($l)=>[(int)$l->units,(int)$l->subtotal_cents])->all());
        $this->assertSame([5,7100],[$this->units(),$this->expected()]);
        // Devuelve 2 a Bs 10 y se lleva 1: sobra lo pagado por el otro, no el precio de hoy.
        $this->send($new)->assertCreated()->assertJson(['total_cents'=>4100]);
        $this->quoteSwap($sale,2,['OSO'=>1])->assertStatus(422); // solo queda 1
    }

    public function test_same_product_swap_is_exact_with_discounts_and_wholesale(): void {
        $id=$this->item('MINI',333,'controlled',50); DB::table('products')->where('id',$id)->update(['wholesale_cents'=>200,'wholesale_min_units'=>12]);
        $buy=fn(int $q,int $total,bool $off)=>$this->actingAs($this->cashier)->postJson('/api/sales',['session_id'=>$this->session,'payment_method'=>'cash','received_cents'=>$total,
            'items'=>[['sku'=>'MINI','presentation'=>'unit','quantity'=>$q,'apply_discount'=>$off]]])->assertCreated()->json('sale_id');
        $odd=$buy(3,899,true); $dozen=$buy(12,2400,false); $cash=$this->expected();
        $this->actingAs($this->admin);
        $this->quoteSwap($odd,2,['MINI'=>2])->assertJson(['total_cents'=>599]);
        $new=$this->exchange($odd,2,['MINI'=>2],599)->assertCreated()->assertJson(['total_cents'=>599,'charged_cents'=>0,'refund_cents'=>0])->json('new_sale_id');
        $this->send($new)->assertCreated()->assertJson(['total_cents'=>599]);
        // Una unidad fallada de una docena comprada al por mayor se cambia a Bs 2, no a Bs 3,33.
        $this->exchange($dozen,1,['MINI'=>1],200)->assertCreated()->assertJson(['charged_cents'=>0,'refund_cents'=>0]);
        $this->assertDatabaseHas('sale_lines',['product_id'=>$id,'units'=>1,'subtotal_cents'=>200,'price_tier'=>'wholesale']);
        $this->assertSame($cash-599,$this->expected());
        $this->assertDatabaseHas('stocks',['product_id'=>$id,'units'=>37]);
    }

    public function test_exchange_quote_has_the_same_guards_as_the_exchange(): void {
        $sale=$this->sell(); $this->quoteSwap($sale,1,['OSO'=>1])->assertForbidden();
        app(RoleSections::class)->set('cashier','returns',true);
        $this->quoteSwap($sale,1,['OSO'=>1])->assertOk();
        $this->quoteSwap($sale,4,['OSO'=>1])->assertStatus(422);
        $this->quoteSwap($sale,1,['NOPE'=>1])->assertStatus(422);
        foreach ([[],['items'=>'x','new_items'=>[]],['items'=>['x'],'new_items'=>[['sku'=>'OSO','presentation'=>'unit','quantity'=>1]]]] as $bad)
            $this->postJson("/api/sales/$sale/exchange-quote",$bad)->assertStatus(422);
        $this->actingAs(User::factory()->create(['role'=>'cashier']))->postJson("/api/sales/$sale/exchange-quote",[])->assertForbidden();
    }

    public function test_exchange_rejects_changed_prices_bad_payment_and_foreign_registers(): void {
        $this->item('TREN',2500,'controlled',5); $sale=$this->sell(['OSO'=>1]);
        $other=User::factory()->create(['role'=>'cashier']); $otherTill=$this->till($other,'Caja 2',9000);
        $pay=['payment_method'=>'cash','received_cents'=>1500];
        $this->exchange($sale,1,['TREN'=>1],2500,$pay)->assertForbidden();
        app(RoleSections::class)->set('cashier','returns',true);
        $this->exchange($sale,1,['TREN'=>1],2000,$pay)->assertStatus(409)->assertJson(['code'=>'PRICE_CHANGED']);
        foreach ([['payment_method'=>null],['received_cents'=>null],['received_cents'=>1499],['received_cents'=>1500.5],['payment_method'=>'qr'],
            ['register_session_id'=>null],['register_session_id'=>$otherTill],['new_items'=>[]],['new_items'=>[['sku'=>'NOPE','presentation'=>'unit','quantity'=>1]]],
            ['items'=>[]],['new_items'=>[['sku'=>'TREN','presentation'=>'unit','quantity'=>0]]]] as $bad)
            $this->exchange($sale,1,['TREN'=>1],2500,$bad+$pay)->assertStatus(422);
        $this->send($sale,['payment_method'=>'cash'])->assertStatus(422); // solo en un cambio
        $this->assertDatabaseCount('sale_returns',0); $this->assertDatabaseCount('sales',1);
        $this->assertSame([9,2000],[$this->units(),$this->expected()]);
        $this->exchange($sale,1,['TREN'=>1],2500,$pay)->assertCreated();
    }

    public function test_voided_sale_does_not_count_as_product_movement(): void {
        $sale=$this->sell(); $today=now('America/La_Paz')->toDateString();
        $this->actingAs($this->admin);
        $url="/api/branches/{$this->branch}/reports/stagnant-products?from=$today&to=$today";
        $this->getJson($url)->assertJsonPath('summary.products',1);
        $this->send($sale)->assertCreated();
        $this->getJson($url)->assertJsonPath('summary.products',2)->assertJsonPath('details.data.0.last_sale_at',null);
    }
}
