<?php
namespace Tests\Feature;
use Tests\TestCase;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use App\Services\PosService;
use Illuminate\Validation\ValidationException;

class PosServiceTest extends TestCase {
    use RefreshDatabase;
    public function test_prices_stock_and_individual_registers(): void {
        $u=DB::table('users')->insertGetId(['name'=>'Prueba','email'=>'prueba@example.test','password'=>'test']);
        $b=DB::table('branches')->insertGetId(['name'=>'Sucursal prueba']);
        DB::table('branch_user')->insert(['branch_id'=>$b,'user_id'=>$u]);
        $r=DB::table('registers')->insertGetId(['branch_id'=>$b,'name'=>'Caja 1']);
        $p=DB::table('products')->insertGetId(['sku'=>'001A','name'=>'Juguete prueba','retail_cents'=>1000,'wholesale_cents'=>800,'sell_unit'=>true,'sell_dozen'=>true]);
        DB::table('stocks')->insert(['branch_id'=>$b,'product_id'=>$p,'units'=>10]);
        $service=app(PosService::class); $s=$service->open($u,$r,1000);
        $line=fn($n)=>[['sku'=>'001A','presentation'=>'unit','quantity'=>$n]];
        $this->assertSame(1000,$service->quote($b,$line(1))['total_cents']);
        $this->assertSame(2000,$service->quote($b,$line(2))['total_cents']);
        $this->assertSame(2400,$service->quote($b,$line(3))['total_cents']);
        $this->assertSame(3200,$service->quote($b,$line(4))['total_cents']);
        $service->sell($u,$s,$line(3),10000);
        $this->assertEquals(7,DB::table('stocks')->where('product_id',$p)->value('units'));
        try { $service->sell($u,$s,$line(8),10000); $this->fail('Stock insuficiente aceptado'); } catch (ValidationException $e) { $this->assertEquals(7,DB::table('stocks')->where('product_id',$p)->value('units')); }
        $this->assertSame(3400,$service->close($u,$s,3400)['expected_cash_cents']);
    }
}
