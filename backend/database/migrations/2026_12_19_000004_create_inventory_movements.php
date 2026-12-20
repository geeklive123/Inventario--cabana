<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::create('inventory_movements', function (Blueprint $t) {
            $t->id();
            $t->foreignId('branch_id')->constrained();
            $t->foreignId('product_id')->constrained();
            $t->foreignId('user_id')->constrained();
            $t->foreignId('sale_id')->nullable()->constrained();
            $t->string('type',32); $t->string('reason',255);
            $t->string('mode_before',16)->nullable(); $t->string('mode_after',16)->nullable();
            $t->bigInteger('delta_units')->nullable();
            $t->unsignedInteger('quantity_units')->nullable();
            $t->unsignedInteger('units_before')->nullable(); $t->unsignedInteger('units_after')->nullable();
            $t->timestamp('created_at');
            $t->index(['branch_id','product_id','id']);
        });
    }
    public function down(): void { Schema::dropIfExists('inventory_movements'); }
};
