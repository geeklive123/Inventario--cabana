import { useCallback, useEffect, useState } from 'react';
import { configureProductBranchStock, getAdminProductStocks } from '../api/client';
import { ApiError } from '../api/errors';
import type { ProductBranchStockRow } from '../types/api';
import { stockQuantityError } from '../utils/stockQuantity';

/**
 * Stock inicial de un producto en las sucursales asignadas, para el rol almacén.
 * Solo la primera carga: después la cantidad se ve, pero la corrige inventario o administración.
 */
export function InitialStockPanel({ productId }: { productId: number }) {
  const [rows, setRows] = useState<ProductBranchStockRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    getAdminProductStocks(productId)
      .then((next) => {
        setRows(next);
        setError(null);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'No se pudo cargar el stock.'));
  }, [productId]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <section className="mj-detail-box" style={{ marginBottom: 14 }} aria-labelledby="initial-stock-title">
      <h3 id="initial-stock-title" className="mj-detail-box-label" style={{ margin: 0 }}>
        Stock por sucursal
      </h3>
      {error ? (
        <p className="mj-product-cell-meta">{error}</p>
      ) : rows === null ? (
        <p className="mj-product-cell-meta">Cargando…</p>
      ) : rows.length === 0 ? (
        <p className="mj-product-cell-meta">
          Tu cuenta no tiene sucursal asignada. Pide a administración que te asigne una para cargar stock.
        </p>
      ) : (
        <>
          {rows.map((row) =>
            row.configured ? (
              <div key={row.branch_id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 10 }}>
                <span>{row.branch_name}</span>
                <strong>{row.mode === 'unlimited' ? 'Ilimitado' : `${row.units ?? 0} u.`}</strong>
              </div>
            ) : (
              <InitialStockForm key={row.branch_id} productId={productId} row={row} onLoaded={load} />
            ),
          )}
          <span className="mj-field-hint" style={{ display: 'block', marginTop: 10 }}>
            El stock inicial se carga una sola vez. Si hay que corregirlo, avisa a inventario o administración.
          </span>
        </>
      )}
    </section>
  );
}

interface InitialStockFormProps {
  productId: number;
  row: ProductBranchStockRow;
  onLoaded: () => void;
}

function InitialStockForm({ productId, row, onLoaded }: InitialStockFormProps) {
  const [quantity, setQuantity] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = `initial-stock-${row.branch_id}`;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const invalid = stockQuantityError(quantity);
    setError(invalid);
    if (invalid) return;
    setSaving(true);
    try {
      await configureProductBranchStock(row.branch_id, productId, {
        mode: 'controlled',
        physical_units: Number.parseInt(quantity.trim(), 10),
        reason: 'Stock inicial',
      });
      onLoaded();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar el stock. Inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="mj-field" style={{ marginTop: 10 }} onSubmit={handleSubmit} noValidate>
      <label className="mj-label" htmlFor={inputId}>
        Stock inicial en {row.branch_name}
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <input
          id={inputId}
          type="text"
          inputMode="numeric"
          className={`mj-input ${error ? 'has-error' : ''}`}
          style={{ flex: '1 1 120px', maxWidth: 200 }}
          placeholder="Ej. 24"
          value={quantity}
          maxLength={10}
          onChange={(e) => {
            setQuantity(e.target.value);
            setError(null);
          }}
          disabled={saving}
          aria-invalid={Boolean(error)}
        />
        <button
          type="submit"
          className="mj-btn mj-btn-primary"
          disabled={saving}
          aria-label={`Cargar stock en ${row.branch_name}`}
        >
          {saving ? 'Cargando…' : 'Cargar stock'}
        </button>
      </div>
      {error && (
        <span className="mj-field-error" role="alert">
          {error}
        </span>
      )}
    </form>
  );
}
