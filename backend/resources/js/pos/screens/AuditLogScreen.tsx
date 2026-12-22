import { useRemembered } from '../utils/viewMemory';
import { useCallback, useEffect, useRef, useState } from 'react';
import { listAdminUsers, listAuditLogs } from '../api/client';
import { ApiError } from '../api/errors';
import { AuditTimeline } from '../components/AuditTimeline';
import { formatUnits } from '../utils/money';
import { DateField } from '../components/DateField';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { RefreshIcon, SearchIcon } from '../components/Icons';
import type { AdminUser, AuditCategory, AuditLogEntry } from '../types/api';

const PER_PAGE = 50;

const CATEGORIES: { value: AuditCategory | ''; label: string }[] = [
  { value: '', label: 'Todos los cambios' },
  { value: 'products', label: 'Productos y precios' },
  { value: 'users', label: 'Usuarios' },
  { value: 'access', label: 'Inicios de sesión' },
  { value: 'branches', label: 'Sucursales y cajas' },
  { value: 'cash', label: 'Cierres y cobros QR' },
  { value: 'receipts', label: 'Recepciones' },
  { value: 'bank', label: 'Banco' },
];

interface AuditLogScreenProps {
  onOpenProduct?: (productId: number) => void;
}

/** Bitácora: quién cambió qué y cuándo. Solo lectura. */
export function AuditLogScreen({ onOpenProduct }: AuditLogScreenProps) {
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [people, setPeople] = useState<AdminUser[]>([]);

  const [query, setQuery] = useRemembered('audit.query', '');
  const [searchInput, setSearchInput] = useState(query);
  const [category, setCategory] = useRemembered<AuditCategory | ''>('audit.category', '');
  const [userId, setUserId] = useRemembered<number | null>('audit.user', null);
  const [from, setFrom] = useRemembered('audit.from', '');
  const [to, setTo] = useRemembered('audit.to', '');
  const requestId = useRef(0);

  const load = useCallback(
    async (nextPage = 1) => {
      const id = ++requestId.current;
      if (nextPage === 1) setLoading(true);
      else setLoadingMore(true);
      setErrorMsg(null);
      try {
        const res = await listAuditLogs({ q: query, category, userId, from, to, page: nextPage, perPage: PER_PAGE });
        if (id !== requestId.current) return;
        const rows = Array.isArray(res?.data) ? res.data : [];
        setEntries((prev) => (nextPage === 1 ? rows : [...prev, ...rows]));
        setPage(res?.current_page ?? 1);
        setLastPage(res?.last_page ?? 1);
        setTotal(res?.total ?? rows.length);
      } catch (err) {
        if (id !== requestId.current) return;
        setErrorMsg(err instanceof ApiError ? err.message : 'No se pudo cargar la bitácora.');
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [query, category, userId, from, to],
  );

  useEffect(() => {
    void load(1);
  }, [load]);

  useEffect(() => {
    listAdminUsers()
      .then(setPeople)
      .catch(() => setPeople([]));
  }, []);

  const filtered = Boolean(query || category || userId || from || to);
  const clearFilters = () => {
    setSearchInput('');
    setQuery('');
    setCategory('');
    setUserId(null);
    setFrom('');
    setTo('');
  };

  return (
    <div className="mj-audit-screen">
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Bitácora</h1>
          <p className="mj-page-subtitle">
            Quién cambió qué y cuándo: precios, productos, usuarios, sucursales, cajas y accesos. Los
            registros no se pueden editar ni borrar.
          </p>
        </div>
        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
            onClick={() => void load(1)}
            disabled={loading}
          >
            <RefreshIcon size={16} />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {errorMsg && <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />}

      <section className="mj-card">
        <form
          className="mj-audit-filters"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(searchInput.trim());
          }}
        >
          <div className="mj-audit-search">
            <input
              type="search"
              className="mj-input"
              placeholder="Producto, SKU, usuario o sucursal"
              aria-label="Buscar en la bitácora"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            <button type="submit" className="mj-btn mj-btn-primary">
              <SearchIcon size={16} />
              Buscar
            </button>
          </div>
          <label className="mj-audit-filter">
            <span>Tipo</span>
            <select
              className="mj-select"
              value={category}
              onChange={(e) => setCategory(e.target.value as AuditCategory | '')}
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="mj-audit-filter">
            <span>Quién</span>
            <select
              className="mj-select"
              value={userId ?? ''}
              onChange={(e) => setUserId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">Todas las personas</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="mj-audit-filter">
            <span>Desde</span>
            <DateField
              aria-label="Desde"
              clearable
              rangeWith={to}
              value={from}
              onChange={(ymd) => {
                setFrom(ymd);
                if (ymd && to && ymd > to) setTo(ymd);
              }}
            />
          </label>
          <label className="mj-audit-filter">
            <span>Hasta</span>
            <DateField
              aria-label="Hasta"
              clearable
              rangeWith={from}
              value={to}
              onChange={(ymd) => {
                setTo(ymd);
                if (ymd && from && ymd < from) setFrom(ymd);
              }}
            />
          </label>
        </form>

        <div className="mj-audit-summary">
          <span>
            {loading
              ? 'Cargando…'
              : total === 0
                ? 'Sin registros'
                : `${formatUnits(total)} ${total === 1 ? 'registro' : 'registros'}`}
          </span>
          {filtered && (
            <button type="button" className="mj-btn mj-btn-ghost mj-btn-sm" onClick={clearFilters}>
              Limpiar filtros
            </button>
          )}
        </div>

        {loading && entries.length === 0 ? (
          <div className="mj-empty-state">
            <span className="mj-spinner" aria-hidden="true" /> Cargando bitácora…
          </div>
        ) : entries.length === 0 ? (
          <div className="mj-empty-state">
            {filtered
              ? 'Ningún registro coincide con estos filtros.'
              : 'Todavía no hay registros. Desde ahora, cada cambio de precios, productos, usuarios, sucursales y accesos aparecerá aquí.'}
          </div>
        ) : (
          <>
            <AuditTimeline entries={entries} onOpenProduct={onOpenProduct} />
            {page < lastPage && (
              <div className="mj-audit-more">
                <button
                  type="button"
                  className="mj-btn mj-btn-secondary"
                  onClick={() => void load(page + 1)}
                  disabled={loadingMore}
                >
                  {loadingMore ? 'Cargando…' : 'Ver registros anteriores'}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
