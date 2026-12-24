import type { SaleDetailResponse } from '../types/api';
import { formatServerDateTime } from './datetime';
import { formatCentsToBolivianos } from './money';

const ROOT_ID = 'cabana-print';

function add(parent: HTMLElement, tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.appendChild(node);
  return node;
}

function row(parent: HTMLElement, left: string, right: string, className = 'cb-print-row') {
  const line = add(parent, 'div', className);
  add(line, 'span', '', left);
  add(line, 'span', '', right);
}

/**
 * Nota de venta en el ancho de una impresora térmica de 80 mm. Usa la impresión del navegador:
 * sirve cualquier impresora instalada en el equipo. Los textos van como texto plano, nunca como HTML.
 */
export function printSale(sale: SaleDetailResponse): void {
  document.getElementById(ROOT_ID)?.remove();
  const root = document.createElement('div');
  root.id = ROOT_ID;

  add(root, 'div', 'cb-print-brand', 'Importadora Cabana');
  if (sale.branch_name) add(root, 'div', 'cb-print-center', sale.branch_name);
  add(root, 'div', 'cb-print-title', `Nota de venta #${sale.id}`);
  row(root, 'Fecha', formatServerDateTime(sale.created_at));
  if (sale.register_name) row(root, 'Caja', sale.register_name);
  if (sale.cashier_name) row(root, 'Atendió', sale.cashier_name);
  add(root, 'hr', '');
  for (const line of sale.lines) {
    const item = add(root, 'div', 'cb-print-item');
    add(item, 'div', 'cb-print-name', line.name);
    row(item, `${line.units} u. × ${formatCentsToBolivianos(line.unit_price_cents)}`, formatCentsToBolivianos(line.subtotal_cents));
  }
  add(root, 'hr', '');
  const discountCents = sale.discount_cents ?? 0;
  if (discountCents > 0) {
    const subtotalBefore = sale.subtotal_before_discount_cents ?? sale.total_cents + discountCents;
    row(root, 'Subtotal', formatCentsToBolivianos(subtotalBefore));
    row(root, 'Descuento 10%', `-${formatCentsToBolivianos(discountCents)}`);
  }
  row(root, 'TOTAL', formatCentsToBolivianos(sale.total_cents), 'cb-print-row cb-print-total');
  if ((sale.returned_cents ?? 0) > 0) {
    row(root, sale.return_status === 'voided' ? 'VENTA ANULADA' : 'Devuelto', `-${formatCentsToBolivianos(sale.returned_cents ?? 0)}`);
  }
  const creditCents = sale.credit_cents ?? 0;
  if (creditCents > 0) {
    row(root, `Cambio de venta #${sale.exchanged_from_sale_id ?? ''}`, `-${formatCentsToBolivianos(creditCents)}`);
    row(root, 'Diferencia pagada', formatCentsToBolivianos(sale.total_cents - creditCents));
  }
  if (creditCents > 0 && creditCents >= sale.total_cents) {
    row(root, 'Pago', 'Con productos devueltos');
  } else if (sale.payment_method === 'qr') {
    row(root, 'Pago', 'QR');
  } else if (sale.payment_method === 'card') {
    const cardPaid = sale.card_amount_cents ?? sale.received_cents ?? sale.total_cents;
    row(root, 'Pago', 'Tarjeta');
    row(root, 'Cobrado tarjeta', formatCentsToBolivianos(cardPaid));
  } else if (sale.payment_method === 'mixed') {
    const cashPart = sale.cash_amount_cents ?? sale.received_cents;
    if (cashPart !== null) row(root, 'Efectivo', formatCentsToBolivianos(cashPart));
    if (sale.qr_amount_cents !== null && sale.qr_amount_cents !== undefined) {
      row(root, 'QR', formatCentsToBolivianos(sale.qr_amount_cents));
    }
  } else {
    if (sale.received_cents !== null) row(root, 'Efectivo', formatCentsToBolivianos(sale.received_cents));
    if (sale.change_cents !== null) row(root, 'Cambio', formatCentsToBolivianos(sale.change_cents));
  }
  add(root, 'div', 'cb-print-foot', '¡Gracias por su compra!');
  add(root, 'div', 'cb-print-foot is-small', 'Documento interno, sin valor fiscal.');

  document.body.appendChild(root);
  document.documentElement.classList.add('is-printing-sale');
  const clean = () => {
    window.removeEventListener('afterprint', clean);
    document.documentElement.classList.remove('is-printing-sale');
    root.remove();
  };
  window.addEventListener('afterprint', clean);
  window.print();
}
