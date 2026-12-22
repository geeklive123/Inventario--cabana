<?php
namespace App\Services;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/** Núcleo inactivo de cola; todavía no expuesto a HTTP ni al POS. */
class OnlinePrintQueue {
    public function enqueueSale(int $saleId): int {
        if (DB::transactionLevel() === 0) throw new \LogicException('La cola debe crearse en la transacción de venta.');
        $sale=DB::table('sales')->join('register_sessions','sales.register_session_id','=','register_sessions.id')
            ->where('sales.id',$saleId)->select('sales.id','register_sessions.register_id')->first();
        if (!$sale) throw new \InvalidArgumentException('Venta inexistente.');
        try {
            DB::table('online_print_jobs')->insert(['sale_id'=>$saleId,'register_id'=>$sale->register_id,
                'kind'=>'sale_original','status'=>'pending','created_at'=>now(),'updated_at'=>now()]);
        } catch (\Illuminate\Database\QueryException $e) {
            if (!in_array((string)$e->getCode(),['23000','23505'],true) ||
                !DB::table('online_print_jobs')->where('sale_id',$saleId)->where('kind','sale_original')->exists()) throw $e;
        }
        return (int) DB::table('online_print_jobs')->where('sale_id',$saleId)->where('kind','sale_original')->value('id');
    }
    public function claim(int $deviceId, ?string $credentialHash=null, ?string $recoveryClaim=null): ?array {
        if ($recoveryClaim !== null && !preg_match('/\A[0-9a-f]{64}\z/',$recoveryClaim)) throw new \InvalidArgumentException('Reclamo inválido.');
        return DB::transaction(function () use ($deviceId,$credentialHash,$recoveryClaim) {
            $device=DB::table('print_devices')->where('id',$deviceId)->lockForUpdate()->first();
            if (!$device || $device->revoked_at !== null || ($credentialHash !== null && !hash_equals($device->token_hash,$credentialHash))) throw new \RuntimeException('Dispositivo no autorizado.');
            $active=DB::table('online_print_jobs')->where('device_id',$deviceId)->whereIn('status',['claimed','dispatching'])->lockForUpdate()->first();
            if ($active && $recoveryClaim !== null) {
                if (is_string($active->claim_hash) && hash_equals($active->claim_hash,hash('sha256',$recoveryClaim)))
                    return ['id'=>$active->id,'claim'=>$recoveryClaim,'status'=>$active->status];
                throw new \LogicException('Existe un trabajo activo que requiere recuperación.');
            }
            $job=DB::table('online_print_jobs')->where('register_id',$device->register_id)->where('status','pending')->orderBy('id')->lockForUpdate()->first();
            if (!$job) return null;
            $claim=$recoveryClaim ?? Str::random(64);
            $updated=DB::table('online_print_jobs')->where('id',$job->id)->where('status','pending')->update([
                'status'=>'claimed','device_id'=>$deviceId,'claim_hash'=>hash('sha256',$claim),'updated_at'=>now()]);
            if ($updated) DB::table('online_print_events')->insert(['job_id'=>$job->id,'device_id'=>$deviceId,'event'=>'claimed','created_at'=>now()]);
            return $updated ? ['id'=>$job->id,'claim'=>$claim] : null;
        });
    }
    public function transition(int $deviceId, int $jobId, string $claim, string $next, ?string $credentialHash=null): void {
        if (!in_array($next,['dispatching','spooled','uncertain'],true)) throw new \InvalidArgumentException('Estado no permitido.');
        DB::transaction(function () use ($deviceId,$jobId,$claim,$next,$credentialHash) {
            $device=DB::table('print_devices')->where('id',$deviceId)->lockForUpdate()->first();
            $job=DB::table('online_print_jobs')->where('id',$jobId)->lockForUpdate()->first();
            if (!$device || $device->revoked_at !== null || ($credentialHash !== null && !hash_equals($device->token_hash,$credentialHash)) || !$job || (int)$job->device_id !== $deviceId ||
                (int)$job->register_id !== (int)$device->register_id || !is_string($job->claim_hash) ||
                !hash_equals($job->claim_hash,hash('sha256',$claim))) throw new \RuntimeException('Reclamo no autorizado.');
            if ($job->status === $next && in_array($next,['spooled','uncertain'],true)) return;
            $valid=($job->status==='claimed' && in_array($next,['dispatching','uncertain'],true)) ||
                ($job->status==='dispatching' && in_array($next,['spooled','uncertain'],true));
            if (!$valid) throw new \LogicException('Transición no permitida.');
            DB::table('online_print_jobs')->where('id',$jobId)->update(['status'=>$next,'updated_at'=>now()]);
            DB::table('online_print_events')->insert(['job_id'=>$jobId,'device_id'=>$deviceId,'event'=>$next,'created_at'=>now()]);
        });
    }
}
