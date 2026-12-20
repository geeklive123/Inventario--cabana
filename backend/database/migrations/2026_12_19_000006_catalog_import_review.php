<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::table('catalog_imports', function (Blueprint $t) {
            $t->string('source_sha256',64)->nullable(); $t->string('staging_sha256',64)->nullable();
            $t->foreignId('created_by')->nullable()->constrained('users');
            $t->string('status',24)->default('review');
            $t->unique(['source_sha256','staging_sha256'],'catalog_import_source_unique');
        });
        Schema::table('catalog_import_rows', fn (Blueprint $t)=>$t->text('sku')->nullable());
        Schema::create('catalog_import_stock_proposals', function (Blueprint $t) {
            $t->id(); $t->foreignId('catalog_import_row_id')->constrained('catalog_import_rows');
            $t->foreignId('branch_id')->constrained(); $t->foreignId('user_id')->constrained();
            $t->unsignedInteger('quantity_units')->nullable(); $t->string('note'); $t->timestamp('created_at');
            $t->index(['catalog_import_row_id','branch_id','id'],'import_proposal_history');
        });
    }
    public function down(): void {
        Schema::dropIfExists('catalog_import_stock_proposals');
        Schema::table('catalog_import_rows', fn (Blueprint $t)=>$t->dropColumn('sku'));
        Schema::table('catalog_imports', function (Blueprint $t) {
            $t->dropUnique('catalog_import_source_unique'); $t->dropConstrainedForeignId('created_by');
            $t->dropColumn(['source_sha256','staging_sha256','status']);
        });
    }
};
