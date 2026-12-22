<?php
namespace App\Services;

use Illuminate\Support\Facades\DB;

/**
 * Bitácora de cambios. Cada registro dice quién, cuándo, sobre qué y qué valores cambiaron.
 * Llamar dentro de la misma transacción del cambio: si el cambio se revierte, el registro también.
 */
class AuditLog {
    /** Campos que jamás se registran, aunque lleguen en un diff. */
    private const SECRET = ['password', 'remember_token', 'current_password', 'aes_key', 'credentials', 'token', 'username'];
    private const MAX_TEXT = 500;

    /**
     * @param array{type:string,id:int|null,label:string|null}|null $subject
     * @param list<array{field:string,from:mixed,to:mixed}> $changes
     */
    public static function record(string $action, ?array $subject=null, array $changes=[], array $meta=[], ?int $branchId=null, ?int $userId=null): void {
        $request=app()->bound('request') ? request() : null;
        $user=$userId !== null ? DB::table('users')->select('id', 'name')->find($userId) : $request?->user();
        $changes=array_values(array_filter($changes, fn($c)=>!in_array($c['field'], self::SECRET, true)));
        $meta=array_diff_key($meta, array_flip(self::SECRET));
        DB::table('audit_logs')->insert([
            'user_id'=>$user?->id,
            'user_name'=>$user?->name,
            'action'=>$action,
            'subject_type'=>$subject['type'] ?? null,
            'subject_id'=>$subject['id'] ?? null,
            'subject_label'=>isset($subject['label']) ? mb_substr((string)$subject['label'], 0, 255) : null,
            'branch_id'=>$branchId,
            'changes'=>$changes === [] ? null : json_encode(array_map(fn($c)=>['field'=>$c['field'], 'from'=>self::clip($c['from']), 'to'=>self::clip($c['to'])], $changes), JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
            'meta'=>$meta === [] ? null : json_encode(array_map(fn($v)=>self::clip($v), $meta), JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
            'ip'=>$request?->ip(),
            'created_at'=>now(),
        ]);
    }

    /**
     * Diferencias campo por campo entre dos estados.
     * @param list<string> $fields
     * @return list<array{field:string,from:mixed,to:mixed}>
     */
    public static function diff(array $before, array $after, array $fields): array {
        $out=[];
        foreach ($fields as $field) {
            $from=self::normalize($before[$field] ?? null);
            $to=self::normalize($after[$field] ?? null);
            if ($from !== $to) $out[]=['field'=>$field, 'from'=>$from, 'to'=>$to];
        }
        return $out;
    }

    private static function normalize(mixed $value): mixed {
        if (is_bool($value) || is_int($value) || $value === null) return $value;
        if (is_float($value)) return (int)$value;
        if (is_array($value)) return $value;
        $value=(string)$value;
        return $value === '' ? null : $value;
    }

    private static function clip(mixed $value): mixed {
        if (is_string($value) && mb_strlen($value) > self::MAX_TEXT) return mb_substr($value, 0, self::MAX_TEXT).'…';
        if (is_array($value)) return array_map(fn($v)=>self::clip($v), $value);
        return $value;
    }
}
