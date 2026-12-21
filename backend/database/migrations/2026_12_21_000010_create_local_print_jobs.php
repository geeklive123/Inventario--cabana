<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
return new class extends Migration {
    public function up(): void {
        $testing=app()->environment('testing') && config('database.default')==='sqlite'
            && !config('database.connections.sqlite.url') && config('database.connections.sqlite.database')===':memory:';
        $expected=realpath(base_path('runtime/sqlite-temporal/catalogo.sqlite'));
        $local=app()->environment('local') && getenv('MUNDO_JUGUETE_SQLITE_TEMPORAL')==='1'
            && config('database.default')==='sqlite' && !config('database.connections.sqlite.url')
            && strcasecmp(str_replace('\\','/',base_path()),'C:/Dev/Mundo-Juguete-integracion/backend')===0
            && $expected && realpath((string)config('database.connections.sqlite.database'))===$expected;
        if (!$testing && !$local) throw new RuntimeException('La migración de prueba solo admite SQLite de integración o memoria aislada.');
        Schema::create('local_print_jobs',function (Blueprint $t) {
            $t->id(); $t->foreignId('sale_id')->constrained(); $t->string('copy_type',16); $t->string('status',20);
            $t->string('error_code',64)->nullable(); $t->timestamps(); $t->unique(['sale_id','copy_type']);
        });
    }
    public function down(): void { throw new RuntimeException('No se elimina automáticamente la evidencia de impresión.'); }
};
