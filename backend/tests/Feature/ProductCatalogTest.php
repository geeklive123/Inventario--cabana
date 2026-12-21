<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class ProductCatalogTest extends TestCase {
    use RefreshDatabase;

    private function product(array $changes=[]): array {
        return array_replace(['sku'=>'001A','factory_code'=>'REF-09','name'=>'Juguete 100%','description'=>'Descripción',
            'category'=>'Juegos','brand'=>'Prueba','cost_cents'=>123,'retail_cents'=>1001,'wholesale_cents'=>803,
            'image_urls'=>['https://example.test/juguete.png'],'sell_unit'=>true,'sell_dozen'=>true,'sell_box'=>true,
            'units_per_box'=>6,'active'=>true],$changes);
    }
    public function test_admin_manages_products_without_changing_stock_or_historical_sales(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$admin->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $payload=$this->product();
        $result=$this->actingAs($admin)->postJson('/api/admin/products',$payload)->assertCreated()
            ->assertJsonPath('sku','001A')->assertJsonPath('factory_code','REF-09')->assertJsonPath('cost_cents',123)
            ->assertJsonPath('image_urls.0','https://example.test/juguete.png');
        $id=$result->json('id');
        $this->assertDatabaseCount('stocks',0);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$id,'units'=>30]);
        $session=$this->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>0])->assertCreated()->json('session_id');
        $items=[['sku'=>'001A','presentation'=>'unit','quantity'=>3]];
        $sale=$this->postJson('/api/sales',['session_id'=>$session,'payment_method'=>'cash','received_cents'=>10000000,'items'=>$items])->assertCreated()->json('sale_id');
        $edited=$this->product(['sku'=>' 001A ','name'=>'Editado','retail_cents'=>1200,'wholesale_cents'=>900,'cost_cents'=>null,'image_urls'=>[]]);
        $this->putJson("/api/admin/products/$id",$edited)->assertOk()->assertJsonPath('sku',' 001A ')->assertJsonPath('cost_cents',null);
        $this->assertDatabaseHas('sale_lines',['sale_id'=>$sale,'sku'=>'001A','name'=>'Juguete 100%','unit_price_cents'=>803,'units'=>3,'subtotal_cents'=>2409]);
        $this->assertDatabaseHas('stocks',['branch_id'=>$branch,'product_id'=>$id,'units'=>27]);
        $this->getJson("/api/admin/products/$id")->assertOk()->assertJsonPath('name','Editado');
        $this->getJson('/api/admin/products?q=REF-09')->assertOk()->assertJsonCount(1,'data');
        $this->getJson('/api/products?branch_id='.$branch.'&sku='.urlencode(' 001A '))->assertOk()->assertJsonPath('sku',' 001A ')
            ->assertJsonPath('description','Descripción')->assertJsonPath('stock_units',27)->assertJsonMissingPath('cost_cents');
    }
    public function test_catalog_is_branch_scoped_active_only_and_hides_cost(): void {
        $cashier=User::factory()->create(); $branch=DB::table('branches')->insertGetId(['name'=>'A']);
        $other=DB::table('branches')->insertGetId(['name'=>'B']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$cashier->id]);
        $one=DB::table('products')->insertGetId(['sku'=>'001A','factory_code'=>'REF-X','name'=>'Juguete 100%','retail_cents'=>100,'wholesale_cents'=>80,'cost_cents'=>55]);
        $two=DB::table('products')->insertGetId(['sku'=>'002B','name'=>'Otro','retail_cents'=>100,'wholesale_cents'=>80]);
        DB::table('products')->insert(['sku'=>'INACTIVO','name'=>'No vender','retail_cents'=>100,'wholesale_cents'=>80,'active'=>false]);
        DB::table('stocks')->insert([['branch_id'=>$branch,'product_id'=>$one,'units'=>0,'mode'=>'unlimited'],['branch_id'=>$other,'product_id'=>$one,'units'=>9,'mode'=>'controlled']]);
        $this->actingAs($cashier)->getJson("/api/catalog/products?branch_id=$other")->assertForbidden();
        $this->getJson("/api/catalog/products?branch_id=$branch&q=100%25")->assertOk()->assertJsonCount(1,'data')
            ->assertJsonPath('data.0.stock_label','Ilimitado')->assertJsonPath('data.0.stock_units',null)->assertJsonMissingPath('data.0.cost_cents');
        $this->getJson("/api/catalog/products?branch_id=$branch&q=REF-X")->assertOk()->assertJsonPath('data.0.sku','001A');
        $this->getJson("/api/products?branch_id=$branch&sku=001A")->assertOk()->assertJsonPath('stock_mode','unlimited')->assertJsonPath('stock_units',null)->assertJsonMissingPath('cost_cents');
        $this->getJson("/api/catalog/products?branch_id=$branch&q=Otro")->assertOk()->assertJsonPath('data.0.stock_configured',false)->assertJsonPath('data.0.stock_units',0);
        $this->getJson("/api/catalog/products?branch_id=$branch&per_page=1&page=2")->assertOk()->assertJsonCount(1,'data')->assertJsonPath('total',2);
        $next=$this->getJson("/api/catalog/products?branch_id=$branch&per_page=1")->assertOk()->json('next_page_url');
        $this->assertStringContainsString('branch_id='.$branch,$next);
        $this->getJson('/api/admin/products')->assertForbidden();
        $this->postJson('/api/admin/products',$this->product())->assertForbidden();
        $this->assertDatabaseHas('stocks',['branch_id'=>$other,'product_id'=>$one,'units'=>9]);
    }
    public function test_validation_requires_exact_money_and_valid_presentations(): void {
        $this->actingAs(User::factory()->create(['role'=>'admin']));
        foreach ([['sku'=>123],['retail_cents'=>1.25],['retail_cents'=>'100'],['cost_cents'=>-1],
            ['wholesale_cents'=>100000000001],['sell_box'=>true,'units_per_box'=>null],
            ['sell_unit'=>false,'sell_dozen'=>false,'sell_box'=>false],['image_urls'=>['file:///tmp/test']]] as $invalid) {
            $this->postJson('/api/admin/products',$this->product($invalid))->assertUnprocessable();
        }
        $this->postJson('/api/admin/products',$this->product())->assertCreated();
        $this->postJson('/api/admin/products',$this->product())->assertUnprocessable();
        $this->assertDatabaseCount('products',1);
    }
    public function test_server_calculates_public_wholesale_and_presentations_by_sku(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$admin->id]);
        $this->actingAs($admin)->postJson('/api/admin/products',$this->product())->assertCreated();
        $this->postJson('/api/admin/products',$this->product(['sku'=>'B','name'=>'Otro']))->assertCreated();
        foreach ([[1,1001],[2,2002],[3,2409],[4,3212],[2,2002]] as [$quantity,$total]) {
            $this->postJson('/api/quotes',['branch_id'=>$branch,'items'=>[['sku'=>'001A','presentation'=>'unit','quantity'=>$quantity]]])->assertOk()->assertJsonPath('total_cents',$total);
        }
        $this->postJson('/api/quotes',['branch_id'=>$branch,'items'=>[['sku'=>'001A','presentation'=>'unit','quantity'=>2],['sku'=>'B','presentation'=>'unit','quantity'=>1]]])->assertJsonPath('total_cents',3003);
        $this->postJson('/api/quotes',['branch_id'=>$branch,'items'=>[['sku'=>'001A','presentation'=>'box','quantity'=>1]]])->assertJsonPath('lines.0.units',6)->assertJsonPath('total_cents',4818);
        $this->postJson('/api/quotes',['branch_id'=>$branch,'items'=>[['sku'=>'001A','presentation'=>'dozen','quantity'=>1]]])->assertJsonPath('lines.0.units',12)->assertJsonPath('total_cents',9636);
    }
    public function test_admin_uploads_product_image_and_serves_authenticated_media_safely(): void {
        Storage::fake('public');
        $admin=User::factory()->create(['role'=>'admin']);
        $cashier=User::factory()->create(['role'=>'cashier']);

        $pngBytes=base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=',true);
        $validPng=UploadedFile::fake()->createWithContent('juguete-cabana.png',$pngBytes);
        $badPhp=UploadedFile::fake()->create('script.php',4,'application/x-php');

        $this->actingAs($cashier)->post('/api/admin/product-images',['image'=>$validPng],['Accept'=>'application/json'])->assertForbidden();

        $this->actingAs($admin)->post('/api/admin/product-images',['image'=>$badPhp],['Accept'=>'application/json'])->assertUnprocessable();

        $upload=$this->actingAs($admin)->post('/api/admin/product-images',['image'=>$validPng],['Accept'=>'application/json'])
            ->assertCreated()->assertJsonStructure(['url','filename']);

        $url=(string)$upload->json('url');
        $filename=(string)$upload->json('filename');
        $this->assertMatchesRegularExpression('/^[a-f0-9\-]+\.png$/',$filename);
        Storage::disk('public')->assertExists('product-images/'.$filename);

        $created=$this->postJson('/api/admin/products',$this->product(['sku'=>'FOTO-01','image_urls'=>[$url]]))
            ->assertCreated()->assertJsonPath('image_urls.0',$url);
        $this->assertNotEmpty($created->json('id'));

        $this->actingAs($cashier)->get('/media/products/'.$filename)
            ->assertOk()->assertHeader('Content-Type','image/png')->assertHeader('X-Content-Type-Options','nosniff');
    }
}
