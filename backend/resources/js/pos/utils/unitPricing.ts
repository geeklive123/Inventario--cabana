import type { AdminProduct } from '../types/api';
import { parseMoneyInput } from './money';
import {
  calculateCostBsCentsPreview,
  calculateSaleBsCentsPreview,
  calculateWholesaleBsCentsPreview,
  parseUsdInput,
  usdCentsToInput,
} from './usdPricing';

/**
 * Precio unitario en USD → compra, mayorista y unidad en Bs, cada uno con su tipo de cambio.
 * Cualquiera de los tres se puede fijar a mano en Bs; un precio fijado se guarda sin base en USD
 * y por eso no se mueve cuando cambian los tipos de cambio.
 */
export type PriceKey = 'cost' | 'wholesale' | 'retail';
export const PRICE_KEYS: PriceKey[] = ['cost', 'wholesale', 'retail'];

export type PriceTexts = Record<`${PriceKey}Usd` | `${PriceKey}Fixed`, string>;
/** Importes en Bs de un producto que aún no usa dólares: se conservan mientras no se escriba otro precio. */
export type KeptBs = Record<PriceKey, number | null>;

export const EMPTY_PRICE_TEXTS: PriceTexts = {
  costUsd: '',
  wholesaleUsd: '',
  retailUsd: '',
  costFixed: '',
  wholesaleFixed: '',
  retailFixed: '',
};
export const NO_KEPT_BS: KeptBs = { cost: null, wholesale: null, retail: null };

export interface RatesScaled {
  purchase: { rate_scaled: number };
  retail: { rate_scaled: number };
  wholesale: { rate_scaled: number };
}

export const FALLBACK_RATES = {
  purchase: { rate_scaled: 122000, rate_decimal: '12.20' },
  retail: { rate_scaled: 136000, rate_decimal: '13.60' },
  wholesale: { rate_scaled: 124000, rate_decimal: '12.40' },
};

export interface ResolvedPrice {
  /** De dónde sale: calculado, fijado a mano, conservado en Bs o sin configurar. */
  source: 'auto' | 'fixed' | 'kept' | 'empty';
  usdCents: number | null;
  bsCents: number | null;
  /** Error del importe escrito a mano. */
  error: string | null;
}

export interface ResolvedPrices extends Record<PriceKey, ResolvedPrice> {
  /** Error del precio en USD. */
  unitError: string | null;
}

/** El precio unitario, si los tres comparten la misma base; vacío si no. */
export function unitTextOf(texts: PriceTexts): string {
  return texts.costUsd === texts.retailUsd && texts.wholesaleUsd === texts.retailUsd ? texts.retailUsd : '';
}

/** Hay bases en USD pero distintas entre sí. */
export function hasMixedBases(texts: PriceTexts): boolean {
  return unitTextOf(texts) === '' && PRICE_KEYS.some((k) => texts[`${k}Usd`] !== '');
}

/** Escribe el precio unitario. Al borrarlo en un producto con bases distintas vuelven las originales. */
export function withUnitText(value: string, original: PriceTexts = EMPTY_PRICE_TEXTS) {
  if (value === '' && hasMixedBases(original)) {
    return { costUsd: original.costUsd, wholesaleUsd: original.wholesaleUsd, retailUsd: original.retailUsd };
  }
  return { costUsd: value, wholesaleUsd: value, retailUsd: value };
}

type ProductPrices = Pick<
  AdminProduct,
  'cost_cents' | 'retail_cents' | 'wholesale_cents' | 'cost_usd_cents' | 'retail_usd_cents' | 'wholesale_usd_cents'
>;

export function productPricing(p: ProductPrices): { texts: PriceTexts; kept: KeptBs } {
  const usd = PRICE_KEYS.map((k) => p[`${k}_usd_cents`] ?? null);
  const linked = usd.some((v) => v !== null);
  if (!linked) {
    return {
      texts: EMPTY_PRICE_TEXTS,
      kept: { cost: p.cost_cents ?? null, wholesale: p.wholesale_cents ?? null, retail: p.retail_cents ?? null },
    };
  }
  const bases = new Set(usd.filter((v) => v !== null));
  const shared = bases.size === 1 ? usdCentsToInput([...bases][0]) : '';
  const texts = { ...EMPTY_PRICE_TEXTS };
  for (const key of PRICE_KEYS) {
    const base = p[`${key}_usd_cents`] ?? null;
    const bs = p[`${key}_cents`] ?? null;
    if (base !== null) texts[`${key}Usd`] = usdCentsToInput(base);
    else if (bs !== null) {
      texts[`${key}Fixed`] = usdCentsToInput(bs);
      // Si vuelve a automático usa la base de los demás.
      texts[`${key}Usd`] = shared;
    }
  }
  return { texts, kept: NO_KEPT_BS };
}

