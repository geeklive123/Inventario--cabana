export const MAX_PRODUCT_MONEY_CENTS = 100_000_000_000;
export const MAX_POS_MONEY_CENTS = 100_000_000_000_000;

export interface MoneyParseResult {
  cents: number | null;
  /** Motivo en español claro cuando el texto no es un monto válido; null si está vacío o es válido. */
  error: string | null;
}

/**
 * Lee un monto en Bolivianos escrito por una persona y lo convierte a centavos enteros.
 * Acepta coma o punto decimal ("10,50", "10.50"), separador de miles ("1.234,50",
 * "1,234.50", "1 234,50") y el prefijo "Bs." opcional. Rechaza signos, letras y más de
 * dos decimales explicando el motivo, sin errores de coma flotante.
 */
export function parseMoneyInput(
  input: string,
  maxCents: number = MAX_PRODUCT_MONEY_CENTS,
): MoneyParseResult {
  let text = input.trim().replace(/^bs\.?\s*/i, '').replace(/[\s\u00a0]/g, '');
  if (!text) return { cents: null, error: null };
  if (/^-/.test(text)) return { cents: null, error: 'El monto no puede ser negativo.' };
  if (!/^[\d.,]+$/.test(text)) return { cents: null, error: 'Usa solo números, por ejemplo 50 o 50,50.' };

  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');
  let decimalSep: string | null = null;
  if (lastDot >= 0 && lastComma >= 0) {
    decimalSep = lastDot > lastComma ? '.' : ',';
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? '.' : ',';
    const parts = text.split(sep);
    const tail = parts[parts.length - 1];
    // "1.234" o "12,500,000": grupos de 3 → miles. "10,5" o "10.50": decimales.
    const groups = parts.slice(1);
    const allGroupsOfThree = groups.length > 0 && groups.every((p) => p.length === 3) && parts[0].length <= 3 && parts[0] !== '0';
    // "1.234" es ambiguo (¿mil doscientos o 1,234 con decimales de más?): en dinero no adivinamos.
    if (allGroupsOfThree && groups.length === 1) {
      return { cents: null, error: 'Escribe el monto sin separador de miles, por ejemplo 1234 o 1234,50.' };
    }
    const looksLikeThousands = allGroupsOfThree;
    decimalSep = looksLikeThousands ? null : sep;
    if (!looksLikeThousands && parts.length > 2) {
      return { cents: null, error: 'Revisa el monto: tiene más de un separador decimal.' };
    }
    if (!looksLikeThousands && tail.length > 2) {
      return { cents: null, error: 'Usa como máximo 2 decimales.' };
    }
  }

  let whole = text;
  let frac = '';
  if (decimalSep) {
    const idx = text.lastIndexOf(decimalSep);
    whole = text.slice(0, idx);
    frac = text.slice(idx + 1);
    if (frac.length > 2) return { cents: null, error: 'Usa como máximo 2 decimales.' };
  }
  const thousandsSep = decimalSep === '.' ? ',' : decimalSep === ',' ? '.' : null;
  if (thousandsSep) {
    if (whole.includes(decimalSep as string)) {
      return { cents: null, error: 'Revisa el monto: tiene más de un separador decimal.' };
    }
    if (whole.includes(thousandsSep) && !/^\d{1,3}(?:[.,]\d{3})+$/.test(whole)) {
      return { cents: null, error: 'Revisa los separadores de miles.' };
    }
  }
  whole = whole.replace(/[.,]/g, '');
  if (whole === '') whole = '0';
  if (!/^\d+$/.test(whole) || !/^\d{0,2}$/.test(frac)) {
    return { cents: null, error: 'Usa solo números, por ejemplo 50 o 50,50.' };
  }
  if (whole.length > 15) return { cents: null, error: 'El monto es demasiado grande.' };

  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(cents)) return { cents: null, error: 'El monto es demasiado grande.' };
  if (cents > maxCents) {
    return { cents: null, error: `El monto máximo es ${formatCentsToBolivianos(maxCents)}.` };
  }
  return { cents, error: null };
}

/**
 * Conversión exacta entre Bolivianos (Bs.) y centavos enteros sin errores de coma flotante.
 * Devuelve null si el texto está vacío o no es válido; usa parseMoneyInput para conocer el motivo.
 */
export function parseBolivianosToCents(
  input: string,
  maxCents: number = MAX_PRODUCT_MONEY_CENTS,
): number | null {
  return parseMoneyInput(input, maxCents).cents;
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

/** Cantidades con el mismo separador de miles que los importes: 25,619. */
export function formatUnits(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatCentsToBolivianos(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  // Miles con coma y decimales con punto ("Bs. 1,234.50"): un solo formato en todo el sistema.
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}Bs. ${grouped}.${frac}`;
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
