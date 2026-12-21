<?php
namespace Database\Seeders;
use Illuminate\Support\Facades\DB;
use RuntimeException;
class SqliteQrSimulationSeeder extends DemoSeeder {
    public function run(): void {
        $expected=realpath(base_path('runtime/sqlite-qr-simulado/catalogo.sqlite'));
        if (!app()->environment('local') || getenv('CABANA_QR_SIMULATION_DB')!=='1' || config('database.default')!=='sqlite'
            || config('database.connections.sqlite.url') || !$expected || realpath((string)config('database.connections.sqlite.database'))!==$expected)
            throw new RuntimeException('Seeder exclusivo de SQLite QR simulada.');
        $password=getenv('MUNDO_JUGUETE_DEMO_PASSWORD');
        if (!is_string($password) || strlen($password)<12) throw new RuntimeException('Falta contraseña ficticia.');
        $this->populate($password);
        DB::transaction(function () {
            $branch=DB::table('branches')->where('name','DEMO - Sucursal de prueba')->value('id');
            foreach ([5,6] as $number) DB::table('registers')->insertOrIgnore(['branch_id'=>$branch,'name'=>'DEMO - Caja '.$number]);
            DB::table('users')->where('email','admin.demo@example.test')->where('role','admin')->update(['can_manage_bank_settings'=>true]);
        });
    }
}