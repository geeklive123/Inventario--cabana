<?php

namespace App\Services;

use Illuminate\Validation\ValidationException;

class UsdPricingService
{
    public const MAX_USD_CENTS = 1000000; // USD 10.000,00: un juguete más caro es un error de tecleo
    public const MAX_MARGIN_CENTS = 100000000; // Bs 1.000.000,00
    public const MICRO_BS_PER_BOLIVIANO = 1000000; // 100 centavos USD * 10000 escala TC
    public const MICRO_BS_PER_CENTAVO = 10000;

    /**
     * COSTO_COMPRA_BS = COSTO_COMPRA_USD × TIPO_CAMBIO_COMPRA.
     * Conserva dos decimales (redondeo comercial half-up al centavo). Sin punto flotante.
     */
    public function calculateCostBsCents(int $costUsdCents, int $purchaseRateScaled): int
    {
        if ($costUsdCents < 0 || $purchaseRateScaled < 1) {
            throw new \InvalidArgumentException('Los valores de costo USD y tipo de cambio deben ser no negativos.');
        }
        if ($costUsdCents === 0) {
            return 0;
        }
        $microBs = $costUsdCents * $purchaseRateScaled;
        return intdiv($microBs + 5000, self::MICRO_BS_PER_CENTAVO);
    }

    /**
     * PRECIO_PUBLICO_BS / PRECIO_MAYORISTA_BS = redondeo siempre hacia arriba al boliviano entero.
     * Si el resultado exacto ya es un entero exacto en bolivianos, lo mantiene sin sumar +1 Bs.
     */
    public function calculateSaleBsCents(int $usdCents, int $rateScaled): int
    {
        if ($usdCents < 0 || $rateScaled < 1) {
            throw new \InvalidArgumentException('Los valores de precio USD y tipo de cambio deben ser no negativos.');
        }
        if ($usdCents === 0) {
            return 0;
        }
        $microBs = $usdCents * $rateScaled;
        $wholeBolivianos = intdiv($microBs + (self::MICRO_BS_PER_BOLIVIANO - 1), self::MICRO_BS_PER_BOLIVIANO);
        return max(100, $wholeBolivianos * 100);
    }

    public function calculateForRateType(string $rateType, int $usdCents, int $rateScaled): int
    {
        return match ($rateType) {
            'purchase' => $this->calculateCostBsCents($usdCents, $rateScaled),
            'retail', 'wholesale' => $this->calculateSaleBsCents($usdCents, $rateScaled),
            default => throw new \InvalidArgumentException("Tipo de cambio desconocido: {$rateType}"),
        };
    }

    /**
     * Calcula Precio mayorista Bs redondeando hacia arriba al boliviano entero, garantizando siempre
     * que sea estrictamente superior al costo de compra en Bs y respetando cualquier margen mínimo
     * adicional (> 0) configurado explícitamente por administración.
     */
    public function calculateWholesaleBsCents(
        int $wholesaleUsdCents,
        int $wholesaleRateScaled,
        ?int $costBsCents = null,
        int $minWholesaleMarginCents = 0,
    ): int {
        $fxWholesaleCents = $this->calculateSaleBsCents($wholesaleUsdCents, $wholesaleRateScaled);

        if ($wholesaleUsdCents === 0 || $costBsCents === null) {
            return $fxWholesaleCents;
        }

        $strictCostFloorCents = (intdiv($costBsCents, 100) + 1) * 100;
        $marginFloorCents = $minWholesaleMarginCents > 0
            ? intdiv($costBsCents + $minWholesaleMarginCents + 99, 100) * 100
            : 0;

        return max($fxWholesaleCents, $strictCostFloorCents, $marginFloorCents);
    }

    /**
     * En el cálculo automático (no fijado a mano), el Precio público siempre queda redondeado al
     * boliviano entero y al menos Bs 1 (100 centavos) por encima del Precio mayorista.
     */
    public function applyAutomaticRetailFloor(?int $retailBsCents, ?int $wholesaleBsCents): ?int
    {
        if (
            $retailBsCents === null
            || $retailBsCents <= 0
            || $wholesaleBsCents === null
            || $wholesaleBsCents <= 0
        ) {
            return $retailBsCents;
        }

        return max(
            $retailBsCents,
            intdiv($wholesaleBsCents + 199, 100) * 100,
        );
    }

