<?php
require __DIR__.'/bootstrap.php';
try {
    $input=json_decode(fgets(STDIN),true,512,JSON_THROW_ON_ERROR);
    [$app,$config]=bootstrapIsolated($input['database']);
    verifyDatabase($input['database'],$input['marker']);
    $db=Illuminate\Support\Facades\DB::connection();
    $db->statement('SET SESSION innodb_lock_wait_timeout = 15');
    $connection=(int)$db->selectOne('select connection_id() as id')->id;
    $actor=App\Models\User::findOrFail($input['user']);
    fwrite(STDOUT,json_encode(['ready'=>true,'connection'=>$connection])."\n"); fflush(STDOUT);
    if (trim((string)fgets(STDIN)) !== 'go') throw new RuntimeException('Barrera inválida.');
    if ($input['action']==='adjustment') {
        $request=Illuminate\Http\Request::create('/api/branches/'.$input['branch'].'/stocks/'.$input['product'].'/movements','POST',[],[],[],
            ['CONTENT_TYPE'=>'application/json','HTTP_ACCEPT'=>'application/json'],json_encode(['type'=>'adjustment','quantity'=>-1,'reason'=>'Ajuste sintético']));
        $request->setUserResolver(fn()=>$actor);
        $response=app(App\Http\Controllers\InventoryController::class)->move($request,app(App\Services\InventoryService::class),$input['branch'],$input['product']);
        $result=['status'=>$response->getStatusCode()];
    } elseif ($input['action']==='sale') {
        $payload=['session_id'=>$input['session'],'items'=>[['sku'=>$input['sku'],'presentation'=>'unit','quantity'=>1]],'payment_method'=>'cash','received_cents'=>$input['received_cents'] ?? 1000];
        $request=Illuminate\Http\Request::create('/api/sales','POST',[],[],[],
            ['HTTP_IDEMPOTENCY_KEY'=>$input['key'],'CONTENT_TYPE'=>'application/json','HTTP_ACCEPT'=>'application/json'],json_encode($payload));
        $request->setUserResolver(fn()=>$actor);
        $response=app(App\Http\Controllers\PosController::class)->sell($request,app(App\Services\PosService::class),app(App\Services\PosIdempotency::class));
        $result=['status'=>$response->getStatusCode(),'body'=>$response->getData(true),'replay'=>$response->headers->get('Idempotent-Replay')];
    } else throw new RuntimeException('Operación de prueba inválida.');
    fwrite(STDOUT,json_encode($result)."\n");
} catch (Illuminate\Validation\ValidationException $e) {
    $errors=$e->errors();
    fwrite(STDOUT,json_encode(['status'=>422,'kind'=>'validation','field'=>array_key_first($errors),'message'=>reset($errors)[0]])."\n");
} catch (Symfony\Component\HttpKernel\Exception\HttpExceptionInterface $e) {
    fwrite(STDOUT,json_encode(['status'=>$e->getStatusCode(),'kind'=>'http'])."\n");
} catch (Throwable $e) {
    fwrite(STDOUT,json_encode(['status'=>500,'kind'=>get_class($e)])."\n");
    exit(1);
}
