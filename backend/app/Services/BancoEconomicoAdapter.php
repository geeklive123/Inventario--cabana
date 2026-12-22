<?php
namespace App\Services;

use App\Contracts\QrBankAdapter;
use App\Models\QrPaymentAttempt;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Http;

/** Adaptado del gateway interno de Masa Maná. En esta fase nunca contacta un banco real. */
class BancoEconomicoAdapter implements QrBankAdapter {
    private ?array $settingsSnapshot=null;
    /** La configuración guardada solo se consume dentro del bloqueo de pruebas existente. */
    private function setting(string $key): mixed {
        if ($this->settingsSnapshot===null) {
            $stored=\App\Models\BankSetting::find(1);
            $this->settingsSnapshot=$stored ? array_merge($stored->credentials,['base_url'=>$stored->base_url]) : [];
        }
        return array_key_exists($key,$this->settingsSnapshot) ? $this->settingsSnapshot[$key] : config('baneco.'.$key);
    }
    protected function makeHttpFactory(): \Illuminate\Http\Client\Factory {
        return new \Illuminate\Http\Client\Factory();
    }
    private function ready(): void {
        $testingAllowed=app()->environment('testing') && config('baneco.enabled');
        $realAllowed=app(QrRuntimeGate::class)->isRealQrResolutionAllowed();
        if (!$testingAllowed && !$realAllowed) throw new QrBankException('bank_disabled');
        $url=(string)$this->setting('base_url');
        if (!str_starts_with($url,'https://') || parse_url($url,PHP_URL_USER) || parse_url($url,PHP_URL_PASS)) throw new QrBankException('invalid_bank_url');
        foreach (['username','password','aes_key','account_credit'] as $key) if (!is_string($this->setting($key)) || $this->setting($key)==='') throw new QrBankException('missing_bank_configuration');
        $branch=$this->setting('branch_code') ?? '';
        if (!is_string($branch) || mb_strlen($branch)>5) throw new QrBankException('invalid_branch_code');
    }
    private function request(string $method,string $path,?array $query=null,?string $body=null,?string $token=null,bool $uncertain=false) {
        $this->ready();
        try {
            if (app()->environment('testing')) {
                Http::preventStrayRequests();
                $factory=Http::getFacadeRoot();
            } else {
                // Fábrica sin dispatcher para no emitir eventos HTTP con URL o token.
                $factory=$this->makeHttpFactory();
            }
            $req=$factory->acceptJson()->connectTimeout((int)config('baneco.connect_timeout'))->timeout((int)config('baneco.timeout'))->withoutRedirecting();
            if ($token!==null) $req=$req->withToken($token);
            if ($body!==null) $req=$req->withBody($body,'application/json');
            return $req->send($method,rtrim((string)$this->setting('base_url'),'/').'/'.$path,$query ? ['query'=>$query] : []);
        } catch (\Throwable) { throw new QrBankException('bank_unreachable',$uncertain); }
    }
    private function encryptForBank(string $plain): string {
        $response=$this->request('GET','api/authentication/encrypt',['text'=>$plain,'aesKey'=>$this->setting('aes_key')]);
        if (!$response->successful()) throw new QrBankException('bank_authentication_failed');
        $value=json_decode($response->body(),true);
        if (!is_string($value)) $value=json_last_error()!==JSON_ERROR_NONE ? trim($response->body()) : null;
        if (!is_string($value) || $value==='' || strlen($value)>16384) throw new QrBankException('bank_authentication_failed');
        return $value;
    }
    private function token(bool $refresh=false): string {
        $this->ready();
        $key='cabana:baneco:token:'.hash('sha256',(string)$this->setting('base_url').'|'.(string)$this->setting('username').'|'.(string)$this->setting('password').'|'.(string)$this->setting('aes_key'));
        $previous=$refresh ? Cache::get($key) : null;
        // Si otro pedido renueva el token y tarda, se responde como problema del banco (revisable), no como 500.
        try {
        return Cache::lock($key.':lock',40)->block(5,function () use ($key,$refresh,$previous): string {
        if ($refresh && Cache::get($key)===$previous) Cache::forget($key);
        $cached=Cache::get($key);
        if (is_string($cached)) { try { return Crypt::decryptString($cached); } catch (\Throwable) { Cache::forget($key); } }
        $data=$this->decode($this->request('POST','api/authentication/authenticate',body:json_encode(['userName'=>$this->setting('username'),'password'=>$this->encryptForBank((string)$this->setting('password'))],JSON_THROW_ON_ERROR)));
        $token=$data['token'] ?? null;
        if (!is_string($token) || $token==='' || strlen($token)>16384) throw new QrBankException('bank_authentication_failed');
        $parts=explode('.',$token); $payload=isset($parts[1]) ? json_decode((string)base64_decode(strtr($parts[1],'-_','+/')),true) : null;
        $ttl=isset($payload['exp']) && is_numeric($payload['exp']) ? max(1,min(1800,(int)$payload['exp']-time()-60)) : 600;
        Cache::put($key,Crypt::encryptString($token),$ttl);
        return $token;
        });
        } catch (\Illuminate\Contracts\Cache\LockTimeoutException) {
            throw new QrBankException('bank_token_busy');
        }
    }
    private function decode($response,bool $uncertain=false): array {
        if (!$response->successful()) throw new QrBankException('bank_http_'.$response->status(),$uncertain);
        $raw=$response->body();
        json_decode($raw,true,512,JSON_BIGINT_AS_STRING);
        if (json_last_error()!==JSON_ERROR_NONE) throw new QrBankException('bank_invalid_response',$uncertain);
        // Preservar números decimales como texto, sin pasar por float.
        $out=''; $string=false; $escape=false; $len=strlen($raw);
        for ($i=0;$i<$len;$i++) {
            $c=$raw[$i];
            if ($string) { $out.=$c; if ($escape) $escape=false; elseif ($c==='\\') $escape=true; elseif ($c==='"') $string=false; }
            elseif ($c==='"') { $string=true; $out.=$c; }
            elseif ($c==='-' || ($c>='0' && $c<='9')) { $start=$i; while ($i+1<$len && str_contains('0123456789.eE+-',$raw[$i+1])) $i++; $out.='"'.substr($raw,$start,$i-$start+1).'"'; }
            else $out.=$c;
        }
        $data=json_decode($out,true);
        $code=is_array($data) ? ($data['responseCode'] ?? $data['response_code'] ?? null) : null;
        // Un valor no escalar (lista u objeto) se trata como respuesta inválida, nunca como 500.
        if (!is_scalar($code) || (string)$code!=='0') throw new QrBankException('bank_invalid_response',$uncertain);
        return $data;
    }
    public function generate(QrPaymentAttempt $attempt): array {
        $testingAllowed=app()->environment('testing') && config('baneco.enabled');
        if (!$testingAllowed && !app(QrRuntimeGate::class)->isRealQrActive()) throw new QrBankException('bank_disabled');
        $this->ready();
        if (!$attempt->expires_at) throw new QrBankException('missing_expiry');
        $account=$this->encryptForBank((string)$this->setting('account_credit'));
        $token=$this->token();
        $cents=(int)$attempt->total_cents; $amount=intdiv($cents,100).'.'.str_pad((string)($cents%100),2,'0',STR_PAD_LEFT);
        $body=['transactionId'=>$attempt->commercial_reference,'accountCredit'=>$account,'currency'=>$attempt->currency,'amount'=>'__AMOUNT__',
            'description'=>'Importadora Cabana','dueDate'=>$attempt->expires_at->copy()->timezone('America/La_Paz')->format('Y-m-d'),'singleUse'=>true,'modifyAmount'=>false];
        if ($this->setting('branch_code')) $body['branchCode']=$this->setting('branch_code');
        $json=str_replace('"__AMOUNT__"',$amount,json_encode($body,JSON_THROW_ON_ERROR));
        $data=$this->decode($this->request('POST','api/qrsimple/generateQR',body:$json,token:$token,uncertain:true),true);
        $id=$data['qrId'] ?? null; $image=$data['qrImage'] ?? null;
        if (!is_string($id) || !preg_match('/\A[A-Za-z0-9_-]{1,190}\z/D',$id) || !is_string($image)) throw new QrBankException('invalid_generation_response',true);
        $base64=preg_replace('#^data:image/(?:png|jpeg);base64,#','',$image);
        $bytes=strlen($base64)<=2000000 ? base64_decode($base64,true) : false;
        $info=$bytes===false ? false : @getimagesizefromstring($bytes);
        if (!$info || !in_array($info['mime'],['image/png','image/jpeg'],true) || $info[0]>4096 || $info[1]>4096) throw new QrBankException('invalid_qr_image',true,$id);
        return ['bank_qr_id'=>$id,'qr_image'=>'data:'.$info['mime'].';base64,'.base64_encode($bytes)];
    }
    /** Operación aislada: un resultado incierto nunca demuestra cancelación. */
    public function cancel(QrPaymentAttempt $attempt): void {
        $this->ready();
        if (!is_string($attempt->bank_qr_id) || !preg_match('/\A[A-Za-z0-9_-]{1,190}\z/D',$attempt->bank_qr_id)) throw new QrBankException('missing_qr_id');
        $body=json_encode(['qrId'=>$attempt->bank_qr_id],JSON_THROW_ON_ERROR);
        $this->decode($this->request('DELETE','api/qrsimple/cancelQR',body:$body,token:$this->token(),uncertain:true),true);
    }
    /** Evidencia para conciliación; no confirma ni finaliza ventas. */
    public function paidOn(string $date): array {
        $this->ready();
        $parsed=\DateTimeImmutable::createFromFormat('!Ymd',$date);
        if (!$parsed || $parsed->format('Ymd')!==$date) throw new QrBankException('invalid_paid_date');
        $path='api/qrsimple/v2/paidQR/'.$date;
        $response=$this->request('GET',$path,token:$this->token());
        if ($response->status()===401) $response=$this->request('GET',$path,token:$this->token(true));
        $data=$this->decode($response); $list=$data['paymentList'] ?? null;
        if (!is_array($list) || !array_is_list($list)) throw new QrBankException('invalid_paid_list');
        $out=[];
        foreach ($list as $payment) {
            if (!is_array($payment) || !is_string($payment['qrId'] ?? null) || !preg_match('/\A[A-Za-z0-9_-]{1,190}\z/D',$payment['qrId'])
                || !is_string($payment['transactionId'] ?? null) || trim($payment['transactionId'])==='' || strlen($payment['transactionId'])>190
                || !in_array($payment['currency'] ?? null,['BOB','USD'],true) || !is_string($payment['amount'] ?? null)
                || !preg_match('/\A\d{1,15}(?:\.\d{1,2})?\z/D',$payment['amount']) || (int)str_replace('.','',$payment['amount'])===0
                || !is_string($payment['paymentDate'] ?? null) || !in_array($payment['paymentDate'],[$parsed->format('Y-m-d'),$parsed->format('Y-m-d').'T00:00:00'],true)
                || !is_string($payment['paymentTime'] ?? null) || !preg_match('/\A(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\z/D',$payment['paymentTime'])) throw new QrBankException('invalid_paid_list');
            $out[]=array_intersect_key($payment,array_flip(['qrId','transactionId','currency','amount','paymentDate','paymentTime']));
        }
        return $out;
    }
    private function extractPayer(mixed $payment): ?array {
        if (!is_array($payment)) return null;
        $clean=fn(mixed $v,int $max): ?string => is_string($v) && trim($v)!==''
            ? mb_substr(trim((string)preg_replace('/[\x00-\x1f\x7f]/u',' ',$v)),0,$max)
            : null;
        $name=$clean($payment['senderName'] ?? null,120);
        $bankCode=$clean($payment['senderBankCode'] ?? null,16);
        $rawAccount=$clean($payment['senderAccount'] ?? null,64);
        $maskedAccount=null;
        if ($rawAccount!==null) {
            $tail=mb_substr((string)preg_replace('/\s+/','',$rawAccount),-4);
            $maskedAccount=$tail!=='' ? '••••'.$tail : null;
        }
        $rawDate=is_string($payment['paymentDate'] ?? null) ? substr($payment['paymentDate'],0,10) : null;
        $date=$rawDate && preg_match('/\A\d{4}-\d{2}-\d{2}\z/D',$rawDate) ? $rawDate : null;
        $rawTime=is_string($payment['paymentTime'] ?? null) ? trim($payment['paymentTime']) : null;
        $time=$rawTime && preg_match('/\A(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\z/D',$rawTime) ? $rawTime : null;
        if ($name===null && $bankCode===null && $maskedAccount===null && $date===null && $time===null) return null;
        return [
            'sender_name'=>$name,
            'sender_bank_code'=>$bankCode,
            'sender_account_masked'=>$maskedAccount,
            'payment_date'=>$date,
            'payment_time'=>$time,
        ];
    }
    public function check(QrPaymentAttempt $attempt): array {
        $this->ready();
        if (!is_string($attempt->bank_qr_id) || !preg_match('/\A[A-Za-z0-9_-]{1,190}\z/D',$attempt->bank_qr_id)) throw new QrBankException('missing_qr_id');
        $path='api/qrsimple/v2/statusQR/'.rawurlencode($attempt->bank_qr_id);
        $response=$this->request('GET',$path,token:$this->token());
        if ($response->status()===401) $response=$this->request('GET',$path,token:$this->token(true));
        $data=$this->decode($response);
        if (isset($data['statusQrCode'],$data['statusQRCode']) && $data['statusQrCode']!==$data['statusQRCode']) throw new QrBankException('conflicting_bank_status');
        $raw=$data['statusQrCode'] ?? $data['statusQRCode'] ?? '';
        if (!is_scalar($raw)) throw new QrBankException('unknown_bank_status');
        $status=(string)$raw;
        if ($status==='0') return ['status'=>'pending'];
        if ($status==='9') return ['status'=>'cancelled'];
        if ($status!=='1') throw new QrBankException('unknown_bank_status');
        $payment=$data['payment'] ?? $data['paymentQR'] ?? $data['PaymentQR'] ?? null;
        if (is_array($payment) && array_is_list($payment)) $payment=count($payment)===1 ? $payment[0] : null;
        $amount=is_array($payment) ? ($payment['amount'] ?? null) : null;
        $payer=$this->extractPayer($payment);
        $mismatch=['status'=>'mismatch','bank_reported_paid'=>true,
            'observed_qr_id'=>is_string($payment['qrId'] ?? null) && strlen($payment['qrId'])<=190 ? $payment['qrId'] : null,
            'observed_amount'=>is_string($amount) && strlen($amount)<=32 ? $amount : null,
            'observed_currency'=>is_string($payment['currency'] ?? null) && strlen($payment['currency'])<=8 ? $payment['currency'] : null,
            'observed_payment_id'=>is_string($payment['transactionId'] ?? null) && strlen($payment['transactionId'])<=190 ? $payment['transactionId'] : null,
            'payer'=>$payer];
        if (!is_string($amount) || !preg_match('/\A\d{1,15}(?:\.\d{1,2})?\z/D',$amount)) return $mismatch;
        [$whole,$fraction]=array_pad(explode('.',$amount,2),2,'');
        $cents=ltrim($whole.str_pad($fraction,2,'0'),'0'); $cents=$cents==='' ? '0' : $cents;
        if ($cents!==(string)$attempt->total_cents || ($payment['currency'] ?? null)!==$attempt->currency || ($payment['qrId'] ?? null)!==$attempt->bank_qr_id) return $mismatch;
        $tx=$payment['transactionId'] ?? null;
        return ['status'=>'paid','bank_qr_id'=>$attempt->bank_qr_id,'amount_cents'=>(int)$attempt->total_cents,'currency'=>$attempt->currency,
            'bank_payment_id'=>is_string($tx) && strlen($tx)<=190 && trim($tx)!=='' ? $tx : null,
            'payer'=>$payer,
            // Campo utilizado solo por el verificador ficticio; el contrato real aún no lo garantiza.
            'commercial_reference'=>is_string($payment['commercialReference'] ?? null) && strlen($payment['commercialReference'])<=64 ? $payment['commercialReference'] : null];
    }
}
