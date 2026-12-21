<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// Diagnóstico estrictamente local: no crea clientes HTTP ni lee la base de datos.
Artisan::command('baneco:diagnostico {--autenticar : Reservado para autorización futura}', function () {
    if ($this->option('autenticar')) {
        $this->error('La autenticación bancaria real permanece bloqueada y requiere autorización expresa y habilitación revisada.');
        return 1;
    }
    try { $saved=\App\Models\BankSetting::find(1); }
    catch (\Throwable) { $this->error('No se pudo leer la configuración bancaria guardada.'); return 1; }
    if (!$saved) { $this->error('No existe configuración bancaria guardada desde el panel.'); return 1; }
    try { $credentials=$saved->credentials; }
    catch (\Throwable) { $this->error('No se pudo descifrar la configuración bancaria.'); return 1; }
    $url=$saved->base_url;
    $allowed=[
        'https://apimkt.baneco.com.bo/ApiGateway/' => 'producción',
        'https://apimktdesa.baneco.com.bo/ApiGateway/' => 'certificación',
    ];
    $errors=[];
    if (!isset($allowed[$url])) $errors[]='BANECO_BASE_URL no coincide exactamente con una URL HTTPS autorizada.';
    foreach (['username'=>'BANECO_USERNAME','password'=>'BANECO_PASSWORD','aes_key'=>'BANECO_AES_KEY','account_credit'=>'BANECO_ACCOUNT_CREDIT'] as $key=>$name) {
        $v=$credentials[$key] ?? null;
        if (!is_string($v) || trim($v)==='') $errors[]=$name.' no está configurada.';
    }
    $branch=$credentials['branch_code'] ?? '';
    if (!is_string($branch) || mb_strlen($branch)>5) $errors[]='BANECO_BRANCH_CODE debe tener hasta cinco caracteres.';
    if ($errors) { foreach ($errors as $error) $this->error($error); return 1; }
    $this->info('Configuración presente; ambiente: '.$allowed[$url].'.');
    $this->line('Diagnóstico local: no se contactó al banco. La validez de credenciales no se comprobó.');
    $this->line('El POS y las operaciones bancarias reales permanecen sujetos a sus bloqueos existentes.');
    return 0;
})->purpose('Comprueba localmente la configuración bancaria sin contactar al banco');
Artisan::command('baneco:autorizar-administrador {email}', function () {
    $user=\App\Models\User::where('email',$this->argument('email'))->where('role','admin')->where('active',true)->first();
    if (!$user) { $this->error('Administrador activo no encontrado.'); return 1; }
    $password=$this->secret('Confirma la contraseña de ese administrador');
    if (!is_string($password) || !\Illuminate\Support\Facades\Hash::check($password,$user->password)) {
        $this->error('No se pudo confirmar la identidad.'); return 1;
    }
    \Illuminate\Support\Facades\DB::transaction(function () use ($user) {
        $user->can_manage_bank_settings=true; $user->save();
        \Illuminate\Support\Facades\DB::table('bank_settings_audits')->insert(['user_id'=>$user->id,'action'=>'permission_granted_cli','created_at'=>now()]);
    });
    $this->info('Permiso bancario concedido al administrador.');
    return 0;
})->purpose('Concede el permiso bancario a un administrador tras confirmar su identidad');