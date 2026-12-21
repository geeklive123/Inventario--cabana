import { describe, expect, it } from 'vitest';
import { formatCentsToBolivianos, parseMoneyInput } from '../utils/money';

describe('parseMoneyInput', () => {
  it.each([
    ['50', 5000], ['50,5', 5050], ['50.50', 5050], ['10,50', 1050], ['1.234,50', 123450],
    ['1,234.50', 123450], ['1 234,50', 123450], ['Bs. 20', 2000], ['0,99', 99],
    ['12.500.000', 1250000000], [',5', 50],
  ])('acepta %s', (input, cents) => {
    expect(parseMoneyInput(input, Number.MAX_SAFE_INTEGER)).toEqual({ cents, error: null });
  });

  it.each(['abc', '-20', '50.555', '10,505', '1.2.3', '5e3', '1,23,4', '1.234'])('rechaza %s con motivo', (input) => {
    const r = parseMoneyInput(input);
    expect(r.cents).toBeNull();
    expect(r.error).toBeTruthy();
  });

  it('vacío no es error', () => {
    expect(parseMoneyInput('   ')).toEqual({ cents: null, error: null });
  });

  it('formatea miles sin ambigüedad', () => {
    expect(formatCentsToBolivianos(123450)).toBe('Bs. 1,234.50');
    expect(formatCentsToBolivianos(2400)).toBe('Bs. 24.00');
    expect(formatCentsToBolivianos(-500)).toBe('-Bs. 5.00');
  });
});
