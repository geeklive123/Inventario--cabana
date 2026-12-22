import { useEffect, useState } from 'react';
import { getBranchStagnantProducts, type StagnantProductsResponse } from '../api/client';
import { ApiError } from '../api/errors';
import { formatServerDate } from '../utils/datetime';
import { formatUnits } from '../utils/money';

/** Productos activos que no se vendieron en el período, primero los que más stock tienen parado. */
export function StagnantProducts({
  branchId,
  from,
  to,
  money,
}: {
  branchId: number;
  from: string;
  to: string;
  money: (cents: number) => string;
}) {
  const [page, setPage] = useState(1);
  const [report, setReport] = useState<StagnantProductsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setPage(1), [branchId, from, to]);

  useEffect(() => {
    let alive = true;
    setError(null);
    getBranchStagnantProducts(branchId, from, to, page)
      .then((res) => alive && setReport(res))
      .catch((err) => {
        if (!alive) return;
        setReport(null);
        setError(err instanceof ApiError ? err.message : 'No se pudo consultar. Intenta de nuevo.');
      });
    return () => {
      alive = false;
    };
  }, [branchId, from, to, page]);

  if (error) return <p className="mj-empty-state" role="alert">{error}</p>;
  if (!report) return <div className="mj-empty-state"><div className="mj-spinner" role="status" aria-label="Cargando productos sin ventas" /></div>;

  const { summary, details } = report;
  return (
    <>
      <p className="mj-report-usd-note">
        <strong>{formatUnits(summary.products)}</strong> productos sin ventas en el período ·{' '}
        <strong>{formatUnits(summary.units)}</strong> unidades paradas · <strong>{money(summary.cost_cents)}</strong> al costo
      </p>
      {details.data.length === 0 ? (
        <div className="mj-empty-state">
          <h3>Todos los productos se vendieron</h3>
          <p>No hay productos sin ventas en este período.</p>
        </div>
      ) : (
        <div className="mj-table-wrap">
          <table className="mj-table mj-stack-table">
            <thead>
              <tr>
                <th>Producto</th>
                <th>SKU</th>
                <th style={{ textAlign: 'right' }}>Stock</th>
                <th style={{ textAlign: 'right' }}>Precio público</th>
                <th>Última venta</th>
              </tr>
            </thead>
            <tbody>
              {details.data.map((row) => (
                <tr key={row.product_id}>
                  <td className="is-stack-title"><strong>{row.name}</strong></td>
                  <td data-label="SKU"><span className="mj-sku-pill">{row.sku}</span></td>
                  <td data-label="Stock" style={{ textAlign: 'right' }}>{row.units === null ? 'Sin control' : `${formatUnits(row.units)} u.`}</td>
                  <td data-label="Precio público" style={{ textAlign: 'right' }}>{row.retail_cents === null ? 'Sin precio' : money(row.retail_cents)}</td>
                  <td data-label="Última venta">{row.last_sale_at ? formatServerDate(row.last_sale_at) : 'Nunca'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {details.last_page > 1 && (
        <div className="mj-pagination">
          <div>Página <strong>{details.current_page}</strong> de <strong>{details.last_page}</strong></div>
          <div className="mj-pagination-controls">
            <button type="button" className="mj-btn mj-btn-ghost mj-btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
            <button type="button" className="mj-btn mj-btn-ghost mj-btn-sm" disabled={page >= details.last_page} onClick={() => setPage(page + 1)}>Siguiente</button>
          </div>
        </div>
      )}
    </>
  );
}
