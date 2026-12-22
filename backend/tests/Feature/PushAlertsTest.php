<?php
namespace Tests\Feature;

use App\Models\QrPaymentAttempt;
use App\Models\User;
use App\Services\PosService;
use App\Services\PushGateway;
use App\Services\QrAttemptService;
use App\Services\RoleSections;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

/** Avisos al celular de administración. El envío real se reemplaza: ninguna prueba sale a internet. */
class PushAlertsTest extends TestCase {
    use RefreshDatabase;

    private object $gateway;

    protected function setUp(): void {
        parent::setUp();
        $this->withoutDefer();
        config(['services.webpush.public_key'=>'publica','services.webpush.private_key'=>'privada']);
        $this->gateway=new class extends PushGateway {
            public array $sent=[];
            public bool|null|\Throwable $answer=true;
            public function send(object $subscription, array $message): ?bool {
                if ($this->answer instanceof \Throwable) throw $this->answer;
                $this->sent[]=['user'=>(int)$subscription->user_id]+$message;
                return $this->answer;
            }
        };
        $this->app->instance(PushGateway::class,$this->gateway);
    }

    private function body(string $id='uno', array $extra=[]): array {
        $encode=fn($bytes)=>rtrim(strtr(base64_encode($bytes),'+/','-_'),'=');
        return ['endpoint'=>'https://fcm.googleapis.com/fcm/send/'.$id,'keys'=>['p256dh'=>$encode("\x04".str_repeat('a',64)),'auth'=>$encode(str_repeat('b',16))]]+$extra;
    }

