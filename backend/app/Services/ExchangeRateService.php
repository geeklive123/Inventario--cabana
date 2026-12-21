<?php

namespace App\Services;

use Illuminate\Contracts\Pagination\LengthAwarePaginator;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class ExchangeRateService
{
    public const SCALE = 10000;
    public const MAX_RATE_SCALED = 1000000000; // 100.000,0000 Bs/USD

    public const TYPES = ['purchase', 'retail', 'wholesale'];

    public const LABELS = [
        'purchase' => 'Compra',
        'retail' => 'Público',
        'wholesale' => 'Mayorista',
    ];

    public const USD_COLUMN_BY_TYPE = [
        'purchase' => 'cost_usd_cents',
        'retail' => 'retail_usd_cents',
        'wholesale' => 'wholesale_usd_cents',
    ];

    public const BS_COLUMN_BY_TYPE = [
        'purchase' => 'cost_cents',
        'retail' => 'retail_cents',
        'wholesale' => 'wholesale_cents',
    ];

    public function __construct(private readonly UsdPricingService $pricing = new UsdPricingService()) {}

    /**
     * Garantiza que existan los tres registros de tipos de cambio en la base de datos.
     * Nunca sobrescribe valores ya configurados en BD.
     */
    public function ensureInitialized(): void
    {
        $existing = DB::table('exchange_rates')->pluck('rate_type')->all();
        if (count($existing) >= 3) {
            return;
        }

        $defaults = (array) config('pos.initial_exchange_rates_scaled', []);
        $now = now();
        foreach (self::TYPES as $type) {
            if (!in_array($type, $existing, true)) {
                $scaled = (int) ($defaults[$type] ?? 0);
                if ($scaled < 1) {
                    throw new \RuntimeException("Falta configuración inicial para tipo de cambio {$type}.");
                }
                DB::table('exchange_rates')->insertOrIgnore([
                    'rate_type' => $type,
                    'rate_scaled' => $scaled,
                    'updated_by_user_id' => null,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }
        }
    }

    /**
     * Devuelve mapa ['purchase' => int, 'retail' => int, 'wholesale' => int] en escala 10^-4.
     */
    public function getScaledMap(bool $lockForUpdate = false): array
    {
        $this->ensureInitialized();
        $query = DB::table('exchange_rates')->whereIn('rate_type', self::TYPES);
        if ($lockForUpdate) {
            $query->lockForUpdate();
        }
        $rows = $query->pluck('rate_scaled', 'rate_type');
        $result = [];
        foreach (self::TYPES as $type) {
            $result[$type] = (int) ($rows[$type] ?? 0);
        }
        return $result;
    }

    public static function formatScaled(int $scaled): string
    {
        $negative = $scaled < 0;
        $abs = abs($scaled);
        $whole = intdiv($abs, self::SCALE);
        $frac = str_pad((string) ($abs % self::SCALE), 4, '0', STR_PAD_LEFT);
        // Conservar siempre al menos 2 decimales (ej. 12.20), y hasta 4 si existen milésimas/diezmilésimas.
        $trimmedFrac = rtrim($frac, '0');
        if (strlen($trimmedFrac) < 2) {
            $trimmedFrac = substr($frac, 0, 2);
        }
        return ($negative ? '-' : '') . $whole . '.' . $trimmedFrac;
    }

    /**
     * Convierte una cadena decimal o entero escalado a entero exacto (escala 10^-4) sin usar float.
     */
    public function parseRateDecimal(mixed $raw, string $field): int
    {
        if (is_int($raw)) {
            $raw = (string) $raw;
        } elseif (!is_string($raw)) {
            throw ValidationException::withMessages([
                $field => 'Ingresa el tipo de cambio como texto decimal exacto (por ejemplo "13.60").',
            ]);
        }

        $clean = trim($raw);
        if ($clean === '' || !preg_match('/^\d{1,6}(?:[.,]\d{1,4})?$/', $clean)) {
            throw ValidationException::withMessages([
                $field => 'Formato inválido. Usa un número positivo con hasta 4 decimales (por ejemplo 13.60).',
            ]);
        }

        $normalized = str_replace(',', '.', $clean);
        $parts = explode('.', $normalized, 2);
        $whole = (int) $parts[0];
        $fracStr = str_pad($parts[1] ?? '', 4, '0', STR_PAD_RIGHT);
        $frac = (int) $fracStr;

        $scaled = $whole * self::SCALE + $frac;
        if ($scaled < 100 || $scaled > self::MAX_RATE_SCALED) {
            throw ValidationException::withMessages([
                $field => 'El tipo de cambio debe ser mayor a 0.01 y menor o igual a 100000.00 Bs/USD.',
            ]);
        }

        return $scaled;
    }

    public function currentOverview(): array
    {
        $this->ensureInitialized();
        $rows = DB::table('exchange_rates')
            ->leftJoin('users', 'exchange_rates.updated_by_user_id', '=', 'users.id')
            ->whereIn('exchange_rates.rate_type', self::TYPES)
            ->select(
                'exchange_rates.rate_type',
                'exchange_rates.rate_scaled',
                'exchange_rates.updated_by_user_id',
                'exchange_rates.updated_at',
                'exchange_rates.created_at',
                'users.name as updated_by_user_name',
            )
            ->get()
            ->keyBy('rate_type');

        $counts = [
            'purchase' => (int) DB::table('products')->whereNotNull('cost_usd_cents')->count(),
            'retail' => (int) DB::table('products')->whereNotNull('retail_usd_cents')->count(),
            'wholesale' => (int) DB::table('products')->whereNotNull('wholesale_usd_cents')->count(),
        ];

        $rates = [];
        foreach (self::TYPES as $type) {
            $row = $rows->get($type);
            $scaled = (int) ($row->rate_scaled ?? 0);
            $rates[$type] = [
                'rate_type' => $type,
                'label' => self::LABELS[$type],
                'rate_scaled' => $scaled,
                'rate_decimal' => self::formatScaled($scaled),
                'updated_at' => $row->updated_at ?? $row->created_at ?? null,
                'updated_by_user_id' => $row && $row->updated_by_user_id !== null ? (int) $row->updated_by_user_id : null,
                'updated_by_user_name' => $row->updated_by_user_name ?? null,
                'linked_products_count' => $counts[$type],
            ];
        }

        $totalProducts = (int) DB::table('products')->count();
        $anyUsdLinked = (int) DB::table('products')
            ->where(function ($q) {
                $q->whereNotNull('cost_usd_cents')
                    ->orWhereNotNull('retail_usd_cents')
                    ->orWhereNotNull('wholesale_usd_cents');
            })
            ->count();

        return [
            'rates' => $rates,
            'catalog_summary' => [
                'total_products' => $totalProducts,
                'usd_linked_products' => $anyUsdLinked,
                'legacy_or_unpriced_products' => max(0, $totalProducts - $anyUsdLinked),
            ],
        ];
    }

    public function history(int $page = 1, int $perPage = 20): LengthAwarePaginator
    {
        $paginator = DB::table('exchange_rate_logs')
            ->leftJoin('users', 'exchange_rate_logs.user_id', '=', 'users.id')
            ->orderByDesc('exchange_rate_logs.id')
            ->paginate(
                $perPage,
                [
                    'exchange_rate_logs.id',
                    'exchange_rate_logs.batch_id',
                    'exchange_rate_logs.rate_type',
                    'exchange_rate_logs.previous_rate_scaled',
                    'exchange_rate_logs.new_rate_scaled',
                    'exchange_rate_logs.affected_products_count',
                    'exchange_rate_logs.user_id',
                    'exchange_rate_logs.note',
                    'exchange_rate_logs.created_at',
                    'users.name as user_name',
                ],
                'page',
                $page,
            );

        $paginator->getCollection()->transform(function ($row) {
            $prev = $row->previous_rate_scaled === null ? null : (int) $row->previous_rate_scaled;
            $next = (int) $row->new_rate_scaled;
            return [
                'id' => (int) $row->id,
                'batch_id' => $row->batch_id,
                'rate_type' => $row->rate_type,
                'rate_label' => self::LABELS[$row->rate_type] ?? $row->rate_type,
                'previous_rate_scaled' => $prev,
                'previous_rate_decimal' => $prev === null ? null : self::formatScaled($prev),
                'new_rate_scaled' => $next,
                'new_rate_decimal' => self::formatScaled($next),
                'affected_products_count' => (int) $row->affected_products_count,
                'user_id' => $row->user_id === null ? null : (int) $row->user_id,
                'user_name' => $row->user_name ?? 'Sistema',
                'note' => $row->note,
                'created_at' => $row->created_at,
            ];
        });

        return $paginator;
    }

    /**
     * Calcula en centavos de Bs el impacto sobre un valor USD dado el tipo de cambio.
     * - Compra conserva 2 decimales (half-up al centavo).
     * - Público y Mayorista redondean siempre hacia arriba al boliviano entero (múltiplo de 100 centavos).
     */
    public function calculateBsCentsForType(string $type, int $usdCents, int $rateScaled): int
    {
        return $this->pricing->calculateForRateType($type, $usdCents, $rateScaled);
    }

    /**
     * Genera vista previa del impacto de modificar uno o varios tipos de cambio sin escribir en BD.
     */
    public function previewChanges(array $proposedScaled): array
    {
        $current = $this->getScaledMap(false);
        $changes = [];
        $changedTypes = [];

        foreach (self::TYPES as $type) {
            $oldScaled = $current[$type];
            $newScaled = isset($proposedScaled[$type]) ? (int) $proposedScaled[$type] : $oldScaled;
            $usdCol = self::USD_COLUMN_BY_TYPE[$type];
            $bsCol = self::BS_COLUMN_BY_TYPE[$type];
            $changed = $newScaled !== $oldScaled;

            $affectedCount = $changed
                ? (int) DB::table('products')->whereNotNull($usdCol)->count()
                : 0;

            $samples = [];
            if ($changed) {
                $changedTypes[] = $type;
                $sampleRows = DB::table('products')
                    ->whereNotNull($usdCol)
                    ->orderBy('name')
                    ->orderBy('id')
                    ->limit(6)
                    ->get(['id', 'sku', 'name', $usdCol, $bsCol]);

                foreach ($sampleRows as $p) {
                    $usdCents = (int) $p->{$usdCol};
                    $oldBs = $p->{$bsCol} === null
                        ? $this->calculateBsCentsForType($type, $usdCents, $oldScaled)
                        : (int) $p->{$bsCol};
                    $newBs = $this->calculateBsCentsForType($type, $usdCents, $newScaled);
                    $samples[] = [
                        'product_id' => (int) $p->id,
                        'sku' => $p->sku,
                        'name' => $p->name,
                        'usd_cents' => $usdCents,
                        'previous_bs_cents' => $oldBs,
                        'new_bs_cents' => $newBs,
                    ];
                }
            }

            $changes[$type] = [
                'rate_type' => $type,
                'label' => self::LABELS[$type],
                'changed' => $changed,
                'previous_rate_scaled' => $oldScaled,
                'previous_rate_decimal' => self::formatScaled($oldScaled),
                'new_rate_scaled' => $newScaled,
                'new_rate_decimal' => self::formatScaled($newScaled),
                'affected_products_count' => $affectedCount,
                'samples' => $samples,
            ];
        }

        $totalDistinctAffected = 0;
        $wholesaleAboveRetailCount = 0;
        if ($changedTypes !== []) {
            $affectedRows = DB::table('products')
                ->where(function ($q) use ($changedTypes) {
                    foreach ($changedTypes as $i => $type) {
                        $col = self::USD_COLUMN_BY_TYPE[$type];
                        if ($i === 0) {
                            $q->whereNotNull($col);
                        } else {
                            $q->orWhereNotNull($col);
                        }
                    }
                })
                ->get(['id', 'retail_usd_cents', 'wholesale_usd_cents', 'retail_cents', 'wholesale_cents']);

            $totalDistinctAffected = $affectedRows->count();
            $nextRetailScaled = isset($proposedScaled['retail']) ? (int) $proposedScaled['retail'] : $current['retail'];
            $nextWholesaleScaled = isset($proposedScaled['wholesale']) ? (int) $proposedScaled['wholesale'] : $current['wholesale'];

            foreach ($affectedRows as $row) {
                $nextRetailBs = $row->retail_usd_cents !== null
                    ? $this->calculateBsCentsForType('retail', (int) $row->retail_usd_cents, $nextRetailScaled)
                    : ($row->retail_cents === null ? null : (int) $row->retail_cents);
                $nextWholesaleBs = $row->wholesale_usd_cents !== null
                    ? $this->calculateBsCentsForType('wholesale', (int) $row->wholesale_usd_cents, $nextWholesaleScaled)
                    : ($row->wholesale_cents === null ? null : (int) $row->wholesale_cents);

                if ($nextRetailBs !== null && $nextWholesaleBs !== null && $nextWholesaleBs > $nextRetailBs) {
                    $wholesaleAboveRetailCount++;
                }
            }
        }

        return [
            'has_changes' => $changedTypes !== [],
            'changed_types' => $changedTypes,
            'total_distinct_affected_products' => $totalDistinctAffected,
            'wholesale_above_retail_warnings_count' => $wholesaleAboveRetailCount,
            'expected_previous_scaled' => $current,
            'rates' => $changes,
        ];
    }

    /**
     * Aplica de manera transaccional y atómica los nuevos tipos de cambio, recalculando únicamente
     * las columnas en Bs cuyos tipos de cambio cambiaron y registrando auditoría completa.
     */
    public function applyChanges(
        int $userId,
        array $proposedScaled,
        ?string $note = null,
        ?array $expectedPreviousScaled = null,
    ): array {
        return DB::transaction(function () use ($userId, $proposedScaled, $note, $expectedPreviousScaled) {
            $current = $this->getScaledMap(true);

            if ($expectedPreviousScaled !== null) {
                foreach (self::TYPES as $type) {
                    if (
                        isset($expectedPreviousScaled[$type])
                        && (int) $expectedPreviousScaled[$type] !== $current[$type]
                    ) {
                        abort(
                            409,
                            'Los tipos de cambio fueron modificados por otro administrador mientras revisabas la vista previa. Vuelve a calcular el impacto antes de confirmar.',
                        );
                    }
                }
            }
            $changedTypes = [];
            foreach (self::TYPES as $type) {
                $newScaled = isset($proposedScaled[$type]) ? (int) $proposedScaled[$type] : $current[$type];
                if ($newScaled !== $current[$type]) {
                    $changedTypes[$type] = $newScaled;
                }
            }

            if ($changedTypes === []) {
                throw ValidationException::withMessages([
                    'rates' => 'No hay cambios respecto a los tipos de cambio vigentes.',
                ]);
            }

            $now = now();
            $batchId = 'fx-' . strtolower((string) Str::uuid());
            $nextSnapshot = $current;
            foreach ($changedTypes as $type => $newScaled) {
                $nextSnapshot[$type] = $newScaled;
            }

            // Bloquear todos los productos afectados por cualquiera de los tipos modificados en una sola transacción.
            $products = DB::table('products')
                ->where(function ($q) use ($changedTypes) {
                    $i = 0;
                    foreach (array_keys($changedTypes) as $type) {
                        $col = self::USD_COLUMN_BY_TYPE[$type];
                        if ($i++ === 0) {
                            $q->whereNotNull($col);
                        } else {
                            $q->orWhereNotNull($col);
                        }
                    }
                })
                ->orderBy('id')
                ->lockForUpdate()
                ->get([
                    'id',
                    'cost_usd_cents',
                    'retail_usd_cents',
                    'wholesale_usd_cents',
                    'cost_cents',
                    'retail_cents',
                    'wholesale_cents',
                    'pricing_version',
                ]);

            $affectedByType = [
                'purchase' => 0,
                'retail' => 0,
                'wholesale' => 0,
            ];
            $auditsToInsert = [];
            $distinctUpdatedProducts = 0;

            foreach ($products as $p) {
                $updates = [];
                $oldValues = [
                    'cost_usd_cents' => $p->cost_usd_cents === null ? null : (int) $p->cost_usd_cents,
                    'retail_usd_cents' => $p->retail_usd_cents === null ? null : (int) $p->retail_usd_cents,
                    'wholesale_usd_cents' => $p->wholesale_usd_cents === null ? null : (int) $p->wholesale_usd_cents,
                    'cost_cents' => $p->cost_cents === null ? null : (int) $p->cost_cents,
                    'retail_cents' => $p->retail_cents === null ? null : (int) $p->retail_cents,
                    'wholesale_cents' => $p->wholesale_cents === null ? null : (int) $p->wholesale_cents,
                ];
                $newValues = $oldValues;

                foreach ($changedTypes as $type => $newScaled) {
                    $usdCol = self::USD_COLUMN_BY_TYPE[$type];
                    $bsCol = self::BS_COLUMN_BY_TYPE[$type];
                    if ($p->{$usdCol} !== null) {
                        $affectedByType[$type]++;
                        $recalculated = $this->calculateBsCentsForType($type, (int) $p->{$usdCol}, $newScaled);
                        $updates[$bsCol] = $recalculated;
                        $newValues[$bsCol] = $recalculated;
                    }
                }

                if ($updates !== []) {
                    $distinctUpdatedProducts++;
                    $updates['pricing_version'] = ((int) ($p->pricing_version ?? 1)) + 1;
                    $updates['prices_updated_at'] = $now;
                    $updates['prices_updated_by_user_id'] = $userId;
                    $updates['updated_at'] = $now;

                    DB::table('products')->where('id', $p->id)->update($updates);

                    $auditsToInsert[] = [
                        'product_id' => (int) $p->id,
                        'user_id' => $userId,
                        'source' => 'exchange_rate',
                        'batch_id' => $batchId,
                        'old_values' => json_encode($oldValues, JSON_THROW_ON_ERROR),
                        'new_values' => json_encode($newValues, JSON_THROW_ON_ERROR),
                        'exchange_rates_snapshot' => json_encode([
                            'previous' => $current,
                            'current' => $nextSnapshot,
                        ], JSON_THROW_ON_ERROR),
                        'created_at' => $now,
                    ];
                }
            }

            foreach (array_chunk($auditsToInsert, 200) as $chunk) {
                DB::table('product_price_audits')->insert($chunk);
            }

            foreach ($changedTypes as $type => $newScaled) {
                DB::table('exchange_rates')
                    ->where('rate_type', $type)
                    ->update([
                        'rate_scaled' => $newScaled,
                        'updated_by_user_id' => $userId,
                        'updated_at' => $now,
                    ]);

                DB::table('exchange_rate_logs')->insert([
                    'batch_id' => $batchId,
                    'rate_type' => $type,
                    'previous_rate_scaled' => $current[$type],
                    'new_rate_scaled' => $newScaled,
                    'affected_products_count' => $affectedByType[$type],
                    'user_id' => $userId,
                    'note' => $note,
                    'created_at' => $now,
                ]);
            }

            return [
                'batch_id' => $batchId,
                'updated_types' => array_keys($changedTypes),
                'affected_by_type' => $affectedByType,
                'total_distinct_updated_products' => $distinctUpdatedProducts,
                'overview' => $this->currentOverview(),
            ];
        }, 3);
    }
}
