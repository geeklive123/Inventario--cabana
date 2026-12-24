<?php
namespace App\Services;

use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\ValidationException;

/**
 * Qué vistas tiene cada rol. Hay tres roles base y los que cree administración, que parten de uno base.
 * Un rol se identifica por su clave: la del base ("cashier") o "custom-{id}".
 * Solo se puede activar lo que está en OPTIONAL: lo demás es fijo del rol o no se le puede dar.
 */
class RoleSections {
    public const BASE=['admin'=>'Administrador','warehouse'=>'Almacén','cashier'=>'Cajera'];
    private const MAX_CUSTOM=12;

    /** Todas las vistas del sistema, en el orden de la tabla. */
    private const VIEWS=[
        'dashboard'=>['Panel','Resumen del día: ventas, cajas y pendientes.'],
        'pos'=>['Punto de venta','Abrir una caja y cobrar.'],
        'pos-quick-price'=>['Asignar precios pendientes desde POS','Cargar el precio en USD de un producto sin precio al escanearlo o elegirlo en caja.'],
        'qr-payments'=>['Pagos QR de caja','Consultar los cobros QR de sus turnos.'],
        'shift'=>['Mi turno','Movimientos y cierre de su propia caja.'],
        'returns'=>['Anulaciones, devoluciones y cambios','Anular ventas, devolver productos o cambiarlos por otros. La cajera, solo en las ventas de sus propios turnos.'],
        'catalog'=>['Productos y stock','La cajera solo consulta. Administrador y Almacén crean productos y corrigen su stock.'],
        'edit-prices'=>['Cambiar costos y precios','En cada producto, al crearlo o editarlo. Sin esto solo los ve.'],
        'bulk-prices'=>['Edición masiva de precios','Cambiar muchos precios a la vez, también con Excel.'],
        'product-labels'=>['Categorías y marcas','Crear, renombrar y eliminar categorías y marcas.'],
        'reports'=>['Reportes','Ventas, productos, cajas e inventario.'],
        'exchange-rates'=>['Tipos de cambio','Ver y cambiar los tipos de cambio. Recalcula los precios.'],
        'qr-review'=>['Cobros QR','Revisar los cobros QR de la sucursal y la conexión del banco.'],
        'users'=>['Usuarios y roles','Crear cuentas y decidir qué ve cada rol.'],
        'branches'=>['Sucursales y cajas','Crear sucursales y cajas, y cerrar cajas olvidadas.'],
        'print'=>['Cabana Print','Vincular equipos y reimprimir ventas.'],
        'audit-log'=>['Bitácora','Ver quién cambió qué y cuándo.'],
    ];
    /** rol base → vista → activa al inicio */
    private const OPTIONAL=[
        'admin'=>['dashboard'=>true,'pos'=>false,'pos-quick-price'=>true,'returns'=>true,'bulk-prices'=>true,'product-labels'=>true,'reports'=>true,
            'exchange-rates'=>true,'qr-review'=>true,'branches'=>true,'audit-log'=>true,'print'=>true],
        'warehouse'=>['edit-prices'=>false,'bulk-prices'=>false,'product-labels'=>true,'reports'=>false,'exchange-rates'=>false,'audit-log'=>false],
        'cashier'=>['pos-quick-price'=>false,'returns'=>false,'qr-payments'=>true,'catalog'=>true,'exchange-rates'=>false,'audit-log'=>false],
    ];
    private const FIXED=['admin'=>['catalog','edit-prices','users'],'warehouse'=>['catalog'],'cashier'=>['pos','shift']];
    private const NOTES=['admin'=>['qr-payments'=>'Ya lo ve dentro de «Cobros QR».','shift'=>'Ya lo ve dentro de «Reportes».']];

    public static function keyOf(User $user): string {
        return $user->custom_role_id === null ? (string)$user->role : 'custom-'.$user->custom_role_id;
    }

    /** @return array{key:string,id:?int,name:string,base:string}|null */
    public function find(string $key): ?array {
        if (isset(self::BASE[$key])) return ['key'=>$key,'id'=>null,'name'=>self::BASE[$key],'base'=>$key];
        if (!preg_match('/\Acustom-([1-9]\d{0,17})\z/',$key,$m)) return null;
        $row=DB::table('custom_roles')->find((int)$m[1]);
        return $row && isset(self::BASE[$row->base]) ? ['key'=>$key,'id'=>(int)$row->id,'name'=>$row->name,'base'=>$row->base] : null;
    }

    /** Lo que el rol tiene siempre. Gestionar cuentas y permisos nunca pasa a un rol creado. */
    private function fixed(array $role): array {
        return $role['id'] === null ? self::FIXED[$role['base']] : array_values(array_diff(self::FIXED[$role['base']],['users']));
    }

    /** @return array<string,bool> */
    private function states(array $role): array {
        $states=self::OPTIONAL[$role['base']];
        try {
            $saved=DB::table('role_sections')->where('role',$role['key'])->pluck('enabled','section');
        } catch (QueryException $e) {
            // Código nuevo con la migración pendiente: valen los iniciales, para que nadie quede sin poder entrar.
            if (Schema::hasTable('role_sections')) throw $e;
            return $states;
        }
        foreach ($saved as $section=>$enabled) if (isset($states[$section])) $states[$section]=(bool)$enabled;
        return $states;
    }

    /** @return list<string> Vistas activas del rol, incluidas las fijas. */
    public function enabled(string $key): array {
        $role=$this->find($key);
        return $role ? [...$this->fixed($role),...array_keys(array_filter($this->states($role)))] : [];
    }

