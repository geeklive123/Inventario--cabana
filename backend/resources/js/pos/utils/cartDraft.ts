import type { PosCartRow } from '../screens/PosScreen';

/**
 * Borrador del carrito de Vender: sobrevive a cambiar de pantalla y a recargar la pestaña.
 * Se guarda por cajera y sucursal en sessionStorage (no se comparte entre pestañas ni
 * queda en el equipo al cerrar el navegador). El cobro incierto tiene su propio
 * almacenamiento (pendingSale) y siempre tiene prioridad sobre este borrador.
 */
export interface CartDraft {
  version: 1;
  userId: number;
  branchId: number;
  /** Sesión de caja abierta cuando se armó el carrito; null si aún no había caja. */
  sessionId: number | null;
  rows: PosCartRow[];
  receivedBs: string;
  savedAt: number;
}

const PRESENTATIONS = ['unit', 'dozen', 'box'];
/** Un borrador más antiguo que esto ya no corresponde al cliente en mostrador. */
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

const keyFor = (userId: number) => `cabana.cart-draft.v1.${userId}`;

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function isValidRow(row: unknown): row is PosCartRow {
  if (!row || typeof row !== 'object') return false;
  const r = row as Record<string, unknown>;
  return (
    typeof r.rowId === 'string' &&
    typeof r.sku === 'string' &&
    r.sku.length > 0 &&
    typeof r.name === 'string' &&
    Number.isSafeInteger(r.productId) &&
    PRESENTATIONS.includes(r.presentation as string) &&
    Number.isSafeInteger(r.quantity) &&
    (r.quantity as number) >= 1 &&
    (r.quantity as number) <= 100000 &&
    Number.isSafeInteger(r.retailCents) &&
    Number.isSafeInteger(r.wholesaleCents) &&
    typeof r.sellUnit === 'boolean' &&
    typeof r.sellDozen === 'boolean' &&
    typeof r.sellBox === 'boolean' &&
    (r.applyDiscount === undefined || typeof r.applyDiscount === 'boolean')
  );
}

export function readCartDraft(userId: number, branchId: number): CartDraft | null {
  const store = storage();
  if (!store) return null;
  const raw = store.getItem(keyFor(userId));
  if (raw === null) return null;
  try {
    const draft = JSON.parse(raw) as CartDraft;
    if (
      draft.version !== 1 ||
      draft.userId !== userId ||
      draft.branchId !== branchId ||
      !Array.isArray(draft.rows) ||
      draft.rows.length === 0 ||
      draft.rows.length > 100 ||
      !draft.rows.every(isValidRow) ||
      typeof draft.receivedBs !== 'string' ||
      (draft.sessionId !== null && !Number.isSafeInteger(draft.sessionId)) ||
      typeof draft.savedAt !== 'number' ||
      Date.now() - draft.savedAt > MAX_AGE_MS
    ) {
      if (draft && draft.userId === userId && draft.branchId !== branchId) return null;
      store.removeItem(keyFor(userId));
      return null;
    }
    return draft;
  } catch {
    store.removeItem(keyFor(userId));
    return null;
  }
}

export function saveCartDraft(
  userId: number,
  branchId: number,
  sessionId: number | null,
  rows: PosCartRow[],
  receivedBs: string,
): void {
  const store = storage();
  if (!store) return;
  if (rows.length === 0) {
    store.removeItem(keyFor(userId));
    return;
  }
  const draft: CartDraft = {
    version: 1,
    userId,
    branchId,
    sessionId,
    rows,
    receivedBs: receivedBs.slice(0, 32),
    savedAt: Date.now(),
  };
  try {
    store.setItem(keyFor(userId), JSON.stringify(draft));
  } catch {
    // Almacenamiento lleno o bloqueado: el carrito sigue en memoria mientras la pantalla esté abierta.
  }
}

export function clearCartDraft(userId: number): void {
  const store = storage();
  if (!store) return;
  store.removeItem(keyFor(userId));
}
