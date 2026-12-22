<?php
namespace App\Services;

use App\Models\BankSetting;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;

/** Autenticación sin generación QR, pago ni persistencia de token. */
class BankAuthenticationProbe {
    private const URLS=['production'=>'https://apimkt.baneco.com.bo/ApiGateway/','certification'=>'https://apimktdesa.baneco.com.bo/ApiGateway/'];
    protected function makeHttpFactory(): \Illuminate\Http\Client\Factory {
        return new \Illuminate\Http\Client\Factory();
    }

    private function isTesting(): bool {
        return app()->environment('testing') && config('database.default')==='sqlite'
            && !config('database.connections.sqlite.url') && config('database.connections.sqlite.database')===':memory:';
    }

    /** Las operaciones reales solo son posibles tras una habilitación de servidor separada. */
    public function isAllowed(): bool {
        $real=app()->environment('production') && config('app.debug')===false
            && config('baneco.auth_probe_enabled')===true && config('database.default')==='mysql'
            && in_array(config('cache.default'),['database','redis'],true);
        return $this->isTesting() || $real || app(QrRuntimeGate::class)->isRealPilotAuthorized();
    }

    public function run(int $actor): BankSetting {
        $testing=$this->isTesting();
        abort_unless($this->isAllowed(),503,'La autenticación bancaria real permanece bloqueada.');
        if ($testing) Http::preventStrayRequests();
        $lock=Cache::lock('cabana:bank-auth-probe',45);
        abort_unless($lock->get(),409,'Ya hay una comprobación bancaria en curso.');
        try {
            $s=BankSetting::findOrFail(1); $creds=$s->credentials;
            abort_unless(isset(self::URLS[$s->environment]) && $s->base_url===self::URLS[$s->environment],422,'Ambiente bancario inválido.');
            foreach (['username','password','aes_key','account_credit'] as $key) abort_unless(is_string($creds[$key] ?? null) && $creds[$key]!=='',422,'Configuración incompleta.');
            abort_unless(strlen($creds['aes_key'])===32,422,'Configuración incompleta.');
            $fingerprint=hash('sha256',(string)$s->getRawOriginal('credentials').'|'.$s->environment.'|'.$s->base_url);
            $status='failed';
            try {
                // Producción usa una fábrica sin dispatcher para no emitir eventos HTTP con URL o token.
                $factory=$testing ? Http::getFacadeRoot() : $this->makeHttpFactory();
                $http=$factory->acceptJson()->connectTimeout(5)->timeout(12)->withoutRedirecting();
                $encryptedResponse=$http->get($s->base_url.'api/authentication/encrypt',['text'=>$creds['password'],'aesKey'=>$creds['aes_key']]);
                $encrypted=json_decode($encryptedResponse->body(),true);
                if (!is_string($encrypted) && json_last_error()!==JSON_ERROR_NONE) $encrypted=trim($encryptedResponse->body());
                if ($encryptedResponse->successful() && is_string($encrypted) && $encrypted!=='' && strlen($encrypted)<=16384) {
                    $response=$http->post($s->base_url.'api/authentication/authenticate',['userName'=>$creds['username'],'password'=>$encrypted]);
                    $data=$response->json();
                    if ($response->successful() && is_array($data) && (string)($data['responseCode'] ?? '')==='0'
                        && is_string($data['token'] ?? null) && $data['token']!=='' && strlen($data['token'])<=16384) $status='success';
                    unset($data,$response);
                }
                unset($encrypted,$encryptedResponse);
            } catch (\Throwable) { $status='failed'; }
            return DB::transaction(function () use ($s,$actor,$fingerprint,$status) {
                $current=BankSetting::whereKey($s->id)->lockForUpdate()->firstOrFail();
                $currentFingerprint=hash('sha256',(string)$current->getRawOriginal('credentials').'|'.$current->environment.'|'.$current->base_url);
                if (!hash_equals($fingerprint,$currentFingerprint)) abort(409,'La configuración cambió durante la comprobación; no se registró el resultado.');
                $current->validation_status=$status; $current->validated_at=now(); $current->save();
                DB::table('bank_settings_audits')->insert(['user_id'=>$actor,'action'=>$status==='success'?'authentication_success':'authentication_failed','created_at'=>now()]);
                return $current;
            },3);
        } finally { $lock->release(); }
    }
}