<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Historial de cambios de cada producto: quién, cuándo, qué campo y su valor antes/después. */
return new class extends Migration {
    public function up(): void {
        Schema::create('product_changes', function (Blueprint $t) {
            $t->id();
            $t->foreignId('product_id')->constrained('products');
            $t->foreignId('user_id')->nullable()->constrained('users');
            $t->string('action');
            $t->text('changes');
            $t->string('note', 500)->nullable();
            $t->timestamp('created_at');
            $t->index(['product_id', 'id']);
        });
    }
    public function down(): void {
        Schema::dropIfExists('product_changes');
    }
};
