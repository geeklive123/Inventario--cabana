<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
return new class extends Migration {
    public function up(): void {
        Schema::table('print_devices', function (Blueprint $t) { $t->timestamp('last_seen_at')->nullable(); });
        Schema::create('print_device_events', function (Blueprint $t) {
            $t->id(); $t->foreignId('device_id')->constrained('print_devices');
            $t->foreignId('user_id')->constrained(); $t->string('event',24); $t->timestamp('created_at');
        });
    }
    public function down(): void { throw new RuntimeException('La auditoría no se elimina automáticamente.'); }
};
