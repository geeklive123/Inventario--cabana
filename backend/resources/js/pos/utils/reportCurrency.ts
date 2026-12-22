import { usdCentsToInput } from './usdPricing';

/** Centavos de boliviano a centavos de dólar, con el tipo de cambio en Bs por dólar. */
export function bsCentsToUsdCents(cents: number, rate: string): number {
  const bsPerUsd = Number(rate);
  if (!(bsPerUsd > 0)) return 0;
  return Math.sign(cents) * Math.round(Math.abs(cents) / bsPerUsd);
}

export function formatBsAsUsd(cents: number, rate: string): string {
  const usd = bsCentsToUsdCents(cents, rate);
  return `${usd < 0 ? '-' : ''}USD ${usdCentsToInput(Math.abs(usd))}`;
}
