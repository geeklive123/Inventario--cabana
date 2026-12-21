<?php
namespace Tests\Security;

use App\Models\QrPaymentAttempt;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class QrBankRobustnessTest extends TestCase {
    use RefreshDatabase;
    private ?string $statusBody=null;

    private function setupBank(int $quantity=3): array {
        config(['baneco.enabled'=>true,'baneco.base_url'=>'https://bank.example.test/',
            'baneco.username'=>'fake-user','baneco.password'=>'fake-password','baneco.aes_key'=>'fake-key','baneco.account_credit'=>'fake-account']);
        Http::preventStrayRequests();
        Http::fake(function (Request $request) {
            $url=$request->url();
            if (str_contains($url,'authentication/encrypt')) return Http::response('"fake-encrypted"',200);
            if (str_contains($url,'authentication/authenticate')) return Http::response(['responseCode'=>0,'token'=>'fake-token'],200);
            if (str_contains($url,'generateQR')) return Http::response(['responseCode'=>0,'qrId'=>'bank-1','qrImage'=>'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII='],200);
            if (str_contains($url,'statusQR')) return Http::response($this->statusBody ?? '{"responseCode":0,"statusQrCode":0}',200);
            return Http::response([],404);
        });
        $user=User::factory()->create(['role'=>'cashier']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$user->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$user->id,'opening_cents'=>0,'opened_at'=>now()]);
        $product=DB::table('products')->insertGetId(['sku'=>'SKU-1','name'=>'Ficticio','retail_cents'=>1000,'wholesale_cents'=>800]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>'controlled','units'=>5]);
        $id=$this->actingAs($user)->withHeader('Idempotency-Key',(string)Str::uuid())->postJson('/api/qr-attempts',[
            'session_id'=>$session,'items'=>[['sku'=>'SKU-1','presentation'=>'unit','quantity'=>$quantity]],
        ])->assertCreated()->json('id');
        return compact('user','session','product','id');
    }

    // Attack: bank (or MITM'd/compromised gateway) returns a non-scalar status; the cast to string throws ErrorException -> HTTP 500 instead of a controlled review state.
    public function test_non_scalar_bank_status_is_handled_without_500(): void {
        $f=$this->setupBank();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertJsonPath('status','pending');
        $this->statusBody='{"responseCode":0,"statusQrCode":[1]}';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','review');
    }

    // Attack: non-scalar responseCode crashes decode() with "Array to string conversion" (500) on check and paidQR reconciliation.
    public function test_non_scalar_response_code_is_handled_without_500(): void {
        $f=$this->setupBank();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertJsonPath('status','pending');
        $this->statusBody='{"responseCode":{"a":0},"statusQrCode":0}';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('issue_code','bank_invalid_response');
    }

    // Attack: prepare QR, sell the same stock in cash (allowed while 'prepared'), then issue the QR: customer pays for goods that no longer exist and the sale can never finalize.
    public function test_generate_rechecks_stock_before_issuing_qr(): void {
        $f=$this->setupBank(3);
        $this->withHeader('Idempotency-Key',(string)Str::uuid())->postJson('/api/sales',['session_id'=>$f['session'],'payment_method'=>'cash','received_cents'=>5000,
            'items'=>[['sku'=>'SKU-1','presentation'=>'unit','quantity'=>3]]])->assertCreated();
        $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>2]);
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertStatus(409);
        $this->assertNull(QrPaymentAttempt::where('public_id',$f['id'])->value('bank_qr_id'));
    }
}
