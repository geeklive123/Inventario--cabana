<?php

namespace Database\Seeders;

use RuntimeException;
use Illuminate\Support\Facades\DB;

class SqliteTemporalSeeder extends DemoSeeder
{
    public function run(): void
    {
        $expected = base_path('runtime/sqlite-temporal/catalogo.sqlite');
        if (! app()->environment('local') || config('database.default') !== 'sqlite'
            || config('database.connections.sqlite.url') || realpath(config('database.connections.sqlite.database')) !== realpath($expected)
            || ! is_file($expected) || getenv('MUNDO_JUGUETE_SQLITE_TEMPORAL') !== '1') {
            throw new RuntimeException('El seeder requiere la base SQLite temporal del proyecto.');
        }
        $password = getenv('MUNDO_JUGUETE_DEMO_PASSWORD');
        if (! is_string($password) || strlen($password) < 12) {
            throw new RuntimeException('Se requiere una contraseña de demostración de al menos 12 caracteres.');
        }
        $this->populate($password);
        DB::transaction(function () {
            $branch = DB::table('branches')->where('name', 'DEMO - Sucursal de prueba')->value('id');
            if (! $branch) throw new RuntimeException('No se encontró la sucursal ficticia.');
            foreach ([5, 6] as $number) {
                $name = 'DEMO - Caja '.$number;
                if (! DB::table('registers')->where('branch_id', $branch)->where('name', $name)->exists()) {
                    DB::table('registers')->insert(['branch_id'=>$branch, 'name'=>$name]);
                }
            }
        });
    }
}
