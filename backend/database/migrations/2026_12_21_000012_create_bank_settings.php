<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
return new class extends Migration {
    public function up(): void {
        Schema::table('users',function (Blueprint $t) { $t->boolean('can_manage_bank_settings')->default(false); });
        Schema::create('bank_settings',function (Blueprint $t) {
            $t->unsignedTinyInteger('id')->primary(); $t->string('environment',20); $t->string('base_url');
            $t->text('credentials'); $t->boolean('enabled')->default(false); $t->timestamp('validated_at')->nullable();
            $t->string('validation_status',30)->nullable(); $t->timestamps();
        });
        Schema::create('bank_settings_audits',function (Blueprint $t) {
            $t->id(); $t->foreignId('user_id')->constrained('users'); $t->string('action',40); $t->timestamp('created_at');
        });
    }
    public function down(): void { throw new RuntimeException('La configuración y auditoría bancaria no se eliminan automáticamente.'); }
};