<?php
return [
    // La Fase 3.4 solo permite peticiones con HTTP simulado en APP_ENV=testing.
    'enabled' => env('BANECO_ENABLED',false),
    // Solo habilita una futura autenticación aislada, nunca QR ni cobros.
    'auth_probe_enabled' => env('CABANA_BANK_AUTH_PROBE_ENABLED',false),
    // Autorización explícita de piloto privado con credenciales cifradas validadas.
    'real_pilot_authorized' => env('CABANA_REAL_QR_PILOT_AUTHORIZED',false),
    'pos_enabled' => env('QR_POS_ENABLED',false),
    'base_url' => env('BANECO_BASE_URL',''),
    'username' => env('BANECO_USERNAME',''),
    'password' => env('BANECO_PASSWORD',''),
    'aes_key' => env('BANECO_AES_KEY',''),
    'account_credit' => env('BANECO_ACCOUNT_CREDIT',''),
    'branch_code' => env('BANECO_BRANCH_CODE',''),
    'connect_timeout' => 5,
    'timeout' => 12,
    'poll_seconds' => 6,
    'due_days' => 1,
];
