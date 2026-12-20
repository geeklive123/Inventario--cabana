<?php

namespace Tests\Feature;

use Database\Seeders\DemoSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use RuntimeException;
use Tests\TestCase;

class DemoSeederTest extends TestCase
{
    use RefreshDatabase;

    public function test_demo_populator_is_repeatable_and_preserves_existing_stock_and_password(): void
    {
        $seeder = new class extends DemoSeeder {
            public function populateForTest(string $password): void { $this->populate($password); }
        };
        $password = bin2hex(random_bytes(16));
        $seeder->populateForTest($password);
        $this->assertDatabaseCount('branches', 1);
        $this->assertDatabaseCount('registers', 4);
        $this->assertDatabaseCount('users', 5);
        $this->assertDatabaseCount('products', 2);
        $this->assertDatabaseHas('stocks', ['mode'=>'controlled','units'=>30]);
        $this->assertDatabaseHas('stocks', ['mode'=>'unlimited','units'=>0]);
        $controlled = DB::table('stocks')->where('mode','controlled')->first();
        DB::table('stocks')->where('branch_id',$controlled->branch_id)->where('product_id',$controlled->product_id)->update(['units'=>27]);
        $seeder->populateForTest(bin2hex(random_bytes(16)));
        $this->assertDatabaseCount('registers', 4);
        $this->assertDatabaseCount('users', 5);
        $this->assertDatabaseCount('branch_user', 5);
        $this->assertDatabaseCount('products', 2);
        $this->assertDatabaseHas('stocks', ['mode'=>'controlled','units'=>27]);
        $this->assertTrue(Hash::check($password, DB::table('users')->where('email','admin.demo@example.test')->value('password')));
    }

    public function test_seeder_refuses_non_local_environment(): void
    {
        $this->expectException(RuntimeException::class);
        (new DemoSeeder)->run();
    }

    public function test_seeder_refuses_other_databases_and_non_loopback_hosts_even_in_local_environment(): void
    {
        $original = config('database.connections.mysql');
        $default = config('database.default');
        app()->instance('env','local');
        config(['database.default'=>'mysql','database.connections.mysql.database'=>'another_database','database.connections.mysql.host'=>'127.0.0.1','database.connections.mysql.url'=>null,'database.connections.mysql.unix_socket'=>'']);
        try {
            foreach ([['another_database','127.0.0.1'],['mundo_juguete_dev','192.0.2.1']] as [$database,$host]) {
                config(['database.connections.mysql.database'=>$database,'database.connections.mysql.host'=>$host]);
                try {
                    (new DemoSeeder)->run();
                    $this->fail('Se aceptó un destino no autorizado.');
                } catch (RuntimeException $exception) {
                    $this->assertStringContainsString('requiere entorno local', $exception->getMessage());
                }
            }
        } finally {
            config(['database.connections.mysql'=>$original,'database.default'=>$default]);
            app()->instance('env','testing');
        }
    }
}
