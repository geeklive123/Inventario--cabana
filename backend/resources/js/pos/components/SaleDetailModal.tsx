import { useState } from 'react';
import { getSaleDetail } from '../api/client';
import { useDialog } from '../hooks/useDialog';
import type { ProductPresentation, SaleDetailLine, SaleDetailResponse } from '../types/api';
import { formatServerDateTime } from '../utils/datetime';
import { formatCentsToBolivianos, formatNullableCents } from '../utils/money';
import { printSale } from '../utils/printSale';
import { useHasSection } from '../utils/roleSections';
import { canReturn, paymentLabel, refundLabel, returnBadge } from '../utils/saleReturns';
import { XIcon } from './CashierIcons';
import { FeedbackBanner } from './FeedbackBanner';
import { PrintIcon } from './Icons';
import { SaleReturnModal } from './SaleReturnModal';

interface SaleDetailModalProps {
  sale: SaleDetailResponse | null;
  onClose: () => void;
  /** Recibe la venta actualizada tras anular o devolver. Sin esto, el detalle es solo de consulta. */
  onChanged?: (sale: SaleDetailResponse) => void;
}

/** Campos de presentación que el servidor devuelve en ventas nuevas; en ventas antiguas vienen null. */
type LineWithPresentation = SaleDetailLine & {
  presentation?: ProductPresentation | null;
  presentation_quantity?: number | null;
};

/** "2 cajas de 24", "1 docena", "5 unidades"; null si la venta es antigua y no guardó la presentación. */
export function describePresentation(line: LineWithPresentation): string | null {
  const pres = line.presentation;
  const qty = line.presentation_quantity;
  if (!pres || !qty || !Number.isSafeInteger(qty) || qty < 1) return null;
  if (pres === 'unit') return qty === 1 ? '1 unidad' : `${qty} unidades`;
  if (pres === 'dozen') return qty === 1 ? '1 docena' : `${qty} docenas`;
  const perBox = Math.round(line.units / qty);
  const boxes = qty === 1 ? '1 caja' : `${qty} cajas`;
  return perBox > 0 && perBox * qty === line.units ? `${boxes} de ${perBox}` : boxes;
}

export function SaleDetailModal({ sale, onClose, onChanged }: SaleDetailModalProps) {
  if (!sale) return null;
  return <SaleWithReturns key={sale.id} sale={sale} onClose={onClose} onChanged={onChanged} />;
}

/** Muestra el detalle o la ventana de devolución, nunca las dos: cada una maneja su foco y su Esc. */
function SaleWithReturns({ sale, onClose, onChanged }: SaleDetailModalProps & { sale: SaleDetailResponse }) {
  const hasSection = useHasSection();
  const [returning, setReturning] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function handleDone(message: string) {
    setDone(message);
    setReturning(false);
    try {
      onChanged?.(await getSaleDetail(sale.id));
    } catch {
      // Quedó registrado, pero no pudimos releer la venta: no dejar a la vista datos viejos que inviten a repetir.
      setDone(`${message} No se pudo actualizar el detalle: ciérralo y vuelve a abrirlo.`);
    }
  }

  if (returning) return <SaleReturnModal sale={sale} onCancel={() => setReturning(false)} onDone={(m) => void handleDone(m)} />;
  return (
    <SaleDetailDialog
      sale={sale}
      onClose={onClose}
      done={done}
      onReturn={onChanged && done === null && hasSection('returns') && canReturn(sale) ? () => setReturning(true) : undefined}
    />
  );
}

interface SaleDetailDialogProps {
  sale: SaleDetailResponse;
  onClose: () => void;
  done: string | null;
  onReturn?: () => void;
}

