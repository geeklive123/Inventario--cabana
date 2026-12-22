import { useDialog } from '../hooks/useDialog';
import type { ProductPresentation, SaleDetailLine, SaleDetailResponse } from '../types/api';
import { formatServerDateTime } from '../utils/datetime';
import { formatCentsToBolivianos, formatNullableCents } from '../utils/money';
import { printSale } from '../utils/printSale';
import { XIcon } from './CashierIcons';
import { PrintIcon } from './Icons';

interface SaleDetailModalProps {
  sale: SaleDetailResponse | null;
  onClose: () => void;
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

function paymentLabel(method: string): string {
  if (method === 'cash') return 'Efectivo';
  if (method === 'card') return 'Tarjeta';
  if (method === 'qr') return 'QR';
  if (method === 'mixed') return 'Mixto (Efectivo + QR)';
  return method;
}

export function SaleDetailModal({ sale, onClose }: SaleDetailModalProps) {
  if (!sale) return null;
  return <SaleDetailDialog sale={sale} onClose={onClose} />;
}

function SaleDetailDialog({ sale, onClose }: { sale: SaleDetailResponse; onClose: () => void }) {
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

        <div className="mj-detail-grid cb-kpi-grid">
          <div className="mj-detail-box cb-detail-box-strong">
            <div className="mj-detail-box-label">Total cobrado</div>
            <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
              {formatCentsToBolivianos(sale.total_cents)}
            </div>
          </div>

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

        <div className="mj-modal-footer">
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
