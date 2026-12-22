<?php
namespace App\Services;
use Illuminate\Support\Facades\DB;

/** La credencial solo se entrega al crear o rotar, nunca se almacena en claro. */
class PrintDeviceSecurity {
    private function token(): string { return bin2hex(random_bytes(32)); }
    public function provision(int $user, int $register, string $name): array {
        return DB::transaction(function () use ($user,$register,$name) {
            abort_unless(DB::table('users')->where('id',$user)->where('role','admin')->where('active',true)->exists(),403);
            $permitted=DB::table('registers')->join('branch_user','registers.branch_id','=','branch_user.branch_id')
                ->where('registers.id',$register)->where('branch_user.user_id',$user)->exists();
            abort_unless($permitted,403);
            $token=$this->token();
            $id=DB::table('print_devices')->insertGetId(['register_id'=>$register,'name'=>$name,'token_hash'=>hash('sha256',$token),'created_at'=>now(),'updated_at'=>now()]);
            $this->audit($id,$user,'provisioned');
            return ['id'=>$id,'credential'=>$token];
        });
    }
    public function change(int $user,int $id,string $action): ?string {
        abort_unless(in_array($action,['rotate','revoke'],true),422);
        return DB::transaction(function () use ($user,$id,$action) {
            $device=DB::table('print_devices')->where('id',$id)->lockForUpdate()->first();
            abort_unless($device,404);
            abort_unless(DB::table('users')->where('id',$user)->where('role','admin')->where('active',true)->exists(),403);
            $permitted=DB::table('registers')->join('branch_user','registers.branch_id','=','branch_user.branch_id')
                ->where('registers.id',$device->register_id)->where('branch_user.user_id',$user)->exists();
            abort_unless($permitted,403);
            abort_if($device->revoked_at !== null,409,'Dispositivo revocado.');
            $token=$action==='rotate' ? $this->token() : null;
            $fields=['updated_at'=>now()];
            if ($token !== null) $fields['token_hash']=hash('sha256',$token); else $fields['revoked_at']=now();
            DB::table('print_devices')->where('id',$id)->update($fields);
            $this->audit($id,$user,$action==='rotate'?'rotated':'revoked');
            return $token;
        });
    }
    private function audit(int $device,int $user,string $event): void {
        DB::table('print_device_events')->insert(['device_id'=>$device,'user_id'=>$user,'event'=>$event,'created_at'=>now()]);
    }
    public function authenticate(?string $token): ?object {
        if (!is_string($token) || !preg_match('/\A[0-9a-f]{64}\z/',$token)) return null;
        return DB::table('print_devices')->where('token_hash',hash('sha256',$token))->whereNull('revoked_at')->first();
    }
}
