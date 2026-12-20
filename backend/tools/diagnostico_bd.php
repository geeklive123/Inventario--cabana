<?php
// Diagnóstico local de solo lectura; no muestra credenciales ni valores de .env.
require __DIR__.'/../vendor/autoload.php';

try {
    $app = require __DIR__.'/../bootstrap/app.php';
    $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
    $name = config('database.default');
    $config = config('database.connections.'.$name, []);
    if (! $app->environment('local') || $name !== 'mysql'
        || ($config['database'] ?? null) !== 'mundo_juguete_dev'
        || ! in_array($config['host'] ?? null, ['127.0.0.1', 'localhost', '::1'], true)
        || ! empty($config['url']) || ! empty($config['unix_socket'])) {
        fwrite(STDERR, "La configuración efectiva no coincide con MySQL local mundo_juguete_dev. No se probó la conexión.\n");
        exit(1);
    }
    $database = Illuminate\Support\Facades\DB::selectOne('select database() as name, @@port as port');
    if (($database->name ?? null) !== 'mundo_juguete_dev') {
        fwrite(STDERR, "La base activa no coincide con mundo_juguete_dev.\n");
        exit(1);
    }
    echo "Conexión verificada: MySQL local, base mundo_juguete_dev, puerto ".(int) $database->port.".\n";
} catch (Throwable $exception) {
    fwrite(STDERR, "No se pudo verificar la conexión. Compruebe PHP, Laravel y MySQL local sin compartir credenciales.\n");
    exit(1);
}
