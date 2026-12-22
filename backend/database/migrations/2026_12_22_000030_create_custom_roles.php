<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Roles creados por administración. Cada uno parte de un rol base: users.role guarda siempre el base
 * (de él dependen las reglas de caja, precios y stock) y custom_role_id decide qué secciones ve.
 */
return new class extends Migration {
    public function up(): void {
        Schema::create('custom_roles', function (Blueprint $t) {
            $t->id();
            $t->string('name', 40)->unique();
            $t->string('base', 32);
            $t->timestamps();
        });
        // Sin clave foránea a propósito: si el rol faltara, la cuenta queda sin secciones en vez de recuperar todas las del base.
        Schema::table('users', fn (Blueprint $t) => $t->unsignedBigInteger('custom_role_id')->nullable()->index());
    }

    public function down(): void {
        Schema::table('users', function (Blueprint $t) {
            $t->dropIndex(['custom_role_id']);
            $t->dropColumn('custom_role_id');
        });
        Schema::dropIfExists('custom_roles');
    }
};
