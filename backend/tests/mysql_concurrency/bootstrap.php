<?php
// Solo para bases recién creadas por el arnés; nunca usa la configuración de conexión de desarrollo.
function bootstrapIsolated(string $database): array {
    if (!preg_match('/\Amundo_juguete_test_[a-f0-9]{16}\z/D',$database)) throw new RuntimeException('Nombre de base de prueba inválido.');
    foreach (['APP_ENV'=>'testing','DB_CONNECTION'=>'mysql','DB_DATABASE'=>$database,'DB_URL'=>''] as $name=>$value) {
        putenv("$name=$value"); $_ENV[$name]=$value; $_SERVER[$name]=$value;
    }
    require_once __DIR__.'/../../vendor/autoload.php';
    $app=require __DIR__.'/../../bootstrap/app.php';
    if ($app->configurationIsCached()) throw new RuntimeException('No ejecutar con configuración Laravel en caché.');
    $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
    $c=config('database.connections.mysql');
    if (!$app->environment('testing') || config('database.default')!=='mysql' || ($c['database'] ?? '')!==$database
        || !in_array($c['host'] ?? '',['127.0.0.1','localhost','::1'],true) || !empty($c['url']) || !empty($c['unix_socket']))
        throw new RuntimeException('La configuración no corresponde a una base MySQL local aislada.');
    return [$app,$c];
}
function verifyDatabase(string $database, string $marker): void {
    if (Illuminate\Support\Facades\DB::selectOne('select database() as name')->name !== $database) throw new RuntimeException('Base activa distinta.');
    $stored=Illuminate\Support\Facades\DB::table('concurrency_test_marker')->value('token');
    if (!is_string($stored) || !hash_equals($stored,$marker)) throw new RuntimeException('Identidad de base de prueba inválida.');
}
function validateTestServerSchemas(array $schemas, ?string $confirmation): void {
    if ($confirmation !== '1')
        throw new RuntimeException('Se requiere una instancia MySQL exclusiva de pruebas y su confirmación explícita.');
    foreach ($schemas as $name) {
        if (in_array($name,['information_schema','performance_schema','mysql','sys'],true)) continue;
        if (!preg_match('/\Amundo_juguete_test_[a-f0-9]{16}\z/D',$name))
            throw new RuntimeException('Se detectaron otras bases visibles; no se usará este servidor para pruebas.');
    }
}
function requireDedicatedTestServer(PDO $server): void {
    $confirmation=getenv('MUNDO_JUGUETE_TEST_SERVER_EXCLUSIVE');
    if ($confirmation !== '1') validateTestServerSchemas([],null);
    $schemas=$server->query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA')->fetchAll(PDO::FETCH_COLUMN);
    validateTestServerSchemas($schemas,$confirmation);
}
