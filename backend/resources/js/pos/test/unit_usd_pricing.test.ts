import { describe, expect, it } from 'vitest';
import {
  calculateCostBsCentsPreview,
  calculateSaleBsCentsPreview,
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
});
