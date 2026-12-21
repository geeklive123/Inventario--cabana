import { useCallback, useEffect, useRef, useState } from 'react';
import { createStockTransfer, getStockTransfer, listStockTransfers } from '../api/client';
import { ApiError } from '../api/errors';
import { AdminDialog } from '../components/AdminDialog';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { PlusIcon, RefreshIcon, TrashIcon } from '../components/Icons';
import { ProductLookup } from '../components/ProductLookup';
import { useAdminBranch } from '../hooks/adminBranch';
import { confirmDiscard } from '../hooks/useDialog';
import type { AdminProduct, Branch, PaginatedResponse, StockTransferDetail, StockTransferSummary } from '../types/api';
import { formatServerDateTime } from '../utils/datetime';
import { generateIdempotencyKey } from '../utils/idempotency';
import { formatUnits } from '../utils/money';
import { setNavigationGuard } from '../utils/navigationGuard';

const MAX_LINES = 300;

/** Traslados: resta en una sucursal y suma en la otra en un solo paso. */
export function StockTransfersScreen() {
  const scope = useAdminBranch();
  const branchId = scope?.branchId ?? null;
  const branch = scope?.branch ?? null;
  const targets = (scope?.branches ?? []).filter((b) => b.id !== branchId);

  const [list, setList] = useState<PaginatedResponse<StockTransferSummary> | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [detail, setDetail] = useState<StockTransferDetail | null>(null);
  const [creating, setCreating] = useState(false);
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    if (branchId === null) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await listStockTransfers(branchId, page);
      if (seq === loadSeq.current) setList(res);
    } catch (err) {
      if (seq === loadSeq.current) setError(err instanceof ApiError ? err.message : 'No se pudieron cargar los traslados.');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [branchId, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
    setList(null);
  }, [branchId]);

  async function open(id: number) {
    if (branchId === null) return;
    try {
      setDetail(await getStockTransfer(branchId, id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo abrir el traslado.');
    }
  }

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Traslados</h1>
          <p className="mj-page-subtitle">
            Mercadería que sale de {branch?.name ?? 'la sucursal'} o llega a ella desde otra sucursal.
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
          <button
            type="button"
            className="mj-btn mj-btn-primary"
            onClick={() => setCreating(true)}
            disabled={branchId === null || targets.length === 0}
          >
            <PlusIcon />
            <span>Nuevo traslado</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      <FeedbackBanner kind="success" message={success} onDismiss={() => setSuccess(null)} />
      {scope && !scope.loading && targets.length === 0 && (
        <FeedbackBanner
          kind="info"
          message="Para trasladar mercadería necesitas tener asignadas al menos dos sucursales. Se asignan en Usuarios."
        />
      )}

      <section className="mj-card">
        {loading && !list ? (
          <div className="mj-empty-state">Cargando traslados…</div>
        ) : !list || list.data.length === 0 ? (
          <div className="mj-empty-state">
            <h3>Todavía no hay traslados</h3>
            <p>Con «Nuevo traslado» el stock baja en una sucursal y sube en la otra al mismo tiempo.</p>
          </div>
        ) : (
          <>
            <div className="mj-table-wrap">
              <table className="mj-table mj-stack-table mj-receipts-table">
                <thead>
                  <tr>
                    <th>Traslado</th>
                    <th>Sale de</th>
                    <th>Llega a</th>
                    <th className="is-num">Productos</th>
                    <th className="is-num">Unidades</th>
                    <th>
                      <span className="mj-sr-only">Acción</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.map((t) => (
                    <tr key={t.id}>
                      <td className="is-stack-title">
                        <div>
                          <strong>#{t.id}</strong> · {formatServerDateTime(t.created_at)}
                          <div className="mj-product-cell-meta">{[t.user_name, t.note].filter(Boolean).join(' · ')}</div>
                        </div>
                      </td>
                      <td data-label="Sale de">{t.from_branch_name}</td>
                      <td data-label="Llega a">{t.to_branch_name}</td>
                      <td data-label="Productos" className="is-num">
                        {formatUnits(t.line_count)}
                      </td>
                      <td data-label="Unidades" className="is-num">
                        {formatUnits(t.total_units)}
                      </td>
                      <td className="is-stack-actions" style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="mj-btn mj-btn-secondary mj-btn-sm"
                          onClick={() => void open(t.id)}
                          aria-label={`Ver traslado #${t.id}`}
                        >
                          Ver
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {list.last_page > 1 && (
              <nav className="mj-receipts-pager" aria-label="Páginas de traslados">
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost mj-btn-sm"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Anterior
                </button>
                <span>
                  Página {list.current_page} de {list.last_page}
                </span>
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost mj-btn-sm"
                  disabled={page >= list.last_page || loading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Siguiente
                </button>
              </nav>
            )}
          </>
        )}
      </section>

      {detail && <TransferDetail transfer={detail} onClose={() => setDetail(null)} />}
      {creating && branchId !== null && branch && (
        <NewTransfer
          from={branch}
          targets={targets}
          onClose={() => setCreating(false)}
          onCreated={(t) => {
            setCreating(false);
            setSuccess(
              `Traslado #${t.id} registrado: ${formatUnits(t.total_units)} u. pasaron de ${t.from_branch_name} a ${t.to_branch_name}.`,
            );
            if (page === 1) void load();
            else setPage(1);
          }}
        />
      )}
    </div>
  );
}

function TransferDetail({ transfer, onClose }: { transfer: StockTransferDetail; onClose: () => void }) {
  return (
    <AdminDialog titleId="transfer-title" title={`Traslado #${transfer.id}`} onClose={onClose} className="mj-receipt-modal">
      <div className="mj-modal-body">
        <p className="mj-transfer-route">
          <strong>{transfer.from_branch_name}</strong> → <strong>{transfer.to_branch_name}</strong>
          <span>
            {formatServerDateTime(transfer.created_at)} · {transfer.user_name}
          </span>
        </p>
        {transfer.note && <p className="mj-receipt-note">{transfer.note}</p>}
        <ul className="mj-count-recent">
          {transfer.lines.map((l) => (
            <li key={l.product_id}>
              <div className="mj-count-row-main">
                <span className="mj-receipt-result-name">{l.name}</span>
                <span className="mj-count-row-meta">{l.sku}</span>
              </div>
              <strong className="mj-lookup-stock">{formatUnits(l.units)} u.</strong>
            </li>
          ))}
        </ul>
      </div>
      <div className="mj-modal-footer">
        <button type="button" className="mj-btn mj-btn-primary" onClick={onClose}>
          Cerrar
        </button>
      </div>
    </AdminDialog>
  );
}

interface Line {
  productId: number;
  sku: string;
  name: string;
  /** null: ilimitado, no hay tope. */
  available: number | null;
  units: string;
}

function parseUnits(line: Line): number | null {
  const n = /^\d{1,6}$/.test(line.units.trim()) ? Number(line.units.trim()) : 0;
  return n >= 1 && (line.available === null || n <= line.available) ? n : null;
}

function NewTransfer({
  from,
  targets,
  onClose,
  onCreated,
}: {
  from: Branch;
  targets: Branch[];
  onClose: () => void;
  onCreated: (t: StockTransferDetail) => void;
}) {
  const [to, setTo] = useState(String(targets.length === 1 ? targets[0].id : ''));
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const keyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const dirty = lines.length > 0 || note.trim() !== '';
  const total = lines.reduce((sum, l) => sum + (parseUnits(l) ?? 0), 0);

  useEffect(() => {
    setNavigationGuard('new-transfer', dirty ? 'Tienes un traslado sin registrar. ¿Salir y descartarlo?' : null);
    return () => setNavigationGuard('new-transfer', null);
  }, [dirty]);

  function add(p: AdminProduct) {
    setError(null);
    const available = p.stock?.mode === 'unlimited' ? null : (p.stock?.units ?? 0);
    if (available === 0) {
      setError(`«${p.name}» no tiene unidades en ${from.name}.`);
      return;
    }
    if (lines.length >= MAX_LINES) {
      setError(`Un traslado admite hasta ${MAX_LINES} productos.`);
      return;
    }
    setLines((prev) =>
      prev.some((l) => l.productId === p.id)
        ? prev.map((l) => (l.productId === p.id ? { ...l, units: String((Number(l.units) || 0) + 1) } : l))
        : [...prev, { productId: p.id, sku: p.sku, name: p.name, available, units: '1' }],
    );
  }

  async function submit() {
    if (!to) {
      setError('Elige a qué sucursal llega.');
      return;
    }
    const invalid = lines.find((l) => parseUnits(l) === null);
    if (invalid) {
      setError(`Revisa las unidades de «${invalid.name}».`);
      return;
    }
    const payload = {
      to_branch_id: Number(to),
      note: note.trim() || null,
      lines: lines.map((l) => ({ sku: l.sku, units: parseUnits(l) as number })),
    };
    // Misma clave para el mismo contenido: reintentar no mueve el stock dos veces.
    const fingerprint = JSON.stringify(payload);
    if (keyRef.current?.fingerprint !== fingerprint) keyRef.current = { fingerprint, key: generateIdempotencyKey('trs') };
    setSaving(true);
    setError(null);
    try {
      onCreated(await createStockTransfer(from.id, payload, keyRef.current.key));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo registrar el traslado. Intenta de nuevo.');
      setSaving(false);
    }
  }

  return (
    <AdminDialog
      titleId="new-transfer-title"
      title="Nuevo traslado"
      onClose={onClose}
      busy={saving}
      dirty={dirty}
      className="mj-modal-xl mj-receipt-modal"
    >
      <div className="mj-modal-body">
        <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
        <div className="mj-transfer-head">
          <div className="mj-field">
            <span className="mj-label">Sale de</span>
            <div className="mj-transfer-from">{from.name}</div>
          </div>
          <div className="mj-field">
            <label className="mj-label" htmlFor="transfer-to">
              Llega a
            </label>
            <select id="transfer-to" className="mj-select" value={to} onChange={(e) => setTo(e.target.value)} disabled={saving}>
              {targets.length > 1 && <option value="">Elige la sucursal</option>}
              {targets.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <ProductLookup id="transfer-lookup" label="Agregar producto" branchId={from.id} disabled={saving} onPick={add} />

        {lines.length === 0 ? (
          <div className="mj-empty-state mj-receipt-empty">Escanea o busca lo que vas a enviar.</div>
        ) : (
          <ul className="mj-count-recent">
            {lines.map((l) => {
              const invalid = parseUnits(l) === null;
              return (
                <li key={l.productId}>
                  <div className="mj-count-row-main">
                    <span className="mj-receipt-result-name">{l.name}</span>
                    <span className={`mj-count-row-meta ${invalid ? 'is-error' : ''}`}>
                      {l.sku} · {l.available === null ? 'Ilimitado' : `Hay ${formatUnits(l.available)} u.`}
                    </span>
                  </div>
                  <input
                    className={`mj-input mj-receipt-qty ${invalid ? 'has-error' : ''}`}
                    inputMode="numeric"
                    aria-label={`Unidades de ${l.name}`}
                    aria-invalid={invalid || undefined}
                    value={l.units}
                    maxLength={6}
                    onChange={(e) =>
                      setLines((prev) => prev.map((x) => (x.productId === l.productId ? { ...x, units: e.target.value } : x)))
                    }
                    disabled={saving}
                  />
                  <button
                    type="button"
                    className="mj-btn mj-btn-ghost mj-btn-sm mj-receipt-remove"
                    aria-label={`Quitar ${l.name}`}
                    onClick={() => setLines((prev) => prev.filter((x) => x.productId !== l.productId))}
                    disabled={saving}
                  >
                    <TrashIcon />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="mj-field">
          <label className="mj-label" htmlFor="transfer-note">
            Nota
          </label>
          <input
            id="transfer-note"
            className="mj-input"
            maxLength={200}
            placeholder="Opcional: quién lo lleva, motivo"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={saving}
          />
        </div>
      </div>
      <div className="mj-modal-footer is-sticky mj-receipt-footer">
        <div className="mj-receipt-total" aria-live="polite">
          <strong>{formatUnits(total)} u.</strong> en {lines.length} {lines.length === 1 ? 'producto' : 'productos'}
        </div>
        <button
          type="button"
          className="mj-btn mj-btn-ghost"
          onClick={() => {
            if (confirmDiscard(dirty)) onClose();
          }}
          disabled={saving}
        >
          Cancelar
        </button>
        <button
          type="button"
          className="mj-btn mj-btn-primary"
          onClick={() => void submit()}
          disabled={saving || lines.length === 0}
        >
          {saving ? 'Registrando…' : 'Registrar traslado'}
        </button>
      </div>
    </AdminDialog>
  );
}
