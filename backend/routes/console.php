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
    $url=(string) config('baneco.base_url');
    $allowed=[
        'https://apimkt.baneco.com.bo/ApiGateway/' => 'producción',
        'https://apimktdesa.baneco.com.bo/ApiGateway/' => 'certificación',
    ];
    $errors=[];
    if (!isset($allowed[$url])) $errors[]='BANECO_BASE_URL no coincide exactamente con una URL HTTPS autorizada.';
    foreach (['username'=>'BANECO_USERNAME','password'=>'BANECO_PASSWORD','aes_key'=>'BANECO_AES_KEY','account_credit'=>'BANECO_ACCOUNT_CREDIT'] as $key=>$name) {
        $v=config('baneco.'.$key);
        if (!is_string($v) || trim($v)==='') $errors[]=$name.' no está configurada.';
    }
    $branch=config('baneco.branch_code');
    if (!is_string($branch) || mb_strlen($branch)>5) $errors[]='BANECO_BRANCH_CODE debe tener hasta cinco caracteres.';
    if ($errors) { foreach ($errors as $error) $this->error($error); return 1; }
    $this->info('Configuración presente; ambiente: '.$allowed[$url].'.');
    $this->line('Diagnóstico local: no se contactó al banco. La validez de credenciales no se comprobó.');
    $this->line('El POS y las operaciones bancarias reales permanecen sujetos a sus bloqueos existentes.');
    return 0;
})->purpose('Comprueba localmente la configuración bancaria sin contactar al banco');