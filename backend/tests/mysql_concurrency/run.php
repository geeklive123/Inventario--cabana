<?php
// Crea una base MySQL nueva de nombre aleatorio y usa solo datos sintéticos.
// No acepta una base existente ni ejecuta comandos de borrado.
require __DIR__.'/bootstrap.php';
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

function check(bool $condition, string $message): void { if (!$condition) throw new RuntimeException($message); }
function fixture(string $suffix): array {
    $branch=DB::table('branches')->insertGetId(['name'=>'Prueba '.$suffix]);
    $users=[]; $sessions=[];
    foreach (['cashier','cashier','admin'] as $i=>$role) {
        $users[$i]=DB::table('users')->insertGetId(['name'=>'Prueba '.$i,'email'=>"$suffix-$i@example.test",'password'=>bin2hex(random_bytes(16)),'role'=>$role,'active'=>true]);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$users[$i]]);
        if ($i<2) {
            $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja '.$i]);
            $sessions[$i]=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$users[$i],'opening_cents'=>0,'opened_at'=>now()]);
        }
    }
    $sku='RACE-'.$suffix;
    $product=DB::table('products')->insertGetId(['sku'=>$sku,'name'=>'Producto ficticio','retail_cents'=>1000,'wholesale_cents'=>800]);
    DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'units'=>1,'mode'=>'controlled']);
    return compact('branch','users','sessions','sku','product');
}
function race(array $tasks, string $lockSql, array $lockParams, PDO $observer): array {
    $db=DB::connection(); $pdo=$db->getPdo(); $workers=[];
    try {
        $pdo->beginTransaction();
        $lock=$pdo->prepare($lockSql); $lock->execute($lockParams); $lock->fetchAll();
        foreach ($tasks as $task) {
            $pipes=[];
            $process=proc_open([PHP_BINARY,__DIR__.'/worker.php'],[['pipe','r'],['pipe','w'],['pipe','w']],$pipes,dirname(__DIR__,2),null,['bypass_shell'=>true]);
            check(is_resource($process),'No se pudo iniciar un proceso de prueba.');
            $workers[]=['process'=>$process,'pipes'=>$pipes];
            fwrite($pipes[0],json_encode($task,JSON_THROW_ON_ERROR)."\n"); fflush($pipes[0]);
        }
        $ids=[];
        foreach ($workers as $worker) {
            $ready=json_decode((string)fgets($worker['pipes'][1]),true);
            check(($ready['ready'] ?? false) && isset($ready['connection']),'Un proceso no alcanzó la barrera.');
            $ids[]=(int)$ready['connection'];
        }
        foreach ($workers as $worker) { fwrite($worker['pipes'][0],"go\n"); fflush($worker['pipes'][0]); }
        $sql='select count(distinct t.trx_mysql_thread_id) from information_schema.INNODB_LOCK_WAITS w join information_schema.INNODB_TRX t on t.trx_id=w.requesting_trx_id where t.trx_mysql_thread_id in (?,?)';
        $query=$observer->prepare($sql); $deadline=microtime(true)+10; $blocked=false;
        do { $query->execute($ids); if ((int)$query->fetchColumn()===2) { $blocked=true; break; } usleep(100000); } while (microtime(true)<$deadline);
        check($blocked,'No se pudo confirmar que ambos procesos esperaban un bloqueo InnoDB.');
        $pdo->commit();
        $results=[];
        foreach ($workers as $index=>$worker) {
            $results[]=json_decode((string)fgets($worker['pipes'][1]),true);
            fclose($worker['pipes'][0]); fclose($worker['pipes'][1]); fclose($worker['pipes'][2]);
            $exit=proc_close($worker['process']); unset($workers[$index]);
            check($exit===0,'Un proceso de prueba falló.');
        }
        $workers=[];
        return $results;
    } finally {
        if ($pdo->inTransaction()) $pdo->rollBack();
        foreach ($workers as $worker) {
            proc_terminate($worker['process']);
            foreach ($worker['pipes'] as $pipe) if (is_resource($pipe)) fclose($pipe);
            proc_close($worker['process']);
        }
    }
}

