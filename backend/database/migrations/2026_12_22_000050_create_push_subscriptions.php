<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Teléfonos y computadoras donde administración activó los avisos. Una fila por navegador. */
return new class extends Migration {
    public function up(): void {
        Schema::create('push_subscriptions', function (Blueprint $t) {
            $t->id();
            $t->foreignId('user_id')->constrained()->cascadeOnDelete();
            $t->text('endpoint');
            // La dirección es demasiado larga para un índice en MySQL: se busca por su huella.
            $t->char('endpoint_hash', 64)->unique();
            $t->string('public_key', 128);
            $t->string('auth_token', 64);
            $t->boolean('qr_review')->default(true);
            $t->boolean('cash_difference')->default(true);
            $t->boolean('out_of_stock')->default(true);
            $t->timestamps();
        });
    }

    public function down(): void {
        Schema::dropIfExists('push_subscriptions');
    }
};
