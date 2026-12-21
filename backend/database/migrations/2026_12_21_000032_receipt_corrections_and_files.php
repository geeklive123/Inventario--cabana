<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Correcciones de una recepción ya registrada (p. ej. «mal contado») con su motivo y el
 * antes/después de cada línea, y archivos adjuntos (factura, póliza, fotos de la llegada).
 */
return new class extends Migration {
    public function up(): void {
        Schema::create('purchase_receipt_corrections', function (Blueprint $t) {
            $t->id();
            $t->foreignId('purchase_receipt_id')->constrained('purchase_receipts');
            $t->foreignId('user_id')->constrained('users');
            $t->string('reason', 500);
            $t->integer('delta_units');
            $t->timestamp('created_at');
            $t->index('purchase_receipt_id');
        });
        Schema::create('purchase_receipt_correction_lines', function (Blueprint $t) {
            $t->id();
            $t->foreignId('purchase_receipt_correction_id')->constrained('purchase_receipt_corrections');
            $t->foreignId('product_id')->constrained('products');
            $t->string('sku');
            $t->string('name');
            $t->unsignedInteger('units_before');
            $t->unsignedInteger('units_after');
            $t->unsignedBigInteger('cost_before_cents')->nullable();
            $t->unsignedBigInteger('cost_after_cents')->nullable();
        });
        Schema::create('purchase_receipt_files', function (Blueprint $t) {
            $t->id();
            $t->foreignId('purchase_receipt_id')->constrained('purchase_receipts');
            $t->foreignId('user_id')->constrained('users');
            $t->string('original_name');
            $t->string('stored_name')->unique();
            $t->string('mime');
            $t->unsignedInteger('size_bytes');
            $t->timestamp('created_at');
            $t->index('purchase_receipt_id');
        });
    }
    public function down(): void {
        Schema::dropIfExists('purchase_receipt_files');
        Schema::dropIfExists('purchase_receipt_correction_lines');
        Schema::dropIfExists('purchase_receipt_corrections');
    }
};
