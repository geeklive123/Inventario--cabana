<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Categorías y marcas creadas desde administración, aunque todavía no las use ningún producto.
 * El producto sigue guardando el nombre en su propia columna; esta tabla no modifica productos.
 */
return new class extends Migration {
    public function up(): void {
        Schema::create('product_labels', function (Blueprint $t) {
            $t->id();
            $t->string('type', 16);
            $t->string('name');
            $t->timestamps();
            $t->unique(['type', 'name']);
        });
    }

    public function down(): void {
        Schema::dropIfExists('product_labels');
    }
};
