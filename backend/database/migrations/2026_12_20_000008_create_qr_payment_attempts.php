<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::create('qr_payment_attempts', function (Blueprint $t) {
            $t->id(); $t->uuid('public_id')->unique();
            $t->foreignId('register_session_id')->constrained('register_sessions');
            $t->foreignId('register_id')->constrained('registers');
            $t->foreignId('branch_id')->constrained('branches');
            $t->foreignId('user_id')->constrained('users');
            $t->foreignId('active_session_id')->nullable()->unique()->constrained('register_sessions');
            $t->string('request_key',64); $t->string('payload_hash',64);
            $t->json('cart_snapshot'); $t->unsignedBigInteger('total_cents'); $t->char('currency',3);
            $t->string('commercial_reference',64)->unique(); $t->string('bank_qr_id',190)->nullable()->unique();
            $t->string('bank_payment_scope',190)->nullable(); $t->string('bank_payment_id',190)->nullable();
            $t->string('status',24); $t->string('send_phase',24)->default('prepared');
            $t->string('issue_code',80)->nullable(); $t->json('bank_evidence')->nullable();
            $t->timestamp('expires_at')->nullable(); $t->timestamps();
            $t->unique(['user_id','request_key']);
            $t->unique(['bank_payment_scope','bank_payment_id'],'qr_bank_payment_unique');
            $t->index(['register_session_id','status']);
        });
        Schema::create('qr_attempt_events', function (Blueprint $t) {
            $t->id(); $t->foreignId('qr_payment_attempt_id')->constrained('qr_payment_attempts');
            $t->foreignId('user_id')->nullable()->constrained('users');
            $t->string('event',40); $t->string('from_status',24)->nullable(); $t->string('to_status',24);
            $t->string('reason',255)->nullable(); $t->timestamp('created_at');
            $t->index(['qr_payment_attempt_id','id']);
        });
        Schema::table('sales', function (Blueprint $t) {
            $t->foreignId('qr_payment_attempt_id')->nullable()->unique()->constrained('qr_payment_attempts');
        });
    }
    public function down(): void {
        throw new RuntimeException('Los intentos y eventos QR son evidencia financiera y no se eliminan automáticamente.');
    }
};
