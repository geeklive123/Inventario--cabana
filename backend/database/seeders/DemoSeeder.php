<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use RuntimeException;

class DemoSeeder extends Seeder
{
    public function run(): void
    {
        $connection = config('database.default');
        $settings = config('database.connections.'.$connection, []);
        if (! app()->environment('local') || $connection !== 'mysql'
            || ($settings['database'] ?? null) !== 'mundo_juguete_dev'
            || ! in_array($settings['host'] ?? null, ['127.0.0.1', 'localhost', '::1'], true)
            || ! empty($settings['url']) || ! empty($settings['unix_socket'])) {
            throw new RuntimeException('DemoSeeder requiere entorno local y MySQL local mundo_juguete_dev sin URL ni socket.');
        }

        $password = getenv('MUNDO_JUGUETE_DEMO_PASSWORD');
        if (! is_string($password) || strlen($password) < 12) {
            throw new RuntimeException('Defina MUNDO_JUGUETE_DEMO_PASSWORD con al menos 12 caracteres para crear usuarios de prueba.');
        }

        $this->populate($password);
    }

    protected function populate(string $password): void
    {
        DB::transaction(function () use ($password) {
            // Datos ficticios con nombres realistas. Si existe la siembra anterior con
            // prefijo «DEMO - », se renombra en sitio para no duplicar registros.
            $branchName = 'Sucursal Central';
            DB::table('branches')->where('name', 'DEMO - Sucursal de prueba')->update(['name' => $branchName]);
            $branch = DB::table('branches')->where('name', $branchName)->value('id');
            if (! $branch) {
                $branch = DB::table('branches')->insertGetId(['name'=>$branchName, 'created_at'=>now(), 'updated_at'=>now()]);
            }
            static::renameLegacyRegisters($branch);

            for ($i = 1; $i <= 4; $i++) {
                $name = 'Caja '.$i;
                if (! DB::table('registers')->where('branch_id',$branch)->where('name',$name)->exists()) {
                    DB::table('registers')->insert(['branch_id'=>$branch,'name'=>$name]);
                }
            }

            $accounts = [['admin.demo@example.test','Administración','admin']];
            for ($i = 1; $i <= 4; $i++) {
                $accounts[] = ["cajera{$i}.demo@example.test", "Cajera {$i}", 'cashier'];
            }
            foreach ($accounts as [$email,$name,$role]) {
                $user = DB::table('users')->where('email',$email)->value('id');
                if ($user && DB::table('users')->where('id',$user)->value('name') !== $name) {
                    DB::table('users')->where('id',$user)->update(['name'=>$name]);
                }
                if (! $user) {
                    $user = DB::table('users')->insertGetId(['name'=>$name,'email'=>$email,'role'=>$role,'password'=>Hash::make($password),'created_at'=>now(),'updated_at'=>now()]);
                } elseif (DB::table('users')->where('id',$user)->value('role') !== $role) {
                    throw new RuntimeException('Una cuenta demo existente tiene un rol diferente; revise antes de continuar.');
                }
                if (! DB::table('branch_user')->where('branch_id',$branch)->where('user_id',$user)->exists()) {
                    DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$user]);
                }
            }

            $products = [
                ['JG-1001','REF-8821','Pelota inflable 40 cm',1000,800,'controlled',30,'DEMO-001'],
                ['JG-1002','REF-4410','Bloques armables 120 piezas',1500,1200,'unlimited',0,'DEMO-002'],
            ];
            foreach ($products as [$sku,$reference,$name,$retail,$wholesale,$mode,$units,$legacySku]) {
                if (! DB::table('products')->where('sku',$sku)->exists()) {
                    DB::table('products')->where('sku',$legacySku)->where('name','like','DEMO - %')
                        ->update(['sku'=>$sku,'factory_code'=>$reference,'name'=>$name,'updated_at'=>now()]);
                }
                $product = DB::table('products')->where('sku',$sku)->value('id');
                if (! $product) {
                    $product = DB::table('products')->insertGetId(['sku'=>$sku,'factory_code'=>$reference,'name'=>$name,'retail_cents'=>$retail,'wholesale_cents'=>$wholesale,'sell_unit'=>true,'active'=>true,'created_at'=>now(),'updated_at'=>now()]);
                } elseif (DB::table('products')->where('id',$product)->value('name') !== $name) {
                    throw new RuntimeException('Un SKU demo pertenece a otro producto; revise antes de continuar.');
                }
                if (! DB::table('stocks')->where('branch_id',$branch)->where('product_id',$product)->exists()) {
                    DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'mode'=>$mode,'units'=>$units]);
                }
            }
        });
    }

    /** Renombra «DEMO - Caja N» a «Caja N» dentro de la sucursal ficticia. */
    protected static function renameLegacyRegisters(int $branch): void
    {
        foreach (DB::table('registers')->where('branch_id',$branch)->where('name','like','DEMO - Caja %')->get(['id','name']) as $register) {
            $name = substr($register->name, strlen('DEMO - '));
            if (! DB::table('registers')->where('branch_id',$branch)->where('name',$name)->exists()) {
                DB::table('registers')->where('id',$register->id)->update(['name'=>$name]);
            }
        }
    }
}
