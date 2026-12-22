import { describe, expect, it } from 'vitest';
import { bsCentsToUsdCents, formatBsAsUsd } from '../utils/reportCurrency';

describe('Reportes en dólares', () => {
  it('convierte bolivianos a dólares con el tipo de cambio, sin perder el signo', () => {
    expect(bsCentsToUsdCents(13600, '13.6')).toBe(1000);
    expect(bsCentsToUsdCents(10000, '13.6000')).toBe(735);
    expect(bsCentsToUsdCents(-13600, '13.6')).toBe(-1000);
    expect(formatBsAsUsd(-13600, '13.6')).toMatch(/^-USD 10/);
  });
});
