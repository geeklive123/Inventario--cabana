<?php
namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class AdminController extends Controller {
    private function userData(int $id): array {
        $user=DB::table('users')->select('id','name','email','role','active')->find($id);
        abort_unless($user,404);
        return ['id'=>$user->id,'name'=>$user->name,'email'=>$user->email,'role'=>$user->role,'active'=>(bool)$user->active,
            'branch_ids'=>DB::table('branch_user')->where('user_id',$id)->orderBy('branch_id')->pluck('branch_id')->map(fn($id)=>(int)$id)->all()];
    }
    public function users() {
        $ids=DB::table('users')->orderBy('name')->orderBy('id')->pluck('id');
        return response()->json($ids->map(fn($id)=>$this->userData((int)$id)));
    }
    public function createUser(Request $request) {
        $data=$request->validate(['name'=>'required|string|max:255','email'=>'required|email|max:255|unique:users,email',
            'password'=>['required','string','min:12',function ($attribute,$value,$fail) {
                if (is_string($value) && (strlen($value)>72 || str_contains($value,"\0"))) $fail('La contraseña admite como máximo 72 bytes y no admite caracteres nulos.');
            }], 'role'=>'required|in:admin,cashier']);
        $id=DB::table('users')->insertGetId(['name'=>$data['name'],'email'=>$data['email'],'role'=>$data['role'],
            'password'=>Hash::make($data['password']),'active'=>true,'created_at'=>now(),'updated_at'=>now()]);
        return response()->json($this->userData($id),201);
    }
    public function updateUser(Request $request, int $user) {
        abort_unless(DB::table('users')->where('id',$user)->exists(),404);
        $data=$request->validate(['name'=>'required|string|max:255','email'=>['required','email','max:255',Rule::unique('users','email')->ignore($user)],
            'role'=>'required|in:admin,cashier','active'=>'required|boolean','password'=>'prohibited']);
        DB::transaction(function () use ($request,$user,$data) {
            $admins=DB::table('users')->where('role','admin')->where('active',true)->orderBy('id')->lockForUpdate()->get();
            $target=DB::table('users')->where('id',$user)->lockForUpdate()->first();
            abort_unless($target,404);
            if ((int)$request->user()->id === $user && (!$data['active'] || $data['role'] !== 'admin'))
                throw ValidationException::withMessages(['user'=>'No puede desactivar ni quitar su propio rol administrativo.']);
            if ($target->role === 'admin' && $target->active && (!$data['active'] || $data['role'] !== 'admin') && $admins->count() <= 1)
                throw ValidationException::withMessages(['user'=>'Debe quedar al menos un administrador activo.']);
            if ((!$data['active'] || $data['role'] !== $target->role) && DB::table('register_sessions')->where('user_id',$user)->whereNull('closed_at')->exists())
                throw ValidationException::withMessages(['user'=>'No se puede desactivar ni cambiar el rol con una caja abierta.']);
            $update=['name'=>$data['name'],'email'=>$data['email'],'role'=>$data['role'],'active'=>$data['active'],'updated_at'=>now()];
            DB::table('users')->where('id',$user)->update($update);
        },3);
        return response()->json($this->userData($user));
    }
    public function assignBranches(Request $request, int $user) {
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
            DB::table('branch_user')->where('user_id',$user)->whereNotIn('branch_id',$branchIds)->delete();
            foreach ($branchIds as $branch) if (!DB::table('branch_user')->where('user_id',$user)->where('branch_id',$branch)->exists())
                DB::table('branch_user')->insert(['user_id'=>$user,'branch_id'=>$branch]);
        },3);
        return response()->json($this->userData($user));
    }
    public function branches() {
        return response()->json(DB::table('branches')->select('id','name')->orderBy('name')->orderBy('id')->get());
    }
    public function createBranch(Request $request) {
        $data=$request->validate(['name'=>'required|string|max:255|unique:branches,name']);
        $id=DB::table('branches')->insertGetId(['name'=>$data['name'],'created_at'=>now(),'updated_at'=>now()]);
        return response()->json(['id'=>$id,'name'=>$data['name']],201);
    }
    public function updateBranch(Request $request, int $branch) {
        abort_unless(DB::table('branches')->where('id',$branch)->exists(),404);
        $data=$request->validate(['name'=>['required','string','max:255',Rule::unique('branches','name')->ignore($branch)]]);
        DB::table('branches')->where('id',$branch)->update(['name'=>$data['name'],'updated_at'=>now()]);
        return response()->json(['id'=>$branch,'name'=>$data['name']]);
    }
    public function registers(int $branch) {
        abort_unless(DB::table('branches')->where('id',$branch)->exists(),404);
        $rows=DB::table('registers')->where('branch_id',$branch)->orderBy('name')->get();
        $open=DB::table('register_sessions')->whereIn('register_id',$rows->pluck('id'))->whereNull('closed_at')->get()->keyBy('register_id');
        return response()->json($rows->map(fn($r)=>['id'=>$r->id,'branch_id'=>$r->branch_id,'name'=>$r->name,'is_open'=>$open->has($r->id)]));
    }
    public function createRegister(Request $request, int $branch) {
        abort_unless(DB::table('branches')->where('id',$branch)->exists(),404);
        $data=$request->validate(['name'=>['required','string','max:255',Rule::unique('registers','name')->where('branch_id',$branch)]]);
        $id=DB::table('registers')->insertGetId(['branch_id'=>$branch,'name'=>$data['name']]);
        return response()->json(['id'=>$id,'branch_id'=>$branch,'name'=>$data['name'],'is_open'=>false],201);
    }
    public function updateRegister(Request $request, int $branch, int $register) {
        abort_unless(DB::table('registers')->where('id',$register)->where('branch_id',$branch)->exists(),404);
        $data=$request->validate(['name'=>['required','string','max:255',Rule::unique('registers','name')->where('branch_id',$branch)->ignore($register)]]);
        DB::table('registers')->where('id',$register)->where('branch_id',$branch)->update(['name'=>$data['name']]);
        return response()->json(['id'=>$register,'branch_id'=>$branch,'name'=>$data['name'],
            'is_open'=>DB::table('register_sessions')->where('register_id',$register)->whereNull('closed_at')->exists()]);
    }
}
