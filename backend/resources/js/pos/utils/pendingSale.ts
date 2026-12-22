import type { UncertainPosSaleState } from '../screens/PosScreen';
import { computeOperationFingerprint, isValidIdempotencyKey } from './idempotency';

const keyFor = (userId: number) => `mundo-juguete.pending-sale.v1.${userId}`;

export function readPendingSale(userId: number): UncertainPosSaleState | null {
  const raw = localStorage.getItem(keyFor(userId));
  if (raw === null) return null;
  try {
    const saved = JSON.parse(raw) as { version: number; userId: number; sale: UncertainPosSaleState };
    const sale = saved.sale;
    if (saved.version !== 1 || saved.userId !== userId || !sale || !Number.isSafeInteger(sale.branchId)
      || sale.branchId < 1 || !sale.slot || !isValidIdempotencyKey(sale.slot.key)
      || !sale.slot.payload || !['cash', 'card'].includes(sale.slot.payload.payment_method)
      || !Number.isSafeInteger(sale.slot.payload.session_id) || sale.slot.payload.session_id < 1
      || !Number.isSafeInteger(sale.slot.payload.received_cents) || sale.slot.payload.received_cents < 0
      || !Array.isArray(sale.slot.payload.items) || sale.slot.payload.items.length === 0
      || sale.slot.payload.items.some((item) => typeof item.sku !== 'string' || item.sku.length === 0
        || !['unit','dozen','box'].includes(item.presentation) || !Number.isSafeInteger(item.quantity) || item.quantity < 1
        || (item.apply_discount !== undefined && typeof item.apply_discount !== 'boolean'))
      || sale.slot.fingerprint !== computeOperationFingerprint('pos-sale', sale.slot.payload)
      || !Array.isArray(sale.cartSnapshot) || sale.cartSnapshot.length === 0
      || sale.cartSnapshot.some((row) => !row || typeof row.rowId !== 'string' || typeof row.sku !== 'string'
        || typeof row.name !== 'string' || !Number.isSafeInteger(row.productId) || !Number.isSafeInteger(row.quantity)
        || !['unit','dozen','box'].includes(row.presentation)
        || (row.applyDiscount !== undefined && typeof row.applyDiscount !== 'boolean'))
      || (sale.quoteSnapshot !== null && (!sale.quoteSnapshot || !Array.isArray(sale.quoteSnapshot.lines)
        || !Number.isSafeInteger(sale.quoteSnapshot.total_cents)))
      || typeof sale.receivedBs !== 'string' || typeof sale.errorMessage !== 'string') throw new Error('invalid');
    return sale;
  } catch {
    throw new Error('Existe un cobro guardado ilegible. No generes otro cobro; solicita revisión y conserva los datos del navegador.');
  }
}

export function savePendingSale(userId: number, sale: UncertainPosSaleState): void {
  const existing = readPendingSale(userId);
  if (existing && existing.slot.key !== sale.slot.key) throw new Error('Hay otro cobro pendiente en este navegador.');
  const raw = JSON.stringify({ version: 1, userId, sale });
  localStorage.setItem(keyFor(userId), raw);
  if (localStorage.getItem(keyFor(userId)) !== raw) throw new Error('No se pudo conservar el cobro.');
}

export function clearPendingSale(userId: number, key: string): void {
  const current = readPendingSale(userId);
  if (current && current.slot.key !== key) throw new Error('Cambió el cobro pendiente en otra pestaña.');
  localStorage.removeItem(keyFor(userId));
  if (localStorage.getItem(keyFor(userId)) !== null) throw new Error('No se pudo liberar el cobro guardado.');
}
