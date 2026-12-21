<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

// Endurecimiento QA: presentación vendida, justificación y auditoría de cierre.
return new class extends Migration {
    public function up(): void {
        Schema::table('sale_lines', function (Blueprint $t) {
            $t->string('presentation',16)->nullable();
            $t->unsignedInteger('presentation_quantity')->nullable();
        });
        Schema::table('register_sessions', function (Blueprint $t) {
            $t->string('difference_note',255)->nullable();
            $t->unsignedBigInteger('closed_by_user_id')->nullable();
            $t->string('close_reason',255)->nullable();
            $t->boolean('forced_close')->default(false);
            $t->index('closed_by_user_id','register_sessions_closed_by_index');
        });
    }
    public function down(): void {
        Schema::table('register_sessions', function (Blueprint $t) {
            $t->dropIndex('register_sessions_closed_by_index');
            $t->dropColumn(['difference_note','closed_by_user_id','close_reason','forced_close']);
        });
        Schema::table('sale_lines', fn (Blueprint $t)=>$t->dropColumn(['presentation','presentation_quantity']));
    }
};
