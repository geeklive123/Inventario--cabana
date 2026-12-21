<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::create('qr_reconciliation_runs',function (Blueprint $t) {
            $t->id(); $t->foreignId('user_id')->constrained('users'); $t->foreignId('branch_id')->constrained('branches');
            $t->date('bank_date'); $t->string('reason',255); $t->json('results'); $t->timestamp('created_at');
        });
    }
    public function down(): void { throw new RuntimeException('La auditoría financiera no se elimina automáticamente.'); }
};