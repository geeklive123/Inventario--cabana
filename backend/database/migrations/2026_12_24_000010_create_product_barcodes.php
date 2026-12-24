<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

// Otros códigos de barras de un mismo producto (variantes de color o diseño con igual precio y stock). El principal sigue siendo products.sku.
return new class extends Migration {
    public function up(): void
    {
        Schema::create('product_barcodes', function (Blueprint $t) {
            $t->id();
            $t->foreignId('product_id')->constrained()->cascadeOnDelete();
            $t->string('code')->unique();
            $t->timestamp('created_at');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('product_barcodes');
    }
};