export function resolvePrices(
  texts: PriceTexts,
  rates: RatesScaled,
  minMarginCents: number,
  kept: KeptBs = NO_KEPT_BS,
): ResolvedPrices {
  let unitError: string | null = null;

  function resolve(key: PriceKey, calculate: (usdCents: number | null) => number | null): ResolvedPrice {
    const fixedText = texts[`${key}Fixed`].trim();
    if (fixedText !== '') {
      const parsed = parseMoneyInput(fixedText);
      const error = parsed.error ?? (parsed.cents === 0 ? 'Debe ser mayor a 0.' : null);
      return { source: 'fixed', usdCents: null, bsCents: parsed.cents, error };
    }
    const parsed = parseUsdInput(texts[`${key}Usd`]);
    if (parsed.error) unitError = parsed.error;
    if (parsed.error || parsed.cents !== null) {
      return { source: 'auto', usdCents: parsed.cents, bsCents: parsed.error ? null : calculate(parsed.cents), error: null };
    }
    return { source: kept[key] === null ? 'empty' : 'kept', usdCents: null, bsCents: kept[key], error: null };
  }

  const cost = resolve('cost', (usd) => calculateCostBsCentsPreview(usd, rates.purchase.rate_scaled));
  const retail = resolve('retail', (usd) => calculateSaleBsCentsPreview(usd, rates.retail.rate_scaled));
  const wholesale = resolve('wholesale', (usd) =>
    calculateWholesaleBsCentsPreview(usd, rates.wholesale.rate_scaled, cost.bsCents, minMarginCents),
  );
  if (
    retail.source === 'auto' &&
    wholesale.source === 'auto' &&
    retail.bsCents !== null &&
    retail.bsCents > 0 &&
    wholesale.bsCents !== null &&
    wholesale.bsCents > 0
  ) {
    retail.bsCents = Math.max(
      retail.bsCents,
      Math.ceil((wholesale.bsCents + 100) / 100) * 100,
    );
  }
  const allKeptUnchanged =
    cost.source === 'kept' && wholesale.source === 'kept' && retail.source === 'kept';

  if (!allKeptUnchanged && !cost.error) {
    if (
      !wholesale.error &&
      cost.bsCents !== null &&
      wholesale.bsCents !== null &&
      wholesale.bsCents <= cost.bsCents
    ) {
      wholesale.error = 'El precio mayorista debe ser mayor al costo de compra.';
    }
    if (
      !retail.error &&
      cost.bsCents !== null &&
      retail.bsCents !== null &&
      retail.bsCents <= cost.bsCents
    ) {
      retail.error = 'El precio de unidad debe ser mayor al costo de compra.';
    }
  }

  if (
    !wholesale.error &&
    !retail.error &&
    wholesale.bsCents !== null &&
    retail.bsCents !== null &&
    wholesale.bsCents > retail.bsCents
  ) {
    wholesale.error = 'El precio mayorista no puede ser mayor que el de unidad.';
  }
  return { cost, wholesale, retail, unitError };
}

export function firstPriceError(prices: ResolvedPrices): string | null {
  return prices.unitError ?? prices.cost.error ?? prices.wholesale.error ?? prices.retail.error;
}

export type PricePayload = Record<`${PriceKey}_usd_cents`, number | null> &
  Partial<Record<`${PriceKey}_fixed_cents`, number>>;

/** Lo que se envía al servidor: base en USD, o el importe en Bs si está fijado o se conserva. */
export function toPricePayload(prices: ResolvedPrices): PricePayload {
  const payload: PricePayload = {
    cost_usd_cents: prices.cost.usdCents,
    retail_usd_cents: prices.retail.usdCents,
    wholesale_usd_cents: prices.wholesale.usdCents,
  };
  for (const key of PRICE_KEYS) {
    const { source, bsCents } = prices[key];
    if ((source === 'fixed' || source === 'kept') && bsCents !== null) payload[`${key}_fixed_cents`] = bsCents;
  }
  return payload;
}
