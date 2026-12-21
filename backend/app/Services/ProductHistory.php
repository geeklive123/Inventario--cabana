<?php
namespace App\Services;

use Illuminate\Support\Facades\DB;

/** Registra en product_changes lo que cambió de un producto, campo por campo. */
class ProductHistory {
    /** Campos que se siguen; las fotos se resumen en cantidad para no guardar URLs largas. */
    public const FIELDS = ['sku','factory_code','name','description','category','brand','cost_cents','retail_cents',
        'wholesale_cents','wholesale_min_units','sell_unit','sell_dozen','sell_box','units_per_box','active','image_urls'];

    private static function normalize(string $field, mixed $value): mixed {
        if ($value === null) return null;
        if ($field === 'image_urls') {
            $list=is_string($value) ? (json_decode($value,true) ?: []) : (array)$value;
            return count($list).' '.(count($list) === 1 ? 'foto' : 'fotos');
        }
        if (in_array($field,['sell_unit','sell_dozen','sell_box','active'],true)) return (bool)$value;
        if (in_array($field,['cost_cents','retail_cents','wholesale_cents','wholesale_min_units','units_per_box'],true)) return (int)$value;
        return (string)$value;
    }

    /** @return array<string,array{0:mixed,1:mixed}> */
    public static function diff(?object $before, array $after): array {
        $changes=[];
        foreach (self::FIELDS as $field) {
            if (!array_key_exists($field,$after)) continue;
            $old=$before ? self::normalize($field,$before->$field ?? null) : null;
            $new=self::normalize($field,$after[$field]);
            if ($old !== $new) $changes[$field]=[$old,$new];
        }
        return $changes;
    }

    public static function record(int $product, ?int $user, string $action, array $changes, ?string $note=null): void {
        if (!$changes && $action === 'update') return;
        DB::table('product_changes')->insert(['product_id'=>$product,'user_id'=>$user,'action'=>$action,
            'changes'=>json_encode($changes,JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR),
            'note'=>$note === null ? null : mb_strimwidth($note,0,500,'…'),'created_at'=>now()]);
    }
}