    /**
     * Calcula los tres precios en centavos de Bs a partir de los valores base en USD (nullable).
     * Nunca asigna 0 cuando un precio USD está pendiente (null).
     *
     * @param  array{purchase:int,retail:int,wholesale:int}  $ratesScaled
     * @param  array{cost?:?int,retail?:?int,wholesale?:?int}  $fixedBsCents  importes fijados a mano: mandan sobre el cálculo
     * @return array{cost_cents:?int,retail_cents:?int,wholesale_cents:?int}
     */
    public function calculateProductBsPrices(
        ?int $costUsdCents,
        ?int $retailUsdCents,
        ?int $wholesaleUsdCents,
        array $ratesScaled,
        int $minWholesaleMarginCents = 0,
        array $fixedBsCents = [],
    ): array {
        $costCents = $fixedBsCents['cost'] ?? ($costUsdCents === null
            ? null
            : $this->calculateCostBsCents($costUsdCents, (int) $ratesScaled['purchase']));

        $wholesaleCents = $fixedBsCents['wholesale'] ?? ($wholesaleUsdCents === null
            ? null
            : $this->calculateWholesaleBsCents(
                $wholesaleUsdCents,
                (int) $ratesScaled['wholesale'],
                $costCents,
                $minWholesaleMarginCents,
            ));

        $retailCents = $fixedBsCents['retail'] ?? ($retailUsdCents === null
            ? null
            : $this->calculateSaleBsCents(
                $retailUsdCents,
                (int) $ratesScaled['retail'],
            ));

        if (
            ($fixedBsCents['retail'] ?? null) === null
            && ($fixedBsCents['wholesale'] ?? null) === null
            && $retailUsdCents !== null
            && $wholesaleUsdCents !== null
        ) {
            $retailCents = $this->applyAutomaticRetailFloor($retailCents, $wholesaleCents);
        }

        return [
            'cost_cents' => $costCents,
            'retail_cents' => $retailCents,
            'wholesale_cents' => $wholesaleCents,
        ];
    }

    /**
     * Valida que ninguna combinación (automática USD, fija manual en Bs o mixta Bs/USD) quede en pérdida
     * (mayorista <= costo o público <= costo) ni invertida (mayorista > público).
     *
     * @param  array{cost?:?int,retail?:?int,wholesale?:?int}  $fixedBsCents
     * @return array{field:string,message:string}|null
     */
    public function detectInvalidOrLossPriceCombination(
        ?int $costCents,
        ?int $wholesaleCents,
        ?int $retailCents,
        array $fixedBsCents = [],
        string $defaultWholesaleField = 'wholesale_usd_cents',
        string $defaultRetailField = 'retail_usd_cents',
    ): ?array {
        if ($costCents !== null && $wholesaleCents !== null && $wholesaleCents <= $costCents) {
            $field = ($fixedBsCents['wholesale'] ?? null) !== null
                ? 'wholesale_fixed_cents'
                : (($fixedBsCents['cost'] ?? null) !== null ? 'cost_fixed_cents' : $defaultWholesaleField);

            return [
                'field' => $field,
                'message' => 'El Precio mayorista en Bs debe ser estrictamente superior al Costo de compra en Bs para evitar pérdidas.',
            ];
        }

        if ($costCents !== null && $retailCents !== null && $retailCents <= $costCents) {
            $field = ($fixedBsCents['retail'] ?? null) !== null
                ? 'retail_fixed_cents'
                : (($fixedBsCents['cost'] ?? null) !== null ? 'cost_fixed_cents' : $defaultRetailField);

            return [
                'field' => $field,
                'message' => 'El Precio público en Bs debe ser estrictamente superior al Costo de compra en Bs para evitar pérdidas.',
            ];
        }

        if ($retailCents !== null && $wholesaleCents !== null && $wholesaleCents > $retailCents) {
            return [
                'field' => $defaultWholesaleField,
                'message' => 'El Precio mayorista calculado en Bs no puede ser mayor que el Precio público en Bs.',
            ];
        }

        return null;
    }

    /**
     * Precios fijados a mano en Bs (`cost_fixed_cents`, `retail_fixed_cents`, `wholesale_fixed_cents`).
     * Un precio fijado se guarda sin base en USD: por eso los cambios de tipo de cambio no lo recalculan.
     *
     * @return array{cost:?int,retail:?int,wholesale:?int}
     */
    public function parseFixedBsCents(array $input, string $fieldPrefix = ''): array
    {
        $max = (int) config('pos.max_price_cents', 10000000);
        $fixed = [];
        foreach (['cost' => 0, 'retail' => 1, 'wholesale' => 0] as $key => $min) {
            $value = $input["{$key}_fixed_cents"] ?? null;
            if ($value !== null && (!is_int($value) || $value < $min || $value > $max)) {
                throw ValidationException::withMessages([
                    "{$fieldPrefix}{$key}_fixed_cents" => 'El importe debe ser mayor a cero y no superar Bs ' . number_format($max / 100, 0, ',', '.') . '. Revisa el número.',
                ]);
            }
            $fixed[$key] = $value;
        }

        return $fixed;
    }

