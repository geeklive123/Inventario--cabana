<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::create('print_devices', function (Blueprint $t) {
            $t->id(); $t->foreignId('register_id')->constrained();
            $t->string('name', 100); $t->string('token_hash', 64)->unique();
            $t->timestamp('revoked_at')->nullable(); $t->timestamps();
        });
        Schema::create('online_print_jobs', function (Blueprint $t) {
            $t->id(); $t->foreignId('sale_id')->constrained();
            $t->foreignId('register_id')->constrained();
            $t->foreignId('device_id')->nullable()->constrained('print_devices');
            $t->string('kind', 32); $t->string('status', 24);
            $t->string('claim_hash', 64)->nullable(); $t->timestamps();
            $t->unique(['sale_id', 'kind']); $t->index(['register_id', 'status']);
        });
    }
    public function down(): void { throw new RuntimeException('La evidencia de impresión no se elimina automáticamente.'); }
};
