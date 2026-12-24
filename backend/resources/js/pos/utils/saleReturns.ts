import type { RefundMethod, SaleDetailResponse, SaleReturnStatus } from '../types/api';

/** Etiqueta de una venta que ya no está entera; null si nadie devolvió nada. */
export function returnBadge(status: SaleReturnStatus | undefined): { label: string; badge: string } | null {
  switch (status) {
    case 'voided':
      return { label: 'Anulada', badge: 'mj-badge-danger' };
    case 'returned':
      return { label: 'Devuelta', badge: 'mj-badge-danger' };
    case 'partial':
      return { label: 'Devolución parcial', badge: 'mj-badge-warning' };
    default:
      return null;
  }
}

/** Importe de devolver `units` unidades cuando ya volvieron `from`. Misma cuenta que SaleReturnService::amount. */
export function returnAmount(subtotalCents: number, lineUnits: number, from: number, units: number): number {
  const upTo = (n: number) =>
    Math.floor(subtotalCents / lineUnits) * n + Math.floor(((subtotalCents % lineUnits) * n) / lineUnits);
  return upTo(from + units) - upTo(from);
}

/** Queda algo por anular o devolver, y el servidor envió lo necesario para hacerlo. */
export function canReturn(sale: SaleDetailResponse): boolean {
  return (
    typeof sale.branch_id === 'number' &&
    sale.return_status !== 'voided' &&
    sale.return_status !== 'returned' &&
    sale.lines.every((line) => typeof line.id === 'number')
  );
}

export function refundLabel(method: RefundMethod | 'none'): string {
  if (method === 'none') return 'Sin dinero que devolver';
  return method === 'cash' ? 'Efectivo de caja' : 'Por fuera de la caja';
}

export function paymentLabel(method: string): string {
  if (method === 'cash') return 'Efectivo';
  if (method === 'card') return 'Tarjeta';
  if (method === 'qr') return 'QR';
  if (method === 'mixed') return 'Mixto (Efectivo + QR)';
  return method;
}