    public function allows(string $key, string $section): bool {
        return in_array($section,$this->enabled($key),true);
    }

    public function userAllows(?User $user, string ...$sections): bool {
        return $user !== null && array_intersect($sections,$this->enabled(self::keyOf($user))) !== [];
    }

    public function matrix(): array {
        $keys=[...array_keys(self::BASE),...DB::table('custom_roles')->orderBy('name')->pluck('id')->map(fn($id)=>'custom-'.$id)];
        $roles=[];
        foreach ($keys as $key) {
            if (!$role=$this->find($key)) continue;
            $states=$this->states($role);
            $fixed=$this->fixed($role);
            $cells=[];
            foreach (array_keys(self::VIEWS) as $view)
                $cells[$view]=isset($states[$view]) ? ['enabled'=>$states[$view],'locked'=>false,'note'=>null]
                    : (in_array($view,$fixed,true) ? ['enabled'=>true,'locked'=>true,'note'=>'Este rol siempre lo tiene.']
                    : ['enabled'=>false,'locked'=>true,'note'=>self::NOTES[$role['base']][$view] ?? ($view === 'users' ? 'Solo el rol Administrador.' : 'No disponible para este rol.')]);
            $users=DB::table('users')->where('role',$role['base']);
            $roles[]=['key'=>$key,'id'=>$role['id'],'name'=>$role['name'],'base'=>$role['base'],'base_name'=>self::BASE[$role['base']],
                'users_count'=>($role['id'] === null ? $users->whereNull('custom_role_id') : $users->where('custom_role_id',$role['id']))->count(),
                'changed'=>$role['id'] === null && $states !== self::OPTIONAL[$role['base']],'cells'=>$cells];
        }
        return ['views'=>array_map(fn($key)=>['key'=>$key,'label'=>self::VIEWS[$key][0],'description'=>self::VIEWS[$key][1]],array_keys(self::VIEWS)),'roles'=>$roles];
    }

    public function set(string $key, string $section, bool $enabled): void {
        DB::transaction(function () use ($key,$section,$enabled) {
            $role=$this->find($key);
            if (!$role || !isset(self::OPTIONAL[$role['base']][$section]))
                throw ValidationException::withMessages(['section'=>'Esa vista no se puede cambiar para ese rol.']);
            $before=$this->states($role)[$section];
            $this->save($key,[$section=>$enabled]);
            if ($before !== $enabled)
                AuditLog::record($enabled ? 'role.section_enabled' : 'role.section_disabled',
                    ['type'=>'role','id'=>$role['id'],'label'=>self::VIEWS[$section][0].' para '.$role['name']]);
        });
    }

    private function save(string $key, array $states): void {
        DB::table('role_sections')->upsert(array_map(fn($section)=>['role'=>$key,'section'=>$section,'enabled'=>$states[$section],'created_at'=>now(),'updated_at'=>now()],
            array_keys($states)),['role','section'],['enabled','updated_at']);
    }

    /** Devuelve los tres roles base a sus permisos iniciales. Los roles creados no se tocan. */
    public function resetBase(): void {
        DB::transaction(function () {
            if (DB::table('role_sections')->whereIn('role',array_keys(self::BASE))->delete())
                AuditLog::record('role.reset',['type'=>'role','id'=>null,'label'=>'Roles base']);
        });
    }

    /** El rol nuevo empieza con lo que su base tiene activo en este momento. */
    public function create(string $name, string $base): void {
        DB::transaction(function () use ($name,$base) {
            if (DB::table('custom_roles')->count() >= self::MAX_CUSTOM)
                throw ValidationException::withMessages(['name'=>'Se pueden crear hasta '.self::MAX_CUSTOM.' roles. Elimina uno que ya no uses.']);
            $id=DB::table('custom_roles')->insertGetId(['name'=>$name,'base'=>$base,'created_at'=>now(),'updated_at'=>now()]);
            $this->save('custom-'.$id,$this->states($this->find($base)));
            AuditLog::record('role.created',['type'=>'role','id'=>$id,'label'=>$name]);
        });
    }

    public function rename(int $id, string $name): void {
        DB::transaction(function () use ($id,$name) {
            $row=DB::table('custom_roles')->where('id',$id)->lockForUpdate()->first();
            abort_unless($row,404);
            DB::table('custom_roles')->where('id',$id)->update(['name'=>$name,'updated_at'=>now()]);
            if ($row->name !== $name)
                AuditLog::record('role.renamed',['type'=>'role','id'=>$id,'label'=>$name],[['field'=>'name','from'=>$row->name,'to'=>$name]]);
        });
    }

    public function delete(int $id): void {
        DB::transaction(function () use ($id) {
            $row=DB::table('custom_roles')->where('id',$id)->lockForUpdate()->first();
            abort_unless($row,404);
            $users=DB::table('users')->where('custom_role_id',$id)->count();
            if ($users > 0)
                throw ValidationException::withMessages(['role'=>($users === 1 ? 'Hay 1 cuenta' : "Hay $users cuentas").' con este rol, contando las inactivas. Cámbiale el rol antes de eliminarlo.']);
            DB::table('role_sections')->where('role','custom-'.$id)->delete();
            DB::table('custom_roles')->where('id',$id)->delete();
            AuditLog::record('role.deleted',['type'=>'role','id'=>$id,'label'=>$row->name]);
        });
    }
}
