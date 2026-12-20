<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::table('sales', function (Blueprint $t) {
            $t->unsignedBigInteger('received_cents')->nullable();
            $t->unsignedBigInteger('change_cents')->nullable();
        });
        Schema::table('register_sessions', function (Blueprint $t) {
            $t->unsignedBigInteger('expected_cents')->nullable();
            $t->bigInteger('difference_cents')->nullable();
            $t->index(['register_id','closed_at'],'register_open_lookup');
            $t->index(['user_id','closed_at'],'cashier_open_lookup');
        });
        Schema::create('cash_movements', function (Blueprint $t) {
            $t->id(); $t->foreignId('register_session_id')->constrained(); $t->foreignId('user_id')->constrained();
            $t->string('type',16); $t->unsignedBigInteger('amount_cents'); $t->string('reason'); $t->timestamp('created_at');
            $t->index(['register_session_id','id']);
        });
        Schema::create('pos_requests', function (Blueprint $t) {
            $t->id(); $t->foreignId('user_id')->constrained(); $t->string('request_key',128); $t->string('operation',128);
            $t->string('payload_hash',64); $t->json('response'); $t->unsignedSmallInteger('status'); $t->timestamp('created_at');
            $t->unique(['user_id','request_key']);
        });
    }
    public function down(): void {
        Schema::dropIfExists('pos_requests'); Schema::dropIfExists('cash_movements');
        Schema::table('register_sessions', function (Blueprint $t) {
            $t->dropIndex('register_open_lookup'); $t->dropIndex('cashier_open_lookup');
            $t->dropColumn(['expected_cents','difference_cents']);
        });
        Schema::table('sales', fn (Blueprint $t)=>$t->dropColumn(['received_cents','change_cents']));
    }
};
