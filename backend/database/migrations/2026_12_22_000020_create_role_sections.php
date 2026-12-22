<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Secciones que administración activó o apagó para un rol. Sin fila vale el valor inicial de RoleSections. */
return new class extends Migration {
    public function up(): void {
        Schema::create('role_sections', function (Blueprint $t) {
            $t->id();
            $t->string('role', 32);
            $t->string('section', 64);
            $t->boolean('enabled');
            $t->timestamps();
            $t->unique(['role', 'section']);
        });
    }

    public function down(): void {
        Schema::dropIfExists('role_sections');
    }
};
