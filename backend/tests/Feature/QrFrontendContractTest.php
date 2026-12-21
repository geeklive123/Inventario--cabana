<?php
namespace Tests\Feature;

use App\Models\QrPaymentAttempt;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class QrFrontendContractTest extends TestCase {
    use RefreshDatabase;

    public function test_server_capability_defaults_closed_and_never_enables_real_mode(): void {
        $user=User::factory()->create(['role'=>'cashier']);
        config(['baneco.enabled'=>true,'baneco.pos_enabled'=>false]);
        $this->actingAs($user)->getJson('/api/pos-capabilities')->assertOk()->assertJsonPath('qr_checkout_enabled',false);
        config(['baneco.pos_enabled'=>true]);
        $this->getJson('/api/pos-capabilities')->assertOk()->assertJsonPath('qr_checkout_enabled',true);
        app()->instance('env','local');
        try {
            $this->getJson('/api/pos-capabilities')->assertOk()->assertJsonPath('qr_checkout_enabled',false);
            $this->withSession(['_token'=>'test-csrf'])->withHeader('X-CSRF-TOKEN','test-csrf')->postJson('/api/qr-attempts',[])->assertStatus(503);
        } finally { app()->instance('env','testing'); }
    }
    public function test_frontend_contract_recovery_incidents_and_permissions(): void {
        $cashier=User::factory()->create(['role'=>'cashier']);
        $other=User::factory()->create(['role'=>'cashier']);
        $admin=User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Sucursal ficticia']);
        foreach ([$cashier,$other,$admin] as $user) DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$user->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja ficticia']);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$cashier->id,'opening_cents'=>0,'opened_at'=>now()]);
        $product=DB::table('products')->insertGetId(['sku'=>'000A','name'=>'Ficticio','retail_cents'=>1000,'wholesale_cents'=>800]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>'controlled','units'=>5]);

        $key=(string)Str::uuid();
        $body=['session_id'=>$session,'items'=>[['sku'=>'000A','presentation'=>'unit','quantity'=>3]]];
        $this->actingAs($cashier);
        $response=$this->withHeader('Idempotency-Key',$key)->postJson('/api/qr-attempts',$body)
            ->assertCreated()->assertExactJsonStructure(['id','status','total_cents','currency'])
            ->assertJsonPath('status','prepared')->assertJsonPath('total_cents',2400)->assertJsonPath('currency','BOB');
        $id=$response->json('id');
        $this->withHeader('Idempotency-Key',$key)->postJson('/api/qr-attempts',$body)->assertCreated()->assertHeader('Idempotent-Replay','true')->assertJsonPath('id',$id);
        $this->getJson('/api/qr-attempts/'.$id)->assertOk()->assertJsonStructure(['public_id','status','cart_snapshot'=>['items','lines'],'sale','bank_payment_confirmed','bank_reported_paid'])
            ->assertJsonPath('cart_snapshot.lines.0.sku','000A')->assertJsonMissingPath('bank_evidence')->assertJsonMissingPath('qr_image');
        $this->getJson('/api/register-sessions/'.$session.'/qr-attempts')->assertOk()->assertJsonStructure(['data','current_page','last_page','per_page','total'])->assertJsonPath('data.0.public_id',$id);
        $this->getJson('/api/qr-attempts/'.$id.'/events')->assertOk()->assertJsonPath('data.0.event','created');
        $this->actingAs($other)->getJson('/api/qr-attempts/'.$id)->assertForbidden();
        $this->getJson('/api/admin/branches/'.$branch.'/qr-incidents')->assertForbidden();
        QrPaymentAttempt::where('public_id',$id)->update(['status'=>'review','issue_code'=>'payment_confirmed_reference_unverified']);
        $this->actingAs($admin)->getJson('/api/admin/branches/'.$branch.'/qr-incidents')->assertOk()->assertJsonPath('data.0.public_id',$id);
        $this->getJson('/api/admin/qr-incidents/'.$id)->assertOk()->assertJsonStructure(['attempt','sale_id','bank_reported_paid','bank_payment_confirmed','reference_verified','events']);
        $this->postJson('/api/admin/qr-incidents/'.$id.'/retry',[])->assertUnprocessable()->assertJsonValidationErrors('reason');
        $this->assertDatabaseCount('sales',0);
    }

    public function test_generation_check_and_image_contract_with_fake_http_only(): void {
        config(['baneco.enabled'=>true,'baneco.base_url'=>'https://bank.example.test/','baneco.username'=>'fake','baneco.password'=>'fake',
            'baneco.aes_key'=>'fake','baneco.account_credit'=>'fake','app.key'=>'base64:'.base64_encode(str_repeat('A',32))]);
        Http::preventStrayRequests();
        Http::fake(function (Request $request) {
            if (str_contains($request->url(),'authentication/encrypt')) return Http::response('"fake-encrypted"');
            if (str_contains($request->url(),'authentication/authenticate')) return Http::response(['responseCode'=>0,'token'=>'fake-token']);
            if (str_contains($request->url(),'generateQR')) return Http::response(['responseCode'=>0,'qrId'=>'fake-id','qrImage'=>'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=']);
            if (str_contains($request->url(),'statusQR')) return Http::response(['responseCode'=>0,'statusQrCode'=>'0']);
            return Http::response([],404);
        });
        $user=User::factory()->create(['role'=>'cashier']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Ficticia']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$user->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$user->id,'opening_cents'=>0,'opened_at'=>now()]);
        $product=DB::table('products')->insertGetId(['sku'=>'001','name'=>'Ficticio','retail_cents'=>100,'wholesale_cents'=>80]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>'unlimited','units'=>0]);
        $id=$this->actingAs($user)->withHeader('Idempotency-Key',(string)Str::uuid())->postJson('/api/qr-attempts',
            ['session_id'=>$session,'items'=>[['sku'=>'001','presentation'=>'unit','quantity'=>1]]])->assertCreated()->json('id');
        $this->postJson('/api/qr-attempts/'.$id.'/generate')->assertOk()->assertExactJsonStructure(['id','status','issue_code','image_available','expires_at'])->assertJsonPath('status','pending')->assertJsonPath('expires_at',QrPaymentAttempt::where('public_id',$id)->firstOrFail()->expires_at->toISOString());
        $this->get('/api/qr-attempts/'.$id.'/image')->assertOk()->assertHeader('Content-Type','image/png')->assertHeader('Cache-Control','no-store, private');
        $this->postJson('/api/qr-attempts/'.$id.'/check')->assertOk()->assertExactJsonStructure(['id','status','issue_code','bank_payment_confirmed','bank_reported_paid','sale_id'])->assertJsonPath('status','pending')->assertJsonPath('sale_id',null);
        $this->assertDatabaseCount('sales',0);
    }
}
