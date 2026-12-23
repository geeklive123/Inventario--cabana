<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Método de pago Tarjeta (terminal bancario físico externo):
 * Agrega únicamente el importe cobrado con tarjeta en centavos (nullable para conservar
 * intactas todas las ventas históricas). Jamás almacena números de tarjeta, CVV ni datos sensibles.
 */
return new class extends Migration {
    public function up(): void
    {
        if (!Schema::hasColumn('sales', 'card_amount_cents')) {
            Schema::table('sales', function (Blueprint $t) {
                $t->unsignedBigInteger('card_amount_cents')->nullable()->after('qr_amount_cents');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('sales', 'card_amount_cents')) {
            Schema::table('sales', function (Blueprint $t) {
                $t->dropColumn('card_amount_cents');
            });
        }
    }
};
