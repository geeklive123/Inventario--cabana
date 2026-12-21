<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
return new class extends Migration {
    public function up(): void {
        Schema::create('online_print_events',function(Blueprint $t) {
            $t->id(); $t->foreignId('job_id')->constrained('online_print_jobs');
            $t->foreignId('device_id')->constrained('print_devices');
            $t->string('event',24); $t->timestamp('created_at');
        });
    }
    public function down(): void { throw new RuntimeException('La auditoría no se elimina automáticamente.'); }
};
