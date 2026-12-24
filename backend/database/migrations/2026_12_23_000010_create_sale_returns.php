<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

// Anulaciones, devoluciones y cambios: la venta original nunca se modifica ni se borra; la reversión se registra aparte.
return new class extends Migration {
    public function up(): void
    {
        Schema::create('sale_returns', function (Blueprint $t) {
            $t->id();
            $t->foreignId('sale_id')->constrained();
            $t->foreignId('user_id')->constrained();
            $t->string('kind', 16);
            $t->string('refund_method', 16);
            // Valor de lo devuelto. En un cambio parte o todo paga la venta nueva: refund_cents es el dinero entregado.
            $t->unsignedBigInteger('total_cents');
            $t->unsignedBigInteger('refund_cents');
            $t->foreignId('new_sale_id')->nullable()->constrained('sales');
            $t->string('reason', 200);
            // Solo si se devolvió efectivo: el retiro que descuenta ese dinero de una caja abierta.
            $t->foreignId('cash_movement_id')->nullable()->constrained();
            $t->timestamp('created_at');
            $t->index('created_at');
        });
        Schema::create('sale_return_lines', function (Blueprint $t) {
            $t->id();
            $t->foreignId('sale_return_id')->constrained();
            $t->foreignId('sale_line_id')->constrained();
            $t->unsignedInteger('units');
            $t->unsignedBigInteger('amount_cents');
            $t->boolean('restocked');
        });
        // Parte de la venta pagada con productos devueltos: no es efectivo ni tarjeta.
        Schema::table('sales', fn (Blueprint $t) => $t->unsignedBigInteger('credit_cents')->default(0));
    }

    public function down(): void
    {
        Schema::dropIfExists('sale_return_lines');
        Schema::dropIfExists('sale_returns');
        Schema::table('sales', fn (Blueprint $t) => $t->dropColumn('credit_cents'));
    }
};
