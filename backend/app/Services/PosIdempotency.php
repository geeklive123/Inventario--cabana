<?php
namespace App\Services;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PosIdempotency {
    private function canonical($value) {
        if (!is_array($value)) return $value;
        if (!array_is_list($value)) ksort($value);
        foreach ($value as $key=>$item) $value[$key]=$this->canonical($item);
        return $value;
    }
    private function authorizeReplay(int $user,string $operation,array $payload): void {
        $admin=fn()=>DB::table('users')->where('id',$user)->value('role') === 'admin';
        if ($operation === 'open') {
            $branch=DB::table('registers')->where('id',$payload['register_id'])->value('branch_id');
        } elseif (in_array($operation,['inventory_movement','receipt','stock_count','stock_transfer'],true)) {
            // Los mismos roles que pueden mover stock: repetir la solicitud tras un corte de red no es un permiso nuevo.
            if (!in_array(DB::table('users')->where('id',$user)->value('role'),InventoryService::WRITE_ROLES,true)) abort(403);
            $branch=$payload['branch_id'];
        } elseif ($operation === 'sale_return') {
            $branch=app(SaleReturnService::class)->authorize($user,$payload['sale_id'])->branch_id;
        } elseif ($operation === 'force_close') {
            if (!$admin()) abort(403);
            $branch=DB::table('register_sessions')->join('registers','register_sessions.register_id','=','registers.id')
                ->where('register_sessions.id',$payload['session_id'])->value('registers.branch_id');
        } else {
            $session=DB::table('register_sessions')->join('registers','register_sessions.register_id','=','registers.id')
                ->where('register_sessions.id',$payload['session_id'])->select('register_sessions.user_id','registers.branch_id')->first();
            if (!$session || (int)$session->user_id !== $user) abort(403);
            $branch=$session->branch_id;
        }
        if (!$branch || !DB::table('branch_user')->where('user_id',$user)->where('branch_id',$branch)->exists()) abort(403);
    }
    public function execute(Request $request, string $operation, array $payload, int $status, callable $action) {
        $key=$request->header('Idempotency-Key');
        if (!is_string($key) || !preg_match('/\A[a-z0-9][a-z0-9._:-]{15,127}\z/D',$key))
            throw ValidationException::withMessages(['idempotency_key'=>'Se requiere Idempotency-Key de 16 a 128 caracteres minúsculos, dígitos o . _ : -.']);
        // El índice se compara sobre una representación hexadecimal, sin depender de la colación del texto original.
        $key=hash('sha256',$key);
        $fingerprint=hash('sha256',json_encode($this->canonical($payload),JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_PRESERVE_ZERO_FRACTION));
        $user=(int)$request->user()->id;
        $result=DB::transaction(function () use ($user,$key,$operation,$fingerprint,$status,$action,$payload) {
            $actor=DB::table('users')->where('id',$user)->lockForUpdate()->first();
            if (!$actor || !$actor->active) abort(401);
            $previous=DB::table('pos_requests')->where('user_id',$user)->where('request_key',$key)->first();
            if ($previous) {
                if ($previous->operation !== $operation || !hash_equals($previous->payload_hash,$fingerprint))
                    abort(409,'La clave ya fue usada con otra operación o contenido.');
                $this->authorizeReplay($user,$operation,$payload);
                return ['body'=>json_decode($previous->response,true,512,JSON_THROW_ON_ERROR),'status'=>(int)$previous->status,'replayed'=>true];
            }
            $body=$action();
            DB::table('pos_requests')->insert(['user_id'=>$user,'request_key'=>$key,'operation'=>$operation,'payload_hash'=>$fingerprint,
                'response'=>json_encode($body,JSON_THROW_ON_ERROR),'status'=>$status,'created_at'=>now()]);
            return ['body'=>$body,'status'=>$status,'replayed'=>false];
        },3);
        return response()->json($result['body'],$result['status'])->header('Idempotent-Replay',$result['replayed'] ? 'true' : 'false');
    }
}
