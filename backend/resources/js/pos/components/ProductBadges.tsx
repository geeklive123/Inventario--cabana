import type {
  BranchCatalogProduct,
  BranchInventoryItem,
  ProductBase,
  ProductBranchStock,
} from '../types/api';

interface AvailabilityProps {
  product: Pick<
    BranchCatalogProduct,
    'stock_configured' | 'stock_mode' | 'stock_units' | 'stock_label'
  >;
  showHint?: boolean;
}

/**
 * Muestra la disponibilidad según CONTRATO_API.md:
 * 1) stock_configured === false -> "Sin configurar" (no equivale a conteo físico 0; no vendible)
 * 2) stock_mode === 'unlimited' -> "Ilimitado"
 * 3) stock_mode === 'controlled' -> cantidad controlada exacta
 */
export function ProductAvailabilityBadge({ product, showHint = false }: AvailabilityProps) {
  if (!product.stock_configured) {
    return (
      <div>
        <span className="mj-badge mj-badge-neutral" style={{ whiteSpace: 'nowrap' }}>
          <span className="mj-dot is-hollow" aria-hidden="true" />
          Sin configurar
        </span>
        {showHint && (
          <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)', marginTop: 3 }}>
            Sin inventario en esta sucursal
          </div>
        )}
      </div>
    );
  }

  if (product.stock_mode === 'unlimited' || product.stock_label === 'Ilimitado') {
    return (
      <div>
        <span className="mj-badge mj-badge-info" style={{ whiteSpace: 'nowrap' }}>
          <span className="mj-dot" aria-hidden="true" />
          Ilimitado
        </span>
        {showHint && (
          <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)', marginTop: 3 }}>
            Venta habilitada sin tope físico
          </div>
        )}
      </div>
    );
  }

  const units = product.stock_units ?? 0;
  const unitsText = `${product.stock_label} ${units === 1 ? 'unidad' : 'unidades'}`;

  if (units <= 0) {
    return (
      <div>
        <span className="mj-badge mj-badge-danger" style={{ whiteSpace: 'nowrap' }}>
          <span className="mj-dot" aria-hidden="true" />
          {unitsText}
        </span>
        {showHint && (
          <div style={{ fontSize: 11.5, color: 'var(--mj-red-ink)', marginTop: 3 }}>
            Controlado · Sin existencias
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <span className="mj-badge mj-badge-success" style={{ whiteSpace: 'nowrap' }}>
        <span className="mj-dot" aria-hidden="true" />
        {unitsText}
      </span>
      {showHint && (
        <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)', marginTop: 3 }}>
          Stock controlado
        </div>
      )}
    </div>
  );
}

interface PresentationsProps {
  product: Pick<ProductBase, 'sell_unit' | 'sell_dozen' | 'sell_box' | 'units_per_box'>;
}

export function ProductPresentationsBadges({ product }: PresentationsProps) {
  const items: string[] = [];
  if (product.sell_unit) items.push('Unidad');
  if (product.sell_dozen) items.push('Docena');
  if (product.sell_box) {
    items.push(
      product.units_per_box ? `Caja de ${product.units_per_box}` : 'Caja',
    );
  }

  if (items.length === 0) {
    return <span style={{ fontSize: 12.5, color: 'var(--mj-ink-muted)' }}>Sin presentación</span>;
  }

  return (
    <div className="mj-chip-list">
      {items.map((label) => (
        <span key={label} className="mj-badge mj-badge-neutral">
          {label}
        </span>
      ))}
    </div>
  );
}

interface InventoryStockBadgeProps {
  stock: Pick<ProductBranchStock | BranchInventoryItem, 'configured' | 'mode' | 'units' | 'label'>;
  showHint?: boolean;
}

/**
 * Estado de inventario (/api/branches/{b}/inventory y /stocks/{p}):
 * - Sin configurar: configured === false (mode: null, units: null)
 * - Ilimitado: configured === true && mode === 'unlimited' (units: null, sin mostrar números inventados)
 * - Controlado: configured === true && mode === 'controlled' (units entero >= 0)
 */
export function InventoryStockBadge({ stock, showHint = false }: InventoryStockBadgeProps) {
  if (!stock.configured || stock.mode === null) {
    return (
      <div>
        <span className="mj-badge mj-badge-neutral" style={{ whiteSpace: 'nowrap' }}>
          <span className="mj-dot is-hollow" aria-hidden="true" />
          Sin configurar
        </span>
        {showHint && (
          <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)', marginTop: 3 }}>
            Pendiente de configuración inicial
          </div>
        )}
      </div>
    );
  }

  if (stock.mode === 'unlimited') {
    return (
      <div>
        <span className="mj-badge mj-badge-info" style={{ whiteSpace: 'nowrap' }}>
          <span className="mj-dot" aria-hidden="true" />
          Ilimitado
        </span>
        {showHint && (
          <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)', marginTop: 3 }}>
            Sin límite numérico de unidades
          </div>
        )}
      </div>
    );
  }

  const units = stock.units ?? 0;
  const text = `${units} ${units === 1 ? 'unidad' : 'unidades'}`;

  if (units <= 0) {
    return (
      <div>
        <span className="mj-badge mj-badge-danger" style={{ whiteSpace: 'nowrap' }}>
          <span className="mj-dot" aria-hidden="true" />
          {text}
        </span>
        {showHint && (
          <div style={{ fontSize: 11.5, color: 'var(--mj-red-ink)', marginTop: 3 }}>
            Controlado · Sin existencias
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <span className="mj-badge mj-badge-success" style={{ whiteSpace: 'nowrap' }}>
        <span className="mj-dot" aria-hidden="true" />
        {text}
      </span>
      {showHint && (
        <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)', marginTop: 3 }}>
          Controlado
        </div>
      )}
    </div>
  );
}
