<?php
// Prueba de colación con datos ficticios y una base nueva y exclusiva.
require __DIR__.'/../mysql_concurrency/bootstrap.php';
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;

$database='mundo_juguete_test_'.bin2hex(random_bytes(8));
$created=false;
try {
    [$app,$config]=bootstrapIsolated($database);
    $port=(int)($config['port'] ?? 3306);
    if ($port<1 || $port>65535) throw new RuntimeException('Puerto inválido.');
    if (getenv('MUNDO_JUGUETE_TEST_SERVER_EXCLUSIVE')!=='1') throw new RuntimeException('Se requiere una instancia exclusiva de pruebas y confirmación explícita.');
    $server=new PDO('mysql:host='.$config['host'].';port='.$port.';charset=utf8mb4',$config['username'],$config['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_TIMEOUT=>5]);
    requireDedicatedTestServer($server);
    $server->exec("CREATE DATABASE `$database` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    $created=true;
    if (DB::selectOne('select database() as name')->name!==$database || Artisan::call('migrate',['--force'=>true,'--no-interaction'=>true])!==0) throw new RuntimeException('Migración aislada fallida.');
    foreach ([['ABC','Existente'],['Árbol','Otro'],['CODIGO','Tercero'],['EXACT','Exacto']] as [$sku,$name])
        DB::table('products')->insert(['sku'=>$sku,'name'=>$name,'retail_cents'=>1000,'wholesale_cents'=>800]);
    $batch=DB::table('catalog_imports')->insertGetId(['source_name'=>'ficticio.xlsx','source_sha256'=>str_repeat('a',64),'staging_sha256'=>str_repeat('b',64),'status'=>'review','created_at'=>now()]);
    $skus=['ABC ','arbol',' CODIGO','NUEVO','EXACT','COL','col '];
    foreach ($skus as $i=>$sku) {
        $raw=['SKU (Obligatorio)'=>$sku,'CODIGO_FABRICA (Opcional)'=>'','NOMBRE_PRODUCTO'=>$sku==='EXACT' ? 'Exacto' : 'Ficticio',
            'PRECIO_PUBLICO_BS'=>10,'PRECIO_MAYORISTA_BS'=>8,'VENTA_UNIDAD (SI/NO)'=>'SI','VENTA_DOCENA (SI/NO)'=>'NO',
            'VENTA_CAJA (SI/NO)'=>'NO','STOCK_POR_SUCURSAL'=>'Sin stock fisico (0 u.)'];
        DB::table('catalog_import_rows')->insert(['catalog_import_id'=>$batch,'source_row'=>$i+2,'sku'=>$sku,'raw'=>json_encode($raw,JSON_UNESCAPED_UNICODE),'issues'=>'[]']);
    }
    $preview=app(App\Services\CatalogImportPreview::class)->build($batch);
    $rows=[]; foreach ($preview['rows'] as $row) $rows[$row['sku']]=$row;
    if (!$preview['collation']['verified'] || $preview['collation']['name']!=='utf8mb4_unicode_ci'
        || ($rows['ABC ']['matches'][0]['relation'] ?? '')!=='collation'
        || ($rows['arbol']['matches'][0]['relation'] ?? '')!=='collation'
        || ($rows[' CODIGO']['matches'][0]['relation'] ?? '')!=='possible_spaces'
        || $rows['NUEVO']['classification']!=='new' || $rows['EXACT']['classification']!=='exact_match'
        || !in_array('colision_colacion_origen',$rows['COL']['conflicts'],true)
        || !in_array('colision_colacion_origen',$rows['col ']['conflicts'],true)
        || $preview['summary']['conflict']!==5 || $preview['summary']['stock_pending']!==7)
        throw new RuntimeException('La vista previa no identificó las colisiones esperadas.');
    if (DB::table('products')->count()!==4 || DB::table('stocks')->count()!==0) throw new RuntimeException('Los datos operativos ficticios cambiaron.');
    $reports=app(App\Services\CatalogImportReport::class);
    $first=$reports->create($batch,null); $repeat=$reports->create($batch,null);
    if ($first['id']!==$repeat['id'] || !$repeat['reused'] || DB::table('catalog_import_reports')->count()!==1)
        throw new RuntimeException('El reporte idéntico no se reutilizó.');
    DB::table('products')->where('sku','EXACT')->update(['retail_cents'=>1100]);
    $changed=$reports->create($batch,null);
    if ($changed['reused'] || $changed['id']===$first['id'] || DB::table('catalog_import_reports')->count()!==2)
        throw new RuntimeException('El cambio del catálogo no generó un reporte distinto.');
    echo "Base aislada: $database\nOK: colisiones entre filas y catálogo por mayúsculas, espacios y acentos; coincidencia exacta y producto nuevo.\n";
    echo "OK: reporte repetible y nueva huella ante cambios del catálogo ficticio.\nLa base sintética queda para inspección.\n";
} catch (Throwable $e) {
    fwrite(STDERR,"Prueba detenida: ".get_class($e).'. '.(get_class($e)===RuntimeException::class ? $e->getMessage() : 'Revise conexión y permisos sin compartir credenciales.')."\n");
    if ($created) fwrite(STDERR,"La base aislada $database queda para revisión.\n");
    else fwrite(STDERR,"No se creó ninguna base.\n");
    exit(1);
}
