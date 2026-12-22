<?php

namespace App\Services;

use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Interruptor global independiente del permiso por rol para la asignación rápida
 * de precios pendientes en USD desde el Punto de Venta (POS).
 *
 * Por seguridad operativa permanece DESACTIVADO por defecto cuando no existe registro
 * en base de datos, y es administrable en caliente sin requerir nuevo despliegue.
 */
class PosQuickPriceGate
{
    public const SETTING_KEY = 'pos_quick_price_enabled';

    public function isEnabled(): bool
    {
        try {
            $value = DB::table('pricing_settings')
                ->where('setting_key', self::SETTING_KEY)
                ->value('value_cents');
        } catch (QueryException $e) {
            if (Schema::hasTable('pricing_settings')) {
                throw $e;
            }
            return false;
        }

        return $value !== null && (int) $value === 1;
    }

    /**
     * @return array{enabled:bool,updated_at:?string,updated_by_user_id:?int,updated_by_user_name:?string}
     */
    public function status(): array
    {
        if (!Schema::hasTable('pricing_settings')) {
            return [
                'enabled' => false,
                'updated_at' => null,
                'updated_by_user_id' => null,
                'updated_by_user_name' => null,
            ];
        }

        $row = DB::table('pricing_settings')
            ->leftJoin('users', 'pricing_settings.updated_by_user_id', '=', 'users.id')
            ->where('pricing_settings.setting_key', self::SETTING_KEY)
            ->select(
                'pricing_settings.value_cents',
                'pricing_settings.updated_at',
                'pricing_settings.created_at',
                'pricing_settings.updated_by_user_id',
                'users.name as updated_by_user_name',
            )
            ->first();

        return [
            'enabled' => $row !== null && (int) $row->value_cents === 1,
            'updated_at' => $row ? ($row->updated_at ?? $row->created_at ?? null) : null,
            'updated_by_user_id' => $row && $row->updated_by_user_id !== null ? (int) $row->updated_by_user_id : null,
            'updated_by_user_name' => $row->updated_by_user_name ?? null,
        ];
    }

    /**
     * @return array{enabled:bool,updated_at:?string,updated_by_user_id:?int,updated_by_user_name:?string}
     */
    public function setEnabled(bool $enabled, int $userId): array
    {
        return DB::transaction(function () use ($enabled, $userId) {
            $existing = DB::table('pricing_settings')
                ->where('setting_key', self::SETTING_KEY)
                ->lockForUpdate()
                ->first();

            $wasEnabled = $existing !== null && (int) $existing->value_cents === 1;
            $now = now();
            $nextValue = $enabled ? 1 : 0;

            if ($existing === null) {
                DB::table('pricing_settings')->insert([
                    'setting_key' => self::SETTING_KEY,
                    'value_cents' => $nextValue,
                    'updated_by_user_id' => $userId,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            } else {
                DB::table('pricing_settings')
                    ->where('setting_key', self::SETTING_KEY)
                    ->update([
                        'value_cents' => $nextValue,
                        'updated_by_user_id' => $userId,
                        'updated_at' => $now,
                    ]);
            }

            if ($wasEnabled !== $enabled) {
                AuditLog::record(
                    $enabled ? 'pos.quick_price_enabled' : 'pos.quick_price_disabled',
                    [
                        'type' => 'setting',
                        'id' => null,
                        'label' => 'Asignación rápida de precios USD desde POS',
                    ],
                    [
                        [
                            'field' => 'enabled',
                            'from' => $wasEnabled,
                            'to' => $enabled,
                        ],
                    ],
                    [],
                    null,
                    $userId,
                );
            }

            return $this->status();
        }, 3);
    }
}
