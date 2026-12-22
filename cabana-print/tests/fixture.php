<?php
// Solo datos ficticios; se niega a usar una base fuera de build.
require __DIR__.'/../../backend/vendor/autoload.php';
$app=require __DIR__.'/../../backend/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$expected=realpath(__DIR__.'/../build');
$db=realpath((string)config('database.connections.sqlite.database'));
if (!app()->environment('local') || config('database.default')!=='sqlite' || !$expected || !$db || !str_starts_with(strtolower($db),strtolower($expected).DIRECTORY_SEPARATOR)) throw new RuntimeException('Base aislada requerida.');
use Illuminate\Support\Facades\DB;
DB::transaction(function () {
 $user=DB::table('users')->insertGetId(['name'=>'Cajera ficticia','email'=>'print-test@example.test','password'=>'x','role'=>'cashier','active'=>1]);
 $branch=DB::table('branches')->insertGetId(['name'=>'Sucursal ficticia']);
 $register=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>'Caja ficticia']);
 $session=DB::table('register_sessions')->insertGetId(['register_id'=>$register,'user_id'=>$user,'opening_cents'=>0,'opened_at'=>now()]);
 $product=DB::table('products')->insertGetId(['sku'=>'000123','name'=>'Muñeca ficticia','retail_cents'=>9500,'wholesale_cents'=>9500]);
 $sale=DB::table('sales')->insertGetId(['register_session_id'=>$session,'payment_method'=>'cash','total_cents'=>9500,'received_cents'=>10000,'change_cents'=>500,'created_at'=>now(),'updated_at'=>now()]);
 DB::table('sale_lines')->insert(['sale_id'=>$sale,'product_id'=>$product,'sku'=>'000123','name'=>'Muñeca ficticia','units'=>1,'unit_price_cents'=>9500,'subtotal_cents'=>9500]);
 DB::table('print_devices')->insert(['register_id'=>$register,'name'=>'Dispositivo ficticio','token_hash'=>hash('sha256',str_repeat('a',64)),'created_at'=>now(),'updated_at'=>now()]);
 app(App\Services\OnlinePrintQueue::class)->enqueueSale($sale);
});
echo "Datos ficticios preparados.\n";
