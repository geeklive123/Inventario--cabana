<?php
namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

/** Endurecimiento posterior a la revisión QA (contrato fix-plan/CONTRATO.md). */
class QaHardeningTest extends TestCase {
    use RefreshDatabase;

    private function key(): array { return ['Idempotency-Key'=>(string)Str::uuid()]; }

    private function setupPos(): array {
        $cashier=User::factory()->create(['role'=>'cashier','name'=>'Cajera Uno']);
        $admin=User::factory()->create(['role'=>'admin','name'=>'Admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Central']);
        foreach ([$cashier,$admin] as $u) DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$u->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja 1']);
        $product=DB::table('products')->insertGetId(['sku'=>'001A','name'=>'Pelota','retail_cents'=>1000,'wholesale_cents'=>800,
            'sell_unit'=>true,'sell_dozen'=>true,'sell_box'=>true,'units_per_box'=>6]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'units'=>100,'mode'=>'controlled']);
        return [$cashier,$admin,$branch,$register,$product];
    }
    private function open(User $user, int $register, int $opening=0): int {
        return $this->actingAs($user)->postJson('/api/register-sessions',['register_id'=>$register,'opening_cents'=>$opening])->assertCreated()->json('session_id');
    }
    private function sale(int $session, array $items, int $received, array $extra=[]): array {
        return ['session_id'=>$session,'payment_method'=>'cash','received_cents'=>$received,'items'=>$items]+$extra;
    }

    public function test_expected_total_mismatch_returns_409_with_quote_and_records_nothing(): void {
        [$cashier,,$branch,$register]=$this->setupPos();
        $session=$this->open($cashier,$register);
        $items=[['sku'=>'001A','presentation'=>'unit','quantity'=>1]];
        $key=$this->key();
        $this->json('POST','/api/sales',$this->sale($session,$items,2000,['expected_total_cents'=>900]),$key)
            ->assertStatus(409)->assertJsonPath('code','PRICE_CHANGED')
            ->assertJsonPath('message','Los precios cambiaron. Revisa el nuevo total antes de cobrar.')
            ->assertJsonPath('quote.total_cents',1000)->assertJsonPath('quote.lines.0.sku','001A');
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseCount('pos_requests',1); // solo la apertura
        $this->assertDatabaseHas('stocks',['branch_id'=>$branch,'units'=>100]);
        $this->json('POST','/api/sales',$this->sale($session,$items,2000,['expected_total_cents'=>1000]),$this->key())->assertCreated()->assertJsonPath('total_cents',1000);
        // Sin el campo sigue funcionando como antes.
        $this->postJson('/api/sales',$this->sale($session,$items,1000))->assertCreated();
    }

    public function test_sale_lines_store_presentation_and_quantity(): void {
        [$cashier,,,$register]=$this->setupPos();
        $session=$this->open($cashier,$register);
        $sale=$this->postJson('/api/sales',$this->sale($session,[['sku'=>'001A','presentation'=>'box','quantity'=>2]],9600))->assertCreated()->json('sale_id');
        $this->assertDatabaseHas('sale_lines',['sale_id'=>$sale,'presentation'=>'box','presentation_quantity'=>2,'units'=>12]);
        $this->getJson("/api/sales/$sale")->assertOk()->assertJsonPath('lines.0.presentation','box')->assertJsonPath('lines.0.presentation_quantity',2);
        $this->getJson("/api/register-sessions/$session/sales")->assertOk()->assertJsonPath('data.0.lines.0.presentation','box')
            ->assertJsonPath('data.0.lines.0.presentation_quantity',2);
        $mixed=$this->postJson('/api/sales',$this->sale($session,[['sku'=>'001A','presentation'=>'unit','quantity'=>1],['sku'=>'001A','presentation'=>'dozen','quantity'=>1]],10400))->assertCreated()->json('sale_id');
        $this->assertDatabaseHas('sale_lines',['sale_id'=>$mixed,'presentation'=>'unit','presentation_quantity'=>13,'units'=>13]);
        DB::table('sale_lines')->where('sale_id',$sale)->update(['presentation'=>null,'presentation_quantity'=>null]);
        $this->getJson("/api/sales/$sale")->assertOk()->assertJsonPath('lines.0.presentation',null)->assertJsonPath('lines.0.presentation_quantity',null);
    }

    public function test_close_requires_difference_note_only_when_counted_differs(): void {
        [$cashier,,$branch,$register]=$this->setupPos();
        $session=$this->open($cashier,$register,1000);
        $this->postJson("/api/register-sessions/$session/close",['counted_cents'=>900])->assertUnprocessable()
            ->assertJsonPath('errors.difference_note.0','Explica la diferencia entre lo contado y lo esperado.');
        $this->postJson("/api/register-sessions/$session/close",['counted_cents'=>900,'difference_note'=>'  ab  '])->assertUnprocessable()->assertJsonValidationErrors('difference_note');
        $this->postJson("/api/register-sessions/$session/close",['counted_cents'=>900,'difference_note'=>"Bs 1\u{200B} faltante"])->assertUnprocessable()->assertJsonValidationErrors('difference_note');
        $this->postJson("/api/register-sessions/$session/close",['counted_cents'=>900,'difference_note'=>'  Se pagó un taxi  '])->assertOk()
            ->assertJsonPath('difference_cents',-100)->assertJsonPath('difference_note','Se pagó un taxi')->assertJsonPath('forced_close',false);
        $this->getJson("/api/register-sessions/$session")->assertOk()->assertJsonPath('difference_note','Se pagó un taxi')
            ->assertJsonPath('closed_by_user_id',$cashier->id)->assertJsonPath('forced_close',false);
        $second=$this->open($cashier,$register,500);
        $this->postJson("/api/register-sessions/$second/close",['counted_cents'=>500])->assertOk()->assertJsonPath('difference_note',null);
        $this->assertDatabaseHas('register_sessions',['id'=>$session,'difference_note'=>'Se pagó un taxi']);
        $this->assertNotNull($branch);
    }

    public function test_admin_force_close_is_audited_idempotent_and_forbidden_for_cashiers(): void {
        [$cashier,$admin,$branch,$register]=$this->setupPos();
        $session=$this->open($cashier,$register,1000);
        $this->actingAs($admin)->getJson("/api/admin/branches/$branch/registers")->assertOk()
            ->assertJsonPath('0.open_session_id',$session)->assertJsonPath('0.open_session_user_name','Cajera Uno')
            ->assertJsonPath('0.is_open',true);
        $openedAt=$this->getJson("/api/admin/branches/$branch/registers")->json('0.open_session_opened_at');
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/',$openedAt);
        $body=['counted_cents'=>800,'reason'=>'Cajera se retiró sin cerrar'];
        $this->actingAs($cashier)->json('POST',"/api/admin/register-sessions/$session/force-close",$body,$this->key())->assertForbidden();
        $this->actingAs($admin)->json('POST',"/api/admin/register-sessions/$session/force-close",$body)->assertUnprocessable()->assertJsonValidationErrors('idempotency_key');
        $this->json('POST',"/api/admin/register-sessions/$session/force-close",['counted_cents'=>800,'reason'=>'no'],$this->key())->assertUnprocessable()->assertJsonValidationErrors('reason');
        $this->json('POST',"/api/admin/register-sessions/$session/force-close",['counted_cents'=>100000001,'reason'=>'Monto absurdo'],$this->key())->assertUnprocessable()->assertJsonValidationErrors('counted_cents');
        $key=$this->key();
        $this->json('POST',"/api/admin/register-sessions/$session/force-close",$body,$key)->assertOk()->assertHeader('Idempotent-Replay','false')
            ->assertJsonPath('expected_cash_cents',1000)->assertJsonPath('difference_cents',-200)->assertJsonPath('forced_close',true)
            ->assertJsonPath('closed_by_user_id',$admin->id)->assertJsonPath('close_reason','Cajera se retiró sin cerrar');
        $this->json('POST',"/api/admin/register-sessions/$session/force-close",$body,$key)->assertOk()->assertHeader('Idempotent-Replay','true');
        $this->json('POST',"/api/admin/register-sessions/$session/force-close",['counted_cents'=>1,'reason'=>'Otro motivo'],$key)->assertStatus(409);
        $this->json('POST',"/api/admin/register-sessions/$session/force-close",$body,$this->key())->assertUnprocessable();
        $this->assertDatabaseHas('register_sessions',['id'=>$session,'forced_close'=>true,'closed_by_user_id'=>$admin->id,'close_reason'=>'Cajera se retiró sin cerrar','counted_cents'=>800]);
        $this->getJson("/api/register-sessions/$session")->assertOk()->assertJsonPath('forced_close',true)->assertJsonPath('closed_by_user_name','Admin');
        $this->getJson("/api/admin/branches/$branch/registers")->assertOk()->assertJsonPath('0.open_session_id',null)
            ->assertJsonPath('0.open_session_user_name',null)->assertJsonPath('0.open_session_opened_at',null);
        $this->actingAs($cashier)->postJson('/api/sales',$this->sale($session,[['sku'=>'001A','presentation'=>'unit','quantity'=>1]],1000))->assertUnprocessable();
        $this->json('POST','/api/admin/register-sessions/abc/force-close',$body,$this->key())->assertNotFound();
    }

    public function test_admin_password_reset_and_own_password_change(): void {
        [$cashier,$admin]=$this->setupPos();
        $this->actingAs($cashier)->putJson("/api/admin/users/{$admin->id}/password",['password'=>'OtraClaveSegura2026'])->assertForbidden();
        $this->actingAs($admin)->putJson("/api/admin/users/{$cashier->id}/password",['password'=>'corta'])->assertUnprocessable()->assertJsonValidationErrors('password');
        $this->putJson("/api/admin/users/{$cashier->id}/password",['password'=>str_repeat('x',73)])->assertUnprocessable();
        $this->putJson("/api/admin/users/{$cashier->id}/password",['password'=>'            '])->assertUnprocessable();
        $this->putJson('/api/admin/users/999999/password',['password'=>'NuevaClaveSegura2026'])->assertNotFound();
        $this->putJson("/api/admin/users/{$cashier->id}/password",['password'=>'NuevaClaveSegura2026'])->assertNoContent();
        $this->assertTrue(Hash::check('NuevaClaveSegura2026',DB::table('users')->where('id',$cashier->id)->value('password')));
        $this->assertDatabaseMissing('users',['id'=>$cashier->id,'password'=>'NuevaClaveSegura2026']);
        $this->actingAs($cashier->fresh())->putJson('/api/me/password',['current_password'=>'incorrecta','password'=>'MiClavePropia2026!'])
            ->assertUnprocessable()->assertJsonPath('errors.current_password.0','La contraseña actual no es correcta.');
        $this->putJson('/api/me/password',['current_password'=>'NuevaClaveSegura2026','password'=>'corta'])->assertUnprocessable()->assertJsonValidationErrors('password');
        $this->putJson('/api/me/password',['current_password'=>'NuevaClaveSegura2026','password'=>'MiClavePropia2026!'])->assertNoContent();
        $this->assertTrue(Hash::check('MiClavePropia2026!',DB::table('users')->where('id',$cashier->id)->value('password')));
    }

    public function test_inventory_movements_are_idempotent(): void {
        [,$admin,$branch,,$product]=$this->setupPos();
        $this->actingAs($admin);
        $body=['type'=>'entry','quantity'=>5,'reason'=>'Compra'];
        $url="/api/branches/$branch/stocks/$product/movements";
        $this->json('POST',$url,$body)->assertUnprocessable()->assertJsonValidationErrors('idempotency_key');
        $key=$this->key();
        $this->json('POST',$url,$body,$key)->assertCreated()->assertHeader('Idempotent-Replay','false')->assertJsonPath('units',105);
        $this->json('POST',$url,$body,$key)->assertCreated()->assertHeader('Idempotent-Replay','true')->assertJsonPath('units',105);
        $this->json('POST',$url,['type'=>'entry','quantity'=>6,'reason'=>'Compra'],$key)->assertStatus(409);
        $this->assertDatabaseHas('stocks',['branch_id'=>$branch,'product_id'=>$product,'units'=>105]);
        $this->assertSame(1,DB::table('inventory_movements')->where('type','entry')->count());
        $this->json('POST',$url,['type'=>'entry','quantity'=>1,'reason'=>"Compra\u{202E}"],$this->key())->assertUnprocessable()->assertJsonValidationErrors('reason');
    }

    public function test_sku_normalization_and_case_insensitive_uniqueness(): void {
        [,$admin,$branch]=$this->setupPos();
        $this->actingAs($admin);
        $product=fn(array $c=[])=>array_replace(['sku'=>'QA-1','name'=>'Prueba','retail_cents'=>1000,'wholesale_cents'=>900,
            'sell_unit'=>true,'sell_dozen'=>false,'sell_box'=>false,'active'=>true],$c);
        $id=$this->postJson('/api/admin/products',$product(['sku'=>"  0042-qa \u{00A0}"]))->assertCreated()->assertJsonPath('sku','0042-qa')->json('id');
        $this->postJson('/api/admin/products',$product(['sku'=>'0042-QA']))->assertUnprocessable()->assertJsonValidationErrors('sku');
        $this->postJson('/api/admin/products',$product(['sku'=>"00\u{200B}42"]))->assertUnprocessable()->assertJsonValidationErrors('sku');
        $this->postJson('/api/admin/products',$product(['sku'=>"\u{00A0} \t"]))->assertUnprocessable()->assertJsonValidationErrors('sku');
        $this->postJson('/api/admin/products',$product(['sku'=>"X\0Y"]))->assertUnprocessable()->assertJsonValidationErrors('sku');
        $this->postJson('/api/admin/products',$product(['sku'=>'42-qa']))->assertCreated();
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$id,'units'=>1,'mode'=>'controlled']);
        $this->getJson("/api/products?branch_id=$branch&sku=".urlencode(' 0042-qa '))->assertOk()->assertJsonPath('sku','0042-qa');
        // Duplicados heredados (solo difieren en mayúsculas) siguen siendo editables sin cambiar el SKU.
        $legacy=DB::table('products')->insertGetId(['sku'=>'DUP','name'=>'Viejo','retail_cents'=>100,'wholesale_cents'=>80]);
        $legacy2=DB::table('products')->insertGetId(['sku'=>'dup','name'=>'Viejo 2','retail_cents'=>100,'wholesale_cents'=>80]);
        $this->putJson("/api/admin/products/$legacy2",$product(['sku'=>'dup','name'=>'Editado']))->assertOk()->assertJsonPath('name','Editado');
        $this->putJson("/api/admin/products/$legacy2",$product(['sku'=>'Dup']))->assertUnprocessable()->assertJsonValidationErrors('sku');
        $this->assertNotNull($legacy);
    }

    public function test_price_rules_have_spanish_messages(): void {
        $this->actingAs(User::factory()->create(['role'=>'admin']));
        $base=['sku'=>'P-1','name'=>'Prueba','sell_unit'=>true,'sell_dozen'=>false,'sell_box'=>false,'active'=>true];
        $this->postJson('/api/admin/products',$base+['retail_cents'=>0,'wholesale_cents'=>0])->assertUnprocessable()
            ->assertJsonPath('errors.retail_cents.0','El precio público debe ser mayor a cero.');
        $this->postJson('/api/admin/products',$base+['retail_cents'=>1000,'wholesale_cents'=>1001])->assertUnprocessable()
            ->assertJsonPath('errors.wholesale_cents.0','El precio mayorista no puede ser mayor que el precio público.');
        $this->postJson('/api/admin/products',array_replace($base,['retail_cents'=>1000,'wholesale_cents'=>900,'name'=>null]))->assertUnprocessable()
            ->assertJsonPath('errors.name.0','El campo nombre es obligatorio.');
        $this->postJson('/api/admin/products',$base+['retail_cents'=>1000,'wholesale_cents'=>1000])->assertCreated();
    }

    public function test_email_normalization_and_case_insensitive_login(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $this->actingAs($admin);
        $user=['name'=>'  Ana  ','email'=>'  Ana.Perez@Example.TEST ','password'=>'ClaveSegura2026','role'=>'cashier'];
        $id=$this->postJson('/api/admin/users',$user)->assertCreated()->assertJsonPath('email','ana.perez@example.test')->assertJsonPath('name','Ana')->json('id');
        $this->postJson('/api/admin/users',array_replace($user,['email'=>'ANA.PEREZ@example.test']))->assertUnprocessable()->assertJsonValidationErrors('email');
        $this->postJson('/api/admin/users',array_replace($user,['email'=>'otra@example.test','name'=>"An\u{200F}a"]))->assertUnprocessable()->assertJsonValidationErrors('name');
        $this->putJson("/api/admin/users/$id",['name'=>'Ana','email'=>'ANA.perez@EXAMPLE.test','role'=>'cashier','active'=>true])->assertOk()->assertJsonPath('email','ana.perez@example.test');
        auth()->logout();
        $this->postJson('/api/login',['email'=>'ANA.PEREZ@EXAMPLE.TEST','password'=>'ClaveSegura2026'])->assertOk()->assertJsonPath('user.id',$id);
    }

    public function test_branch_and_register_names_are_trimmed_clean_and_unique_ignoring_case(): void {
        [,$admin,$branch]=$this->setupPos();
        $this->actingAs($admin);
        $this->postJson('/api/admin/branches',['name'=>'  central ']) ->assertUnprocessable()->assertJsonPath('errors.name.0','Ya existe una sucursal con ese nombre.');
        $this->postJson('/api/admin/branches',['name'=>"Norte\u{0007}"])->assertUnprocessable()->assertJsonValidationErrors('name');
        $this->postJson('/api/admin/branches',['name'=>'   '])->assertUnprocessable()->assertJsonValidationErrors('name');
        $this->postJson('/api/admin/branches',['name'=>'  Norte  '])->assertCreated()->assertJsonPath('name','Norte');
        $this->postJson("/api/admin/branches/$branch/registers",['name'=>' caja 1 '])->assertUnprocessable()->assertJsonValidationErrors('name');
        $this->postJson("/api/admin/branches/$branch/registers",['name'=>' Caja 2 '])->assertCreated()->assertJsonPath('name','Caja 2');
        $this->putJson("/api/admin/branches/$branch",['name'=>'Central'])->assertOk();
    }

    public function test_operational_caps(): void {
        [$cashier,,$branch,$register]=$this->setupPos();
        $session=$this->open($cashier,$register);
        $one=[['sku'=>'001A','presentation'=>'unit','quantity'=>1]];
        $this->postJson('/api/sales',$this->sale($session,$one,1000+200001))->assertUnprocessable()->assertJsonValidationErrors('received_cents');
        $this->postJson('/api/sales',$this->sale($session,$one,1000+200000))->assertCreated();
        $this->postJson('/api/sales',$this->sale($session,array_fill(0,101,$one[0]),5000000))->assertUnprocessable()->assertJsonValidationErrors('items');
        $this->postJson('/api/sales',$this->sale($session,[['sku'=>'001A','presentation'=>'unit','quantity'=>100001]],5000000))->assertUnprocessable()->assertJsonValidationErrors('items.0.quantity');
        $this->postJson('/api/quotes',['branch_id'=>$branch,'items'=>array_fill(0,101,$one[0])])->assertUnprocessable()->assertJsonValidationErrors('items');
        $this->postJson("/api/register-sessions/$session/movements",['type'=>'in','amount_cents'=>10000001,'reason'=>'Fondo'])->assertUnprocessable()->assertJsonValidationErrors('amount_cents');
        $this->postJson("/api/register-sessions/$session/movements",['type'=>'in','amount_cents'=>10000000,'reason'=>'Fondo'])->assertCreated();
        $this->postJson("/api/register-sessions/$session/close",['counted_cents'=>100000001])->assertUnprocessable()->assertJsonValidationErrors('counted_cents');
    }

    public function test_stock_errors_name_the_product(): void {
        [$cashier,,$branch,$register,$product]=$this->setupPos();
        DB::table('products')->insert(['sku'=>'SIN-STOCK','name'=>'Muñeca','retail_cents'=>500,'wholesale_cents'=>400]);
        DB::table('stocks')->where('product_id',$product)->update(['units'=>1]);
        $session=$this->open($cashier,$register);
        $this->postJson('/api/sales',$this->sale($session,[['sku'=>'001A','presentation'=>'unit','quantity'=>2]],2000))->assertUnprocessable()
            ->assertJsonPath('errors.pos.0','Stock insuficiente para «Pelota» (SKU «001A»): disponible 1, solicitado 2 unidades.');
        $this->postJson('/api/sales',$this->sale($session,[['sku'=>'SIN-STOCK','presentation'=>'unit','quantity'=>1]],500))->assertUnprocessable()
            ->assertJsonPath('errors.pos.0','«Muñeca» (SKU «SIN-STOCK») no está configurado en esta sucursal.');
        $this->postJson('/api/sales',$this->sale($session,[['sku'=>'NO-EXISTE','presentation'=>'unit','quantity'=>1]],500))->assertUnprocessable()
            ->assertJsonPath('errors.pos.0','SKU no disponible: «NO-EXISTE».');
        $this->assertNotNull($branch);
    }

    public function test_non_numeric_ids_return_404_and_bad_query_params_422(): void {
        [$cashier,$admin,$branch]=$this->setupPos();
        $this->actingAs($admin);
        foreach (['/api/sales/abc','/api/register-sessions/1x','/api/branches/abc/inventory','/api/admin/products/abc',
            '/api/sales/99999999999999999999999','/api/branches/1.5/reports/sales?from=2026-01-01&to=2026-01-02'] as $url) {
            $this->getJson($url)->assertNotFound();
        }
        $this->putJson('/api/admin/users/abc/password',['password'=>'ClaveSegura2026'])->assertNotFound();
        $this->getJson("/api/branches/$branch/reports/sales?from[]=x&to=2026-01-02")->assertUnprocessable()->assertJsonValidationErrors('from');
        $this->getJson("/api/branches/$branch/reports/sales?from=2026-01-01&to=2026-01-02&page=99999999999")->assertUnprocessable()->assertJsonValidationErrors('page');
        $this->getJson("/api/branches/$branch/inventory?page[]=1")->assertUnprocessable();
        $this->getJson('/api/admin/products?page=10001')->assertUnprocessable();
        $this->assertNotNull($cashier);
    }

    public function test_unauthenticated_requests_get_401_json(): void {
        $this->getJson('/api/me')->assertUnauthorized()->assertJsonStructure(['message']);
        $this->get('/media/products/0b6f3c1e-7d2a-4c1b-9e8f-1a2b3c4d5e6f.png',['Accept'=>'image/avif,image/webp,*/*'])->assertUnauthorized()
            ->assertHeader('Content-Type','application/json');
        $this->get('/api/branches',['Accept'=>'text/html'])->assertUnauthorized();
    }

    public function test_login_limiter_counts_failures_per_email_and_ip(): void {
        $a=User::factory()->create(['email'=>'a@example.test','password'=>Hash::make('ClaveSeguraA2026')]);
        $b=User::factory()->create(['email'=>'b@example.test','password'=>Hash::make('ClaveSeguraB2026')]);
        // Cuatro fallos y un acierto reinician el contador.
        for ($i=0;$i<4;$i++) $this->postJson('/api/login',['email'=>'a@example.test','password'=>'mala'])->assertUnprocessable();
        $this->postJson('/api/login',['email'=>'A@example.test','password'=>'ClaveSeguraA2026'])->assertOk();
        auth()->logout();
        for ($i=0;$i<5;$i++) $this->postJson('/api/login',['email'=>'a@example.test','password'=>'mala'])->assertUnprocessable();
        $this->postJson('/api/login',['email'=>'A@EXAMPLE.TEST','password'=>'ClaveSeguraA2026'])->assertStatus(429)->assertJsonStructure(['message']);
        // Otra cajera desde la misma IP no queda bloqueada.
        $this->postJson('/api/login',['email'=>'b@example.test','password'=>'ClaveSeguraB2026'])->assertOk()->assertJsonPath('user.id',$b->id);
        $this->assertNotNull($a);
    }

    public function test_image_upload_is_reencoded_relative_and_size_limited(): void {
        Storage::fake('public');
        $this->actingAs(User::factory()->create(['role'=>'admin']));
        $gd=imagecreatetruecolor(8,8); ob_start(); imagepng($gd); $png=ob_get_clean();
        $polyglot=UploadedFile::fake()->createWithContent('foto.png',$png.'<?php echo "x"; ?>');
        $upload=$this->post('/api/admin/product-images',['image'=>$polyglot],['Accept'=>'application/json'])->assertCreated();
        $this->assertMatchesRegularExpression('~^/media/products/[0-9a-f\-]{36}\.png$~',$upload->json('url'));
        $stored=Storage::disk('public')->get('product-images/'.$upload->json('filename'));
        $this->assertStringNotContainsString('<?php',$stored);
        $this->assertNotFalse(imagecreatefromstring($stored));
        $big=imagecreatetruecolor(4001,10); ob_start(); imagepng($big); $bigPng=ob_get_clean();
        $this->post('/api/admin/product-images',['image'=>UploadedFile::fake()->createWithContent('big.png',$bigPng)],['Accept'=>'application/json'])
            ->assertUnprocessable()->assertJsonValidationErrors('image');
        $this->post('/api/admin/product-images',['image'=>UploadedFile::fake()->createWithContent('falsa.png','GIF89a<?php ?>')],['Accept'=>'application/json'])
            ->assertUnprocessable();
    }
}
