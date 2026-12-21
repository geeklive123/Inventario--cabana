<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

// Fase Pagos Mixtos y Descuento Individual (10%): columnas aditivas sin alterar ventas ni configuraciones previas.
return new class extends Migration {
    public function up(): void
    {
        Schema::table('sale_lines', function (Blueprint $t) {
            $t->unsignedBigInteger('base_unit_price_cents')->nullable();
            $t->unsignedTinyInteger('discount_percent')->default(0);
            $t->unsignedBigInteger('discount_cents')->default(0);
            $t->unsignedBigInteger('discount_user_id')->nullable();
            $t->index('discount_user_id', 'sale_lines_discount_user_index');
        });

        Schema::table('sales', function (Blueprint $t) {
            $t->unsignedBigInteger('subtotal_before_discount_cents')->nullable();
            $t->unsignedBigInteger('discount_cents')->default(0);
            $t->unsignedBigInteger('discount_user_id')->nullable();
            $t->unsignedBigInteger('cash_amount_cents')->nullable();
            $t->unsignedBigInteger('qr_amount_cents')->nullable();
            $t->index('discount_user_id', 'sales_discount_user_index');
        });

        Schema::table('qr_payment_attempts', function (Blueprint $t) {
            $t->string('payment_mode', 16)->default('qr');
            $t->unsignedBigInteger('sale_total_cents')->nullable();
            $t->unsignedBigInteger('cash_amount_cents')->default(0);
        });
    }

    public function down(): void
    {
        Schema::table('qr_payment_attempts', function (Blueprint $t) {
            $t->dropColumn(['payment_mode', 'sale_total_cents', 'cash_amount_cents']);
        });

        Schema::table('sales', function (Blueprint $t) {
            $t->dropIndex('sales_discount_user_index');
            $t->dropColumn([
                'subtotal_before_discount_cents',
                'discount_cents',
                'discount_user_id',
                'cash_amount_cents',
                'qr_amount_cents',
            ]);
        });

        Schema::table('sale_lines', function (Blueprint $t) {
            $t->dropIndex('sale_lines_discount_user_index');
            $t->dropColumn([
                'base_unit_price_cents',
                'discount_percent',
                'discount_cents',
                'discount_user_id',
            ]);
        });
    }
};
