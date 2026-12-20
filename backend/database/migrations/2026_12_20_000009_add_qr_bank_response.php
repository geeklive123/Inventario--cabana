<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::table('qr_payment_attempts',function (Blueprint $t) {
            $t->mediumText('qr_image')->nullable();
            $t->timestamp('last_checked_at')->nullable();
        });
    }
    public function down(): void {
        throw new RuntimeException('La evidencia QR no se elimina automáticamente.');
    }
};
