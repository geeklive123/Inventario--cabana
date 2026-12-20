<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::create('catalog_import_reports', function (Blueprint $t) {
            $t->id(); $t->foreignId('catalog_import_id')->constrained('catalog_imports');
            $t->foreignId('user_id')->nullable()->constrained('users');
            $t->string('catalog_sha256',64); $t->string('result_sha256',64);
            $t->string('collation_name',128); $t->boolean('collation_verified');
            $t->json('summary'); $t->timestamp('created_at');
            $t->index(['catalog_import_id','id'],'catalog_import_report_history');
        });
    }
    public function down(): void { Schema::dropIfExists('catalog_import_reports'); }
};
