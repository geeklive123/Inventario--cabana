<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::table('products', function (Blueprint $t) {
            $t->text('description')->nullable();
            $t->string('category')->nullable();
            $t->string('brand')->nullable();
            $t->unsignedBigInteger('cost_cents')->nullable();
            $t->json('image_urls')->nullable();
        });
    }
    public function down(): void {
        Schema::table('products', fn (Blueprint $t) => $t->dropColumn(['description','category','brand','cost_cents','image_urls']));
    }
};
