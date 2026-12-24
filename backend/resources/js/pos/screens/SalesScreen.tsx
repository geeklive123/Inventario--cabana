import { useCallback, useEffect, useRef, useState } from 'react';
import { getSaleDetail, listAssignedBranches, listBranchSales } from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { ReceiptIcon, RefreshIcon } from '../components/Icons';
import { SaleDetailModal } from '../components/SaleDetailModal';
import { useAdminBranch } from '../hooks/adminBranch';
import { useLiveSearch } from '../hooks/useLiveSearch';
import type { Branch, BranchSaleRecord, MeResponse, SaleDetailResponse, SelectedWorkstation } from '../types/api';
import { formatServerDateTime } from '../utils/datetime';
import { formatCentsToBolivianos } from '../utils/money';
import { paymentLabel, returnBadge } from '../utils/saleReturns';

interface SalesScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
}

/** Busca una venta por el número de su nota para revisarla, anularla, devolver o cambiar productos. */
export function SalesScreen({ user, workstation }: SalesScreenProps) {
  const isAdmin = user.role === 'admin';
  // Administración usa la sucursal del menú; la cajera, la de su caja o la que elija.
  const scope = useAdminBranch();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [ownBranchId, setOwnBranchId] = useState<number | null>(workstation?.branchId ?? null);
  const branchId = isAdmin ? (scope?.branchId ?? null) : ownBranchId;

  const [searchText, setSearchText] = useState('');
  const [number, setNumber] = useState('');
  const [sales, setSales] = useState<BranchSaleRecord[]>([]);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<SaleDetailResponse | null>(null);
  const requestRef = useRef(0);

  useEffect(() => {
    if (isAdmin) return undefined;
    let live = true;
    listAssignedBranches()
      .then((list) => {
        if (!live) return;
        setBranches(list);
        setOwnBranchId((current) => (list.some((b) => b.id === current) ? current : (list[0]?.id ?? null)));
        if (list.length === 0) setLoading(false);
      })
      .catch(() => {
        if (!live) return;
        setError('No se pudieron cargar tus sucursales.');
        setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [isAdmin]);

  const load = useCallback(
    async (nextPage: number) => {
      const request = ++requestRef.current;
      if (branchId === null) {
        setSales([]);
        if (isAdmin) setLoading(scope?.loading ?? false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await listBranchSales(branchId, { number: number || undefined, page: nextPage });
        if (request !== requestRef.current) return;
        setSales(res.data);
        setPage(res.current_page);
        setLastPage(Math.max(1, res.last_page));
      } catch (err) {
        if (request !== requestRef.current) return;
        setSales([]);
        setError(err instanceof ApiError ? err.message : 'No se pudieron cargar las ventas.');
      } finally {
        if (request === requestRef.current) setLoading(false);
      }
    },
    [branchId, isAdmin, number, scope?.loading],
  );

  useEffect(() => {
    void load(1);
  }, [load]);
  useLiveSearch(searchText, number, () => setNumber(searchText));

  async function openDetail(saleId: number) {
    setError(null);
    try {
      setDetail(await getSaleDetail(saleId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar el detalle de la venta.');
    }
  }

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Ventas y devoluciones</h1>
          <p className="mj-page-subtitle">
            {isAdmin
              ? 'Busca una venta para revisarla, anularla, devolver o cambiar productos.'
              : 'Busca una venta de tus turnos para revisarla, anularla, devolver o cambiar productos.'}
          </p>
        </div>
        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
            onClick={() => void load(page)}
            disabled={loading}
          >
            <RefreshIcon size={16} />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />

      <section className="mj-card">
        <div className="cb-sales-filters">
          <div className="mj-field">
            <label className="mj-label" htmlFor="sales-number">
              Número de venta
            </label>
            <input
              id="sales-number"
              type="search"
              inputMode="numeric"
              className="mj-input"
              placeholder="Está en la nota, ej. 125"
              autoComplete="off"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 15))}
            />
          </div>
          {!isAdmin && branches.length > 1 && (
            <div className="mj-field">
              <label className="mj-label" htmlFor="sales-branch">
                Sucursal
              </label>
              <select
                id="sales-branch"
                className="mj-select"
                value={ownBranchId ?? ''}
                onChange={(event) => setOwnBranchId(Number(event.target.value))}
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {loading && sales.length === 0 ? (
          <div className="mj-empty-state">
            <div className="mj-spinner" role="status" aria-label="Cargando ventas" />
          </div>
        ) : sales.length === 0 ? (
          <div className="mj-empty-state">
            <h3>{number ? `No encontramos la venta #${number}` : 'Todavía no hay ventas'}</h3>
            {number && (
              <p>
                {isAdmin
                  ? 'Revisa el número o cambia de sucursal en el menú.'
                  : 'Revisa el número. Si la cobró otra persona, pide ayuda a administración.'}
              </p>
            )}
          </div>
        ) : (
          <div className="mj-table-wrap" aria-busy={loading}>
            <table className="mj-table mj-stack-table">
              <thead>
                <tr>
                  <th>Venta</th>
                  <th>Caja</th>
                  <th>Pago</th>
                  <th>Total</th>
                  <th style={{ textAlign: 'right' }}>Detalle</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((sale) => {
                  const badge = returnBadge(sale.return_status);
                  return (
                    <tr key={sale.id}>
                      <td data-label="">
                        <div className="cb-badge-row">
                          <strong>Venta #{sale.id}</strong>
                          {badge && <span className={`mj-badge ${badge.badge}`}>{badge.label}</span>}
                        </div>
                        <div className="cb-muted-sm">{formatServerDateTime(sale.created_at)}</div>
                      </td>
                      <td data-label="Caja">
                        <div>
                          <div>{sale.register_name}</div>
                          <div className="cb-muted-sm">{sale.cashier_name}</div>
                        </div>
                      </td>
                      <td data-label="Pago">{paymentLabel(sale.payment_method)}</td>
                      <td className="mj-money" data-label="Total">
                        <div>
                          <strong>{formatCentsToBolivianos(sale.total_cents)}</strong>
                          {sale.returned_cents > 0 && (
                            <div className="cb-muted-sm">Devuelto {formatCentsToBolivianos(sale.returned_cents)}</div>
                          )}
                        </div>
                      </td>
                      <td className="is-stack-actions" style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="mj-btn mj-btn-ghost mj-btn-sm"
                          aria-label={`Ver detalle de la venta #${sale.id}`}
                          onClick={() => void openDetail(sale.id)}
                        >
                          <ReceiptIcon size={15} />
                          <span>Ver detalle</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {lastPage > 1 && (
          <div className="mj-pagination">
            <span>
              Página {page} de {lastPage}
            </span>
            <div className="mj-pagination-controls">
              <button
                type="button"
                className="mj-btn mj-btn-ghost mj-btn-sm"
                disabled={loading || page <= 1}
                onClick={() => void load(page - 1)}
              >
                Anterior
              </button>
              <button
                type="button"
                className="mj-btn mj-btn-ghost mj-btn-sm"
                disabled={loading || page >= lastPage}
                onClick={() => void load(page + 1)}
              >
                Siguiente
              </button>
            </div>
          </div>
        )}
      </section>

      <SaleDetailModal
        sale={detail}
        onClose={() => setDetail(null)}
        onChanged={(updated) => {
          setDetail(updated);
          void load(page);
        }}
      />
    </div>
  );
}
