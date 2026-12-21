<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Recepción de mercadería: cada llegada (contenedor o pedido) suma stock a una sucursal
 * con su proveedor, documento y costo por línea. Las recepciones migradas del sistema
 * anterior quedan como historial y no mueven stock.
 */
return new class extends Migration {
    public function up(): void {
        Schema::create('purchase_receipts', function (Blueprint $t) {
            $t->id();
            $t->foreignId('branch_id')->constrained('branches');
            $t->foreignId('user_id')->constrained('users');
            $t->string('supplier')->nullable();
            $t->string('container')->nullable();
            $t->string('document')->nullable();
            $t->string('note', 500)->nullable();
            $t->string('source')->default('manual');
            $t->string('legacy_id')->nullable()->unique();
            $t->unsignedInteger('total_units');
            $t->unsignedBigInteger('total_cost_cents')->nullable();
            $t->timestamp('received_at');
            $t->timestamp('created_at');
            $t->index(['branch_id', 'received_at']);
            $t->index('container');
        });
        Schema::create('purchase_receipt_lines', function (Blueprint $t) {
            $t->id();
            $t->foreignId('purchase_receipt_id')->constrained('purchase_receipts');
            $t->foreignId('product_id')->constrained('products');
            $t->string('sku');
            $t->string('name');
            $t->unsignedInteger('units');
            $t->unsignedBigInteger('unit_cost_cents')->nullable();
            $t->index('product_id');
        });
    }
    public function down(): void {
        Schema::dropIfExists('purchase_receipt_lines');
        Schema::dropIfExists('purchase_receipts');
    }
};
