<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Bitácora: quién cambió qué y cuándo (productos, precios, usuarios, sucursales, cajas, accesos).
 * Solo se agregan filas; la aplicación no ofrece editarlas ni borrarlas.
 * Nunca guarda contraseñas, tokens ni credenciales bancarias.
 */
return new class extends Migration {
    public function up(): void {
        Schema::create('audit_logs', function (Blueprint $t) {
            $t->id();
            $t->foreignId('user_id')->nullable()->constrained('users');
            // Copia del nombre al momento del cambio: el registro se entiende aunque luego renombren al usuario.
            $t->string('user_name')->nullable();
            $t->string('action', 64);
            $t->string('subject_type', 32)->nullable();
            $t->unsignedBigInteger('subject_id')->nullable();
            $t->string('subject_label')->nullable();
            $t->foreignId('branch_id')->nullable()->constrained('branches');
            $t->json('changes')->nullable();
            $t->json('meta')->nullable();
            $t->string('ip', 45)->nullable();
            $t->timestamp('created_at');
            $t->index('created_at');
            $t->index(['subject_type', 'subject_id']);
            $t->index(['user_id', 'created_at']);
            $t->index(['action', 'created_at']);
        });
    }

    public function down(): void {
        Schema::dropIfExists('audit_logs');
    }
};
