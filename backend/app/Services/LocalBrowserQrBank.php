<?php
namespace App\Services;
use App\Models\QrPaymentAttempt;
use Illuminate\Support\Facades\Cache;

/** Exclusivo para el servidor de prueba local; no realiza HTTP. */
class LocalBrowserQrBank extends BancoEconomicoAdapter {
    public function __construct() {
        $expected=realpath(base_path('runtime/sqlite-qr-simulado/catalogo.sqlite'));
        if (getenv('CABANA_QR_BROWSER_DEMO')!=='1' || !app()->environment('testing') || PHP_SAPI!=='cli-server'
            || config('database.default')!=='sqlite' || config('database.connections.sqlite.url') || !$expected || realpath((string)config('database.connections.sqlite.database'))!==$expected
            || !in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1','::1'],true)) throw new \LogicException('Simulador QR no permitido.');
    }
    public function generate(QrPaymentAttempt $attempt): array {
        $id='demo-'.$attempt->public_id;
        Cache::put('local-qr-demo:'.$id,['status'=>'pending','checks'=>0],3600);
        return ['bank_qr_id'=>$id,'qr_image'=>'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII='];
    }
    public function check(QrPaymentAttempt $attempt): array {
        $key='local-qr-demo:'.$attempt->bank_qr_id; $state=Cache::get($key);
        if (!is_array($state)) throw new QrBankException('simulated_state_missing');
        if ($state['status']==='cancelled') return ['status'=>'cancelled'];
        $state['checks']++; Cache::put($key,$state,3600);
        if ($state['checks']<2) return ['status'=>'pending'];
        return ['status'=>'paid','bank_qr_id'=>$attempt->bank_qr_id,'amount_cents'=>(int)$attempt->total_cents,
            'currency'=>$attempt->currency,'bank_payment_id'=>'demo-payment-'.$attempt->public_id];
    }
    public function cancel(QrPaymentAttempt $attempt): void {
        $key='local-qr-demo:'.$attempt->bank_qr_id; $state=Cache::get($key);
        if (!is_array($state) || $state['checks']>=2) throw new QrBankException('simulated_cancel_uncertain',true);
        $state['status']='cancelled'; Cache::put($key,$state,3600);
    }
    public function paidOn(string $date): array {
        $parsed=\DateTimeImmutable::createFromFormat('!Ymd',$date);
        if (!$parsed || $parsed->format('Ymd')!==$date) throw new QrBankException('invalid_paid_date');
        $items=[];
        foreach (QrPaymentAttempt::where('status','completed')->whereNotNull('bank_payment_id')->get() as $a) {
            if (!str_starts_with((string)$a->bank_payment_id,'demo-payment-')) continue;
            $at=$a->updated_at->copy()->timezone('America/La_Paz');
            if ($at->format('Ymd')!==$date) continue;
            $cents=(int)$a->total_cents;
            $items[]=['qrId'=>$a->bank_qr_id,'transactionId'=>$a->bank_payment_id,'currency'=>$a->currency,
                'amount'=>intdiv($cents,100).'.'.str_pad((string)($cents%100),2,'0',STR_PAD_LEFT),
                'paymentDate'=>$at->format('Y-m-d'),'paymentTime'=>$at->format('H:i:s')];
        }
        return $items;
    }
}