$database='mundo_juguete_test_'.bin2hex(random_bytes(8));
$marker=bin2hex(random_bytes(32));
$created=false;
try {
    [$app,$config]=bootstrapIsolated($database);
    $host=$config['host']; $port=(int)($config['port'] ?? 3306);
    check($port>0 && $port<65536,'Puerto inválido.');
    check(getenv('MUNDO_JUGUETE_TEST_SERVER_EXCLUSIVE')==='1','Se requiere una instancia exclusiva de pruebas y confirmación explícita.');
    $dsn="mysql:host=$host;port=$port;charset=utf8mb4";
    $server=new PDO($dsn,$config['username'],$config['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_TIMEOUT=>5]);
    requireDedicatedTestServer($server);
    // El nombre se genera internamente, se valida en bootstrapIsolated y CREATE falla si ya existe.
    $server->exec("CREATE DATABASE `$database` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    $created=true;
    check(DB::selectOne('select database() as name')->name===$database,'Base activa distinta.');
    check(Artisan::call('migrate',['--force'=>true,'--no-interaction'=>true])===0,'Migraciones de prueba fallidas.');
    Schema::create('concurrency_test_marker',function ($t) { $t->string('token',64); });
    DB::table('concurrency_test_marker')->insert(['token'=>$marker]);
    verifyDatabase($database,$marker);
    $tables=['users','branch_user','registers','register_sessions','sales','sale_lines','cash_movements','pos_requests','products','stocks','inventory_movements'];
    $engines=DB::table('information_schema.tables')->whereRaw('table_schema = database()')->whereIn('table_name',$tables)->select('engine')->get();
    check($engines->count()===count($tables) && $engines->every(fn($r)=>strtoupper((string)$r->engine)==='INNODB'),'Las tablas de prueba requieren InnoDB.');
    $observer=new PDO($dsn,$config['username'],$config['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_TIMEOUT=>5]);
    $base=['database'=>$database,'marker'=>$marker];
    $version=DB::selectOne('select version() as value')->value;
    try { $isolation=DB::selectOne('select @@transaction_isolation as value')->value; }
    catch (Throwable $e) { $isolation=DB::selectOne('select @@tx_isolation as value')->value; }
    echo "Base aislada creada: $database\nMotor: $version; aislamiento: $isolation\n";

    $f=fixture('laststock');
    $tasks=[];
    foreach ([0,1] as $i) $tasks[]=array_merge($base,['action'=>'sale','user'=>$f['users'][$i],'branch'=>$f['branch'],'product'=>$f['product'],'session'=>$f['sessions'][$i],'sku'=>$f['sku'],'key'=>bin2hex(random_bytes(16))]);
    $results=race($tasks,'select id from products where id = ? for update',[$f['product']],$observer);
    $statuses=array_column($results,'status'); sort($statuses);
    check($statuses===[201,422],'Venta simultánea: resultados incorrectos.');
    $rejected=array_values(array_filter($results,fn($r)=>$r['status']===422))[0];
    check(($rejected['field'] ?? '')==='pos' && ($rejected['message'] ?? '')==='Stock insuficiente.','Venta simultánea: rechazo distinto al stock.');
    check((int)DB::table('stocks')->where('product_id',$f['product'])->value('units')===0,'Venta simultánea: saldo incorrecto.');
    check(DB::table('sale_lines')->where('product_id',$f['product'])->count()===1 && DB::table('inventory_movements')->where('product_id',$f['product'])->where('type','sale')->count()===1,'Venta simultánea: trazabilidad incorrecta.');
    check(DB::table('pos_requests')->whereIn('user_id',array_slice($f['users'],0,2))->count()===1,'Venta simultánea: solicitud rechazada registrada.');
    echo "OK: dos ventas por la última unidad; una confirmada y otra rechazada.\n";

    $f=fixture('adjustment');
    $tasks=[array_merge($base,['action'=>'sale','user'=>$f['users'][0],'branch'=>$f['branch'],'product'=>$f['product'],'session'=>$f['sessions'][0],'sku'=>$f['sku'],'key'=>bin2hex(random_bytes(16))]),
        array_merge($base,['action'=>'adjustment','user'=>$f['users'][2],'branch'=>$f['branch'],'product'=>$f['product']])];
    $results=race($tasks,'select id from products where id = ? for update',[$f['product']],$observer);
    $statuses=array_column($results,'status'); sort($statuses);
    check($statuses===[201,422],'Venta frente a ajuste: resultados incorrectos.');
    if ($results[0]['status']===201) {
        check(($results[1]['field'] ?? '')==='inventory' && ($results[1]['message'] ?? '')==='La cantidad resultante está fuera de rango.','Ajuste rechazado por una causa inesperada.');
        check(DB::table('sale_lines')->where('product_id',$f['product'])->count()===1,'Falta venta ganadora.');
    } else {
        check(($results[0]['field'] ?? '')==='pos' && ($results[0]['message'] ?? '')==='Stock insuficiente.','Venta rechazada por una causa inesperada.');
        check(DB::table('sale_lines')->where('product_id',$f['product'])->count()===0,'Venta rechazada quedó registrada.');
    }
    check((int)DB::table('stocks')->where('product_id',$f['product'])->value('units')===0 && DB::table('inventory_movements')->where('product_id',$f['product'])->count()===1,'Venta frente a ajuste: saldo o historial incorrecto.');
    echo "OK: venta y ajuste compiten por la última unidad sin stock negativo.\n";

    $f=fixture('retry'); $key=bin2hex(random_bytes(16));
    $task=array_merge($base,['action'=>'sale','user'=>$f['users'][0],'branch'=>$f['branch'],'product'=>$f['product'],'session'=>$f['sessions'][0],'sku'=>$f['sku'],'key'=>$key]);
    $results=race([$task,$task],'select id from users where id = ? for update',[$f['users'][0]],$observer);
    $statuses=array_column($results,'status'); sort($statuses); $replays=array_column($results,'replay'); sort($replays);
    check($statuses===[201,201] && $replays===['false','true'] && $results[0]['body']===$results[1]['body'],'Idempotencia simultánea: respuestas distintas.');
    check((int)DB::table('stocks')->where('product_id',$f['product'])->value('units')===0 && DB::table('sale_lines')->where('product_id',$f['product'])->count()===1 && DB::table('inventory_movements')->where('product_id',$f['product'])->count()===1,'Idempotencia simultánea: registros duplicados.');
    check(DB::table('pos_requests')->where('user_id',$f['users'][0])->count()===1,'Idempotencia simultánea: solicitud duplicada.');
    echo "OK: dos solicitudes con la misma clave producen una sola venta y un reintento.\n";

    $f=fixture('conflict'); $key=bin2hex(random_bytes(16));
    $task=array_merge($base,['action'=>'sale','user'=>$f['users'][0],'branch'=>$f['branch'],'product'=>$f['product'],'session'=>$f['sessions'][0],'sku'=>$f['sku'],'key'=>$key]);
    $different=$task; $different['received_cents']=1200;
    $results=race([$task,$different],'select id from users where id = ? for update',[$f['users'][0]],$observer);
    $statuses=array_column($results,'status'); sort($statuses);
    check($statuses===[201,409] && DB::table('sale_lines')->where('product_id',$f['product'])->count()===1 && (int)DB::table('stocks')->where('product_id',$f['product'])->value('units')===0,'Misma clave con contenido distinto: resultado incorrecto.');
    echo "OK: la misma clave con datos diferentes devuelve conflicto sin duplicar.\n";
    echo "Pruebas completadas. La base de prueba queda creada para inspección.\n";
} catch (Throwable $e) {
    fwrite(STDERR,"Prueba detenida: ".get_class($e).". ".(get_class($e)===RuntimeException::class ? $e->getMessage() : 'Revise conexión, permisos y configuración sin compartir credenciales.')."\n");
    if ($created) fwrite(STDERR,"La base aislada $database queda intacta para revisión.\n");
    else fwrite(STDERR,"No se creó ninguna base.\n");
    exit(1);
}
