<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * «Encargada de inventario» se unifica con «Almacén»: quedan tres roles base.
 * Las cuentas que la usaban pasan a un rol creado con ese nombre y sus mismos permisos, así nadie pierde acceso.
 */
return new class extends Migration {
    /** Lo que ese rol tenía al inicio, con los precios como permiso aparte. */
    private const INITIAL = ['edit-prices' => true, 'bulk-prices' => true, 'product-labels' => true,
        'reports' => false, 'exchange-rates' => false, 'audit-log' => false];

    public function up(): void {
        DB::transaction(function () {
            foreach (DB::table('custom_roles')->where('base', 'inventory')->pluck('id') as $id) {
                DB::table('custom_roles')->where('id', $id)->update(['base' => 'warehouse', 'updated_at' => now()]);
                $this->grant("custom-$id", ['edit-prices' => true]);
            }
            $accounts = DB::table('users')->where('role', 'inventory')->whereNull('custom_role_id');
            if ($accounts->exists()) {
                $name = 'Encargada de inventario';
                for ($n = 2; DB::table('custom_roles')->where('name', $name)->exists(); $n++) $name = "Encargada de inventario $n";
                $id = DB::table('custom_roles')->insertGetId(['name' => $name, 'base' => 'warehouse', 'created_at' => now(), 'updated_at' => now()]);
                $saved = DB::table('role_sections')->where('role', 'inventory')->pluck('enabled', 'section')->map(fn ($on) => (bool) $on)->all();
                $this->grant("custom-$id", array_intersect_key($saved, self::INITIAL) + self::INITIAL);
                $accounts->update(['custom_role_id' => $id]);
            }
            DB::table('users')->where('role', 'inventory')->update(['role' => 'warehouse']);
            DB::table('role_sections')->where('role', 'inventory')->delete();
        });
    }

    private function grant(string $role, array $sections): void {
        foreach ($sections as $section => $enabled)
            DB::table('role_sections')->updateOrInsert(['role' => $role, 'section' => $section],
                ['enabled' => $enabled, 'created_at' => now(), 'updated_at' => now()]);
    }

    /** No se deshace: las cuentas ya funcionan como Almacén y separarlas de nuevo sería adivinar. */
    public function down(): void {}
};
