<?php
namespace App\Http\Controllers;

use App\Services\AuditLog;
use App\Services\RoleSections;
use App\Support\TextInput;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class AdminController extends Controller {
    private function userData(int $id): array {
        $user=DB::table('users')->find($id);
        abort_unless($user,404);
        return ['id'=>$user->id,'name'=>$user->name,'email'=>$user->email,'role'=>$user->role,'active'=>(bool)$user->active,
            'custom_role_id'=>isset($user->custom_role_id) ? (int)$user->custom_role_id : null,'role_name'=>$this->roleName($user),
            'branch_ids'=>DB::table('branch_user')->where('user_id',$id)->orderBy('branch_id')->pluck('branch_id')->map(fn($id)=>(int)$id)->all()];
    }
    private static function roleKey(object $user): string {
        return isset($user->custom_role_id) ? 'custom-'.$user->custom_role_id : $user->role;
    }
    private function roleName(object $user): string {
        return app(RoleSections::class)->find(self::roleKey($user))['name'] ?? 'Rol eliminado';
    }
    /** Rol base o creado ("custom-{id}"), bloqueado para que no se elimine mientras se asigna. */
    private function pickRole(string $key): array {
        if (str_starts_with($key,'custom-')) DB::table('custom_roles')->where('id',(int)substr($key,7))->lockForUpdate()->first();
        return app(RoleSections::class)->find($key) ?? throw ValidationException::withMessages(['role'=>'Ese rol ya no existe. Elige otro.']);
    }
    public function users() {
        $ids=DB::table('users')->orderBy('name')->orderBy('id')->pluck('id');
        return response()->json($ids->map(fn($id)=>$this->userData((int)$id)));
    }
    /** Reglas únicas de contraseña (alta, restablecimiento y cambio propio). */
    public static function passwordRules(): array {
        return ['required','string','min:12',function ($attribute,$value,$fail) {
            if (is_string($value) && (strlen($value)>72 || str_contains($value,"\0"))) $fail('La contraseña admite como máximo 72 bytes y no admite caracteres nulos.');
            elseif (is_string($value) && trim($value) === '') $fail('La contraseña no puede contener solo espacios.');
            elseif (is_string($value) && self::weakPassword($value)) $fail('Esa contraseña es demasiado fácil de adivinar. Usa otra, por ejemplo cuatro palabras al azar.');
        }];
    }
    /** Contraseña de demostración publicada en el repositorio, repeticiones y secuencias conocidas. */
    public const PUBLIC_DEMO_PASSWORD='DemoLocal2026!';
    private static function weakPassword(string $value): bool {
        $lower=mb_strtolower($value,'UTF-8');
        if ($lower === mb_strtolower(self::PUBLIC_DEMO_PASSWORD,'UTF-8') || ctype_digit($lower) || count(array_unique(mb_str_split($lower))) < 5) return true;
        foreach (['password','contraseña','contrasena','123456','qwerty','importadoracabana'] as $common)
            if (mb_strlen(str_replace($common,'',$lower)) < 6 && str_contains($lower,$common)) return true;
        return false;
    }
    private function emailRules(?int $ignore=null, ?string $current=null): array {
        return ['required','string','email','max:255',TextInput::plain(),
            function ($attribute,$value,$fail) { if (is_string($value) && !preg_match('/@[^@\s]+\.[^@\s.]{2,}$/',$value)) $fail('Escribe el correo completo, por ejemplo nombre@gmail.com.'); },
            TextInput::uniqueCi('users','email',$ignore,[],$current,'Ya existe un usuario con ese correo.')];
    }
    private function nameRules(): array { return ['required','string','max:255',TextInput::plain(),TextInput::meaningful(2)]; }
    private function personRules(): array { return ['required','string','max:255',TextInput::plain(),TextInput::meaningful(2,true)]; }
    private static function email(string $value): string { return mb_strtolower((string)TextInput::trim($value),'UTF-8'); }
    public function createUser(Request $request) {
        $request->merge(['email'=>is_string($request->input('email')) ? self::email($request->input('email')) : $request->input('email')]);
        $data=$request->validate(['name'=>$this->personRules(),'email'=>$this->emailRules(),
            'password'=>self::passwordRules(), 'role'=>'required|string|max:32']);
        $id=DB::transaction(function () use ($data) {
            $name=TextInput::trim($data['name']);
            $role=$this->pickRole($data['role']);
            $id=DB::table('users')->insertGetId(['name'=>$name,'email'=>$data['email'],'role'=>$role['base'],'custom_role_id'=>$role['id'],
                'password'=>Hash::make($data['password']),'active'=>true,'created_at'=>now(),'updated_at'=>now()]);
            AuditLog::record('user.created',['type'=>'user','id'=>$id,'label'=>$name],
                AuditLog::diff([],['name'=>$name,'email'=>$data['email'],'role'=>$role['id'] === null ? $role['key'] : $role['name']],['name','email','role']));
            return $id;
        });
        return response()->json($this->userData($id),201);
    }
    /** La cuenta con acceso a la configuración bancaria solo la toca ella misma u otra cuenta bancaria. */
    private function protectBankAdmin(Request $request, int $user): void {
        if ((int)$request->user()->id === $user) return;
        // Con el modelo, si falta la columna (migración bancaria pendiente) el permiso es «no»; SQLite por SQL devolvería el nombre como texto.
        $flag=(bool)\App\Models\User::find($user)?->can_manage_bank_settings;
        abort_if($flag && !$request->user()->can_manage_bank_settings,403,'Solo un administrador bancario puede modificar esta cuenta.');
    }
    public function updateUser(Request $request, int $user) {
        $this->protectBankAdmin($request,$user);
        $current=DB::table('users')->where('id',$user)->value('email');
        abort_unless($current !== null,404);
        if (is_string($request->input('email'))) {
            // Un correo antiguo con mayúsculas que no cambia se conserva tal cual para no chocar con duplicados heredados.
            $normalized=self::email($request->input('email'));
            $request->merge(['email'=>$normalized === mb_strtolower($current,'UTF-8') && $normalized !== $current && DB::table('users')->where('id','!=',$user)->whereRaw('LOWER(email) = LOWER(?)',[$normalized])->exists() ? $current : $normalized]);
        }
        $data=$request->validate(['name'=>$this->personRules(),'email'=>$this->emailRules($user,$current),
            'role'=>'required|string|max:32','active'=>'required|boolean','password'=>'prohibited']);
        $drop=false;
        DB::transaction(function () use ($request,$user,$data,&$drop) {
            $role=$this->pickRole($data['role']);
            // Solo el rol Administrador gestiona cuentas: uno creado a partir de él no cuenta como respaldo.
            $admins=DB::table('users')->where('role','admin')->whereNull('custom_role_id')->where('active',true)->orderBy('id')->lockForUpdate()->get();
            $target=DB::table('users')->where('id',$user)->lockForUpdate()->first();
            abort_unless($target,404);
            $current=self::roleKey($target);
            if ((int)$request->user()->id === $user && (!$data['active'] || $data['role'] !== 'admin'))
                throw ValidationException::withMessages(['user'=>'No puede desactivar ni quitar su propio rol administrativo.']);
            if ($current === 'admin' && $target->active && (!$data['active'] || $data['role'] !== 'admin') && $admins->count() <= 1)
                throw ValidationException::withMessages(['user'=>'Debe quedar al menos un administrador activo.']);
            if ((!$data['active'] || $role['key'] !== $current) && DB::table('register_sessions')->where('user_id',$user)->whereNull('closed_at')->exists())
                throw ValidationException::withMessages(['user'=>'No se puede desactivar ni cambiar el rol con una caja abierta.']);
            $update=['name'=>TextInput::trim($data['name']),'email'=>$data['email'],'role'=>$role['base'],'custom_role_id'=>$role['id'],'active'=>$data['active'],'updated_at'=>now()];
            DB::table('users')->where('id',$user)->update($update);
            $drop=!$data['active'] || $role['key'] !== $current;
            $changes=AuditLog::diff(['name'=>$target->name,'email'=>$target->email,'role'=>isset($target->custom_role_id) ? $this->roleName($target) : $target->role,'active'=>(bool)$target->active],
                ['name'=>$update['name'],'email'=>$update['email'],'role'=>$role['id'] === null ? $role['key'] : $role['name'],'active'=>(bool)$update['active']],['name','email','role','active']);
            if ($changes !== []) {
                $onlyActive=count($changes) === 1 && $changes[0]['field'] === 'active';
                AuditLog::record($onlyActive ? ($update['active'] ? 'user.activated' : 'user.deactivated') : 'user.updated',
                    ['type'=>'user','id'=>$user,'label'=>$update['name']],$changes);
            }
        },3);
        // Al desactivar o cambiar el rol se cierran sus sesiones: no reviven si la cuenta se reactiva.
        if ($drop) $this->dropSessions($user);
        return response()->json($this->userData($user));
    }
    public function assignBranches(Request $request, int $user) {
        $this->protectBankAdmin($request,$user);
        abort_unless(DB::table('users')->where('id',$user)->exists(),404);
        $data=$request->validate(['branch_ids'=>'present|array','branch_ids.*'=>'required|integer|distinct|exists:branches,id']);
        $branchIds=array_map('intval',$data['branch_ids']);
        DB::transaction(function () use ($user,$branchIds) {
            $target=DB::table('users')->where('id',$user)->lockForUpdate()->first();
            abort_unless($target,404);
            $open=DB::table('register_sessions')->join('registers','register_sessions.register_id','=','registers.id')
                ->where('register_sessions.user_id',$user)->whereNull('register_sessions.closed_at')->pluck('registers.branch_id');
            foreach ($open as $branch) if (!in_array((int)$branch,$branchIds,true))
                throw ValidationException::withMessages(['branch_ids'=>'No se puede retirar una sucursal con caja abierta.']);
            $before=DB::table('branch_user')->join('branches','branches.id','=','branch_user.branch_id')->where('branch_user.user_id',$user)
                ->orderBy('branches.name')->pluck('branches.name')->all();
            DB::table('branch_user')->where('user_id',$user)->whereNotIn('branch_id',$branchIds)->delete();
            foreach ($branchIds as $branch) if (!DB::table('branch_user')->where('user_id',$user)->where('branch_id',$branch)->exists())
                DB::table('branch_user')->insert(['user_id'=>$user,'branch_id'=>$branch]);
            $after=DB::table('branches')->whereIn('id',$branchIds)->orderBy('name')->pluck('name')->all();
            if ($before !== $after)
                AuditLog::record('user.branches_changed',['type'=>'user','id'=>$user,'label'=>$target->name],[['field'=>'branches','from'=>$before,'to'=>$after]]);
        },3);
        return response()->json($this->userData($user));
    }
    public function branches() {
        return response()->json(DB::table('branches')->select('id','name')->orderBy('name')->orderBy('id')->get());
    }
    public function createBranch(Request $request) {
        $data=$request->validate(['name'=>[...$this->nameRules(),TextInput::uniqueCi('branches','name',null,[],null,'Ya existe una sucursal con ese nombre.')]]);
        $data['name']=TextInput::trim($data['name']);
        $id=DB::transaction(function () use ($data) {
            $id=DB::table('branches')->insertGetId(['name'=>$data['name'],'created_at'=>now(),'updated_at'=>now()]);
            AuditLog::record('branch.created',['type'=>'branch','id'=>$id,'label'=>$data['name']],[],[],$id);
            return $id;
        });
        return response()->json(['id'=>$id,'name'=>$data['name']],201);
    }
    public function updateBranch(Request $request, int $branch) {
        $current=DB::table('branches')->where('id',$branch)->value('name');
        abort_unless($current !== null,404);
        $data=$request->validate(['name'=>[...$this->nameRules(),TextInput::uniqueCi('branches','name',$branch,[],$current,'Ya existe una sucursal con ese nombre.')]]);
        $data['name']=TextInput::trim($data['name']);
        DB::transaction(function () use ($branch,$data,$current) {
            DB::table('branches')->where('id',$branch)->update(['name'=>$data['name'],'updated_at'=>now()]);
            if ($current !== $data['name'])
                AuditLog::record('branch.updated',['type'=>'branch','id'=>$branch,'label'=>$data['name']],[['field'=>'name','from'=>$current,'to'=>$data['name']]],[],$branch);
        });
        return response()->json(['id'=>$branch,'name'=>$data['name']]);
    }
    public function registers(int $branch) {
        abort_unless(DB::table('branches')->where('id',$branch)->exists(),404);
        $rows=DB::table('registers')->where('branch_id',$branch)->orderBy('name')->get();
        $open=DB::table('register_sessions')->join('users','register_sessions.user_id','=','users.id')
            ->whereIn('register_sessions.register_id',$rows->pluck('id'))->whereNull('register_sessions.closed_at')
            ->select('register_sessions.id','register_sessions.register_id','register_sessions.opened_at','users.name as user_name')->get()->keyBy('register_id');
        return response()->json($rows->map(function ($r) use ($open) {
            $s=$open->get($r->id);
            return ['id'=>$r->id,'branch_id'=>$r->branch_id,'name'=>$r->name,'is_open'=>$s !== null,
                'open_session_id'=>$s ? (int)$s->id : null,'open_session_user_name'=>$s?->user_name,
                'open_session_opened_at'=>$s ? \Illuminate\Support\Carbon::parse($s->opened_at,'UTC')->utc()->format('Y-m-d H:i:s') : null];
        }));
    }
    public function createRegister(Request $request, int $branch) {
        abort_unless(DB::table('branches')->where('id',$branch)->exists(),404);
        $data=$request->validate(['name'=>[...$this->nameRules(),TextInput::uniqueCi('registers','name',null,['branch_id'=>$branch],null,'Ya existe una caja con ese nombre en esta sucursal.')]]);
        $data['name']=TextInput::trim($data['name']);
        $id=DB::transaction(function () use ($branch,$data) {
            $id=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>$data['name']]);
            AuditLog::record('register.created',['type'=>'register','id'=>$id,'label'=>$data['name']],[],[],$branch);
            return $id;
        });
        return response()->json(['id'=>$id,'branch_id'=>$branch,'name'=>$data['name'],'is_open'=>false],201);
    }
    public function updateRegister(Request $request, int $branch, int $register) {
        $current=DB::table('registers')->where('id',$register)->where('branch_id',$branch)->value('name');
        abort_unless($current !== null,404);
        $data=$request->validate(['name'=>[...$this->nameRules(),TextInput::uniqueCi('registers','name',$register,['branch_id'=>$branch],$current,'Ya existe una caja con ese nombre en esta sucursal.')]]);
        $data['name']=TextInput::trim($data['name']);
        DB::transaction(function () use ($branch,$register,$data,$current) {
            DB::table('registers')->where('id',$register)->where('branch_id',$branch)->update(['name'=>$data['name']]);
            if ($current !== $data['name'])
                AuditLog::record('register.updated',['type'=>'register','id'=>$register,'label'=>$data['name']],[['field'=>'name','from'=>$current,'to'=>$data['name']]],[],$branch);
        });
        return response()->json(['id'=>$register,'branch_id'=>$branch,'name'=>$data['name'],
            'is_open'=>DB::table('register_sessions')->where('register_id',$register)->whereNull('closed_at')->exists()]);
    }
    /** Cierra las sesiones web guardadas de un usuario (salvo la actual) tras cambiar su contraseña. */
    private function dropSessions(int $user, ?string $keep=null): void {
        \App\Services\PushAlerts::forgetUser($user);
        if (config('session.driver') !== 'database') return;
        $table=(string)config('session.table','sessions');
        if (!\Illuminate\Support\Facades\Schema::hasTable($table)) return;
        DB::table($table)->where('user_id',$user)->when($keep !== null,fn($q)=>$q->where('id','!=',$keep))->delete();
    }
    public function resetPassword(Request $request, int $user) {
        $this->protectBankAdmin($request,$user);
        abort_unless(DB::table('users')->where('id',$user)->exists(),404);
        $data=$request->validate(['password'=>self::passwordRules()]);
        DB::transaction(function () use ($user,$data) {
            DB::table('users')->where('id',$user)->update(['password'=>Hash::make($data['password']),'remember_token'=>null,'updated_at'=>now()]);
            AuditLog::record('user.password_reset',['type'=>'user','id'=>$user,'label'=>DB::table('users')->where('id',$user)->value('name')]);
        });
        $this->dropSessions($user,(int)$request->user()->id === $user ? $request->session()->getId() : null);
        return response()->noContent();
    }
    public function changeOwnPassword(Request $request) {
        $data=$request->validate(['current_password'=>'required|string|max:1024','password'=>self::passwordRules()]);
        $user=$request->user();
        $hash=DB::table('users')->where('id',$user->id)->value('password');
        if (!is_string($hash) || !Hash::check($data['current_password'],$hash))
            throw ValidationException::withMessages(['current_password'=>'La contraseña actual no es correcta.']);
        if (hash_equals($data['current_password'],$data['password']))
            throw ValidationException::withMessages(['password'=>'La nueva contraseña debe ser distinta de la actual.']);
        DB::transaction(function () use ($user,$data) {
            DB::table('users')->where('id',$user->id)->update(['password'=>Hash::make($data['password']),'remember_token'=>null,'updated_at'=>now()]);
            AuditLog::record('user.password_changed',['type'=>'user','id'=>(int)$user->id,'label'=>$user->name]);
        });
        $this->dropSessions((int)$user->id,$request->session()->getId());
        return response()->noContent();
    }
}
