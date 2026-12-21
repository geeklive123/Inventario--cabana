<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Mínimo de unidades del mismo producto para cobrar precio mayorista (antes fijo en 3). */
return new class extends Migration {
    public function up(): void {
        Schema::table('products', function (Blueprint $t) {
            $t->unsignedInteger('wholesale_min_units')->default(3);
        });
    }
    public function down(): void {
        Schema::table('products', fn (Blueprint $t) => $t->dropColumn('wholesale_min_units'));
    }
};
