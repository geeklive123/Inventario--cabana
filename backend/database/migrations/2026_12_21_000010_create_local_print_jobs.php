<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
return new class extends Migration {
    public function up(): void {
        // Tabla aditiva compatible con SQLite y MySQL/InnoDB sin rutas ni nombres de base hardcodeados.
        if (Schema::hasTable('local_print_jobs')) {
            return;
        }
        Schema::create('local_print_jobs',function (Blueprint $t) {
            $t->id(); $t->foreignId('sale_id')->constrained(); $t->string('copy_type',16); $t->string('status',20);
            $t->string('error_code',64)->nullable(); $t->timestamps(); $t->unique(['sale_id','copy_type']);
        });
    }
    public function down(): void { throw new RuntimeException('No se elimina automáticamente la evidencia de impresión.'); }
};
