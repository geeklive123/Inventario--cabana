<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::create('branches', function (Blueprint $t) { $t->id(); $t->string('name'); $t->timestamps(); });
        Schema::create('branch_user', function (Blueprint $t) { $t->foreignId('branch_id')->constrained(); $t->foreignId('user_id')->constrained(); $t->primary(['branch_id','user_id']); });
        Schema::create('products', function (Blueprint $t) { $t->id(); $t->string('sku')->unique(); $t->string('factory_code')->nullable(); $t->string('name'); $t->unsignedInteger('units_per_box')->nullable(); $t->boolean('sell_unit')->default(true); $t->boolean('sell_dozen')->default(false); $t->boolean('sell_box')->default(false); $t->unsignedBigInteger('retail_cents'); $t->unsignedBigInteger('wholesale_cents'); $t->boolean('active')->default(true); $t->timestamps(); });
        Schema::create('stocks', function (Blueprint $t) { $t->foreignId('branch_id')->constrained(); $t->foreignId('product_id')->constrained(); $t->unsignedInteger('units'); $t->primary(['branch_id','product_id']); });
        Schema::create('registers', function (Blueprint $t) { $t->id(); $t->foreignId('branch_id')->constrained(); $t->string('name'); $t->unique(['branch_id','name']); });
        Schema::create('register_sessions', function (Blueprint $t) { $t->id(); $t->foreignId('register_id')->constrained(); $t->foreignId('user_id')->constrained(); $t->unsignedBigInteger('opening_cents'); $t->timestamp('opened_at'); $t->timestamp('closed_at')->nullable(); $t->unsignedBigInteger('counted_cents')->nullable(); });
        Schema::create('sales', function (Blueprint $t) { $t->id(); $t->foreignId('register_session_id')->constrained(); $t->unsignedBigInteger('total_cents'); $t->string('payment_method'); $t->timestamps(); });
        Schema::create('sale_lines', function (Blueprint $t) { $t->id(); $t->foreignId('sale_id')->constrained(); $t->foreignId('product_id')->constrained(); $t->string('sku'); $t->string('name'); $t->unsignedInteger('units'); $t->unsignedBigInteger('unit_price_cents'); $t->unsignedBigInteger('subtotal_cents'); });
        Schema::create('catalog_imports', function (Blueprint $t) { $t->id(); $t->string('source_name'); $t->timestamp('created_at'); });
        Schema::create('catalog_import_rows', function (Blueprint $t) { $t->id(); $t->foreignId('catalog_import_id')->constrained(); $t->unsignedInteger('source_row'); $t->json('raw'); $t->json('issues'); });
    }
    public function down(): void { foreach (['catalog_import_rows','catalog_imports','sale_lines','sales','register_sessions','registers','stocks','products','branch_user','branches'] as $table) Schema::dropIfExists($table); }
};
