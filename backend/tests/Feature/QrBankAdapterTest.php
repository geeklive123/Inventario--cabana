<?php
namespace Tests\Feature;

use App\Models\QrPaymentAttempt;
use App\Models\User;
use App\Services\BancoEconomicoAdapter;
use App\Services\QrBankException;
use App\Services\QrReferenceVerifier;
use App\Services\QrSaleFinalizer;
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
    private bool $cancelTimeout=false;
    private bool $cancelPaidRace=false;
    private bool $generationTimeout=false;
    private bool $status401=false;
    private bool $networkDown=false;
    private bool $invalidImage=false;
    private bool $generate401=false;
    private bool $numericAmount=false;
    private bool $shortToken=false;
    private bool $wrongReference=false;
    private bool $officialArray=false;
    private int $authCount=0;
    private int $generateCount=0;

    private function setupBank(int $quantity=3,string $mode='controlled'): array {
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
            if (str_contains($url,'cancelQR')) {
                if ($this->cancelTimeout) throw new ConnectionException('fake timeout');
                $this->bankStatus=$this->cancelPaidRace ? '1' : '9';
                return Http::response(['responseCode'=>0],200);
            }
            if (str_contains($url,'paidQR/20260101')) return Http::response(['responseCode'=>0,'paymentList'=>[
                ['qrId'=>'bank-1','transactionId'=>'pago-ficticio','currency'=>'BOB','amount'=>'24.00','paymentDate'=>'2026-01-01','paymentTime'=>'12:00:00','extra'=>'ignorar']
            ]],200);            if (str_contains($url,'statusQR')) {
                if ($this->networkDown) throw new ConnectionException('fake network failure');
                if ($this->status401) { $this->status401=false; return Http::response([],401); }
                if ($this->numericAmount) return Http::response('{"responseCode":0,"statusQrCode":1,"payment":{"amount":24.00,"currency":"BOB","qrId":"bank-1","transactionId":"fake-payment-1"}}',200);
                if ($this->officialArray) return Http::response(['responseCode'=>0,'statusQrCode'=>$this->bankStatus,'payment'=>[['amount'=>$this->amount,'currency'=>$this->currency,'qrId'=>$this->bankId,'transactionId'=>'bank-transaction-distinct']]],200);
                $ref=$this->wrongReference ? 'incorrecta' : QrPaymentAttempt::where('bank_qr_id',$this->bankId)->value('commercial_reference');
                return Http::response(['responseCode'=>0,'statusQrCode'=>$this->bankStatus,'payment'=>['amount'=>$this->amount,'currency'=>$this->currency,'qrId'=>$this->bankId,'transactionId'=>'fake-payment-1','commercialReference'=>$ref]],200);
            }
            return Http::response([],404);
        });
        $user=User::factory()->create(['role'=>'cashier']); $other=User::factory()->create(['role'=>'cashier']); $admin=User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        foreach ([$user,$other,$admin] as $u) DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$u->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$user->id,'opening_cents'=>0,'opened_at'=>now()]);
        $product=DB::table('products')->insertGetId(['sku'=>'SKU-1','name'=>'Ficticio','retail_cents'=>1000,'wholesale_cents'=>800]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>$mode,'units'=>$mode==='unlimited' ? 0 : 5]);
        $id=$this->actingAs($user)->withHeader('Idempotency-Key',(string)Str::uuid())->postJson('/api/qr-attempts',[
            'session_id'=>$session,'items'=>[['sku'=>'SKU-1','presentation'=>'unit','quantity'=>$quantity]],
        ])->assertCreated()->json('id');
        return compact('user','other','admin','branch','session','product','id');
    }

    private function rejectCorrelationForTest(): void {
        app()->instance(QrReferenceVerifier::class,new class extends QrReferenceVerifier {
            public function verify(QrPaymentAttempt $attempt,array $bankResult): bool { return false; }
        });
    }
    private function trustOnlyFictitiousCorrelation(): void {
        app()->instance(QrReferenceVerifier::class,new class extends QrReferenceVerifier {
            public function verify(QrPaymentAttempt $attempt,array $bankResult): bool {
                return isset($bankResult['commercial_reference']) && $bankResult['commercial_reference']===$attempt->commercial_reference;
            }
        });
    }

    public function test_cancel_checks_before_and_after_and_preserves_uncertainty(): void {
        $f=$this->setupBank();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertJsonPath('status','pending');
        $this->actingAs($f['other'])->postJson('/api/qr-attempts/'.$f['id'].'/cancel-bank')->assertForbidden();
        $this->actingAs($f['user'])->postJson('/api/qr-attempts/'.$f['id'].'/cancel-bank')->assertOk()->assertJsonPath('status','cancelled');
        $this->assertDatabaseHas('qr_attempt_events',['event'=>'cancellation_checked','to_status'=>'cancelled']);
        $this->assertDatabaseCount('sales',0);
    }
    public function test_cancel_timeout_keeps_attempt_active_and_blocks_new_charge(): void {
        $f=$this->setupBank(); $this->cancelTimeout=true;
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/cancel-bank')->assertJsonPath('status','unknown')->assertJsonPath('issue_code','cancellation_unconfirmed');
        $this->postJson('/api/qr-attempts/'.$f['id'].'/cancel-bank')->assertStatus(409);
        $this->withHeader('Idempotency-Key',(string)Str::uuid())->postJson('/api/qr-attempts',['session_id'=>$f['session'],'items'=>[['sku'=>'SKU-1','presentation'=>'unit','quantity'=>1]]])->assertStatus(409);
        $this->withHeader('Idempotency-Key',(string)Str::uuid())->postJson('/api/sales',['session_id'=>$f['session'],'payment_method'=>'cash','received_cents'=>1000,
            'items'=>[['sku'=>'SKU-1','presentation'=>'unit','quantity'=>1]]])->assertStatus(422);
        $this->assertDatabaseCount('sales',0);
    }
    public function test_payment_during_cancellation_is_retained_for_review(): void {
        $f=$this->setupBank(); $this->cancelPaidRace=true;
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/cancel-bank')->assertJsonPath('status','review')->assertJsonPath('issue_code','payment_during_cancellation');
        $attempt=QrPaymentAttempt::where('public_id',$f['id'])->firstOrFail();
        $this->assertTrue($attempt->bank_evidence['confirmed']);
        $this->assertDatabaseCount('sales',0);
    }
    public function test_manual_reconciliation_classifies_late_duplicate_and_unassociated(): void {
        $f=$this->setupBank();
        QrPaymentAttempt::where('public_id',$f['id'])->update(['bank_qr_id'=>'late-qr','expires_at'=>'2025-12-31 23:00:00']);
        $payments=[
            ['qrId'=>'late-qr','transactionId'=>'pago-uno','currency'=>'BOB','amount'=>'24.00','paymentDate'=>'2026-01-01','paymentTime'=>'12:00:00'],
            ['qrId'=>'otro-qr','transactionId'=>'pago-doble','currency'=>'BOB','amount'=>'1.00','paymentDate'=>'2026-01-01','paymentTime'=>'12:00:00'],
            ['qrId'=>'otro-qr-2','transactionId'=>'pago-doble','currency'=>'BOB','amount'=>'1.00','paymentDate'=>'2026-01-01','paymentTime'=>'12:00:00'],
            ['qrId'=>'desconocido','transactionId'=>'pago-tres','currency'=>'BOB','amount'=>'1.00','paymentDate'=>'2026-01-01','paymentTime'=>'12:00:00'],
        ];
        app()->instance(BancoEconomicoAdapter::class,new class($payments) extends BancoEconomicoAdapter {
            public function __construct(private array $fixture) {}
            public function paidOn(string $date): array { return $this->fixture; }
        });
        $this->actingAs($f['admin'])->postJson('/api/admin/branches/'.$f['branch'].'/qr-reconciliations',['date'=>'2026-01-01','reason'=>'Revisión ficticia'])
            ->assertOk()->assertJsonPath('items.0.classification','late')->assertJsonPath('items.1.classification','duplicate')
            ->assertJsonPath('items.2.classification','duplicate')->assertJsonPath('items.3.classification','unassociated');
        $this->assertDatabaseCount('sales',0);
    }
    public function test_manual_reconciliation_is_admin_audited_and_does_not_finalize(): void {
        $f=$this->setupBank();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $path='/api/admin/branches/'.$f['branch'].'/qr-reconciliations';
        $this->postJson($path,['date'=>'2026-01-01','reason'=>'Revisión ficticia'])->assertForbidden();
        $this->actingAs($f['admin'])->postJson($path,['date'=>'2026-01-01','reason'=>'Revisión ficticia'])
            ->assertOk()->assertJsonPath('items.0.classification','pending')->assertJsonPath('items.0.attempt_id',$f['id']);
        $this->assertDatabaseHas('qr_reconciliation_runs',['user_id'=>$f['admin']->id,'branch_id'=>$f['branch'],'reason'=>'Revisión ficticia']);
        $this->assertDatabaseCount('sales',0);
    }
    public function test_cancel_and_paid_list_are_simulated_and_do_not_finalize_sales(): void {
        $f=$this->setupBank();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $attempt=QrPaymentAttempt::where('public_id',$f['id'])->firstOrFail();
        $adapter=app(BancoEconomicoAdapter::class);
        $adapter->cancel($attempt);
        $payments=$adapter->paidOn('20260101');
        $this->assertCount(1,$payments);
        $this->assertSame('bank-1',$payments[0]['qrId']);
        $this->assertSame('24.00',$payments[0]['amount']);
        $this->assertArrayNotHasKey('extra',$payments[0]);
        $this->assertDatabaseCount('sales',0);
        $this->assertDatabaseHas('qr_payment_attempts',['id'=>$attempt->id,'status'=>'pending']);
        try { $adapter->paidOn('20260230'); $this->fail('Fecha inválida aceptada'); }
        catch (QrBankException $e) { $this->assertSame('invalid_paid_date',$e->issue); }
    }
    public function test_check_does_not_contact_bank_when_attempt_is_already_locked(): void {
        $f=$this->setupBank();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $attempt=QrPaymentAttempt::where('public_id',$f['id'])->firstOrFail();
        $lock=\Illuminate\Support\Facades\Cache::lock('cabana:qr:check:'.$attempt->id,30);
        $this->assertTrue($lock->get());
        try {
            $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','pending');
            $this->assertNull($attempt->fresh()->last_checked_at);
        } finally { $lock->release(); }
    }
    public function test_settings_cannot_change_while_qr_attempt_is_active(): void {
        $f=$this->setupBank();
        $f['admin']->password='identidad-falsa'; $f['admin']->can_manage_bank_settings=true; $f['admin']->save();
        $this->actingAs($f['admin'])->putJson('/api/admin/bank-settings',[
            'environment'=>'production','base_url'=>'https://apimkt.baneco.com.bo/ApiGateway/',
            'username'=>'ficticio','password'=>'ficticia','aes_key'=>'ficticia','account_credit'=>'ficticia','current_password'=>'identidad-falsa',
        ])->assertUnprocessable();
        $this->assertDatabaseCount('bank_settings',0);
    }
    public function test_adapter_uses_saved_encrypted_settings_in_testing(): void {
        $f=$this->setupBank();
        $stored=new \App\Models\BankSetting; $stored->id=1; $stored->environment='certification';
        $stored->base_url='https://stored-bank.example.test/'; $stored->credentials=['username'=>'u-ficticio','password'=>'p-ficticio','aes_key'=>'k-ficticia','account_credit'=>'c-ficticia','branch_code'=>''];
        $stored->enabled=false; $stored->save();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','pending');
        Http::assertSent(fn(Request $r)=>str_starts_with($r->url(),'https://stored-bank.example.test/') && str_contains($r->url(),'generateQR'));
    }
    public function test_branch_code_accepts_five_characters_and_rejects_six_before_network(): void {
        $f=$this->setupBank();
        $attempt=QrPaymentAttempt::where('public_id',$f['id'])->firstOrFail();
        config(['baneco.branch_code'=>'ABCDEF']);
        try { app(BancoEconomicoAdapter::class)->generate($attempt); $this->fail('Código largo aceptado'); }
        catch (QrBankException $e) { $this->assertSame('invalid_branch_code',$e->issue); }
        config(['baneco.branch_code'=>'ABCDE']);
        try { app(BancoEconomicoAdapter::class)->generate($attempt); $this->fail('Falta vencimiento'); }
        catch (QrBankException $e) { $this->assertSame('missing_expiry',$e->issue); }
        $this->assertSame(0,$this->generateCount);
    }
    public function test_official_payment_array_correlates_by_qr_id_and_creates_one_sale(): void {
        config(['cabana_print.online_enabled'=>true]);
        $f=$this->setupBank(); $this->officialArray=true;
        $pilot=new class extends \App\Services\LocalPrintPilot {
            public function enabled(): bool { return true; }
            protected function send(string $bytes): void { throw new \LogicException('No se imprime en pruebas.'); }
        };
        app()->instance(\App\Services\LocalPrintPilot::class,$pilot);
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','pending');
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseCount('local_print_jobs',0); $this->assertDatabaseCount('online_print_jobs',0);
        $this->bankStatus='1';
        $sale=$this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','completed')->json('sale_id');
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertJsonPath('sale_id',$sale);
        $attempt=QrPaymentAttempt::where('public_id',$f['id'])->firstOrFail();
        $this->assertNotSame($attempt->commercial_reference,$attempt->bank_payment_id);
        $this->assertSame('bank-transaction-distinct',$attempt->bank_payment_id);
        $this->assertTrue($attempt->bank_evidence['reference_verified']);
        $this->assertDatabaseCount('sales',1); $this->assertDatabaseCount('inventory_movements',1); $this->assertDatabaseCount('local_print_jobs',1); $this->assertDatabaseCount('online_print_jobs',1);
        $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>2]);
    }
    public function test_generation_pending_and_confirmed_preserve_payment_without_creating_sale(): void {
        $f=$this->setupBank(); $this->rejectCorrelationForTest();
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
        $f=$this->setupBank(); $this->rejectCorrelationForTest(); $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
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
        $f=$this->setupBank(); $this->rejectCorrelationForTest(); $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk(); $this->bankStatus='1';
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

    public function test_browser_simulator_cannot_be_constructed_in_cli(): void {
        putenv('CABANA_QR_BROWSER_DEMO=1');
        try { new \App\Services\LocalBrowserQrBank(); $this->fail('El simulador no debe iniciarse desde CLI.'); }
        catch (\LogicException $e) { $this->assertSame('Simulador QR no permitido.',$e->getMessage()); }
        finally { putenv('CABANA_QR_BROWSER_DEMO'); }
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
        $f=$this->setupBank(); $this->rejectCorrelationForTest(); $this->invalidImage=true;
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk()->assertJsonPath('status','unknown');
        $this->assertDatabaseHas('qr_payment_attempts',['public_id'=>$f['id'],'bank_qr_id'=>'bank-1']);
        $this->bankStatus='1';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','review')->assertJsonPath('bank_payment_confirmed',true);
        $this->assertDatabaseCount('sales',0);
    }

    public function test_verified_simulated_payment_finalizes_once_with_historical_wholesale_price_and_separate_cash(): void {
        $f=$this->setupBank(); $this->trustOnlyFictitiousCorrelation();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertJsonPath('status','pending');
        DB::table('products')->where('id',$f['product'])->update(['wholesale_cents'=>900]);
        $this->bankStatus='1';
        $sale=$this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','completed')->json('sale_id');
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertJsonPath('sale_id',$sale);
        $this->assertDatabaseCount('sales',1); $this->assertDatabaseCount('inventory_movements',1); $this->assertDatabaseCount('cash_movements',0);
        $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>2]);
        $this->assertDatabaseHas('sale_lines',['sale_id'=>$sale,'units'=>3,'unit_price_cents'=>800,'subtotal_cents'=>2400]);
        $this->getJson('/api/register-sessions/'.$f['session'])->assertJsonPath('qr_sales_cents',2400)->assertJsonPath('cash_sales_cents',0)->assertJsonPath('expected_cash_cents',0);
        $date=now()->timezone('America/La_Paz')->format('Y-m-d');
        $this->actingAs($f['admin'])->getJson('/api/branches/'.$f['branch'].'/reports/cash?from='.$date.'&to='.$date)->assertOk()->assertJsonPath('summary.qr_sale.known_amount_cents',2400)->assertJsonPath('summary.cash_sale.known_amount_cents',0);
    }

    public function test_confirmed_qr_enqueues_one_customer_ticket_without_cash_fields(): void {
        $f=$this->setupBank(); $this->trustOnlyFictitiousCorrelation();
        $pilot=new class extends \App\Services\LocalPrintPilot {
            public function enabled(): bool { return true; }
            protected function send(string $bytes): void { throw new \LogicException('La prueba no imprime.'); }
        };
        app()->instance(\App\Services\LocalPrintPilot::class,$pilot);
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $this->assertDatabaseCount('local_print_jobs',0);
        $this->bankStatus='1';
        $sale=$this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertJsonPath('status','completed')->json('sale_id');
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertJsonPath('sale_id',$sale);
        $this->assertDatabaseCount('sales',1);
        $this->assertDatabaseCount('local_print_jobs',1);
        $this->assertDatabaseHas('local_print_jobs',['sale_id'=>$sale,'copy_type'=>'cliente','status'=>'pending']);
        $document=$pilot->render($sale,'cliente');
        $this->assertStringContainsString('Metodo: QR',$document);
        $this->assertStringNotContainsString('EFECTIVO:',$document);
        $this->assertSame(1,substr_count($document,"\x1d\x56\x42\x00"));
    }
    public function test_public_price_and_unlimited_inventory_are_recorded_without_fictitious_stock(): void {
        $f=$this->setupBank(1,'unlimited'); $this->amount='10.00'; $this->trustOnlyFictitiousCorrelation();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk(); $this->bankStatus='1';
        $sale=$this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertJsonPath('status','completed')->json('sale_id');
        $this->assertDatabaseHas('sale_lines',['sale_id'=>$sale,'units'=>1,'unit_price_cents'=>1000]);
        $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'mode'=>'unlimited','units'=>0]);
        $this->assertDatabaseHas('inventory_movements',['sale_id'=>$sale,'quantity_units'=>1,'units_before'=>null,'units_after'=>null]);
    }

    public function test_two_units_use_public_price_and_cash_is_separate_from_qr(): void {
        $f=$this->setupBank(2); $this->amount='20.00'; $this->trustOnlyFictitiousCorrelation();
        $this->withHeader('Idempotency-Key',(string)Str::uuid())->postJson('/api/sales',['session_id'=>$f['session'],'payment_method'=>'cash','received_cents'=>1000,
            'items'=>[['sku'=>'SKU-1','presentation'=>'unit','quantity'=>1]]])->assertCreated();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $this->bankStatus='1';
        $sale=$this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertJsonPath('status','completed')->json('sale_id');
        $this->assertDatabaseHas('sale_lines',['sale_id'=>$sale,'units'=>2,'unit_price_cents'=>1000,'subtotal_cents'=>2000]);
        $this->getJson('/api/register-sessions/'.$f['session'])->assertJsonPath('qr_sales_cents',2000)->assertJsonPath('cash_sales_cents',1000)->assertJsonPath('expected_cash_cents',1000);
        $date=now()->timezone('America/La_Paz')->format('Y-m-d');
        $this->actingAs($f['admin'])->getJson('/api/branches/'.$f['branch'].'/reports/sales?from='.$date.'&to='.$date)->assertJsonPath('summary.qr_cents',2000)->assertJsonPath('summary.cash_cents',1000);
    }

    public function test_reference_mismatch_cannot_finalize(): void {
        $f=$this->setupBank(); $this->trustOnlyFictitiousCorrelation(); $this->wrongReference=true;
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk(); $this->bankStatus='1';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertJsonPath('status','review')->assertJsonPath('sale_id',null);
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>5]);
    }

    public function test_client_cannot_claim_a_pending_bank_payment_was_confirmed(): void {
        $f=$this->setupBank(); $this->trustOnlyFictitiousCorrelation();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check',['paid'=>true,'reference_verified'=>true,'amount_cents'=>2400])->assertJsonPath('status','pending');
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>5]);
    }

    public function test_paid_without_stock_is_preserved_and_admin_retry_is_audited(): void {
        $f=$this->setupBank(); $this->trustOnlyFictitiousCorrelation();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        DB::table('stocks')->where('product_id',$f['product'])->update(['units'=>1]); $this->bankStatus='1';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertJsonPath('status','review')->assertJsonPath('issue_code','sale_finalize_failed')->assertJsonPath('bank_payment_confirmed',true);
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>1]);
        $this->actingAs($f['other'])->getJson('/api/admin/branches/'.$f['branch'].'/qr-incidents')->assertForbidden();
        $this->actingAs($f['admin'])->getJson('/api/admin/branches/'.$f['branch'].'/qr-incidents')->assertOk()->assertJsonPath('data.0.public_id',$f['id']);
        DB::table('stocks')->where('product_id',$f['product'])->update(['units'=>5]);
        $sale=$this->postJson('/api/admin/qr-incidents/'.$f['id'].'/retry',['reason'=>'Inventario corregido'])->assertOk()->assertJsonPath('status','completed')->json('sale_id');
        $this->postJson('/api/admin/qr-incidents/'.$f['id'].'/retry',['reason'=>'Repetición'])->assertOk()->assertJsonPath('sale_id',$sale);
        $this->assertDatabaseCount('sales',1); $this->assertDatabaseHas('qr_attempt_events',['event'=>'admin_retry','user_id'=>$f['admin']->id]);
    }

    public function test_database_failure_after_confirmation_rolls_back_sale_and_allows_retry(): void {
        $f=$this->setupBank(); $this->trustOnlyFictitiousCorrelation();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        DB::unprepared("CREATE TRIGGER qr_fail_line BEFORE INSERT ON sale_lines BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END");
        $this->bankStatus='1'; $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertStatus(500);
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>5]);
        $this->assertTrue(QrPaymentAttempt::where('public_id',$f['id'])->firstOrFail()->bank_evidence['confirmed']);
        DB::unprepared('DROP TRIGGER qr_fail_line');
        $this->actingAs($f['admin'])->postJson('/api/admin/qr-incidents/'.$f['id'].'/retry',['reason'=>'Reintento seguro'])->assertOk()->assertJsonPath('status','completed');
        $this->assertDatabaseCount('sales',1);
    }

    public function test_interrupted_finalization_can_be_recovered_by_same_cashier(): void {
        $f=$this->setupBank(); $this->trustOnlyFictitiousCorrelation();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        DB::unprepared("CREATE TRIGGER qr_fail_recovery BEFORE INSERT ON sale_lines BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END");
        $this->bankStatus='1'; $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertStatus(500);
        DB::unprepared('DROP TRIGGER qr_fail_recovery');
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertOk()->assertJsonPath('status','completed');
        $this->assertDatabaseCount('sales',1); $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>2]);
    }

    public function test_paid_with_closed_session_remains_in_review(): void {
        $f=$this->setupBank(); $this->trustOnlyFictitiousCorrelation();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        DB::table('register_sessions')->where('id',$f['session'])->update(['closed_at'=>now()]);
        $this->bankStatus='1';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertJsonPath('status','review')->assertJsonPath('bank_payment_confirmed',true)->assertJsonPath('issue_code','sale_finalize_failed');
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>5]);
    }

    public function test_late_paid_confirmation_never_finalizes_automatically(): void {
        $f=$this->setupBank(); $this->trustOnlyFictitiousCorrelation();
        $this->postJson('/api/qr-attempts/'.$f['id'].'/generate')->assertOk();
        QrPaymentAttempt::where('public_id',$f['id'])->update(['expires_at'=>now()->subMinute()]);
        $this->bankStatus='1';
        $this->postJson('/api/qr-attempts/'.$f['id'].'/check')->assertJsonPath('status','review')->assertJsonPath('bank_payment_confirmed',true)->assertJsonPath('issue_code','late_payment');
        $this->assertDatabaseCount('sales',0); $this->assertDatabaseHas('stocks',['product_id'=>$f['product'],'units'=>5]);
    }

    public function test_real_finalization_is_blocked_even_with_simulated_evidence(): void {
        $f=$this->setupBank(); app()->detectEnvironment(fn ()=>'production');
        try { app(QrSaleFinalizer::class)->finalize(QrPaymentAttempt::where('public_id',$f['id'])->value('id')); $this->fail('Debe bloquearse fuera de pruebas.'); }
        catch (\LogicException) { $this->assertDatabaseCount('sales',0); }
    }
}
