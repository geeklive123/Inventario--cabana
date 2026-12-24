import { findBranchProductByExactSku, listAdminProducts, listBranchCatalogProducts } from '../api/client';
import { ApiError } from '../api/errors';
import type { BranchCatalogProduct } from '../types/api';
import { barcodeCandidates } from './barcodeReader';

export const notFoundMessage = (code: string) => `No hay ningún producto con el código ${code}.`;

/** Coincidencia exacta por SKU u otro código de barras o, si hay una sola, por código de fábrica. */
function exactMatch<T extends { sku: string; barcodes?: string[]; factory_code?: string | null }>(products: T[], codes: string[]): T | null {
  const byCode = products.find((p) => codes.includes(p.sku)) ?? products.find((p) => p.barcodes?.some((b) => codes.includes(b)));
  if (byCode) return byCode;
  const byFactory = products.filter((p) => p.factory_code && codes.includes(p.factory_code));
  return byFactory.length === 1 ? byFactory[0] : null;
}

const shortest = (codes: string[]) => codes.reduce((a, b) => (b.length < a.length ? b : a));

/** Producto activo de la sucursal, para la caja. */
export async function findScannedBranchProduct(branchId: number, raw: string): Promise<BranchCatalogProduct | null> {
  const codes = barcodeCandidates(raw);
  for (const code of codes) {
    try {
      return await findBranchProductByExactSku(branchId, code);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 404) throw err;
    }
  }
  if (codes.length === 0) return null;
  const page = await listBranchCatalogProducts({ branchId, q: shortest(codes), perPage: 100 });
  return exactMatch(page.data, codes);
}

/** Cualquier producto del catálogo, para administración y almacén. */
export async function findScannedAdminProductId(branchId: number | null, raw: string): Promise<number | null> {
  const codes = barcodeCandidates(raw);
  if (codes.length === 0) return null;
  const page = await listAdminProducts({ q: shortest(codes), perPage: 100, branchId });
  return exactMatch(page.data, codes)?.id ?? null;
}