function SaleDetailDialog({ sale, onClose, done, onReturn }: SaleDetailDialogProps) {
  const badge = returnBadge(sale.return_status);
  const boxRef = useDialog<HTMLDivElement>({ onClose });
  const saleDiscountCents = sale.discount_cents ?? 0;
  const subtotalBeforeDiscountCents =
    sale.subtotal_before_discount_cents ?? sale.total_cents + saleDiscountCents;

  return (
    <div
      className="mj-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-sale-detail-title"
      onClick={onClose}
    >
      <div className="mj-modal mj-modal-lg" ref={boxRef} onClick={(e) => e.stopPropagation()}>
        <div className="mj-modal-header">
          <div>
            <h2 id="modal-sale-detail-title" className="mj-modal-title">
              Venta #{sale.id}
            </h2>
            <div className="cb-sale-meta">
              <span>{formatServerDateTime(sale.created_at)}</span>
              <span className="mj-badge mj-badge-success">{paymentLabel(sale.payment_method)}</span>
              {badge && <span className={`mj-badge ${badge.badge}`}>{badge.label}</span>}
              <span>Sesión #{sale.register_session_id}</span>
            </div>
          </div>

          <button
            type="button"
            className="mj-banner-close cb-modal-close"
            onClick={onClose}
            aria-label="Cerrar detalle de venta"
          >
            <XIcon size={18} />
          </button>
        </div>

        <FeedbackBanner kind="success" message={done} />

        <div className="mj-detail-grid cb-kpi-grid">
          <div className="mj-detail-box cb-detail-box-strong">
            <div className="mj-detail-box-label">{(sale.credit_cents ?? 0) > 0 ? 'Total de la venta' : 'Total cobrado'}</div>
            <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
              {formatCentsToBolivianos(sale.total_cents)}
            </div>
            {(sale.returned_cents ?? 0) > 0 && (
              <div className="cb-muted-sm">Devuelto: {formatCentsToBolivianos(sale.returned_cents ?? 0)}</div>
            )}
          </div>

          {(sale.credit_cents ?? 0) > 0 && (
            <div className="mj-detail-box">
              <div className="mj-detail-box-label">Pagado con productos devueltos</div>
              <div className="mj-detail-box-value" style={{ fontSize: 18 }}>
                {formatCentsToBolivianos(sale.credit_cents ?? 0)}
              </div>
              <div className="cb-muted-sm">
                Cambio de la venta #{sale.exchanged_from_sale_id} · Diferencia pagada:{' '}
                {formatCentsToBolivianos(sale.total_cents - (sale.credit_cents ?? 0))}
              </div>
            </div>
          )}

          {saleDiscountCents > 0 && (
            <div className="mj-detail-box">
              <div className="mj-detail-box-label">Descuento 10% aplicado</div>
              <div className="mj-detail-box-value cb-tone-ok" style={{ fontSize: 18 }}>
                −{formatCentsToBolivianos(saleDiscountCents)}
              </div>
              <div className="cb-muted-sm">
                Antes: {formatCentsToBolivianos(subtotalBeforeDiscountCents)}
                {sale.discount_user_name ? ` · Resp.: ${sale.discount_user_name}` : ''}
              </div>
            </div>
          )}

          {sale.payment_method === 'mixed' ? (
            <>
              <div className="mj-detail-box">
                <div className="mj-detail-box-label">Porción en efectivo</div>
                <div className="mj-detail-box-value" style={{ fontSize: 18 }}>
                  {formatNullableCents(sale.cash_amount_cents ?? sale.received_cents, 'No disponible')}
                </div>
              </div>
              <div className="mj-detail-box">
                <div className="mj-detail-box-label">Porción por QR</div>
                <div className="mj-detail-box-value" style={{ fontSize: 18 }}>
                  {formatNullableCents(sale.qr_amount_cents ?? null, 'No disponible')}
                </div>
              </div>
            </>
          ) : sale.payment_method === 'card' ? (
            <>
              <div className="mj-detail-box">
                <div className="mj-detail-box-label">Cobrado con tarjeta</div>
                <div className="mj-detail-box-value" style={{ fontSize: 18 }}>
                  {formatNullableCents(
                    sale.card_amount_cents ?? sale.received_cents ?? sale.total_cents,
                    'No disponible',
                  )}
                </div>
              </div>
              <div className="mj-detail-box">
                <div className="mj-detail-box-label">Modalidad</div>
                <div className="mj-detail-box-value" style={{ fontSize: 14.5 }}>
                  Terminal físico externo · Sin cambio en efectivo
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="mj-detail-box">
                <div className="mj-detail-box-label">Efectivo recibido</div>
                <div className="mj-detail-box-value" style={{ fontSize: 18 }}>
                  {formatNullableCents(sale.received_cents, 'No disponible')}
                </div>
              </div>

              <div className="mj-detail-box">
                <div className="mj-detail-box-label">Cambio entregado</div>
                <div className="mj-detail-box-value" style={{ fontSize: 18 }}>
                  {formatNullableCents(sale.change_cents, 'No disponible')}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="mj-table-wrap" style={{ marginTop: 12 }}>
          <table className="mj-table mj-stack-table">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Producto</th>
                <th>Cantidad</th>
                <th>Precio unitario</th>
                <th style={{ textAlign: 'right' }}>Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {sale.lines.map((line, idx) => {
                const presentation = describePresentation(line as LineWithPresentation);
                const discPct = line.discount_percent ?? 0;
                const discCents = line.discount_cents ?? 0;
                const baseUnit = line.base_unit_price_cents ?? line.unit_price_cents;
                return (
                  <tr key={`${line.product_id}-${idx}`}>
                    <td data-label="SKU">
                      <span className="mj-sku-pill">{line.sku}</span>
                    </td>
                    <td data-label="Producto" style={{ fontWeight: 700 }}>{line.name}</td>
                    <td className="mj-money" data-label="Cantidad">
                      {presentation ? (
                        <div>
                          <div style={{ fontWeight: 700 }}>{presentation}</div>
                          <div className="cb-muted-sm">{line.units} u.</div>
                        </div>
                      ) : (
                        `${line.units} u.`
                      )}
                      {(line.returned_units ?? 0) > 0 && (
                        <div className="cb-muted-sm cb-tone-short">Devueltas: {line.returned_units} u.</div>
                      )}
                    </td>
                    <td className="mj-money" data-label="Precio unitario">
                      {discPct > 0 && discCents > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <span style={{ textDecoration: 'line-through', fontSize: 12, color: 'var(--cb-text-secondary)' }}>
                            {formatCentsToBolivianos(baseUnit)}
                          </span>
                          <span style={{ fontWeight: 700 }}>
                            {formatCentsToBolivianos(line.unit_price_cents)}
                          </span>
                          <span className="mj-badge mj-badge-success" style={{ width: 'fit-content' }}>
                            −{discPct}% (−{formatCentsToBolivianos(discCents)})
                          </span>
                        </div>
                      ) : (
                        formatCentsToBolivianos(line.unit_price_cents)
                      )}
                    </td>
                    <td className="mj-money" data-label="Subtotal" style={{ textAlign: 'right', fontWeight: 800 }}>
                      {formatCentsToBolivianos(line.subtotal_cents)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {sale.returns && sale.returns.length > 0 && (
          <section className="cb-return-history" aria-label="Devoluciones de esta venta">
            <h3>{sale.return_status === 'voided' ? 'Anulación' : 'Devoluciones'}</h3>
            <ul>
              {sale.returns.map((entry) => (
                <li key={entry.id}>
                  <div>
                    <strong>{entry.lines.map((line) => `${line.units} × ${line.name}${line.restocked ? '' : ' (dañado, no volvió al stock)'}`).join(', ')}</strong>
                    <div className="cb-muted-sm">
                      {formatServerDateTime(entry.created_at)} · {entry.user_name} ·{' '}
                      {entry.kind === 'exchange' ? `Cambio: se llevó la venta #${entry.new_sale_id}` : refundLabel(entry.refund_method)}
                    </div>
                    {entry.kind === 'exchange' && (entry.refund_cents ?? 0) > 0 && (
                      <div className="cb-muted-sm">
                        Diferencia devuelta: {formatCentsToBolivianos(entry.refund_cents ?? 0)} · {refundLabel(entry.refund_method)}
                      </div>
                    )}
                    <div className="cb-muted-sm cb-wrap-anywhere">Motivo: {entry.reason}</div>
                  </div>
                  <strong className="mj-money">−{formatCentsToBolivianos(entry.total_cents)}</strong>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="mj-modal-footer">
          {onReturn && (
            <button type="button" className="mj-btn mj-btn-secondary cb-return-open" onClick={onReturn}>
              Anular, devolver o cambiar
            </button>
          )}
          <button type="button" className="mj-btn mj-btn-secondary" onClick={() => printSale(sale)}>
            <PrintIcon size={16} />
            <span>Imprimir</span>
          </button>
          <button type="button" className="mj-btn mj-btn-primary" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