    public function isUsdLinked(object|array $product): bool
    {
        $row = (array) $product;
        return ($row['cost_usd_cents'] ?? null) !== null
            || ($row['retail_usd_cents'] ?? null) !== null
            || ($row['wholesale_usd_cents'] ?? null) !== null;
    }

    /**
     * Clasifica el estado administrativo de precios del producto:
     * - 'unpriced'   -> Sin precios
     * - 'incomplete' -> Precios incompletos
     * - 'configured' -> Precios configurados
     */
    public function resolvePriceStatus(object|array $product): string
    {
        $row = (array) $product;
        $costUsd = $row['cost_usd_cents'] ?? null;
        $retailUsd = $row['retail_usd_cents'] ?? null;
        $wholesaleUsd = $row['wholesale_usd_cents'] ?? null;

        $costBs = $row['cost_cents'] ?? null;
        $retailBs = $row['retail_cents'] ?? null;
        $wholesaleBs = $row['wholesale_cents'] ?? null;

        if ($costUsd !== null || $retailUsd !== null || $wholesaleUsd !== null) {
            // Cada precio vale si tiene base en USD o un importe fijado a mano en Bs.
            return $costBs !== null && (int) $costBs > 0
                && $retailBs !== null && (int) $retailBs > 0
                && $wholesaleBs !== null && (int) $wholesaleBs > 0
                ? 'configured'
                : 'incomplete';
        }

        if ($costBs === null && $retailBs === null && $wholesaleBs === null) {
            return 'unpriced';
        }

        if (
            $costBs !== null && (int) $costBs >= 0
            && $retailBs !== null && (int) $retailBs > 0
            && $wholesaleBs !== null && (int) $wholesaleBs > 0
        ) {
            return 'configured';
        }

        return 'incomplete';
    }

    public static function formatUsdCents(?int $cents): ?string
    {
        if ($cents === null) {
            return null;
        }
        $negative = $cents < 0;
        $abs = abs($cents);
        return ($negative ? '-' : '') . intdiv($abs, 100) . '.' . str_pad((string) ($abs % 100), 2, '0', STR_PAD_LEFT);
    }

    /**
     * Valida y convierte un precio USD recibido como entero en centavos o texto decimal ("9.00")
     * sin utilizar aritmética de punto flotante. Distingue null/vacío (pendiente) de cero.
     */
    public function parseNullableUsdCents(
        mixed $value,
        string $field,
        string $label,
        bool $mustBePositiveWhenPresent = true,
    ): ?int {
        if ($value === null || $value === '') {
            return null;
        }

        if (is_int($value)) {
            $cents = $value;
        } elseif (is_string($value)) {
            $trimmed = trim($value);
            if ($trimmed === '') {
                return null;
            }
            if (str_starts_with($trimmed, '-')) {
                throw ValidationException::withMessages([
                    $field => "{$label} no puede ser negativo.",
                ]);
            }
            if (!preg_match('/^\d{1,8}(?:[.,]\d{1,2})?$/', $trimmed)) {
                throw ValidationException::withMessages([
                    $field => "{$label} tiene un formato inválido. Usa hasta 2 decimales (por ejemplo 9.00).",
                ]);
            }
            $normalized = str_replace(',', '.', $trimmed);
            $parts = explode('.', $normalized, 2);
            $whole = (int) $parts[0];
            $frac = (int) str_pad($parts[1] ?? '', 2, '0', STR_PAD_RIGHT);
            $cents = $whole * 100 + $frac;
        } else {
            throw ValidationException::withMessages([
                $field => "{$label} debe enviarse en centavos enteros o texto decimal exacto.",
            ]);
        }

        if ($cents < 0) {
            throw ValidationException::withMessages([
                $field => "{$label} no puede ser negativo.",
            ]);
        }
        if ($mustBePositiveWhenPresent && $cents === 0) {
            throw ValidationException::withMessages([
                $field => "{$label} debe ser mayor a USD 0.00 (o déjalo vacío si está pendiente).",
            ]);
        }
        if ($cents > self::MAX_USD_CENTS) {
            throw ValidationException::withMessages([
                $field => "{$label} supera el máximo permitido.",
            ]);
        }

        return $cents;
    }
}
