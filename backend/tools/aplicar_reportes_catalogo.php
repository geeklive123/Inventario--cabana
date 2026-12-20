<?php
// Usar solo después de recuperar y verificar la instancia local.
require __DIR__.'/../vendor/autoload.php';
try {
    $app=require __DIR__.'/../bootstrap/app.php';
    $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
    $c=config('database.connections.mysql');
    if (!$app->environment('local') || config('database.default')!=='mysql' || ($c['database']??'')!=='mundo_juguete_dev'
        || !in_array($c['host']??'',['127.0.0.1','localhost','::1'],true) || !empty($c['url']) || !empty($c['unix_socket'])) throw new RuntimeException('Destino no autorizado.');
    if (Illuminate\Support\Facades\DB::selectOne('select database() as name')->name!=='mundo_juguete_dev') throw new RuntimeException('Base activa distinta.');
    $name='2026_12_19_000007_catalog_import_reports';
    $done=Illuminate\Support\Facades\DB::table('migrations')->where('migration',$name)->exists();
    $exists=Illuminate\Support\Facades\Schema::hasTable('catalog_import_reports');
    if ($done !== $exists) throw new RuntimeException('Estructura parcial o conflicto; revisión manual necesaria.');
    if ($done) { echo "Migración ya aplicada; no se realizaron cambios.\n"; exit(0); }
    $exit=Illuminate\Support\Facades\Artisan::call('migrate',['--path'=>'database/migrations/'.$name.'.php','--force'=>true,'--no-interaction'=>true]);
    if ($exit!==0 || !Illuminate\Support\Facades\Schema::hasTable('catalog_import_reports')) throw new RuntimeException('No se completó la migración.');
    echo "Migración aditiva de reportes aplicada. No se cargaron productos ni existencias.\n";
} catch (Throwable $e) {
    fwrite(STDERR,"Operación detenida; revise la conexión, la integridad y la estructura local sin compartir credenciales.\n");
    exit(1);
}
