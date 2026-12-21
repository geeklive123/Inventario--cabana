<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Entrada rápida con PIN para cajeras, solo desde equipos autorizados por administración.
 * El equipo guarda un token aleatorio en una cookie httpOnly; la base guarda solo su hash.
 */
return new class extends Migration {
    public function up(): void {
        Schema::table('users', function (Blueprint $t) {
            $t->string('pin_hash')->nullable();
        });
        Schema::create('pos_devices', function (Blueprint $t) {
            $t->id();
            $t->string('name');
            $t->string('token_hash', 64)->unique();
            $t->foreignId('created_by')->constrained('users');
            $t->timestamp('created_at');
            $t->timestamp('last_used_at')->nullable();
            $t->timestamp('revoked_at')->nullable();
        });
    }
    public function down(): void {
        Schema::dropIfExists('pos_devices');
        Schema::table('users', fn (Blueprint $t) => $t->dropColumn('pin_hash'));
    }
};
