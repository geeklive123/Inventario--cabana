<?php
namespace App\Http\Controllers;

use App\Models\BankSetting;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;

class BankSettingController extends Controller {
    public function __construct() { abort_unless(auth()->user()?->can_manage_bank_settings,403,'Sin permiso para administrar configuración bancaria.'); }
    private const URLS=['production'=>'https://apimkt.baneco.com.bo/ApiGateway/','certification'=>'https://apimktdesa.baneco.com.bo/ApiGateway/'];
    private function identify(Request $request): void {
        abort_unless($request->secure() || app()->environment(['local','testing']),403,'Se requiere HTTPS.');
        if (!is_string($request->input('current_password')) || !Hash::check($request->input('current_password'),$request->user()->password))
            throw ValidationException::withMessages(['current_password'=>'No se pudo confirmar la identidad.']);
    }
    private function view(?BankSetting $s): array {
        // Lo que el servidor permite: la pantalla lo avisa antes de pedir la contraseña.
        $server=['can_test'=>app(\App\Services\BankAuthenticationProbe::class)->isAllowed(),
            'can_enable'=>app(\App\Services\QrRuntimeGate::class)->isRealPilotAuthorized()];
        if (!$s) return ['configured'=>false,'enabled'=>false,'validation_status'=>null,'validated_at'=>null]+$server;
        $credentials=$s->credentials;
        return ['configured'=>true,'environment'=>$s->environment,'base_url'=>$s->base_url,'enabled'=>$s->enabled,
            'branch_code'=>$credentials['branch_code'] ?? '', 'has_username'=>!empty($credentials['username']),
            'has_password'=>!empty($credentials['password']),'has_aes_key'=>!empty($credentials['aes_key']),
            'has_account_credit'=>!empty($credentials['account_credit']), 'validation_status'=>$s->validation_status,'validated_at'=>$s->validated_at?->toISOString()]+$server;
    }
    public function show() { return response()->json($this->view(BankSetting::find(1)))->header('Cache-Control','no-store'); }
    public function save(Request $request) {
        abort_if(getenv('CABANA_QR_BROWSER_DEMO')==='1',403,'No se guardan credenciales en el simulador QR.');
        abort_unless($request->isJson() && $request->expectsJson(),415,'Se requiere JSON.');
        $data=$request->validate(['environment'=>'required|in:production,certification','base_url'=>'required|string|max:255',
            'username'=>'nullable|string|max:255','password'=>'nullable|string|max:255','aes_key'=>'nullable|string|max:255',
            'account_credit'=>'nullable|string|max:255','branch_code'=>'nullable|string|max:5','current_password'=>'required|string']);
        $this->identify($request);
        if ($data['base_url']!==self::URLS[$data['environment']]) throw ValidationException::withMessages(['base_url'=>'La URL no corresponde al ambiente permitido.']);
        $result=DB::transaction(function () use ($data,$request) {
            if (DB::table('qr_payment_attempts')->whereNotNull('active_session_id')->exists())
                throw ValidationException::withMessages(['configuration'=>'Hay intentos QR activos; resuélvelos antes de cambiar la configuración.']);
            $s=BankSetting::whereKey(1)->lockForUpdate()->first();
            $old=$s?->credentials ?? [];
            $previousCredentials=$old;
            if ($s && $s->environment!==$data['environment']) {
                foreach (['username','password','aes_key','account_credit'] as $key) if (empty($data[$key]))
                    throw ValidationException::withMessages(['environment'=>'Al cambiar de ambiente ingrese todas las credenciales de ese ambiente.']);
                $old=[];
            }
            $creds=$old;
            foreach (['username','password','aes_key','account_credit'] as $key) if (isset($data[$key]) && trim($data[$key])!=='') $creds[$key]=$data[$key];
            if (array_key_exists('branch_code',$data)) $creds['branch_code']=$data['branch_code'] ?? '';
            $creds['branch_code'] ??= '';
            foreach (['username','password','aes_key','account_credit'] as $key) if (empty($creds[$key]))
                throw ValidationException::withMessages([$key=>'Este dato es obligatorio para la primera configuración.']);
            if (strlen($creds['aes_key'])!==32) throw ValidationException::withMessages(['aes_key'=>'La clave debe tener 32 bytes.']);
            $oldUrl=$s?->base_url;
            if (!$s) { $s=new BankSetting; $s->id=1; }
            $s->environment=$data['environment']; $s->base_url=$data['base_url']; $s->credentials=$creds;
            $s->enabled=false; $s->validation_status=null; $s->validated_at=null; $s->save();
            DB::table('bank_settings_audits')->insert(['user_id'=>$request->user()->id,'action'=>'configuration_saved','created_at'=>now()]);
            // Solo el ambiente: nunca usuario, contraseña ni clave del banco.
            \App\Services\AuditLog::record('bank.settings_saved',null,[],['environment'=>$data['environment']]);
            $legacy=['username'=>config('baneco.username'),'password'=>config('baneco.password'),'aes_key'=>config('baneco.aes_key')];
            foreach ([[$oldUrl,$previousCredentials],[$s->base_url,$creds],[config('baneco.base_url'),$legacy]] as [$url,$c]) {
                if ($url && isset($c['username'],$c['password'],$c['aes_key'])) {
                    $cacheKey='cabana:baneco:token:'.hash('sha256',$url.'|'.$c['username'].'|'.$c['password'].'|'.$c['aes_key']);
                    DB::afterCommit(fn()=>Cache::forget($cacheKey));
                }
            }
            return $s;
        },3);
        return response()->json($this->view($result))->header('Cache-Control','no-store');
    }
    public function testConnection(Request $request,\App\Services\BankAuthenticationProbe $probe) {
        abort_unless($request->isJson() && $request->expectsJson(),415,'Se requiere JSON.');
        $request->validate(['current_password'=>'required|string','confirmed'=>'accepted']);
        $this->identify($request);
        $s=$probe->run((int)$request->user()->id);
        return response()->json(['validation_status'=>$s->validation_status,'validated_at'=>$s->validated_at?->toISOString(),
            'message'=>$s->validation_status==='success'?'Autenticación verificada.':'No se pudo verificar la autenticación.'])->header('Cache-Control','no-store');
    }
    public function enable(Request $request) {
        abort_if(getenv('CABANA_QR_BROWSER_DEMO')==='1',403,'No disponible en el simulador QR.');
        abort_unless($request->isJson() && $request->expectsJson(),415,'Se requiere JSON.');
        $data=$request->validate(['current_password'=>'required|string','enabled'=>'sometimes|boolean']);
        $this->identify($request);
        if (!app(\App\Services\QrRuntimeGate::class)->isRealPilotAuthorized()) {
            return response()->json(['message'=>'La habilitación real permanece bloqueada.'],503)->header('Cache-Control','no-store');
        }
        $desired=(bool)($data['enabled'] ?? true);
        $result=DB::transaction(function () use ($request,$desired) {
            $s=BankSetting::whereKey(1)->lockForUpdate()->first();
            if (!$s) throw ValidationException::withMessages(['configuration'=>'Primero guarda la configuración bancaria.']);
            if ($desired && $s->validation_status!=='success') {
                throw ValidationException::withMessages(['validation_status'=>'Primero verifica exitosamente la conexión bancaria.']);
            }
            $s->enabled=$desired;
            $s->save();
            DB::table('bank_settings_audits')->insert([
                'user_id'=>$request->user()->id,
                'action'=>$desired ? 'qr_enabled' : 'qr_disabled',
                'created_at'=>now(),
            ]);
            return $s;
        },3);
        return response()->json($this->view($result)+[
            'message'=>$result->enabled ? 'Cobros QR habilitados.' : 'Cobros QR deshabilitados.',
        ])->header('Cache-Control','no-store');
    }
}