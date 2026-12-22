<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Traslados de mercadería entre sucursales: restan en una y suman en la otra en un solo paso. */
return new class extends Migration {
    public function up(): void {
        Schema::create('stock_transfers', function (Blueprint $t) {
            $t->id();
            $t->foreignId('from_branch_id')->constrained('branches');
            $t->foreignId('to_branch_id')->constrained('branches');
            $t->foreignId('user_id')->constrained('users');
            $t->string('note', 255)->nullable();
            $t->unsignedInteger('total_units');
            $t->timestamp('created_at');
            $t->index(['from_branch_id', 'created_at']);
            $t->index(['to_branch_id', 'created_at']);
        });
        Schema::create('stock_transfer_lines', function (Blueprint $t) {
            $t->id();
            $t->foreignId('stock_transfer_id')->constrained('stock_transfers');
            $t->foreignId('product_id')->constrained('products');
            $t->string('sku');
            $t->string('name');
            $t->unsignedInteger('units');
        });
    }
    public function down(): void {
        Schema::dropIfExists('stock_transfer_lines');
        Schema::dropIfExists('stock_transfers');
    }
};
