<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::table('users', function (Blueprint $t) { $t->string('role')->default('cashier'); });
        Schema::table('stocks', function (Blueprint $t) { $t->string('mode')->default('controlled'); });
        Schema::create('stock_mode_changes', function (Blueprint $t) {
            $t->id(); $t->foreignId('branch_id')->constrained(); $t->foreignId('product_id')->constrained();
            $t->foreignId('user_id')->constrained(); $t->string('previous_mode'); $t->string('new_mode');
            $t->unsignedInteger('physical_units')->nullable(); $t->timestamp('created_at');
        });
    }
    public function down(): void {
        Schema::dropIfExists('stock_mode_changes');
        Schema::table('stocks', fn (Blueprint $t) => $t->dropColumn('mode'));
        Schema::table('users', fn (Blueprint $t) => $t->dropColumn('role'));
    }
};
