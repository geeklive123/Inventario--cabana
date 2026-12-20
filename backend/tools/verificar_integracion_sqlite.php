<?php

// Diagnóstico sin credenciales ni red, solo con el lanzador SQLite temporal.
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
$kernel = $app->make(Kernel::class);
$kernel->bootstrap();
$expected = realpath(__DIR__.'/../runtime/sqlite-temporal/catalogo.sqlite');
$configured = config('database.connections.sqlite.database');
if (!app()->environment('local') || getenv('MUNDO_JUGUETE_SQLITE_TEMPORAL') !== '1'
    || config('database.default') !== 'sqlite' || config('database.connections.sqlite.url')
    || !$expected || realpath((string) $configured) !== $expected) {
    throw new RuntimeException('Se requiere exclusivamente SQLite temporal.');
}

$manifestPath = __DIR__.'/../public/build/manifest.json';
$manifest = json_decode(file_get_contents($manifestPath), true, 512, JSON_THROW_ON_ERROR);
$entry = $manifest['resources/js/pos/main.tsx'] ?? null;
if (!is_array($entry) || !isset($entry['file'], $entry['css'][0])) throw new RuntimeException('Manifest integrado inválido.');
foreach ([$entry['file'], ...$entry['css']] as $asset) {
    $path = realpath(__DIR__.'/../public/build/'.$asset);
    $root = realpath(__DIR__.'/../public/build/assets');
    if (!$path || !$root || !str_starts_with($path, $root.DIRECTORY_SEPARATOR) || !is_file($path)) {
        throw new RuntimeException('Falta un recurso compilado.');
    }
}

foreach ([['/',200],['/api/sqlite-temporal-health',200],['/api/me',401],['/api/ruta-inexistente',404]] as [$path,$status]) {
    $request = Request::create('http://127.0.0.1:8000'.$path, 'GET', server: ['HTTP_ACCEPT'=>'application/json']);
    $response = $kernel->handle($request);
    if ($response->getStatusCode() !== $status) throw new RuntimeException('Respuesta inesperada en verificación integrada.');
    if ($path === '/' && !str_contains($response->getContent(), 'id="root"')) throw new RuntimeException('Falta la raíz React.');
    $kernel->terminate($request, $response);
}
DB::select('SELECT 1');
echo "Laravel, vista React, recursos compilados, API y SQLite temporal: verificación interna correcta.\n";
