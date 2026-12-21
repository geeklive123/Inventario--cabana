import { useState } from 'react';
import { listProductChanges } from '../api/client';
import { ApiError } from '../api/errors';
import type { ProductChange } from '../types/api';
import { formatCentsToBolivianos } from '../utils/money';

const FIELD_LABELS: Record<string, string> = {
  sku: 'SKU',
  factory_code: 'Código de fábrica',
  name: 'Nombre',
  category: 'Categoría',
  brand: 'Marca',
  retail_cents: 'Precio unitario',
  wholesale_cents: 'Precio mayorista',
  wholesale_min_units: 'Mayorista desde',
  cost_cents: 'Costo',
  description: 'Descripción',
  units_per_box: 'Unidades por caja',
  sell_unit: 'Vende por unidad',
  sell_dozen: 'Vende por docena',
  sell_box: 'Vende por caja',
  active: 'Activo',
  image_urls: 'Fotos',
};

const ACTION_LABELS: Record<string, string> = {
  create: 'Creó el producto',
  update: 'Editó',
  receipt_cost: 'Costo actualizado por recepción',
};

const dateFormat = new Intl.DateTimeFormat('es-BO', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatValue(field: string, value: string | number | boolean | null): string {
  if (value === null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (field.endsWith('_cents') && typeof value === 'number') return formatCentsToBolivianos(value);
  if (field === 'wholesale_min_units') return `${value} u.`;
  return String(value);
}

/** Quién cambió qué y cuándo en un producto. Se carga al abrirlo para no frenar el formulario. */
export function ProductChangeHistory({ productId }: { productId: number }) {
  const [items, setItems] = useState<ProductChange[] | null>(null);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load(nextPage: number) {
    setLoading(true);
    setError(null);
    try {
      const res = await listProductChanges(productId, nextPage);
      setItems((current) => (nextPage === 1 ? res.data : [...(current ?? []), ...res.data]));
      setPage(res.current_page);
      setLastPage(res.last_page);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar el historial.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <details
      className="mj-form-section mj-history"
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open && items === null && !loading) void load(1);
      }}
    >
      <summary className="mj-form-section-title">Historial de cambios</summary>
      {loading && items === null && <p className="mj-field-hint">Cargando…</p>}
      {error && <p className="mj-field-error">{error}</p>}
      {items !== null && items.length === 0 && (
        <p className="mj-field-hint">
          Sin cambios registrados todavía. Desde ahora cada edición queda anotada con quién la hizo.
        </p>
      )}
      {items !== null && items.length > 0 && (
        <ol className="mj-history-list">
          {items.map((item) => {
            const entries = Object.entries(item.changes);
            return (
              <li key={item.id}>
                <div className="mj-history-head">
                  <span className="mj-history-action">{ACTION_LABELS[item.action] ?? item.action}</span>
                  <span className="mj-history-meta">
                    {item.user_name ?? 'Sistema'} · {dateFormat.format(new Date(item.created_at))}
                  </span>
                </div>
                {item.note && <p className="mj-history-note">{item.note}</p>}
                {item.action !== 'create' && entries.length > 0 && (
                  <ul className="mj-history-changes">
                    {entries.map(([field, [before, after]]) => (
                      <li key={field}>
                        <span className="mj-history-field">{FIELD_LABELS[field] ?? field}</span>
                        <span className="mj-history-before">{formatValue(field, before)}</span>
                        <span aria-hidden="true">→</span>
                        <span className="mj-sr-only">cambió a</span>
                        <span className="mj-history-after">{formatValue(field, after)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {items !== null && page < lastPage && (
        <button
          type="button"
          className="mj-btn mj-btn-ghost mj-btn-sm"
          onClick={() => void load(page + 1)}
          disabled={loading}
        >
          {loading ? 'Cargando…' : 'Ver cambios anteriores'}
        </button>
      )}
    </details>
  );
}
