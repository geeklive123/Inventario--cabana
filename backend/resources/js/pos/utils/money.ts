export const MAX_PRODUCT_MONEY_CENTS = 100_000_000_000;
export const MAX_POS_MONEY_CENTS = 100_000_000_000_000;

/**
 * Conversión exacta entre Bolivianos (Bs.) y centavos enteros sin errores de coma flotante.
 * Cumple con AGENTS.md y CONTRATO_API.md: valores monetarios en centavos enteros JSON.
 */
export function parseBolivianosToCents(
  input: string,
  maxCents: number = MAX_PRODUCT_MONEY_CENTS,
): number | null {
  const normalized = input.trim().replace(',', '.');
  if (!normalized) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    return null;
  }

  const [wholePart, decimalPart = ''] = normalized.split('.');
  const whole = Number.parseInt(wholePart, 10);
  const decimals = Number.parseInt(decimalPart.padEnd(2, '0'), 10);

  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(decimals)) {
    return null;
  }

  const totalCents = whole * 100 + decimals;
  if (!Number.isSafeInteger(totalCents) || totalCents < 0 || totalCents > maxCents) {
    return null;
  }

  return totalCents;
}

export function centsToDecimalInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) {
    return '';
  }
  const safe = Math.max(0, Math.trunc(cents));
  const whole = Math.floor(safe / 100);
  const frac = String(safe % 100).padStart(2, '0');
  return `${whole}.${frac}`;
}

export function formatCentsToBolivianos(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}Bs. ${whole.toLocaleString('es-BO')}.${frac}`;
}

/**
 * Formatea importes que en registros históricos previos al Sprint 04 pueden ser null.
 * Según CONTRATO_API.md: mostrar "No disponible" en lugar de inventar Bs. 0.00.
 */
export function formatNullableCents(
  cents: number | null | undefined,
  nullLabel = 'No disponible',
): string {
  if (cents === null || cents === undefined) {
    return nullLabel;
  }
  return formatCentsToBolivianos(cents);
}

export function getUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}
