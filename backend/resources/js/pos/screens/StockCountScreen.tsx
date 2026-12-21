import { useCallback, useEffect, useRef, useState } from 'react';
import { getAdminProduct, getProductBranchStock, getStockCountProgress, saveStockCount } from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { RefreshIcon } from '../components/Icons';
import { ProductLookup } from '../components/ProductLookup';
import { useAdminBranch } from '../hooks/adminBranch';
import type { AdminProduct, StockCountProgress } from '../types/api';
import { formatServerDateTime, getBusinessTodayYmd } from '../utils/datetime';
import { generateIdempotencyKey } from '../utils/idempotency';
import { formatUnits } from '../utils/money';
import { setNavigationGuard } from '../utils/navigationGuard';

const LOOKUP_ID = 'count-lookup';
const PER_PAGE = 25;
const sinceKey = (branchId: number) => `cabana:conteo-desde:${branchId}`;

function readSince(branchId: number): string {
  try {
    const saved = localStorage.getItem(sinceKey(branchId));
    if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved)) return saved;
  } catch {
    // Sin almacenamiento: se usa el día de hoy.
  }
  return getBusinessTodayYmd();
}

interface Current {
  productId: number;
  sku: string;
  name: string;
  imageUrl: string | null;
  units: number | null;
  unlimited: boolean;
}

/** Conteo físico: escanear, escribir cuántas hay y seguir con el siguiente. Cada conteo se guarda al momento. */
export function StockCountScreen() {
  const scope = useAdminBranch();
  const branchId = scope?.branchId ?? null;
  if (branchId === null) {
    return (
      <div className="mj-card mj-empty-state">
        {scope?.loading ? 'Cargando sucursal…' : 'Asígnate una sucursal desde Usuarios para contar su stock.'}
      </div>
    );
  }
  return <BranchStockCount key={branchId} branchId={branchId} branchName={scope?.branch?.name ?? 'la sucursal'} />;
}

