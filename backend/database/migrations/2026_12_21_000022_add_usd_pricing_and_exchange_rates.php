<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

// Fase 1 — Precios base en USD, tres tipos de cambio comerciales independientes, auditoría y trazabilidad histórica.
return new class extends Migration {
    // En SQLite, PRAGMA foreign_keys = OFF requiere ejecutarse fuera de transacción al reconstruir products con change().
    public $withinTransaction = false;

    public function up(): void
    {
        Schema::create('exchange_rates', function (Blueprint $t) {
            $t->id();
            $t->string('rate_type', 24)->unique('exchange_rates_type_unique');
            // Escala exacta 10^-4 Bs/USD (ej. 12.20 Bs/USD = 122000). Sin punto flotante.
            $t->unsignedBigInteger('rate_scaled');
            $t->unsignedBigInteger('updated_by_user_id')->nullable();
            $t->timestamp('created_at')->nullable();
            $t->timestamp('updated_at')->nullable();
            $t->index('updated_by_user_id', 'exchange_rates_updated_by_idx');
        });

        Schema::create('exchange_rate_logs', function (Blueprint $t) {
            $t->id();
            $t->string('batch_id', 64)->nullable();
            $t->string('rate_type', 24);
            $t->unsignedBigInteger('previous_rate_scaled')->nullable();
            $t->unsignedBigInteger('new_rate_scaled');
            $t->unsignedInteger('affected_products_count')->default(0);
            $t->unsignedBigInteger('user_id')->nullable();
            $t->string('note', 255)->nullable();
            $t->timestamp('created_at')->nullable();
            $t->index(['rate_type', 'id'], 'exchange_rate_logs_type_id_idx');
            $t->index('user_id', 'exchange_rate_logs_user_idx');
            $t->index('batch_id', 'exchange_rate_logs_batch_idx');
        });

        Schema::create('product_price_audits', function (Blueprint $t) {
            $t->id();
            $t->unsignedBigInteger('product_id');
            $t->unsignedBigInteger('user_id')->nullable();
            $t->string('source', 32);
            $t->string('batch_id', 64)->nullable();
            $t->json('old_values');
            $t->json('new_values');
            $t->json('exchange_rates_snapshot')->nullable();
            $t->timestamp('created_at')->nullable();
            $t->index(['product_id', 'id'], 'prod_price_audits_prod_id_idx');
            $t->index('batch_id', 'prod_price_audits_batch_idx');
            $t->index('user_id', 'prod_price_audits_user_idx');
            $t->index(['source', 'created_at'], 'prod_price_audits_src_date_idx');
        });

        Schema::disableForeignKeyConstraints();
        try {
            Schema::table('products', function (Blueprint $t) {
                $t->unsignedBigInteger('retail_cents')->nullable()->change();
                $t->unsignedBigInteger('wholesale_cents')->nullable()->change();
                $t->unsignedBigInteger('cost_usd_cents')->nullable();
                $t->unsignedBigInteger('retail_usd_cents')->nullable();
                $t->unsignedBigInteger('wholesale_usd_cents')->nullable();
                $t->unsignedBigInteger('pricing_version')->default(1);
                $t->timestamp('prices_updated_at')->nullable();
                $t->unsignedBigInteger('prices_updated_by_user_id')->nullable();
                $t->index('prices_updated_by_user_id', 'products_prices_updated_by_idx');
            });
        } finally {
            Schema::enableForeignKeyConstraints();
        }

        Schema::table('sale_lines', function (Blueprint $t) {
            $t->string('price_tier', 16)->nullable();
            $t->unsignedBigInteger('base_usd_cents')->nullable();
            $t->unsignedBigInteger('exchange_rate_scaled')->nullable();
        });

        // Inicializar los tres tipos de cambio comerciales en base de datos si aún no existen.
        $defaults = (array) config('pos.initial_exchange_rates_scaled', [
            'purchase' => 122000,
            'retail' => 136000,
            'wholesale' => 124000,
        ]);
        $now = now();
        foreach (['purchase', 'retail', 'wholesale'] as $type) {
            if (!DB::table('exchange_rates')->where('rate_type', $type)->exists()) {
                $scaled = (int) ($defaults[$type] ?? match ($type) {
                    'purchase' => 122000,
                    'retail' => 136000,
                    'wholesale' => 124000,
                });
                DB::table('exchange_rates')->insert([
                    'rate_type' => $type,
                    'rate_scaled' => $scaled,
                    'updated_by_user_id' => null,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }
        }
    }

    public function down(): void
    {
        Schema::table('sale_lines', function (Blueprint $t) {
            $t->dropColumn(['price_tier', 'base_usd_cents', 'exchange_rate_scaled']);
        });

        Schema::disableForeignKeyConstraints();
        try {
            DB::table('products')->whereNull('retail_cents')->update(['retail_cents' => 0]);
            DB::table('products')->whereNull('wholesale_cents')->update(['wholesale_cents' => 0]);
            Schema::table('products', function (Blueprint $t) {
                $t->dropIndex('products_prices_updated_by_idx');
                $t->dropColumn([
                    'cost_usd_cents',
                    'retail_usd_cents',
                    'wholesale_usd_cents',
                    'pricing_version',
                    'prices_updated_at',
                    'prices_updated_by_user_id',
                ]);
                $t->unsignedBigInteger('retail_cents')->nullable(false)->change();
                $t->unsignedBigInteger('wholesale_cents')->nullable(false)->change();
            });
        } finally {
            Schema::enableForeignKeyConstraints();
        }

        Schema::dropIfExists('product_price_audits');
        Schema::dropIfExists('exchange_rate_logs');
        Schema::dropIfExists('exchange_rates');
    }
};
