<?php
namespace Tests\Feature;

use App\Models\QrPaymentAttempt;
use App\Models\User;
use App\Services\BancoEconomicoAdapter;
use App\Services\QrBankException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class QrBankAdapterTest extends TestCase {
    use RefreshDatabase;
    private string $bankStatus='0';
    private string $amount='24.00';
    private string $bankId='bank-1';
    private string $generatedId='bank-1';
    private string $currency='BOB';
    private bool $authFail=false;
    private bool $generationTimeout=false;
    private bool $status401=false;
    private bool $networkDown=false;
    private bool $invalidImage=false;
    private bool $generate401=false;
    private bool $numericAmount=false;
    private bool $shortToken=false;
    private int $authCount=0;
    private int $generateCount=0;

    private function setupBank(): array {
        config(['baneco.enabled'=>true,'baneco.base_url'=>'https://bank.example.test/',
            'baneco.username'=>'fake-user','baneco.password'=>'fake-password','baneco.aes_key'=>'fake-key','baneco.account_credit'=>'fake-account',
            'app.key'=>'base64:'.base64_encode(str_repeat('A',32))]);
        Http::preventStrayRequests();
        Http::fake(function (Request $request) {
            $url=$request->url();
            if (str_contains($url,'authentication/encrypt')) return Http::response('"fake-encrypted"',200);
            if (str_contains($url,'authentication/authenticate')) {
                $this->authCount++;
                $token=$this->shortToken ? 'fake.'.rtrim(strtr(base64_encode(json_encode(['exp'=>time()+61])),'+/','-_'),'=').'.fake' : 'fake-token';
                return Http::response($this->authFail ? ['responseCode'=>1] : ['responseCode'=>0,'token'=>$token],200);
            }
            if (str_contains($url,'generateQR')) {
                $this->generateCount++;
                if ($this->generationTimeout) throw new ConnectionException('fake timeout');
                if ($this->generate401) return Http::response([],401);
                $png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
                return Http::response(['responseCode'=>0,'qrId'=>$this->generatedId,'qrImage'=>$this->invalidImage ? 'bad-image' : $png],200);
            }
            if (str_contains($url,'statusQR')) {
                if ($this->networkDown) throw new ConnectionException('fake network failure');
                if ($this->status401) { $this->status401=false; return Http::response([],401); }
                if ($this->numericAmount) return Http::response('{"responseCode":0,"statusQrCode":1,"payment":{"amount":24.00,"currency":"BOB","qrId":"bank-1","transactionId":"fake-payment-1"}}',200);
                return Http::response(['responseCode'=>0,'statusQrCode'=>$this->bankStatus,'payment'=>['amount'=>$this->amount,'currency'=>$this->currency,'qrId'=>$this->bankId,'transactionId'=>'fake-payment-1']],200);
            }
            return Http::response([],404);
        });
        $user=User::factory()->create(['role'=>'cashier']); $other=User::factory()->create(['role'=>'cashier']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        foreach ([$user,$other] as $u) DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$u->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$user->id,'opening_cents'=>0,'opened_at'=>now()]);
        $product=DB::table('products')->insertGetId(['sku'=>'SKU-1','name'=>'Ficticio','retail_cents'=>1000,'wholesale_cents'=>800]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>'controlled','units'=>5]);
        $id=$this->actingAs($user)->withHeader('Idempotency-Key',(string)Str::uuid())->postJson('/api/qr-attempts',[
            'session_id'=>$session,'items'=>[['sku'=>'SKU-1','presentation'=>'unit','quantity'=>3]],
        ])->assertCreated()->json('id');
        return compact('user','other','branch','session','product','id');
    }

    public function test_generation_pending_and_confirmed_preserve_payment_without_creating_sale(): void {
        $f=$this->setupBank();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','pending')->assertJsonPath('image_available',true);
        $this->get('/api/qr-attempts/'.$f['id'].'/image')->assertOk()->assertHeader('Content-Type','image/png');
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','pending');
        QrPaymentAttempt::where('public_id',$f['id'])->update(['last_checked_at'=>now()->subMinute()]);
        $this->bankStatus='1';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','review')->assertJsonPath('bank_payment_confirmed',true);
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','review');
        $this->getJson('/api/qr-attempts/'.$f['id'])->assertOk()->assertJsonPath('bank_payment_confirmed',true)->assertJsonPath('bank_reported_paid',true)->assertJsonMissingPath('bank_evidence');
        $attempt=QrPaymentAttempt::where('public_id',$f['id'])->firstOrFail();
        $this->assertFalse($attempt->bank_evidence['reference_verified']);
        $this->assertSame('fake-payment-1',$attempt->bank_payment_id);
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseCount('inventory_movements',0);
        $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>5]);
        $this->assertSame(1,$this->generateCount);
    }

    public function test_authentication_failure_and_generation_timeout_never_repeat_generation(): void {
        $f=$this->setupBank(); $this->authFail=true;
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','unknown');
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','unknown');
        $this->assertSame(0,$this->generateCount); $this->assertDatabaseCount('sales',0);
    }

    public function test_timeout_after_send_is_uncertain_and_recovery_does_not_generate_again(): void {
        $f=$this->setupBank(); $this->generationTimeout=true;
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','unknown');
        $this->getJson('/api/qr-attempts/'.$f['id'])->assertOk()->assertJsonPath('status','unknown');
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','unknown');
        $this->assertSame(1,$this->generateCount); $this->assertDatabaseCount('sales',0);
    }

    public function test_interrupted_generation_is_recovered_as_unknown_without_resending(): void {
        $f=$this->setupBank();
        QrPaymentAttempt::where('public_id',$f['id'])->update(['status'=>'generating','send_phase'=>'send_armed','updated_at'=>now()->subMinutes(4)]);
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','unknown')->assertJsonPath('issue_code','interrupted_generation');
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertJsonPath('status','unknown');
        $this->assertSame(0,$this->generateCount); $this->assertDatabaseCount('sales',0);
    }

    public function test_mismatched_amount_or_qr_enters_review(): void {
        $f=$this->setupBank(); $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $this->bankStatus='1'; $this->amount='23.99';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','review')->assertJsonPath('issue_code','bank_payment_mismatch')->assertJsonPath('bank_reported_paid',true);
        $this->assertSame('23.99',QrPaymentAttempt::where('public_id',$f['id'])->firstOrFail()->bank_evidence['observed_amount']);
        $this->assertDatabaseCount('sales',0);
    }

    public function test_wrong_identifier_is_not_confirmed(): void {
        $f=$this->setupBank(); $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $this->bankStatus='1'; $this->bankId='wrong-id';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','review')->assertJsonPath('bank_payment_confirmed',false);
    }

    public function test_wrong_currency_is_not_confirmed(): void {
        $f=$this->setupBank(); $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $this->bankStatus='1'; $this->currency='USD';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','review')->assertJsonPath('bank_payment_confirmed',false);
    }

    public function test_numeric_json_amount_is_compared_exactly_without_float(): void {
        $f=$this->setupBank(); $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $this->numericAmount=true;
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('bank_payment_confirmed',true)->assertJsonPath('status','review');
        $this->assertDatabaseCount('sales',0);
    }

    public function test_unstubbed_bank_request_cannot_access_the_network(): void {
        $f=$this->setupBank(); Http::swap(new \Illuminate\Http\Client\Factory()); Http::fake([]);
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','unknown');
        $this->assertSame(0,$this->generateCount); $this->assertDatabaseCount('sales',0);
    }

    public function test_same_bank_payment_on_two_attempts_is_preserved_for_review(): void {
        $f=$this->setupBank(); $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk(); $this->bankStatus='1';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertJsonPath('status','review');
        $r=DB::table('registers')->insertGetId(['branch_id'=>$f['branch'],'name'=>'Otra caja']);
        $s=DB::table('register_sessions')->insertGetId(['register_id'=>$r,'user_id'=>$f['other']->id,'opening_cents'=>0,'opened_at'=>now()]);
        $id=$this->actingAs($f['other'])->withHeader('Idempotency-Key',(string)Str::uuid())->postJson('/api/qr-attempts',[
            'session_id'=>$s,'items'=>[['sku'=>'SKU-1','presentation'=>'unit','quantity'=>3]],
        ])->assertCreated()->json('id');
        $this->generatedId='bank-2'; $this->bankId='bank-2';
        $this->postJson('/api/qr-attempts/'.$id.'/generate')->assertJsonPath('status','pending');
        $this->postJson('/api/qr-attempts/'.$id.'/check')->assertJsonPath('status','review')->assertJsonPath('issue_code','bank_payment_id_collision');
        $this->assertDatabaseCount('sales',0);
    }

    public function test_expiry_is_not_treated_as_payment_or_cancelled(): void {
        $f=$this->setupBank(); $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        QrPaymentAttempt::where('public_id',$f['id'])->update(['expires_at'=>now()->subMinute()]);
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','review')->assertJsonPath('issue_code','expiry_unconfirmed');
        $this->assertDatabaseCount('sales',0);
    }

    public function test_expired_token_refreshes_status_query_and_unauthorized_access_is_denied(): void {
        $f=$this->setupBank();
        $this->actingAs($f['other'])->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertForbidden();
        $this->actingAs($f['user'])->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $this->status401=true;
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','pending');
        $this->assertSame(2,$this->authCount);
        $this->actingAs($f['other'])->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertForbidden();
    }

    public function test_token_cache_expires_and_authenticates_again(): void {
        $f=$this->setupBank(); $this->shortToken=true;
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','pending');
        $this->travel(2)->seconds();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','pending');
        $this->assertSame(2,$this->authCount); $this->travelBack();
    }

    public function test_network_is_disabled_outside_testing_even_when_enabled(): void {
        $f=$this->setupBank(); app()->detectEnvironment(fn ()=>'production');
        try { app(BancoEconomicoAdapter::class)->generate(QrPaymentAttempt::where('public_id',$f['id'])->firstOrFail()); $this->fail('La red bancaria debe estar bloqueada.'); }
        catch (QrBankException $e) { $this->assertSame('bank_disabled',$e->issue); }
        $this->assertSame(0,$this->generateCount);
    }

    public function test_lost_network_during_status_preserves_pending_and_no_sale(): void {
        $f=$this->setupBank(); $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $this->networkDown=true;
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','pending')->assertJsonPath('issue_code','bank_unreachable');
        $this->assertDatabaseCount('sales',0);
    }

    public function test_generation_401_is_uncertain_and_not_replayed(): void {
        $f=$this->setupBank(); $this->generate401=true;
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','unknown');
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','unknown');
        $this->assertSame(1,$this->generateCount);
    }

    public function test_invalid_image_preserves_known_qr_id_for_recovery(): void {
        $f=$this->setupBank(); $this->invalidImage=true;
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','unknown');
        $this->assertDatabaseHas('qr_payment_attempts',['public_id'=>$f['id'],'bank_qr_id'=>'bank-1']);
        $this->bankStatus='1';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','review')->assertJsonPath('bank_payment_confirmed',true);
        $this->assertDatabaseCount('sales',0);
    }
}
