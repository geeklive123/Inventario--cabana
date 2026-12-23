import { describe, expect, it } from 'vitest';
import { FALLBACK_RATES, resolvePrices, withUnitText } from '../utils/unitPricing';
import {
  calculateCostBsCentsPreview,
  calculateSaleBsCentsPreview,
  calculateWholesaleBsCentsPreview,
  DEFAULT_MIN_WHOLESALE_MARGIN_CENTS,
  formatUsdCents,
  parseUsdInput,
  usdCentsToInput,
} from '../utils/usdPricing';

describe('Motor de vista previa USD -> Bs (BigInt exacto)', () => {
  it('cumple exactamente los 6 ejemplos obligatorios de redondeo y precisión', () => {
    // 9.00 * 13.60 = 122.40 -> Bs 123 (12300 centavos)
    expect(calculateSaleBsCentsPreview(900, 136000)).toBe(12300);
    // 9.00 * 12.40 = 111.60 -> Bs 112 (11200 centavos)
    expect(calculateSaleBsCentsPreview(900, 124000)).toBe(11200);
    // 9.00 * 12.20 = 109.80 -> Bs 109.80 (10980 centavos, conserva 2 decimales)
    expect(calculateCostBsCentsPreview(900, 122000)).toBe(10980);
    // 5.00 * 13.60 = 68.00 -> Bs 68 exacto (6800 centavos)
    expect(calculateSaleBsCentsPreview(500, 136000)).toBe(6800);
    // 14.00 * 12.40 = 173.60 -> Bs 174 (17400 centavos)
    expect(calculateSaleBsCentsPreview(1400, 124000)).toBe(17400);
    // 10.00 * 13.60 = 136.00 -> Bs 136 exacto (13600 centavos)
    expect(calculateSaleBsCentsPreview(1000, 136000)).toBe(13600);
  });

  it('distingue precios pendientes (null) de valores cero o negativos', () => {
    expect(calculateSaleBsCentsPreview(null, 136000)).toBeNull();
    expect(calculateCostBsCentsPreview(null, 122000)).toBeNull();

    expect(parseUsdInput('')).toEqual({ cents: null, error: null });
    expect(parseUsdInput('   ')).toEqual({ cents: null, error: null });
    expect(parseUsdInput('0').error).toMatch(/mayor a USD 0\.00/);
    expect(parseUsdInput('0,00').error).toMatch(/mayor a USD 0\.00/);
    expect(parseUsdInput('-5').error).toMatch(/negativo/);
    expect(parseUsdInput('9.00')).toEqual({ cents: 900, error: null });
    expect(parseUsdInput('14,5')).toEqual({ cents: 1450, error: null });

    expect(usdCentsToInput(null)).toBe('');
    expect(usdCentsToInput(900)).toBe('9.00');
    expect(formatUsdCents(null)).toBe('Pendiente');
    expect(formatUsdCents(900)).toBe('USD 9.00');
  });

  it('aplica margen mínimo mayorista configurable (inicial Bs 1.00) sobre Costo de compra Bs', () => {
    // USD 1.00 -> Costo = Bs 12.20 (1220). Mayorista por TC 12.40 = Bs 13 (1300), pero 12.20 + 1.00 = 13.20 -> Bs 14 (1400)
    expect(calculateWholesaleBsCentsPreview(100, 124000, 1220, 100)).toBe(1400);
    // USD 9.00 -> Costo = Bs 109.80 (10980). 109.80 + 1.00 = 110.80 -> Bs 111, pero TC 12.40 da Bs 112 (11200) -> conserva Bs 112
    expect(calculateWholesaleBsCentsPreview(900, 124000, 10980, 100)).toBe(11200);
    // Entero exacto: Costo Bs 30.00 (3000) + Margen Bs 1.00 (100) = Bs 31.00 (3100), sin sumar +1 Bs extra
    expect(calculateWholesaleBsCentsPreview(250, 120000, 3000, 100)).toBe(3100);
  });

  it('cumple los 5 casos de producción con tasas 12.2 / 12.4 / 13.6 y preserva precios fijos en Bs', () => {
    expect(DEFAULT_MIN_WHOLESALE_MARGIN_CENTS).toBe(0);

    const cases: Array<[string, number, number, number]> = [
      ['0.10', 122, 200, 300],
      ['0.50', 610, 700, 800],
      ['0.75', 915, 1000, 1100],
      ['1.00', 1220, 1300, 1400],
      ['4.07', 4965, 5100, 5600],
    ];

    for (const [usd, expectedCost, expectedWholesale, expectedRetail] of cases) {
      const resolved = resolvePrices(
        {
          ...withUnitText(usd),
          costFixed: '',
          wholesaleFixed: '',
          retailFixed: '',
        },
        FALLBACK_RATES,
        DEFAULT_MIN_WHOLESALE_MARGIN_CENTS,
      );
      expect(resolved.unitError).toBeNull();
      expect(resolved.cost.bsCents).toBe(expectedCost);
      expect(resolved.wholesale.bsCents).toBe(expectedWholesale);
      expect(resolved.retail.bsCents).toBe(expectedRetail);
    }

    // Precio fijo manual en Bs no es modificado por el ajuste automático de +Bs 1
    const withFixed = resolvePrices(
      {
        ...withUnitText('0.10'),
        costFixed: '',
        wholesaleFixed: '',
        retailFixed: '2.50',
      },
      FALLBACK_RATES,
      0,
    );
    expect(withFixed.retail.source).toBe('fixed');
    expect(withFixed.retail.bsCents).toBe(250);
    expect(withFixed.wholesale.bsCents).toBe(200);

    // Combinación inválida en pérdida: Mayorista fijo en Bs <= Costo automático USD se bloquea sin modificar el fijo
    const fixedBelowCost = resolvePrices(
      {
        ...withUnitText('1.00'), // Costo Bs 12.20
        costFixed: '',
        wholesaleFixed: '12.20',
        retailFixed: '',
      },
      FALLBACK_RATES,
      0,
    );
    expect(fixedBelowCost.wholesale.source).toBe('fixed');
    expect(fixedBelowCost.wholesale.bsCents).toBe(1220);
    expect(fixedBelowCost.wholesale.error).toMatch(/mayor al costo de compra/i);

    // Combinación inválida en pérdida: Unidad fija en Bs <= Costo fijo/USD se bloquea
    const retailBelowCost = resolvePrices(
      {
        costUsd: '2.00', // Costo Bs 24.40
        wholesaleUsd: '',
        retailUsd: '',
        costFixed: '',
        wholesaleFixed: '26.00',
        retailFixed: '24.00',
      },
      FALLBACK_RATES,
      0,
    );
    expect(retailBelowCost.retail.error).toMatch(/mayor al costo de compra/i);
  });
});
