<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Console\Seeds\WithoutModelEvents;
use Illuminate\Database\Seeder;

class DatabaseSeeder extends Seeder
{
    use WithoutModelEvents;

    /**
     * Seed the application's database.
     */
    public function run(): void
    {
        // Crea una cuenta con contraseña conocida: jamás fuera de una computadora de desarrollo.
        if (! app()->environment(['local', 'testing'])) throw new \RuntimeException('El seeder de prueba no se ejecuta en producción.');

        User::factory()->create([
            'name' => 'Test User',
            'email' => 'test@example.com',
        ]);
    }
}
