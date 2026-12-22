<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
return new class extends Migration {
    public function up(): void {
        Schema::create('online_print_reprints',function(Blueprint $t) {
            $t->id(); $t->foreignId('original_job_id')->constrained('online_print_jobs');
            $t->foreignId('job_id')->unique()->constrained('online_print_jobs');
            $t->foreignId('user_id')->constrained(); $t->string('request_hash',64); $t->string('reason',255); $t->timestamp('created_at');
            $t->unique(['user_id','request_hash']);
        });
    }
    public function down(): void { throw new RuntimeException('La auditoría no se elimina automáticamente.'); }
};
