<?php

namespace Tests\Unit;

use App\Services\ExchangeRateService;
use App\Services\UsdPricingService;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class UsdPricingServiceTest extends TestCase
{
    #[DataProvider('mandatoryExamplesProvider')]
    public function test_mandatory_rounding_and_precision_examples(
        string $rateType,
        int $usdCents,
        int $rateScaled,
        int $expectedBsCents,
    ): void {
        $service = new UsdPricingService();
        $actual = $service->calculateForRateType($rateType, $usdCents, $rateScaled);
        $this->assertSame($expectedBsCents, $actual);
    }

    public static function mandatoryExamplesProvider(): array
    {
        return [
            // 9.00 * 13.60 = 122.40 -> Bs 123 (12300 centavos)
            'publico_9_00_x_13_60' => ['retail', 900, 136000, 12300],
            // 9.00 * 12.40 = 111.60 -> Bs 112 (11200 centavos)
            'mayorista_9_00_x_12_40' => ['wholesale', 900, 124000, 11200],
            // 9.00 * 12.20 = 109.80 -> Bs 109.80 (10980 centavos, conserva 2 decimales)
            'compra_9_00_x_12_20' => ['purchase', 900, 122000, 10980],
            // 5.00 * 13.60 = 68.00 -> Bs 68 exacto (6800 centavos, NO incrementa +1 Bs)
            'publico_entero_exacto_5_00_x_13_60' => ['retail', 500, 136000, 6800],
            // 14.00 * 12.40 = 173.60 -> Bs 174 (17400 centavos)
            'mayorista_14_00_x_12_40' => ['wholesale', 1400, 124000, 17400],
            // 10.00 * 13.60 = 136.00 -> Bs 136 exacto (13600 centavos, NO incrementa +1 Bs)
            'publico_entero_exacto_10_00_x_13_60' => ['retail', 1000, 136000, 13600],
            // Fracción mínima de centavo en venta -> sube al siguiente boliviano entero
            'fraccion_minima_sube_entero' => ['retail', 101, 100000, 1100], // 1.01 * 10.00 = 10.10 -> Bs 11
            // Costo con milésimas redondea a 2 decimales exactos
            'costo_conserva_dos_decimales' => ['purchase', 125, 122000, 1525], // 1.25 * 12.20 = 15.25 -> 1525
        ];
    }

    public function test_distinguishes_pending_null_prices_from_zero_and_resolves_status(): void
    {
        $service = new UsdPricingService();
        $rates = ['purchase' => 122000, 'retail' => 136000, 'wholesale' => 124000];

        $pending = $service->calculateProductBsPrices(null, null, null, $rates);
        $this->assertSame(['cost_cents' => null, 'retail_cents' => null, 'wholesale_cents' => null], $pending);

        $this->assertSame('unpriced', $service->resolvePriceStatus([
            'cost_usd_cents' => null,
            'retail_usd_cents' => null,
            'wholesale_usd_cents' => null,
            'cost_cents' => null,
            'retail_cents' => null,
            'wholesale_cents' => null,
        ]));

        $partial = $service->calculateProductBsPrices(null, 900, null, $rates);
        $this->assertSame(['cost_cents' => null, 'retail_cents' => 12300, 'wholesale_cents' => null], $partial);
        $this->assertSame('incomplete', $service->resolvePriceStatus([
            'cost_usd_cents' => null,
            'retail_usd_cents' => 900,
            'wholesale_usd_cents' => null,
            'cost_cents' => null,
            'retail_cents' => 12300,
            'wholesale_cents' => null,
        ]));

        $full = $service->calculateProductBsPrices(900, 900, 900, $rates);
        $this->assertSame(['cost_cents' => 10980, 'retail_cents' => 12300, 'wholesale_cents' => 11200], $full);
        $this->assertSame('configured', $service->resolvePriceStatus([
            'cost_usd_cents' => 900,
            'retail_usd_cents' => 900,
            'wholesale_usd_cents' => 900,
            'cost_cents' => 10980,
            'retail_cents' => 12300,
            'wholesale_cents' => 11200,
        ]));

        // Null o vacío devuelve null; cero explícito se rechaza como precio inválido
        $this->assertNull($service->parseNullableUsdCents(null, 'retail_usd', 'Precio público USD'));
        $this->assertNull($service->parseNullableUsdCents('   ', 'retail_usd', 'Precio público USD'));
        $this->assertSame(900, $service->parseNullableUsdCents('9.00', 'retail_usd', 'Precio público USD'));
        $this->assertSame(950, $service->parseNullableUsdCents('9,5', 'retail_usd', 'Precio público USD'));

        $this->expectException(ValidationException::class);
        $service->parseNullableUsdCents('0.00', 'retail_usd', 'Precio público USD');
    }

    public function test_exchange_rate_decimal_parser_is_exact_without_floats(): void
    {
        $fx = new ExchangeRateService();
        $this->assertSame(122000, $fx->parseRateDecimal('12.20', 'purchase_rate'));
        $this->assertSame(136000, $fx->parseRateDecimal('13,60', 'retail_rate'));
        $this->assertSame(124000, $fx->parseRateDecimal('12.4', 'wholesale_rate'));
        $this->assertSame('12.20', ExchangeRateService::formatScaled(122000));
        $this->assertSame('13.625', ExchangeRateService::formatScaled(136250));
        $this->assertSame(100, $fx->parseMarginBsCents('1.00'));
        $this->assertSame(250, $fx->parseMarginBsCents('2,5'));
        $this->assertSame(0, $fx->parseMarginBsCents('0'));
    }

    public function test_minimum_wholesale_margin_elevates_low_margin_wholesale_price_to_whole_boliviano(): void
    {
        $service = new UsdPricingService();
        $rates = ['purchase' => 122000, 'retail' => 136000, 'wholesale' => 124000];

        // Caso 1: USD 1.00 costo y mayorista, USD 1.50 público.
        // Costo = Bs 12.20 (1220). Mayorista por TC = ceil(12.40) = Bs 13 (1300) -> ganancia solo Bs 0.80 < Bs 1.00.
        // Con margen mínimo Bs 1.00 (100): 12.20 + 1.00 = 13.20 -> sube al entero superior Bs 14 (1400).
        $elevated = $service->calculateProductBsPrices(100, 150, 100, $rates, 100);
        $this->assertSame(1220, $elevated['cost_cents']);
        $this->assertSame(2100, $elevated['retail_cents']);
        $this->assertSame(1400, $elevated['wholesale_cents']);

        // Caso 2: USD 9.00 costo y mayorista -> Costo Bs 109.80 + Bs 1.00 = Bs 110.80 (ceil -> Bs 111).
        // Mayorista por TC = ceil(9.00 * 12.40 = 111.60) = Bs 112 >= Bs 111 -> conserva Bs 112 exacto.
        $standard = $service->calculateProductBsPrices(900, 900, 900, $rates, 100);
        $this->assertSame(10980, $standard['cost_cents']);
        $this->assertSame(12300, $standard['retail_cents']);
        $this->assertSame(11200, $standard['wholesale_cents']);

        // Caso 3: Suma exacta entera (Costo Bs 30.00 + Margen Bs 1.00 = Bs 31.00 exacto -> NO suma +1 Bs extra).
        $exactFloor = $service->calculateWholesaleBsCents(250, 120000, 3000, 100);
        $this->assertSame(3100, $exactFloor);
    }

    public function test_production_five_mandatory_cases_strict_above_cost_and_public_at_least_one_bs_above_wholesale(): void
    {
        $service = new UsdPricingService();
        $rates = ['purchase' => 122000, 'retail' => 136000, 'wholesale' => 124000];

        $cases = [
            // USD => [cost_cents, wholesale_cents, retail_cents]
            10 => [122, 200, 300],     // USD 0.10: Bs 1.22 / 2 / 3
            50 => [610, 700, 800],     // USD 0.50: Bs 6.10 / 7 / 8
            75 => [915, 1000, 1100],   // USD 0.75: Bs 9.15 / 10 / 11
            100 => [1220, 1300, 1400], // USD 1.00: Bs 12.20 / 13 / 14
            407 => [4965, 5100, 5600], // USD 4.07: Bs 49.65 / 51 / 56
        ];

        foreach ($cases as $usdCents => [$expectedCost, $expectedWholesale, $expectedRetail]) {
            $actual = $service->calculateProductBsPrices($usdCents, $usdCents, $usdCents, $rates, 0);
            $this->assertSame($expectedCost, $actual['cost_cents'], "Costo falló para USD {$usdCents}");
            $this->assertSame($expectedWholesale, $actual['wholesale_cents'], "Mayorista falló para USD {$usdCents}");
            $this->assertSame($expectedRetail, $actual['retail_cents'], "Público falló para USD {$usdCents}");
            $this->assertGreaterThan($actual['cost_cents'], $actual['wholesale_cents']);
            $this->assertGreaterThanOrEqual($actual['wholesale_cents'] + 100, $actual['retail_cents']);
        }

        // Si el costo es un entero exacto igual al mayorista por TC (ej. USD 1.00 con compra 13.00 y mayorista 12.40),
        // mayorista sube a Bs 14 (> 13.00) y público automático sube a Bs 15 (>= mayorista + Bs 1).
        $equalCostCase = $service->calculateProductBsPrices(
            100,
            100,
            100,
            ['purchase' => 130000, 'wholesale' => 124000, 'retail' => 136000],
            0,
        );
        $this->assertSame(1300, $equalCostCase['cost_cents']);
        $this->assertSame(1400, $equalCostCase['wholesale_cents']);
        $this->assertSame(1500, $equalCostCase['retail_cents']);

        // Los precios manuales fijos en Bs se preservan sin alterarse por el piso automático de +Bs 1.
        $fixedRetail = $service->calculateProductBsPrices(10, null, 10, $rates, 0, ['retail' => 250]);
        $this->assertSame(122, $fixedRetail['cost_cents']);
        $this->assertSame(200, $fixedRetail['wholesale_cents']);
        $this->assertSame(250, $fixedRetail['retail_cents']);
    }
}
