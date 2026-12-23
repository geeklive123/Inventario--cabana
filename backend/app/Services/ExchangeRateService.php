<?php

namespace App\Services;

use Illuminate\Contracts\Pagination\LengthAwarePaginator;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class ExchangeRateService
{
    public const SCALE = 10000;
    public const MAX_RATE_SCALED = 1000000000; // 100.000,0000 Bs/USD
    public const MIN_MARGIN_KEY = 'min_wholesale_margin_cents';

    public const TYPES = ['purchase', 'retail', 'wholesale'];

    public const LABELS = [
        'purchase' => 'Compra',
        'retail' => 'Público',
        'wholesale' => 'Mayorista',
        'min_wholesale_margin' => 'Margen mín. mayorista (Bs)',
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
     * Garantiza que existan los tres registros de tipos de cambio y el margen mínimo mayorista
     * en la base de datos. Nunca sobrescribe valores ya configurados en BD.
     */
    public function ensureInitialized(): void
    {
        $existing = DB::table('exchange_rates')->pluck('rate_type')->all();
        $now = now();

        if (count($existing) < 3) {
            $defaults = (array) config('pos.initial_exchange_rates_scaled', []);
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

        if (Schema::hasTable('pricing_settings')) {
            $hasMargin = DB::table('pricing_settings')
                ->where('setting_key', self::MIN_MARGIN_KEY)
                ->exists();
            if (!$hasMargin) {
                $initialMarginCents = max(0, (int) config('pos.initial_min_wholesale_margin_cents', 100));
                DB::table('pricing_settings')->insertOrIgnore([
                    'setting_key' => self::MIN_MARGIN_KEY,
                    'value_cents' => $initialMarginCents,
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

    /**
     * Devuelve el margen mínimo mayorista adicional configurado en BD en centavos de Bs (por defecto 0:
     * rige siempre la regla base mayorista > costo; si un administrador fija > 0, se aplica además ese margen).
     *
     * Compatibilidad con producción sin modificar datos: si en pricing_settings permanece la semilla inicial
     * automática de migración anterior (value_cents = 100, updated_by_user_id = null y sin historial manual),
     * se interpreta como 0 para no alterar la base de datos de producción ni desfasar el cálculo.
     */
    public function getMinWholesaleMarginCents(bool $lockForUpdate = false): int
    {
        $this->ensureInitialized();
        if (!Schema::hasTable('pricing_settings')) {
            return max(0, (int) config('pos.initial_min_wholesale_margin_cents', 0));
        }

        $query = DB::table('pricing_settings')->where('setting_key', self::MIN_MARGIN_KEY);
        if ($lockForUpdate) {
            $query->lockForUpdate();
        }
        $row = $query->first(['value_cents', 'updated_by_user_id']);

        return $this->resolveEffectiveMarginCents($row);
    }

    private function resolveEffectiveMarginCents(?object $row): int
    {
        if ($row === null) {
            return max(0, (int) config('pos.initial_min_wholesale_margin_cents', 0));
        }

        $stored = max(0, (int) $row->value_cents);
        if (
            $stored === 100
            && ($row->updated_by_user_id ?? null) === null
            && (!Schema::hasTable('exchange_rate_logs')
                || !DB::table('exchange_rate_logs')->where('rate_type', 'min_wholesale_margin')->exists())
        ) {
            return 0;
        }

        return $stored;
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

    public static function formatMarginBsDecimal(int $cents): string
    {
        $negative = $cents < 0;
        $abs = abs($cents);
        return ($negative ? '-' : '') . intdiv($abs, 100) . '.' . str_pad((string) ($abs % 100), 2, '0', STR_PAD_LEFT);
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
        $min = (int) config('pos.min_exchange_rate', 1);
        $max = (int) config('pos.max_exchange_rate', 100);
        if ($scaled < $min * self::SCALE || $scaled > $max * self::SCALE) {
            throw ValidationException::withMessages([
                $field => "El tipo de cambio debe estar entre {$min} y {$max} Bs por dólar. Revisa el número.",
            ]);
        }

        return $scaled;
    }

    /**
     * Convierte un monto en bolivianos (ej. "1", "1.00", "2.50", "0") a centavos enteros sin float.
     */
    public function parseMarginBsCents(mixed $raw, string $field = 'min_wholesale_margin_bs'): int
    {
        if (is_int($raw)) {
            $raw = (string) $raw;
        } elseif (!is_string($raw)) {
            throw ValidationException::withMessages([
                $field => 'Ingresa el margen mínimo mayorista en bolivianos (por ejemplo "1.00").',
            ]);
        }

        $clean = trim($raw);
        if (str_starts_with($clean, '-')) {
            throw ValidationException::withMessages([
                $field => 'El margen mínimo mayorista no puede ser negativo.',
            ]);
        }
        if ($clean === '' || !preg_match('/^\d{1,7}(?:[.,]\d{1,2})?$/', $clean)) {
            throw ValidationException::withMessages([
                $field => 'Formato inválido. Usa un importe en Bs no negativo con hasta 2 decimales (por ejemplo 1.00).',
            ]);
        }

        $normalized = str_replace(',', '.', $clean);
        $parts = explode('.', $normalized, 2);
        $whole = (int) $parts[0];
        $frac = (int) str_pad($parts[1] ?? '', 2, '0', STR_PAD_RIGHT);
        $cents = $whole * 100 + $frac;

        if ($cents < 0 || $cents > UsdPricingService::MAX_MARGIN_CENTS) {
            throw ValidationException::withMessages([
                $field => 'El margen mínimo mayorista supera el rango permitido.',
            ]);
        }

        return $cents;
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

        $marginRow = Schema::hasTable('pricing_settings')
            ? DB::table('pricing_settings')
                ->leftJoin('users', 'pricing_settings.updated_by_user_id', '=', 'users.id')
                ->where('pricing_settings.setting_key', self::MIN_MARGIN_KEY)
                ->select(
                    'pricing_settings.value_cents',
                    'pricing_settings.updated_by_user_id',
                    'pricing_settings.updated_at',
                    'pricing_settings.created_at',
                    'users.name as updated_by_user_name',
                )
                ->first()
            : null;

        $marginCents = $this->resolveEffectiveMarginCents($marginRow);

        $purchaseScaled = (int) ($rates['purchase']['rate_scaled'] ?? 122000);
        $wholesaleScaled = (int) ($rates['wholesale']['rate_scaled'] ?? 124000);
        $flooredCount = 0;
        $wholesaleWithCostRows = DB::table('products')
            ->whereNotNull('cost_usd_cents')
            ->whereNotNull('wholesale_usd_cents')
            ->get(['cost_usd_cents', 'wholesale_usd_cents']);

        foreach ($wholesaleWithCostRows as $prod) {
            $costBs = $this->pricing->calculateCostBsCents((int) $prod->cost_usd_cents, $purchaseScaled);
            $rawWholesaleBs = $this->pricing->calculateSaleBsCents((int) $prod->wholesale_usd_cents, $wholesaleScaled);
            $flooredWholesaleBs = $this->pricing->calculateWholesaleBsCents(
                (int) $prod->wholesale_usd_cents,
                $wholesaleScaled,
                $costBs,
                $marginCents,
            );
            if ($flooredWholesaleBs > $rawWholesaleBs) {
                $flooredCount++;
            }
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
            'min_wholesale_margin' => [
                'margin_cents' => $marginCents,
                'margin_decimal' => self::formatMarginBsDecimal($marginCents),
                'updated_at' => $marginRow ? ($marginRow->updated_at ?? $marginRow->created_at ?? null) : null,
                'updated_by_user_id' => $marginRow && $marginRow->updated_by_user_id !== null ? (int) $marginRow->updated_by_user_id : null,
                'updated_by_user_name' => $marginRow->updated_by_user_name ?? null,
                'floored_products_count' => $flooredCount,
            ],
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
            $isMargin = $row->rate_type === 'min_wholesale_margin';
            return [
                'id' => (int) $row->id,
                'batch_id' => $row->batch_id,
                'rate_type' => $row->rate_type,
                'rate_label' => self::LABELS[$row->rate_type] ?? $row->rate_type,
                'unit' => $isMargin ? 'Bs' : 'Bs/USD',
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
     * Calcula en centavos de Bs el impacto directo sobre un valor USD dado el tipo de cambio.
     */
    public function calculateBsCentsForType(string $type, int $usdCents, int $rateScaled): int
    {
        return $this->pricing->calculateForRateType($type, $usdCents, $rateScaled);
    }

    /**
     * Genera vista previa del impacto de modificar tipos de cambio y/o margen mínimo mayorista sin escribir en BD.
     */
    public function previewChanges(array $proposedScaled, ?int $proposedMarginCents = null): array
    {
        $current = $this->getScaledMap(false);
        $currentMarginCents = $this->getMinWholesaleMarginCents(false);
        $nextMarginCents = $proposedMarginCents ?? $currentMarginCents;
        $marginChanged = $nextMarginCents !== $currentMarginCents;

        $nextRates = [
            'purchase' => isset($proposedScaled['purchase']) ? (int) $proposedScaled['purchase'] : $current['purchase'],
            'retail' => isset($proposedScaled['retail']) ? (int) $proposedScaled['retail'] : $current['retail'],
            'wholesale' => isset($proposedScaled['wholesale']) ? (int) $proposedScaled['wholesale'] : $current['wholesale'],
        ];

        $changes = [];
        $changedTypes = [];

        foreach (self::TYPES as $type) {
            $oldScaled = $current[$type];
            $newScaled = $nextRates[$type];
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
                    ->get(['id', 'sku', 'name', 'cost_usd_cents', 'retail_usd_cents', 'wholesale_usd_cents', 'cost_cents', 'retail_cents', 'wholesale_cents']);

                foreach ($sampleRows as $p) {
                    $usdCents = (int) $p->{$usdCol};
                    if ($type === 'wholesale') {
                        $nextCostBs = $p->cost_usd_cents !== null
                            ? $this->pricing->calculateCostBsCents((int) $p->cost_usd_cents, $nextRates['purchase'])
                            : ($p->cost_cents === null ? null : (int) $p->cost_cents);
                        $oldCostBs = $p->cost_usd_cents !== null
                            ? $this->pricing->calculateCostBsCents((int) $p->cost_usd_cents, $current['purchase'])
                            : ($p->cost_cents === null ? null : (int) $p->cost_cents);
                        $oldBs = $p->wholesale_cents === null
                            ? $this->pricing->calculateWholesaleBsCents($usdCents, $oldScaled, $oldCostBs, $currentMarginCents)
                            : (int) $p->wholesale_cents;
                        $newBs = $this->pricing->calculateWholesaleBsCents($usdCents, $newScaled, $nextCostBs, $nextMarginCents);
                    } elseif ($type === 'retail') {
                        $nextCostBs = $p->cost_usd_cents !== null
                            ? $this->pricing->calculateCostBsCents((int) $p->cost_usd_cents, $nextRates['purchase'])
                            : ($p->cost_cents === null ? null : (int) $p->cost_cents);
                        $nextWholesaleBs = $p->wholesale_usd_cents !== null
                            ? $this->pricing->calculateWholesaleBsCents((int) $p->wholesale_usd_cents, $nextRates['wholesale'], $nextCostBs, $nextMarginCents)
                            : null;
                        $oldBs = $p->retail_cents === null
                            ? (int) ($p->wholesale_usd_cents !== null
                                ? $this->pricing->applyAutomaticRetailFloor(
                                    $this->calculateBsCentsForType('retail', $usdCents, $oldScaled),
                                    $p->wholesale_cents === null ? null : (int) $p->wholesale_cents,
                                )
                                : $this->calculateBsCentsForType('retail', $usdCents, $oldScaled))
                            : (int) $p->retail_cents;
                        $rawNewRetail = $this->calculateBsCentsForType('retail', $usdCents, $newScaled);
                        $newBs = $nextWholesaleBs !== null
                            ? (int) $this->pricing->applyAutomaticRetailFloor($rawNewRetail, $nextWholesaleBs)
                            : $rawNewRetail;
                    } else {
                        $oldBs = $p->{$bsCol} === null
                            ? $this->calculateBsCentsForType($type, $usdCents, $oldScaled)
                            : (int) $p->{$bsCol};
                        $newBs = $this->calculateBsCentsForType($type, $usdCents, $newScaled);
                    }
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

        $marginAffectedCount = 0;
        $marginSamples = [];
        $totalDistinctAffected = 0;
        $wholesaleAboveRetailCount = 0;

        if ($changedTypes !== [] || $marginChanged) {
            $candidateRows = DB::table('products')
                ->where(function ($q) {
                    $q->whereNotNull('cost_usd_cents')
                        ->orWhereNotNull('retail_usd_cents')
                        ->orWhereNotNull('wholesale_usd_cents');
                })
                ->orderBy('name')
                ->orderBy('id')
                ->get([
                    'id',
                    'sku',
                    'name',
                    'cost_usd_cents',
                    'retail_usd_cents',
                    'wholesale_usd_cents',
                    'cost_cents',
                    'retail_cents',
                    'wholesale_cents',
                ]);

            $purchaseChanged = in_array('purchase', $changedTypes, true);
            $retailChanged = in_array('retail', $changedTypes, true);
            $wholesaleChanged = in_array('wholesale', $changedTypes, true);

            foreach ($candidateRows as $row) {
                $rowTouched = false;
                $nextCostBs = $row->cost_cents === null ? null : (int) $row->cost_cents;
                if ($row->cost_usd_cents !== null) {
                    if ($purchaseChanged) {
                        $rowTouched = true;
                    }
                    $nextCostBs = $this->pricing->calculateCostBsCents((int) $row->cost_usd_cents, $nextRates['purchase']);
                }

                $nextWholesaleBs = $row->wholesale_cents === null ? null : (int) $row->wholesale_cents;
                if ($row->wholesale_usd_cents !== null) {
                    $recalcWholesale = $this->pricing->calculateWholesaleBsCents(
                        (int) $row->wholesale_usd_cents,
                        $nextRates['wholesale'],
                        $nextCostBs,
                        $nextMarginCents,
                    );
                    $currentWholesaleBs = $row->wholesale_cents === null
                        ? $this->pricing->calculateWholesaleBsCents(
                            (int) $row->wholesale_usd_cents,
                            $current['wholesale'],
                            $row->cost_usd_cents !== null
                                ? $this->pricing->calculateCostBsCents((int) $row->cost_usd_cents, $current['purchase'])
                                : ($row->cost_cents === null ? null : (int) $row->cost_cents),
                            $currentMarginCents,
                        )
                        : (int) $row->wholesale_cents;

                    if ($wholesaleChanged) {
                        $rowTouched = true;
                        $nextWholesaleBs = $recalcWholesale;
                    } elseif (($marginChanged || $purchaseChanged) && $recalcWholesale !== $currentWholesaleBs) {
                        $rowTouched = true;
                        $nextWholesaleBs = $recalcWholesale;
                    }

                    if ($marginChanged && $recalcWholesale !== $currentWholesaleBs) {
                        $marginAffectedCount++;
                        if (count($marginSamples) < 6) {
                            $marginSamples[] = [
                                'product_id' => (int) $row->id,
                                'sku' => $row->sku,
                                'name' => $row->name,
                                'usd_cents' => (int) $row->wholesale_usd_cents,
                                'previous_bs_cents' => $currentWholesaleBs,
                                'new_bs_cents' => $recalcWholesale,
                            ];
                        }
                    }
                }

                $nextRetailBs = $row->retail_cents === null ? null : (int) $row->retail_cents;
                if ($row->retail_usd_cents !== null) {
                    $rawRetailBs = $this->pricing->calculateSaleBsCents((int) $row->retail_usd_cents, $nextRates['retail']);
                    $recalcRetailBs = $row->wholesale_usd_cents !== null
                        ? (int) $this->pricing->applyAutomaticRetailFloor($rawRetailBs, $nextWholesaleBs)
                        : $rawRetailBs;
                    if ($retailChanged) {
                        $rowTouched = true;
                        $nextRetailBs = $recalcRetailBs;
                    } elseif ($recalcRetailBs !== ($row->retail_cents === null ? null : (int) $row->retail_cents)) {
                        $rowTouched = true;
                        $nextRetailBs = $recalcRetailBs;
                    }
                }

                if ($rowTouched) {
                    $totalDistinctAffected++;
                    if (
                        ($nextRetailBs !== null && $nextWholesaleBs !== null && $nextWholesaleBs > $nextRetailBs)
                        || ($nextCostBs !== null && $nextWholesaleBs !== null && $nextWholesaleBs <= $nextCostBs)
                        || ($nextCostBs !== null && $nextRetailBs !== null && $nextRetailBs <= $nextCostBs)
                    ) {
                        $wholesaleAboveRetailCount++;
                    }
                }
            }
        }

        return [
            'has_changes' => $changedTypes !== [] || $marginChanged,
            'changed_types' => $changedTypes,
            'margin_changed' => $marginChanged,
            'total_distinct_affected_products' => $totalDistinctAffected,
            'wholesale_above_retail_warnings_count' => $wholesaleAboveRetailCount,
            'expected_previous_scaled' => $current,
            'expected_previous_margin_cents' => $currentMarginCents,
            'rates' => $changes,
            'margin_change' => [
                'changed' => $marginChanged,
                'label' => self::LABELS['min_wholesale_margin'],
                'previous_margin_cents' => $currentMarginCents,
                'previous_margin_decimal' => self::formatMarginBsDecimal($currentMarginCents),
                'new_margin_cents' => $nextMarginCents,
                'new_margin_decimal' => self::formatMarginBsDecimal($nextMarginCents),
                'affected_products_count' => $marginAffectedCount,
                'samples' => $marginSamples,
            ],
        ];
    }

    /**
     * Aplica de manera transaccional y atómica los nuevos tipos de cambio y/o margen mínimo mayorista,
     * recalculando los productos vinculados y registrando auditoría completa.
     */
    public function applyChanges(
        int $userId,
        array $proposedScaled,
        ?string $note = null,
        ?array $expectedPreviousScaled = null,
        ?int $proposedMarginCents = null,
        ?int $expectedPreviousMarginCents = null,
    ): array {
        return DB::transaction(function () use (
            $userId,
            $proposedScaled,
            $note,
            $expectedPreviousScaled,
            $proposedMarginCents,
            $expectedPreviousMarginCents,
        ) {
            $current = $this->getScaledMap(true);
            $currentMarginCents = $this->getMinWholesaleMarginCents(true);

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

            if ($expectedPreviousMarginCents !== null && $expectedPreviousMarginCents !== $currentMarginCents) {
                abort(
                    409,
                    'El margen mínimo mayorista fue modificado por otro administrador mientras revisabas la vista previa. Vuelve a calcular el impacto antes de confirmar.',
                );
            }

            $changedTypes = [];
            foreach (self::TYPES as $type) {
                $newScaled = isset($proposedScaled[$type]) ? (int) $proposedScaled[$type] : $current[$type];
                if ($newScaled !== $current[$type]) {
                    $changedTypes[$type] = $newScaled;
                }
            }

            $nextMarginCents = $proposedMarginCents ?? $currentMarginCents;
            $marginChanged = $nextMarginCents !== $currentMarginCents;

            if ($changedTypes === [] && !$marginChanged) {
                throw ValidationException::withMessages([
                    'rates' => 'No hay cambios respecto a los tipos de cambio ni al margen mínimo mayorista vigentes.',
                ]);
            }

            $now = now();
            $batchId = 'fx-' . strtolower((string) Str::uuid());
            $nextSnapshot = $current;
            foreach ($changedTypes as $type => $newScaled) {
                $nextSnapshot[$type] = $newScaled;
            }

            $purchaseChanged = isset($changedTypes['purchase']);
            $retailChanged = isset($changedTypes['retail']);
            $wholesaleChanged = isset($changedTypes['wholesale']);

            $products = DB::table('products')
                ->where(function ($q) use ($purchaseChanged, $retailChanged, $wholesaleChanged, $marginChanged) {
                    $conditionsAdded = 0;
                    $addNotNull = function (string $col) use ($q, &$conditionsAdded) {
                        if ($conditionsAdded++ === 0) {
                            $q->whereNotNull($col);
                        } else {
                            $q->orWhereNotNull($col);
                        }
                    };
                    if ($purchaseChanged) {
                        $addNotNull('cost_usd_cents');
                        $addNotNull('wholesale_usd_cents');
                    }
                    if ($retailChanged) {
                        $addNotNull('retail_usd_cents');
                    }
                    if ($wholesaleChanged || $marginChanged) {
                        $addNotNull('wholesale_usd_cents');
                    }
                })
                ->orderBy('id')
                ->lockForUpdate()
                ->get([
                    'id',
                    'sku',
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
            $affectedByMargin = 0;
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

                if ($purchaseChanged && $p->cost_usd_cents !== null) {
                    $affectedByType['purchase']++;
                    $recalcCost = $this->pricing->calculateCostBsCents((int) $p->cost_usd_cents, $nextSnapshot['purchase']);
                    $updates['cost_cents'] = $recalcCost;
                    $newValues['cost_cents'] = $recalcCost;
                }

                if (($wholesaleChanged || $marginChanged || $purchaseChanged) && $p->wholesale_usd_cents !== null) {
                    $effectiveCostBs = $p->cost_usd_cents !== null
                        ? $this->pricing->calculateCostBsCents((int) $p->cost_usd_cents, $nextSnapshot['purchase'])
                        : $oldValues['cost_cents'];
                    $recalcWholesale = $this->pricing->calculateWholesaleBsCents(
                        (int) $p->wholesale_usd_cents,
                        $nextSnapshot['wholesale'],
                        $effectiveCostBs,
                        $nextMarginCents,
                    );

                    if ($wholesaleChanged) {
                        $affectedByType['wholesale']++;
                        $updates['wholesale_cents'] = $recalcWholesale;
                        $newValues['wholesale_cents'] = $recalcWholesale;
                    } elseif ($recalcWholesale !== $oldValues['wholesale_cents']) {
                        $updates['wholesale_cents'] = $recalcWholesale;
                        $newValues['wholesale_cents'] = $recalcWholesale;
                    }

                    if ($marginChanged && $recalcWholesale !== $oldValues['wholesale_cents']) {
                        $affectedByMargin++;
                    }
                }

                if ($p->retail_usd_cents !== null) {
                    $rawRetail = $this->pricing->calculateSaleBsCents((int) $p->retail_usd_cents, $nextSnapshot['retail']);
                    $recalcRetail = $p->wholesale_usd_cents !== null
                        ? (int) $this->pricing->applyAutomaticRetailFloor($rawRetail, $newValues['wholesale_cents'])
                        : $rawRetail;
                    if ($retailChanged) {
                        $affectedByType['retail']++;
                        $updates['retail_cents'] = $recalcRetail;
                        $newValues['retail_cents'] = $recalcRetail;
                    } elseif ($recalcRetail !== $oldValues['retail_cents']) {
                        $updates['retail_cents'] = $recalcRetail;
                        $newValues['retail_cents'] = $recalcRetail;
                    }
                }

                if ($updates !== []) {
                    $invalidCombined = $this->pricing->detectInvalidOrLossPriceCombination(
                        $newValues['cost_cents'],
                        $newValues['wholesale_cents'],
                        $newValues['retail_cents'],
                    );
                    if ($invalidCombined !== null) {
                        throw ValidationException::withMessages([
                            'rates' => "No se aplicó el cambio porque el producto SKU «{$p->sku}» combina precios fijos en Bs y automáticos en USD y quedaría inválido o en pérdida ({$invalidCombined['message']}). Ajusta o libera su precio fijo primero.",
                        ]);
                    }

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
                            'previous_min_wholesale_margin_cents' => $currentMarginCents,
                            'current_min_wholesale_margin_cents' => $nextMarginCents,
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

            if ($marginChanged && Schema::hasTable('pricing_settings')) {
                DB::table('pricing_settings')
                    ->where('setting_key', self::MIN_MARGIN_KEY)
                    ->update([
                        'value_cents' => $nextMarginCents,
                        'updated_by_user_id' => $userId,
                        'updated_at' => $now,
                    ]);

                DB::table('exchange_rate_logs')->insert([
                    'batch_id' => $batchId,
                    'rate_type' => 'min_wholesale_margin',
                    'previous_rate_scaled' => $currentMarginCents * 100,
                    'new_rate_scaled' => $nextMarginCents * 100,
                    'affected_products_count' => $affectedByMargin,
                    'user_id' => $userId,
                    'note' => $note,
                    'created_at' => $now,
                ]);
            }

            $updatedTypes = array_keys($changedTypes);
            if ($marginChanged) {
                $updatedTypes[] = 'min_wholesale_margin';
            }

            return [
                'batch_id' => $batchId,
                'updated_types' => $updatedTypes,
                'affected_by_type' => $affectedByType,
                'affected_by_margin' => $affectedByMargin,
                'total_distinct_updated_products' => $distinctUpdatedProducts,
                'overview' => $this->currentOverview(),
            ];
        }, 3);
    }
}