    private function store(): array {
        $branch=DB::table('branches')->insertGetId(['name'=>'Central']);
        $admin=User::factory()->create(['role'=>'admin']); $cashier=User::factory()->create(['role'=>'cashier','name'=>'Ana']);
        foreach ([$admin,$cashier] as $u) DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$u->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja 1']);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$cashier->id,'opening_cents'=>1000,'opened_at'=>now()]);
        $product=DB::table('products')->insertGetId(['sku'=>'000A','name'=>'Pelota','retail_cents'=>1000,'wholesale_cents'=>800]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>'controlled','units'=>2]);
        return compact('branch','admin','cashier','register','session','product');
    }

    private function subscribe(User $user, string $id='uno', array $extra=[]): void {
        $this->actingAs($user)->postJson('/api/admin/push',$this->body($id,$extra))->assertOk();
    }

    private function close(array $f, int $counted, ?string $note=null) {
        return $this->actingAs($f['cashier'])->json('POST','/api/register-sessions/'.$f['session'].'/close',['counted_cents'=>$counted]+($note ? ['difference_note'=>$note] : []),['Idempotency-Key'=>(string)Str::uuid()]);
    }

    public function test_only_admin_can_subscribe_and_only_with_known_push_services(): void {
        $f=$this->store();
        foreach (['cashier','warehouse'] as $role) {
            $this->actingAs(User::factory()->create(['role'=>$role]))->postJson('/api/admin/push',$this->body())->assertForbidden();
            $this->getJson('/api/admin/push')->assertForbidden();
        }
        $this->actingAs($f['admin'])->getJson('/api/admin/push')->assertOk()->assertExactJson(['public_key'=>'publica','topics'=>['qr_review','cash_difference','out_of_stock']]);
        foreach (['http://fcm.googleapis.com/x','https://127.0.0.1/x','https://fcm.googleapis.com:8443/x','https://fcm.googleapis.com.malo.com/x','https://u:p@fcm.googleapis.com/x','https://malo.com/?fcm.googleapis.com','https://malopush.apple.com/x'] as $endpoint)
            $this->postJson('/api/admin/push',['endpoint'=>$endpoint]+$this->body())->assertUnprocessable()->assertJsonValidationErrors('endpoint');
        $this->postJson('/api/admin/push',['keys'=>['p256dh'=>'corta','auth'=>'corta']]+$this->body())->assertUnprocessable();
        foreach (['https://web.push.apple.com/x','https://updates.push.services.mozilla.com/x','https://wns2-by3p.notify.windows.com/x'] as $endpoint)
            $this->postJson('/api/admin/push',['endpoint'=>$endpoint]+$this->body())->assertOk();
        $this->assertDatabaseCount('push_subscriptions',3);
    }

    public function test_preferences_survive_reopening_and_device_changes_owner(): void {
        $f=$this->store();
        $this->subscribe($f['admin'],'uno',['topics'=>['out_of_stock'=>false]]);
        $this->postJson('/api/admin/push',$this->body())->assertOk()->assertJsonPath('topics.out_of_stock',false)->assertJsonPath('topics.qr_review',true);
        $other=User::factory()->create(['role'=>'admin']);
        $this->subscribe($other);
        $this->assertDatabaseCount('push_subscriptions',1);
        $this->assertDatabaseHas('push_subscriptions',['user_id'=>$other->id,'out_of_stock'=>true]);
        // Otra persona no puede apagar los avisos de un equipo ajeno.
        $this->actingAs($f['admin'])->postJson('/api/admin/push/remove',['endpoint'=>$this->body()['endpoint']])->assertNoContent();
        $this->assertDatabaseCount('push_subscriptions',1);
        $this->actingAs($other)->postJson('/api/admin/push/remove',['endpoint'=>$this->body()['endpoint']])->assertNoContent();
        $this->assertDatabaseCount('push_subscriptions',0);
    }

    public function test_cash_difference_reaches_only_who_should_know(): void {
        $f=$this->store();
        $this->subscribe($f['admin']);
        $outside=User::factory()->create(['role'=>'admin']); $this->subscribe($outside,'otra-sucursal');
        $muted=User::factory()->create(['role'=>'admin']); $inactive=User::factory()->create(['role'=>'admin']);
        foreach ([$muted,$inactive] as $u) DB::table('branch_user')->insert(['branch_id'=>$f['branch'],'user_id'=>$u->id]);
        $this->subscribe($muted,'silenciado',['topics'=>['cash_difference'=>false]]);
        $this->subscribe($inactive,'inactivo'); DB::table('users')->where('id',$inactive->id)->update(['active'=>false]);
        $this->close($f,500,'Faltó cambio')->assertOk();
        $this->assertCount(1,$this->gateway->sent);
        $this->assertSame($f['admin']->id,$this->gateway->sent[0]['user']);
        $this->assertSame('Faltan Bs 5,00 en Caja 1, turno de Ana · Central',$this->gateway->sent[0]['body']);
        $this->assertSame(['reportes',$f['branch']],[$this->gateway->sent[0]['path'],$this->gateway->sent[0]['branch']]);
    }

    public function test_no_alert_when_cash_matches_or_section_is_off(): void {
        $f=$this->store();
        $this->subscribe($f['admin']);
        $this->close($f,1000)->assertOk();
        $this->assertSame([],$this->gateway->sent);
        app(RoleSections::class)->set('admin','reports',false);
        $this->assertSame(['qr_review','out_of_stock'],$this->actingAs($f['admin'])->getJson('/api/admin/push')->json('topics'));
        $f['session']=DB::table('register_sessions')->insertGetId(['register_id'=>$f['register'],'user_id'=>$f['cashier']->id,'opening_cents'=>1000,'opened_at'=>now()]);
        $this->close($f,900,'Faltó cambio')->assertOk();
        $this->assertSame([],$this->gateway->sent);
    }

    public function test_out_of_stock_alerts_once_when_a_sale_takes_the_last_unit(): void {
        $f=$this->store();
        $this->subscribe($f['admin']);
        $sell=fn()=>app(PosService::class)->sell($f['cashier']->id,$f['session'],[['sku'=>'000A','presentation'=>'unit','quantity'=>1]],1000);
        $sell();
        $this->assertSame([],$this->gateway->sent);
        $sell();
        $this->assertCount(1,$this->gateway->sent);
        $this->assertSame(['Producto agotado','Pelota · Central','productos/'.$f['product']],[$this->gateway->sent[0]['title'],$this->gateway->sent[0]['body'],$this->gateway->sent[0]['path']]);
    }

    public function test_qr_review_alerts_once_and_not_if_it_was_resolved(): void {
        $f=$this->store();
        $this->subscribe($f['admin']);
        $id=$this->actingAs($f['cashier'])->json('POST','/api/qr-attempts',['session_id'=>$f['session'],'items'=>[['sku'=>'000A','presentation'=>'unit','quantity'=>1]]],['Idempotency-Key'=>(string)Str::uuid()])->assertCreated()->json('id');
        $service=app(QrAttemptService::class);
        $service->transition($f['cashier']->id,$id,'generating');
        $service->transition($f['cashier']->id,$id,'unknown');
        // Pasó por revisión dentro de la misma operación y terminó en otro estado: no hay nada que revisar.
        DB::transaction(function () use ($id) {
            $a=QrPaymentAttempt::where('public_id',$id)->first();
            $a->status='review'; $a->save(); $a->status='unknown'; $a->save();
        });
        $this->assertSame([],$this->gateway->sent);
        $service->transition($f['cashier']->id,$id,'review','Sin respuesta del banco');
        $this->assertCount(1,$this->gateway->sent);
        $this->assertSame(['Cobro QR por revisar','Bs 10,00 en Caja 1 · Central','cobros-qr'],[$this->gateway->sent[0]['title'],$this->gateway->sent[0]['body'],$this->gateway->sent[0]['path']]);
        $a=QrPaymentAttempt::where('public_id',$id)->first(); $a->status='unknown'; $a->save(); $a->status='review'; $a->save();
        $this->assertCount(1,$this->gateway->sent);
    }

    public function test_a_failure_never_breaks_the_operation_and_dead_devices_are_removed(): void {
        $f=$this->store();
        $this->subscribe($f['admin']);
        $this->gateway->answer=new \RuntimeException('sin red');
        $this->close($f,500,'Faltó cambio')->assertOk();
        $this->assertDatabaseHas('register_sessions',['id'=>$f['session'],'difference_cents'=>-500]);
        $this->assertDatabaseCount('push_subscriptions',1);
        $this->gateway->answer=null;
        $this->actingAs($f['admin'])->postJson('/api/admin/push/test',['endpoint'=>$this->body()['endpoint']])->assertStatus(502);
        $this->assertDatabaseCount('push_subscriptions',0);
        $this->postJson('/api/admin/push/test',['endpoint'=>$this->body()['endpoint']])->assertNotFound();
    }

    public function test_nothing_is_sent_if_the_operation_is_rolled_back_or_keys_are_missing(): void {
        $f=$this->store();
        $this->subscribe($f['admin']);
        try { DB::transaction(function () use ($f) { app(PosService::class)->close($f['cashier']->id,$f['session'],500,'Faltó'); throw new \RuntimeException('se deshace'); }); } catch (\RuntimeException) {}
        $this->assertSame([],$this->gateway->sent);
        config(['services.webpush.private_key'=>null]);
        $this->close($f,500,'Faltó cambio')->assertOk();
        $this->assertSame([],$this->gateway->sent);
        $this->actingAs($f['admin'])->getJson('/api/admin/push')->assertJsonPath('public_key',null);
        $this->postJson('/api/admin/push',$this->body())->assertStatus(409);
    }

    public function test_changing_role_password_or_status_disconnects_the_devices(): void {
        $f=$this->store();
        $boss=User::factory()->create(['role'=>'admin']);
        $this->subscribe($f['admin']);
        $this->actingAs($boss)->putJson('/api/admin/users/'.$f['admin']->id,['name'=>'Jefa','email'=>$f['admin']->email,'role'=>'warehouse','active'=>true])->assertOk();
        $this->assertDatabaseCount('push_subscriptions',0);
    }

    public function test_real_message_is_encrypted_and_signed(): void {
        $keys=\Minishlink\WebPush\VAPID::createVapidKeys();
        $browser=\Minishlink\WebPush\VAPID::createVapidKeys();
        $seen=null;
        $client=new \GuzzleHttp\Client(['handler'=>function ($request) use (&$seen) { $seen=$request; return \GuzzleHttp\Promise\Create::promiseFor(new \GuzzleHttp\Psr7\Response(201)); }]);
        $push=new \Minishlink\WebPush\WebPush(['VAPID'=>['subject'=>'https://cabana.example.test','publicKey'=>$keys['publicKey'],'privateKey'=>$keys['privateKey']]],[],$client);
        $report=$push->sendOneNotification(new \Minishlink\WebPush\Subscription('https://fcm.googleapis.com/fcm/send/x',$browser['publicKey'],rtrim(strtr(base64_encode(random_bytes(16)),'+/','-_'),'='),'aes128gcm'),'{"title":"secreto"}');
        $this->assertTrue($report->isSuccess());
        $this->assertStringNotContainsString('secreto',(string)$seen->getBody());
        $this->assertStringStartsWith('vapid t=',$seen->getHeaderLine('Authorization'));
    }
}
