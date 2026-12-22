<?php
namespace Tests\Feature;

use App\Models\QrPaymentAttempt;
use App\Models\User;
use App\Services\QrAttemptService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

/** Un cobro QR trabado en revisión ya no bloquea el cierre: administración lo cierra como no cobrado. */
class QrIncidentDismissTest extends TestCase {
    use RefreshDatabase;

    private function stuckAttempt(): array {
        $cashier=User::factory()->create(['role'=>'cashier']);
        $admin=User::factory()->create(['role'=>'admin']); $outside=User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Demo']);
        foreach ([$cashier,$admin] as $u) DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$u->id]);
        $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja']);
        $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$cashier->id,'opening_cents'=>1000,'opened_at'=>now()]);
        $product=DB::table('products')->insertGetId(['sku'=>'000A','name'=>'Ficticio','retail_cents'=>1000,'wholesale_cents'=>800]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>'controlled','units'=>5]);
        $id=$this->actingAs($cashier)->json('POST','/api/qr-attempts',['session_id'=>$session,'items'=>[['sku'=>'000A','presentation'=>'unit','quantity'=>1]]],['Idempotency-Key'=>(string)Str::uuid()])->assertCreated()->json('id');
        $service=app(QrAttemptService::class);
        $service->transition($cashier->id,$id,'generating');
        $service->transition($cashier->id,$id,'unknown');
        $service->transition($cashier->id,$id,'review','Sin respuesta del banco');
        return compact('cashier','admin','outside','session','id');
    }

    private function close(User $cashier,int $session) {
        return $this->actingAs($cashier)->json('POST','/api/register-sessions/'.$session.'/close',['counted_cents'=>1000],['Idempotency-Key'=>(string)Str::uuid()]);
    }

    public function test_admin_dismisses_a_stuck_attempt_and_the_register_can_close(): void {
        $f=$this->stuckAttempt();
        $this->close($f['cashier'],$f['session'])->assertStatus(409);

        $url='/api/admin/qr-incidents/'.$f['id'].'/dismiss';
        $this->actingAs($f['cashier'])->postJson($url,['reason'=>'x'])->assertForbidden();
        $this->actingAs($f['outside'])->postJson($url,['reason'=>'Cliente no pagó'])->assertForbidden();
        $this->actingAs($f['admin'])->postJson($url,['reason'=>'   '])->assertUnprocessable();

        $this->actingAs($f['admin'])->postJson($url,['reason'=>'El cliente no pagó y se fue'])->assertOk()->assertJsonPath('status','cancelled');
        $this->assertDatabaseHas('qr_attempt_events',['event'=>'admin_dismissed','from_status'=>'review','to_status'=>'cancelled','reason'=>'El cliente no pagó y se fue','user_id'=>$f['admin']->id]);
        $this->assertDatabaseCount('sales',0);
        $this->actingAs($f['admin'])->postJson($url,['reason'=>'otra vez'])->assertStatus(409);

        $this->close($f['cashier'],$f['session'])->assertOk();
    }

    public function test_cannot_dismiss_when_bank_reported_payment_or_qr_still_valid(): void {
        $f=$this->stuckAttempt();
        $url='/api/admin/qr-incidents/'.$f['id'].'/dismiss';

        QrPaymentAttempt::where('public_id',$f['id'])->update(['expires_at'=>now()->addMinutes(10)]);
        $this->actingAs($f['admin'])->postJson($url,['reason'=>'No pagó'])->assertStatus(409);

        QrPaymentAttempt::where('public_id',$f['id'])->update(['expires_at'=>now()->subMinute(),'bank_evidence'=>json_encode(['bank_reported_paid'=>true])]);
        $this->actingAs($f['admin'])->postJson($url,['reason'=>'No pagó'])->assertStatus(409);

        $this->assertSame('review',QrPaymentAttempt::where('public_id',$f['id'])->value('status'));
    }
}
