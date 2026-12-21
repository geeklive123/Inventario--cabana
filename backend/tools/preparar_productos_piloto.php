<?php
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
require __DIR__.'/../vendor/autoload.php';
$app=require __DIR__.'/../bootstrap/app.php'; $app->make(Kernel::class)->bootstrap();
if (!app(\App\Services\LocalPrintPilot::class)->enabled()) throw new RuntimeException('Solo se permite SQLite de integración con el piloto activo.');
DB::transaction(function () {
    $branch=DB::table('branches')->where('name','DEMO - Sucursal de prueba')->value('id');
    if (!$branch) throw new RuntimeException('No existe la sucursal ficticia.');
    foreach ([['PRUEBA-AUTO-20','PRUEBA - Auto de juguete',2000,30],['PRUEBA-MUNECA-35','PRUEBA - Muñeca',3500,20]] as [$sku,$name,$price,$units]) {
        if (DB::table('products')->where('sku',$sku)->exists()) throw new RuntimeException('Un SKU de prueba ya existe; no se sobreescribirá.');
        $id=DB::table('products')->insertGetId(['sku'=>$sku,'name'=>$name,'retail_cents'=>$price,'wholesale_cents'=>$price,'sell_unit'=>true,'active'=>true,'created_at'=>now(),'updated_at'=>now()]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$id,'mode'=>'controlled','units'=>$units]);
    }
});
echo "Productos ficticios creados en SQLite de integración.\n";
