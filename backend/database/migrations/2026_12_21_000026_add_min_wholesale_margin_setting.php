<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

// Margen mínimo mayorista configurable en base de datos (valor inicial Bs 1.00 = 100 centavos).
return new class extends Migration {
    public function up(): void
    {
        Schema::create('pricing_settings', function (Blueprint $t) {
            $t->id();
            $t->string('setting_key', 48)->unique('pricing_settings_key_unique');
            $t->unsignedBigInteger('value_cents');
            $t->unsignedBigInteger('updated_by_user_id')->nullable();
            $t->timestamp('created_at')->nullable();
            $t->timestamp('updated_at')->nullable();
            $t->index('updated_by_user_id', 'pricing_settings_updated_by_idx');
        });

        $initialCents = max(0, (int) config('pos.initial_min_wholesale_margin_cents', 100));
        $now = now();
        DB::table('pricing_settings')->insertOrIgnore([
            'setting_key' => 'min_wholesale_margin_cents',
            'value_cents' => $initialCents,
            'updated_by_user_id' => null,
            'created_at' => $now,
            'updated_at' => $now,
        ]);
    }

    public function down(): void
    {
        Schema::dropIfExists('pricing_settings');
    }
};
