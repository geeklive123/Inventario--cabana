import type { ProductPriceStatus } from '../types/api';

export const FX_SCALE = 10000;
export const DEFAULT_MIN_WHOLESALE_MARGIN_CENTS = 0; // 0 = regla base estrictamente superior al costo; >0 = margen adicional explícito
const MICRO_BS_PER_BOLIVIANO = 1000000n;
const MICRO_BS_PER_CENTAVO = 10000n;
const MAX_USD_CENTS = 1000000000; // USD 10,000,000.00

/**
 * Vista previa exacta en React usando BigInt (sin errores de coma flotante).
 * El backend Laravel (UsdPricingService) sigue siendo la fuente definitiva.
 */
export function calculateCostBsCentsPreview(
  costUsdCents: number | null | undefined,
  purchaseRateScaled: number,
): number | null {
  if (costUsdCents === null || costUsdCents === undefined) return null;
  if (!Number.isInteger(costUsdCents) || costUsdCents < 0 || purchaseRateScaled < 1) return null;
  if (costUsdCents === 0) return 0;
  const microBs = BigInt(costUsdCents) * BigInt(purchaseRateScaled);
  return Number((microBs + 5000n) / MICRO_BS_PER_CENTAVO);
}

/**
 * Redondeo comercial siempre hacia arriba al boliviano entero (múltiplo de 100 centavos).
 * Si el resultado ya es entero exacto, lo conserva sin sumar +1 Bs.
 */
export function calculateSaleBsCentsPreview(
  usdCents: number | null | undefined,
  rateScaled: number,
): number | null {
  if (usdCents === null || usdCents === undefined) return null;
  if (!Number.isInteger(usdCents) || usdCents < 0 || rateScaled < 1) return null;
  if (usdCents === 0) return 0;
  const microBs = BigInt(usdCents) * BigInt(rateScaled);
  const wholeBs = (microBs + (MICRO_BS_PER_BOLIVIANO - 1n)) / MICRO_BS_PER_BOLIVIANO;
  return Math.max(100, Number(wholeBs * 100n));
}

/**
 * Precio mayorista Bs redondeado hacia arriba al boliviano entero, garantizando siempre ser
 * estrictamente superior al costo de compra en Bs y respetando cualquier margen mínimo adicional (> 0)
 * configurado explícitamente en administración.
 */
export function calculateWholesaleBsCentsPreview(
  wholesaleUsdCents: number | null | undefined,
  wholesaleRateScaled: number,
  costBsCents: number | null | undefined = null,
  minWholesaleMarginCents: number = DEFAULT_MIN_WHOLESALE_MARGIN_CENTS,
): number | null {
  const fx = calculateSaleBsCentsPreview(wholesaleUsdCents, wholesaleRateScaled);
  if (fx === null || wholesaleUsdCents === 0 || costBsCents == null) {
    return fx;
  }
  const strictCostFloor = (Math.floor(costBsCents / 100) + 1) * 100;
  const marginFloor =
    minWholesaleMarginCents > 0
      ? Number(((BigInt(Math.trunc(costBsCents)) + BigInt(Math.trunc(minWholesaleMarginCents)) + 99n) / 100n) * 100n)
      : 0;
  return Math.max(fx, strictCostFloor, marginFloor);
}

/**
 * En el cálculo automático (no fijado a mano), el Precio público siempre queda redondeado al
 * boliviano entero y al menos Bs 1 (100 centavos) por encima del Precio mayorista.
 */
export function applyAutomaticRetailFloorPreview(
  retailBsCents: number | null,
  wholesaleBsCents: number | null,
): number | null {
  if (
    retailBsCents === null ||
    retailBsCents <= 0 ||
    wholesaleBsCents === null ||
    wholesaleBsCents <= 0
  ) {
    return retailBsCents;
  }
  return Math.max(retailBsCents, Math.ceil((wholesaleBsCents + 100) / 100) * 100);
}

/**
 * Analiza una celda o campo editable en USD distinguiendo vacío (null = pendiente) de cero ("0" = 0).
 */
export function parseUsdInput(
  raw: string,
  options: { mustBePositive?: boolean } = { mustBePositive: true },
): { cents: number | null; error: string | null } {
  const clean = raw.trim().replace(/^usd\s*/i, '').replace(/^\$\s*/, '').trim();
  if (clean === '') {
    return { cents: null, error: null };
  }
  if (clean.startsWith('-')) {
    return { cents: null, error: 'El precio USD no puede ser negativo.' };
  }
  if (!/^\d{1,8}(?:[.,]\d{1,2})?$/.test(clean)) {
    return {
      cents: null,
      error: 'Usa un monto válido en USD con hasta 2 decimales (por ejemplo 9.00).',
    };
  }
  const normalized = clean.replace(',', '.');
  const [wholePart, fracPart = ''] = normalized.split('.');
  const whole = Number.parseInt(wholePart, 10);
  const frac = Number.parseInt(fracPart.padEnd(2, '0'), 10);
  const cents = whole * 100 + frac;

  if (cents > MAX_USD_CENTS) {
    return { cents: null, error: 'El monto supera el máximo permitido.' };
  }
  if ((options.mustBePositive ?? true) && cents === 0) {
    return {
      cents: 0,
      error: 'Debe ser mayor a USD 0.00 (o déjalo vacío si el precio está pendiente).',
    };
  }
  return { cents, error: null };
}

export function usdCentsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  const whole = Math.trunc(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${whole}.${frac}`;
}

export function formatUsdCents(
  cents: number | null | undefined,
  emptyLabel = 'Pendiente',
): string {
  if (cents === null || cents === undefined) return emptyLabel;
  return `USD ${usdCentsToInput(cents)}`;
}

export function priceStatusLabel(status: ProductPriceStatus | undefined): string {
  switch (status) {
    case 'unpriced':
      return 'Sin precios';
    case 'incomplete':
      return 'Precios incompletos';
    case 'configured':
      return 'Precios configurados';
    default:
      return 'Precios configurados';
  }
}

export function priceStatusBadgeClass(status: ProductPriceStatus | undefined): string {
  switch (status) {
    case 'unpriced':
      return 'mj-badge mj-badge-danger';
    case 'incomplete':
      return 'mj-badge mj-badge-warning';
    case 'configured':
    default:
      return 'mj-badge mj-badge-success';
  }
}
