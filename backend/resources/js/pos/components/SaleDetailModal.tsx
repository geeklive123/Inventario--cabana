import type { SaleDetailResponse } from '../types/api';
import { formatCentsToBolivianos, formatNullableCents } from '../utils/money';

interface SaleDetailModalProps {
  sale: SaleDetailResponse | null;
  onClose: () => void;
}

function formatDateTime(value: string): string {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : value.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('es-BO', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function SaleDetailModal({ sale, onClose }: SaleDetailModalProps) {
  if (!sale) return null;

  return (
    <div
      className="mj-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-sale-detail-title"
    >
      <div className="mj-modal mj-modal-lg">
        <div className="mj-modal-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="mj-badge mj-badge-purple">Venta #{sale.id}</span>
              <span className="mj-badge mj-badge-neutral">
                Sesión de caja #{sale.register_session_id}
              </span>
              <span className="mj-badge mj-badge-teal">
                {sale.payment_method === 'cash' ? 'Efectivo' : sale.payment_method}
              </span>
            </div>
            <h2
              id="modal-sale-detail-title"
              className="mj-modal-title"
              style={{ marginTop: 8 }}
            >
              Detalle histórico de venta #{sale.id}
            </h2>
            <div style={{ fontSize: 12.5, color: 'var(--mj-ink-muted)' }}>
              Registrada: {formatDateTime(sale.created_at)}
            </div>
          </div>

          <button
            type="button"
            className="mj-banner-close"
            onClick={onClose}
            aria-label="Cerrar detalle de venta"
          >
            ✕
          </button>
        </div>

        <div className="mj-detail-grid">
          <div
            className="mj-detail-box"
            style={{ background: 'var(--mj-purple-soft)', borderColor: 'var(--mj-purple-border)' }}
          >
            <div className="mj-detail-box-label" style={{ color: 'var(--mj-purple)' }}>
              Total cobrado
            </div>
            <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
              {formatCentsToBolivianos(sale.total_cents)}
            </div>
          </div>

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
        </div>

        <div className="mj-table-wrap" style={{ marginTop: 12 }}>
          <table className="mj-table">
            <thead>
              <tr>
                <th>SKU histórico</th>
                <th>Producto</th>
                <th>Unidades</th>
                <th>Precio unitario</th>
                <th style={{ textAlign: 'right' }}>Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {sale.lines.map((line, idx) => (
                <tr key={`${line.product_id}-${idx}`}>
                  <td>
                    <span className="mj-sku-pill">{line.sku}</span>
                  </td>
                  <td style={{ fontWeight: 700 }}>{line.name}</td>
                  <td>{line.units} u.</td>
                  <td>{formatCentsToBolivianos(line.unit_price_cents)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 800 }}>
                    {formatCentsToBolivianos(line.subtotal_cents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mj-modal-footer">
          <button
            type="button"
            className="mj-btn mj-btn-ghost"
            disabled
            title="La impresión física de tickets se habilitará en una etapa posterior"
          >
            Imprimir ticket (deshabilitado)
          </button>
          <button type="button" className="mj-btn mj-btn-primary" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