function BranchStockCount({ branchId, branchName }: { branchId: number; branchName: string }) {
  const [since, setSince] = useState(() => readSince(branchId));
  const [page, setPage] = useState(1);
  const [progress, setProgress] = useState<StockCountProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [current, setCurrent] = useState<Current | null>(null);
  const [quantity, setQuantity] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const quantityRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const loadSeq = useRef(0);
  // Tras guardar o cancelar, el foco vuelve al escáner para el siguiente producto.
  const returnToScannerRef = useRef(false);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const res = await getStockCountProgress(branchId, since, page, PER_PAGE);
      if (seq !== loadSeq.current) return;
      setProgress(res);
      // Al terminar de contar la última página se vuelve a la anterior.
      if (page > res.pending.last_page) setPage(Math.max(1, res.pending.last_page));
    } catch (err) {
      if (seq === loadSeq.current) setError(err instanceof ApiError ? err.message : 'No se pudo cargar el avance del conteo.');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [branchId, page, since]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setNavigationGuard(
      'stock-count',
      current && quantity.trim() ? `No guardaste el conteo de «${current.name}». ¿Salir igual?` : null,
    );
    return () => setNavigationGuard('stock-count', null);
  }, [current, quantity]);

  useEffect(() => {
    if (current) quantityRef.current?.focus();
    else if (returnToScannerRef.current) document.getElementById(LOOKUP_ID)?.focus();
    returnToScannerRef.current = current !== null;
  }, [current]);

  function start(p: AdminProduct) {
    setError(null);
    setSaved(null);
    setQuantity('');
    setCurrent({
      productId: p.id,
      sku: p.sku,
      name: p.name,
      imageUrl: p.image_urls[0] ?? null,
      units: p.stock?.configured ? (p.stock.units ?? null) : null,
      unlimited: p.stock?.mode === 'unlimited',
    });
  }

  async function startById(productId: number) {
    setError(null);
    try {
      const [product, stock] = await Promise.all([getAdminProduct(productId), getProductBranchStock(branchId, productId)]);
      start({ ...product, stock: { ...product.stock, ...stock } } as AdminProduct);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo abrir el producto.');
    }
  }

  function backToLookup() {
    setCurrent(null);
    setQuantity('');
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!current || saving) return;
    const text = quantity.trim();
    // Un código de barras escaneado aquí por error no debe entrar como cantidad.
    if (!/^\d{1,6}$/.test(text)) {
      setError(text ? 'Escribe la cantidad con números, hasta 999,999.' : 'Escribe cuántas unidades contaste. Si no hay, escribe 0.');
      quantityRef.current?.select();
      return;
    }
    const payload = { product_id: current.productId, units: Number(text), expected_units: current.units };
    const fingerprint = JSON.stringify(payload);
    if (keyRef.current?.fingerprint !== fingerprint) keyRef.current = { fingerprint, key: generateIdempotencyKey('cnt') };
    setSaving(true);
    setError(null);
    try {
      await saveStockCount(branchId, payload, keyRef.current.key);
      keyRef.current = null;
      setSaved(`${current.name}: ${formatUnits(payload.units)} u. guardadas.`);
      backToLookup();
      void load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar el conteo. Revisa la conexión e intenta de nuevo.');
      if (err instanceof ApiError && err.status === 409) {
        keyRef.current = null;
        try {
          const fresh = await getProductBranchStock(branchId, current.productId);
          setCurrent({ ...current, units: fresh.configured ? fresh.units : null, unlimited: fresh.mode === 'unlimited' });
        } catch {
          // Se conserva el aviso del conflicto.
        }
      }
    } finally {
      setSaving(false);
    }
  }

  const percent = progress && progress.total > 0 ? Math.floor((progress.counted / progress.total) * 100) : 0;
  const typed = /^\d{1,6}$/.test(quantity.trim()) ? Number(quantity.trim()) : null;
  const difference = current && typed !== null && current.units !== null ? typed - current.units : null;
  const pending = progress?.pending;

  return (
    <div className="mj-count">
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Conteo físico</h1>
          <p className="mj-page-subtitle">
            Escanea un producto, escribe cuántas unidades hay en {branchName} y sigue con el siguiente.
          </p>
        </div>
        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      <FeedbackBanner kind="success" message={saved} onDismiss={() => setSaved(null)} />

      <div className="mj-count-grid">
        <section className="mj-card mj-count-work">
          {current === null ? (
            <ProductLookup id={LOOKUP_ID} label="Producto a contar" branchId={branchId} onPick={start} />
          ) : (
            <form onSubmit={(e) => void save(e)} noValidate>
              <div className="mj-count-product">
                {current.imageUrl ? (
                  <img src={current.imageUrl} alt="" />
                ) : (
                  <span className="mj-receipt-thumb-empty" aria-hidden="true" />
                )}
                <div>
                  <h2>{current.name}</h2>
                  <span className="mj-sku-pill">{current.sku}</span>
                  <p>
                    {current.unlimited
                      ? 'Stock ilimitado: este producto no se cuenta.'
                      : current.units === null
                        ? 'Todavía no tiene stock en esta sucursal.'
                        : `El sistema tiene ${formatUnits(current.units)} u.`}
                  </p>
                </div>
              </div>
              {!current.unlimited && (
                <div className="mj-field">
                  <label className="mj-label" htmlFor="count-quantity">
                    Unidades contadas
                  </label>
                  <input
                    id="count-quantity"
                    ref={quantityRef}
                    className="mj-input mj-count-quantity"
                    inputMode="numeric"
                    autoComplete="off"
                    enterKeyHint="done"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    disabled={saving}
                  />
                  <span className="mj-field-hint" aria-live="polite">
                    {difference === null
                      ? 'Si no hay ninguna, escribe 0.'
                      : difference === 0
                        ? 'Coincide con el sistema.'
                        : `${difference > 0 ? 'Sobran' : 'Faltan'} ${formatUnits(Math.abs(difference))} u. respecto al sistema.`}
                  </span>
                </div>
              )}
              <div className="mj-count-actions">
                <button type="button" className="mj-btn mj-btn-ghost" onClick={backToLookup} disabled={saving}>
                  {current.unlimited ? 'Volver' : 'Cancelar'}
                </button>
                {!current.unlimited && (
                  <button type="submit" className="mj-btn mj-btn-primary" disabled={saving}>
                    {saving ? 'Guardando…' : 'Guardar y seguir'}
                  </button>
                )}
              </div>
            </form>
          )}
        </section>

        <section className="mj-card mj-count-progress" aria-label="Avance del conteo">
          <div className="mj-count-figure">
            <strong>{progress ? formatUnits(progress.counted) : '…'}</strong>
            <span>de {progress ? formatUnits(progress.total) : '…'} productos contados</span>
          </div>
          <div
            className="mj-count-bar"
            role="progressbar"
            aria-label="Avance"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <span style={{ width: `${percent}%` }} />
          </div>
          <div className="mj-field">
            <label className="mj-label" htmlFor="count-since">
              Conteo iniciado el
            </label>
            <input
              id="count-since"
              type="date"
              className="mj-input"
              value={since}
              max={getBusinessTodayYmd()}
              onChange={(e) => {
                if (!e.target.value) return;
                setSince(e.target.value);
                setPage(1);
                try {
                  localStorage.setItem(sinceKey(branchId), e.target.value);
                } catch {
                  // La fecha vale solo para esta visita.
                }
              }}
            />
            <span className="mj-field-hint">Si el conteo dura varios días, deja aquí el primero.</span>
          </div>
        </section>
      </div>

      <div className="mj-count-lists">
        <section className="mj-card">
          <h2 className="mj-card-title">
            Faltan contar <span className="mj-inv-count">{pending ? formatUnits(pending.total) : ''}</span>
          </h2>
          {pending && pending.data.length === 0 ? (
            <p className="mj-count-empty">Todo contado desde esta fecha.</p>
          ) : (
            <ul className="mj-receipt-results mj-count-list">
              {(pending?.data ?? []).map((p) => (
                <li key={p.product_id}>
                  <button type="button" onClick={() => void startById(p.product_id)}>
                    {p.image_url ? (
                      <img src={p.image_url} alt="" loading="lazy" />
                    ) : (
                      <span className="mj-receipt-thumb-empty" aria-hidden="true" />
                    )}
                    <span className="mj-count-row-main">
                      <span className="mj-receipt-result-name">{p.name}</span>
                      <span className="mj-count-row-meta">
                        {p.sku}
                        {p.category ? ` · ${p.category}` : ''}
                      </span>
                    </span>
                    <span className="mj-lookup-stock">{p.units === null ? 'Sin stock' : `${formatUnits(p.units)} u.`}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {pending && pending.last_page > 1 && (
            <nav className="mj-receipts-pager" aria-label="Páginas de productos por contar">
              <button
                type="button"
                className="mj-btn mj-btn-ghost mj-btn-sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => p - 1)}
              >
                Anterior
              </button>
              <span>
                Página {pending.current_page} de {pending.last_page}
              </span>
              <button
                type="button"
                className="mj-btn mj-btn-ghost mj-btn-sm"
                disabled={page >= pending.last_page || loading}
                onClick={() => setPage((p) => p + 1)}
              >
                Siguiente
              </button>
            </nav>
          )}
        </section>

        <section className="mj-card">
          <h2 className="mj-card-title">Últimos contados</h2>
          {progress && progress.recent.length === 0 ? (
            <p className="mj-count-empty">Aquí aparecerá lo que vayas contando.</p>
          ) : (
            <ul className="mj-count-recent">
              {(progress?.recent ?? []).map((r) => (
                <li key={r.id}>
                  <div className="mj-count-row-main">
                    <span className="mj-receipt-result-name">{r.name}</span>
                    <span className="mj-count-row-meta">
                      {formatServerDateTime(r.created_at)} · {r.user_name}
                    </span>
                  </div>
                  <span className="mj-lookup-stock">
                    {r.units_before === null ? '' : `${formatUnits(r.units_before)} → `}
                    <strong>{formatUnits(r.units_after)} u.</strong>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
