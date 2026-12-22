<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class BranchReportsTest extends TestCase
{
    use RefreshDatabase;

    private function fixtures(): array
    {
        $admin=User::factory()->create(['role'=>'admin']);
        $cashier=User::factory()->create(['role'=>'cashier']);
        $other=User::factory()->create(['role'=>'cashier']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Ficticia']);
        $outside=DB::table('branches')->insertGetId(['name'=>'Otra']);
        foreach ([$admin,$cashier,$other] as $u) DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$u->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja 1']);
        $otherRegister=DB::table('registers')->insertGetId(['branch_id'=>$outside,'name'=>'Ajena']);
        $product=DB::table('products')->insertGetId(['sku'=>'000A','name'=>'Producto actual','retail_cents'=>9900,'wholesale_cents'=>8800]);
        $unlimited=DB::table('products')->insertGetId(['sku'=>'ILIM','name'=>'Ilimitado','retail_cents'=>500,'wholesale_cents'=>400]);
        $unset=DB::table('products')->insertGetId(['sku'=>'SIN','name'=>'Sin configurar','retail_cents'=>500,'wholesale_cents'=>400]);
        DB::table('stocks')->insert([['branch_id'=>$branch,'product_id'=>$product,'mode'=>'controlled','units'=>4],
            ['branch_id'=>$branch,'product_id'=>$unlimited,'mode'=>'unlimited','units'=>0]]);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$cashier->id,'opening_cents'=>100,
            'opened_at'=>'2026-01-02 03:00:00','closed_at'=>'2026-01-03 16:00:00','counted_cents'=>750,'expected_cents'=>800,'difference_cents'=>-50]);
        $legacy=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$other->id,'opening_cents'=>25,
            'opened_at'=>'2026-01-02 13:00:00','closed_at'=>'2026-01-02 22:00:00','counted_cents'=>null,'expected_cents'=>null,'difference_cents'=>null]);
        $remote=DB::table('register_sessions')->insertGetId(['register_id'=>$otherRegister,'user_id'=>$other->id,'opening_cents'=>999,
            'opened_at'=>'2026-01-02 14:00:00']);
        foreach ([[$session,600,'2026-01-02 04:00:00'],[$legacy,200,'2026-01-03 03:59:59'],[$session,50,'2026-01-03 04:00:00'],[$remote,9000,'2026-01-02 16:00:00']] as [$s,$total,$date]) {
            $sale=DB::table('sales')->insertGetId(['register_session_id'=>$s,'total_cents'=>$total,'payment_method'=>'cash','created_at'=>$date,'updated_at'=>$date]);
            DB::table('sale_lines')->insert(['sale_id'=>$sale,'product_id'=>$product,'sku'=>'000A','name'=>'Nombre histórico','units'=>2,
                'unit_price_cents'=>intdiv($total,2),'subtotal_cents'=>$total]);
            if ($s===$session && $total===600) $saleId=$sale;
        }
        DB::table('cash_movements')->insert([
            ['register_session_id'=>$session,'user_id'=>$cashier->id,'type'=>'in','amount_cents'=>50,'reason'=>'Entrada ficticia','created_at'=>'2026-01-02 15:00:00'],
            ['register_session_id'=>$session,'user_id'=>$cashier->id,'type'=>'out','amount_cents'=>20,'reason'=>'Salida ficticia','created_at'=>'2026-01-02 16:00:00'],
        ]);
        DB::table('inventory_movements')->insert([
            ['branch_id'=>$branch,'product_id'=>$product,'user_id'=>$cashier->id,'sale_id'=>$saleId,'type'=>'sale','reason'=>'Venta',
                'mode_before'=>'controlled','mode_after'=>'controlled','delta_units'=>-2,'quantity_units'=>2,'units_before'=>6,'units_after'=>4,'created_at'=>'2026-01-02 04:00:00'],
            ['branch_id'=>$branch,'product_id'=>$unlimited,'user_id'=>$cashier->id,'sale_id'=>$saleId,'type'=>'sale','reason'=>'Venta ilimitada',
                'mode_before'=>'unlimited','mode_after'=>'unlimited','delta_units'=>null,'quantity_units'=>2,'units_before'=>null,'units_after'=>null,'created_at'=>'2026-01-02 15:00:00'],
        ]);
        return compact('admin','cashier','other','branch','outside','register','product','unlimited','unset','session','legacy','saleId');
    }

    public function test_sales_and_products_use_historical_totals_with_boundaries_and_filters(): void
    {
        $f=$this->fixtures(); $this->actingAs($f['admin']); $url="/api/branches/{$f['branch']}/reports";
        $this->getJson("$url/sales?from=2026-01-02&to=2026-01-02")->assertOk()
            ->assertJsonPath('timezone','America/La_Paz')->assertJsonPath('summary.sales_count',2)->assertJsonPath('summary.total_cents',800)->assertJsonPath('details.total',2)
            ->assertJsonPath('details.data.0.sale_date','2026-01-02');
        $this->getJson("$url/products?from=2026-01-02&to=2026-01-02")->assertOk()
            ->assertJsonPath('summary.units',4)->assertJsonPath('summary.total_cents',800)
            ->assertJsonPath('details.data.0.sku','000A')->assertJsonPath('details.data.0.total_cents',800);
        $this->getJson("$url/sales?from=2026-01-02&to=2026-01-02&cashier_id={$f['cashier']->id}")->assertJsonPath('summary.total_cents',600);
        $this->getJson("$url/sales?from=2026-01-03&to=2026-01-02")->assertUnprocessable();
        $this->getJson("$url/sales?from=2025-01-01&to=2026-01-02")->assertUnprocessable();
        $this->getJson("$url/sales?from=2026-02-30&to=2026-03-01")->assertUnprocessable();
    }

    public function test_stagnant_products_lists_only_those_without_sales_in_the_period(): void
    {
        $f=$this->fixtures(); $url="/api/branches/{$f['branch']}/reports/stagnant-products";
        $this->actingAs($f['cashier'])->getJson("$url?from=2026-01-02&to=2026-01-02")->assertForbidden();
        $this->actingAs($f['admin'])->getJson("$url?from=2026-01-02&to=2026-01-02")->assertOk()
            ->assertJsonPath('summary.products',2)->assertJsonPath('details.total',2)
            ->assertJsonMissing(['sku'=>'000A'])->assertJsonPath('details.data.0.units',null);
        $this->getJson("$url?from=2026-02-01&to=2026-02-02")->assertOk()
            ->assertJsonPath('summary.products',3)->assertJsonPath('summary.units',4)
            ->assertJsonPath('details.data.0.sku','000A')->assertJsonPath('details.data.0.units',4);
    }

    public function test_cash_events_are_period_based_paginated_and_keep_unknown_closures(): void
    {
        $f=$this->fixtures(); $url="/api/branches/{$f['branch']}/reports/cash?from=2026-01-02&to=2026-01-02";
        $r=$this->actingAs($f['admin'])->getJson($url)->assertOk()->assertJsonPath('summary.opening.known_amount_cents',25)
            ->assertJsonPath('summary.cash_sale.known_amount_cents',800)->assertJsonPath('summary.in.known_amount_cents',50)
            ->assertJsonPath('summary.out.known_amount_cents',20)->assertJsonPath('summary.closing.unknown_amount_count',1)
            ->assertJsonPath('summary.closing.unknown_difference_count',1)->assertJsonPath('events.total',6);
        $closing=collect($r->json('events.data'))->firstWhere('event_type','closing');
        $this->assertNull($closing['amount_cents']); $this->assertNull($closing['difference_cents']);
        $this->getJson($url.'&type=out&per_page=1')->assertOk()->assertJsonPath('events.total',1)
            ->assertJsonPath('events.data.0.reason','Salida ficticia')->assertJsonPath('summary.cash_sale.known_amount_cents',800);
        $this->getJson("/api/branches/{$f['branch']}/reports/cash?from=2026-01-03&to=2026-01-03")
            ->assertJsonPath('summary.closing.known_difference_cents',-50)->assertJsonPath('summary.closing.unknown_difference_count',0);
    }

    public function test_inventory_and_movements_preserve_modes_and_traceability(): void
    {
        $f=$this->fixtures(); $this->actingAs($f['cashier']); $base="/api/branches/{$f['branch']}";
        $rows=collect($this->getJson("$base/inventory?per_page=100")->assertOk()->json('data'))->keyBy('sku');
        $this->assertSame(4,$rows['000A']['units']); $this->assertNull($rows['ILIM']['units']);
        $this->assertSame('Ilimitado',$rows['ILIM']['label']); $this->assertNull($rows['SIN']['units']);
        $this->assertFalse($rows['SIN']['configured']);
        $this->getJson("$base/reports/inventory-movements?from=2026-01-02&to=2026-01-02&type=sale&product_id={$f['unlimited']}")
            ->assertOk()->assertJsonPath('movements.total',1)->assertJsonPath('movements.data.0.sale_id',$f['saleId'])
            ->assertJsonPath('movements.data.0.quantity_units',2)->assertJsonPath('movements.data.0.units_before',null)
            ->assertJsonPath('movements.data.0.user_id',$f['cashier']->id);
    }

    public function test_permissions_prevent_financial_and_cross_branch_leaks(): void
    {
        $f=$this->fixtures(); $path="/api/branches/{$f['branch']}/reports"; $dates='?from=2026-01-02&to=2026-01-02';
        $this->getJson("$path/sales$dates")->assertUnauthorized();
        $this->actingAs($f['cashier'])->getJson("$path/sales$dates")->assertForbidden();
        $this->getJson("$path/products$dates")->assertForbidden(); $this->getJson("$path/cash$dates")->assertForbidden();
        $this->actingAs($f['admin'])->getJson("/api/branches/{$f['outside']}/reports/sales$dates")->assertForbidden();
        $this->getJson("/api/branches/{$f['outside']}/reports/inventory-movements$dates")->assertForbidden();
    }

    public function test_sqlite_health_is_not_exposed_in_the_test_environment(): void
    {
        $this->getJson('/api/sqlite-temporal-health')->assertNotFound();
    }

    public function test_reports_group_dates_at_the_la_paz_midnight_boundary(): void
    {
        $f=$this->fixtures(); $this->actingAs($f['admin']); $url="/api/branches/{$f['branch']}/reports/sales";
        $this->getJson("$url?from=2026-01-02&to=2026-01-02")->assertOk()
            ->assertJsonPath('details.data.0.sale_date','2026-01-02')->assertJsonPath('summary.total_cents',800);
        $this->getJson("$url?from=2026-01-03&to=2026-01-03")->assertOk()
            ->assertJsonPath('details.data.0.sale_date','2026-01-03')->assertJsonPath('summary.total_cents',50);
    }

    public function test_report_rejects_totals_outside_safe_json_integer_range(): void
    {
        $f=$this->fixtures();
        DB::table('sales')->where('id',$f['saleId'])->update(['total_cents'=>9007199254740991]);
        $this->actingAs($f['admin'])->getJson("/api/branches/{$f['branch']}/reports/sales?from=2026-01-02&to=2026-01-02")
            ->assertUnprocessable()->assertJsonValidationErrors('report');
        DB::table('sales')->whereIn('register_session_id',[$f['session'],$f['legacy']])->update(['total_cents'=>5000000000000000000]);
        $this->getJson("/api/branches/{$f['branch']}/reports/sales?from=2026-01-02&to=2026-01-02")
            ->assertUnprocessable()->assertJsonValidationErrors('report');
    }
}
