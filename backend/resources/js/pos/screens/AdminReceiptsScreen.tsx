import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  correctPurchaseReceipt,
  createPurchaseReceipt,
  deletePurchaseReceiptFile,
  getPurchaseReceipt,
  listAdminProducts,
  listPurchaseReceipts,
  uploadPurchaseReceiptFile,
} from '../api/client';
import { ApiError } from '../api/errors';
import { AdminDialog } from '../components/AdminDialog';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { PlusIcon, RefreshIcon, SearchIcon, TrashIcon } from '../components/Icons';
import { useAdminBranch } from '../hooks/adminBranch';
import { confirmDiscard } from '../hooks/useDialog';
import type {
  AdminProduct,
  PurchaseReceiptDetail,
  PurchaseReceiptList,
  PurchaseReceiptSummary,
} from '../types/api';
import { centsToDecimalInput, formatCentsToBolivianos, parseMoneyInput } from '../utils/money';

const PER_PAGE = 25;
const MAX_LINES = 300;

interface DraftLine {
  key: string;
  productId: number;
  sku: string;
  name: string;
  imageUrl: string | null;
  units: string;
  costBs: string;
  previousCostCents: number | null;
}

interface DraftHeader {
  supplier: string;
  container: string;
  document: string;
  note: string;
}

const EMPTY_HEADER: DraftHeader = { supplier: '', container: '', document: '', note: '' };

const dateFormat = new Intl.DateTimeFormat('es-BO', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dateFormat.format(d);
}

const unitsFormat = new Intl.NumberFormat('es-BO');

function lineUnits(line: DraftLine): number | null {
  const raw = line.units.trim();
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= 1_000_000 ? n : null;
}

function lineCost(line: DraftLine): { cents: number | null; error: string | null } {
  if (!line.costBs.trim()) return { cents: null, error: null };
  return parseMoneyInput(line.costBs);
}

/** Recepción de mercadería: lo que llega en cada contenedor o pedido suma stock a la sucursal. */
export function AdminReceiptsScreen() {
  const scope = useAdminBranch();
  const branchId = scope?.branchId ?? null;
  const branchName = scope?.branch?.name ?? 'la sucursal';

  const [list, setList] = useState<PurchaseReceiptList | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [detail, setDetail] = useState<PurchaseReceiptDetail | null>(null);
  const [detailLoadingId, setDetailLoadingId] = useState<number | null>(null);

  const [formOpen, setFormOpen] = useState(false);

  const load = useCallback(async () => {
    if (branchId === null) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      setList(await listPurchaseReceipts({ branchId, q: query, page, perPage: PER_PAGE }));
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'No se pudieron cargar las recepciones.');
    } finally {
      setLoading(false);
    }
  }, [branchId, page, query]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [branchId, query]);

  async function openDetail(r: PurchaseReceiptSummary) {
    if (branchId === null) return;
    setDetailLoadingId(r.id);
    try {
      setDetail(await getPurchaseReceipt(branchId, r.id));
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'No se pudo abrir la recepción.');
    } finally {
      setDetailLoadingId(null);
    }
  }

  const totals = list?.totals;

  return (
    <div className="mj-receipts">
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Recepciones</h1>
          <p className="mj-page-subtitle">
            Registra la mercadería que llega a {branchName}: cada recepción suma stock y queda con
            su contenedor y proveedor.
          </p>
        </div>
        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshIcon size={16} />
            Actualizar
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-primary"
            onClick={() => setFormOpen(true)}
            disabled={branchId === null}
          >
            <PlusIcon size={16} />
            Nueva recepción
          </button>
        </div>
      </div>

      {errorMsg && (
        <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      )}
      {successMsg && (
        <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />
      )}

      {totals && (
        <div className="mj-stats-grid mj-receipts-stats">
          <div className="mj-stat-card">
            <span className="mj-stat-label">Recepciones</span>
            <span className="mj-stat-value">{unitsFormat.format(totals.receipts)}</span>
          </div>
          <div className="mj-stat-card">
            <span className="mj-stat-label">Contenedores</span>
            <span className="mj-stat-value">{unitsFormat.format(totals.containers)}</span>
          </div>
          <div className="mj-stat-card">
            <span className="mj-stat-label">Unidades recibidas</span>
            <span className="mj-stat-value">{unitsFormat.format(totals.units)}</span>
          </div>
        </div>
      )}

      <section className="mj-card">
        <form
          className="mj-receipts-search"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(searchInput.trim());
          }}
        >
          <input
            type="search"
            className="mj-input"
            placeholder="Contenedor, proveedor o SKU"
            aria-label="Buscar recepciones"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          <button type="submit" className="mj-btn mj-btn-primary">
            <SearchIcon size={16} />
            Buscar
          </button>
        </form>

        {loading && !list ? (
          <div className="mj-empty-state">
            <span className="mj-spinner" aria-hidden="true" /> Cargando recepciones…
          </div>
        ) : list && list.data.length === 0 ? (
          <div className="mj-empty-state">
            {query
              ? 'No hay recepciones con esa búsqueda.'
              : 'Todavía no hay recepciones en esta sucursal. Registra la primera cuando llegue mercadería.'}
          </div>
        ) : (
          list && (
            <div className="mj-table-wrap">
              <table className="mj-table mj-stack-table mj-receipts-table">
                <thead>
                  <tr>
                    <th scope="col">Fecha</th>
                    <th scope="col">Contenedor</th>
                    <th scope="col">Proveedor</th>
                    <th scope="col">Documento</th>
                    <th scope="col" className="is-num">
                      Productos
                    </th>
                    <th scope="col" className="is-num">
                      Unidades
                    </th>
                    <th scope="col" className="is-num">
                      Costo total
                    </th>
                    <th scope="col">
                      <span className="mj-sr-only">Acción</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.map((r) => (
                    <tr key={r.id}>
                      <td data-label="Fecha">
                        <div>{formatDate(r.received_at)}</div>
                        <div className="mj-product-cell-meta">
                          {r.source === 'migrated' ? 'Sistema anterior' : (r.user_name ?? '—')}
                        </div>
                      </td>
                      <td data-label="Contenedor">
                        {r.container ? <span className="mj-receipt-chip">{r.container}</span> : '—'}
                      </td>
                      <td data-label="Proveedor">{r.supplier ?? '—'}</td>
                      <td data-label="Documento">{r.document ?? '—'}</td>
                      <td data-label="Productos" className="is-num">
                        {r.line_count}
                      </td>
                      <td data-label="Unidades" className="is-num">
                        {unitsFormat.format(r.total_units)}
                      </td>
                      <td data-label="Costo total" className="is-num">
                        {r.total_cost_cents === null
                          ? '—'
                          : formatCentsToBolivianos(r.total_cost_cents)}
                      </td>
                      <td className="mj-receipt-action-cell">
                        <button
                          type="button"
                          className="mj-btn mj-btn-secondary mj-btn-sm"
                          onClick={() => void openDetail(r)}
                          disabled={detailLoadingId === r.id}
                          aria-label={`Ver recepción ${r.container ?? '#' + r.id}`}
                        >
                          {detailLoadingId === r.id ? 'Abriendo…' : 'Ver'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {list && list.last_page > 1 && (
          <nav className="mj-receipts-pager" aria-label="Páginas de recepciones">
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
      </section>

      {detail && branchId !== null && (
        <ReceiptDetailDialog
          receipt={detail}
          branchId={branchId}
          onClose={() => setDetail(null)}
          onChanged={(r) => {
            setDetail(r);
            void load();
          }}
        />
      )}

      {formOpen && branchId !== null && (
        <NewReceiptDialog
          branchId={branchId}
          branchName={branchName}
          onClose={() => setFormOpen(false)}
          onCreated={(r) => {
            setFormOpen(false);
            setSuccessMsg(
              `Recepción registrada: ${unitsFormat.format(r.total_units)} unidades de ${r.line_count} ${
                r.line_count === 1 ? 'producto' : 'productos'
              } sumadas al stock de ${branchName}.`,
            );
            setQuery('');
            setSearchInput('');
            setPage(1);
            void load();
          }}
        />
      )}
    </div>
  );
}

const CORRECTION_REASONS = ['Mal contado', 'Llegó dañado', 'Faltó mercadería', 'Error de digitación'];
const FILE_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ReceiptDetailDialog({
  receipt,
  branchId,
  onClose,
  onChanged,
}: {
  receipt: PurchaseReceiptDetail;
  branchId: number;
  onClose: () => void;
  onChanged: (receipt: PurchaseReceiptDetail) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [units, setUnits] = useState<Record<string, string>>({});
  const [reasonChoice, setReasonChoice] = useState(CORRECTION_REASONS[0]);
  const [reasonOther, setReasonOther] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deletingFileId, setDeletingFileId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const files = receipt.files ?? [];
  const corrections = receipt.corrections ?? [];
  const canCorrect = receipt.source !== 'migrated';

  const changedLines = receipt.lines.filter((l) => {
    const raw = units[l.sku];
    return raw !== undefined && /^\d{1,7}$/.test(raw.trim()) && Number(raw) !== l.units;
  });
  const invalidLine = receipt.lines.some((l) => {
    const raw = units[l.sku];
    if (raw === undefined || raw.trim() === '') return false;
    return !/^\d{1,7}$/.test(raw.trim());
  });
  const delta = changedLines.reduce((sum, l) => sum + (Number(units[l.sku]) - l.units), 0);
  const reason = reasonChoice === 'Otro' ? reasonOther.trim() : reasonChoice;
  const dirty = editing && (changedLines.length > 0 || reasonOther.trim() !== '');

  function startEditing() {
    setUnits(Object.fromEntries(receipt.lines.map((l) => [l.sku, String(l.units)])));
    setReasonChoice(CORRECTION_REASONS[0]);
    setReasonOther('');
    setError(null);
    setNotice(null);
    setEditing(true);
  }

  async function saveCorrection() {
    if (changedLines.length === 0 || invalidLine || reason === '') return;
    setSaving(true);
    setError(null);
    try {
      const updated = await correctPurchaseReceipt(branchId, receipt.id, {
        reason,
        lines: changedLines.map((l) => ({ sku: l.sku, units: Number(units[l.sku]) })),
      });
      onChanged(updated);
      setEditing(false);
      setNotice('Corrección guardada. El stock de la sucursal ya refleja las cantidades nuevas.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar la corrección.');
    } finally {
      setSaving(false);
    }
  }

  async function uploadFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      for (const file of Array.from(list)) {
        await uploadPurchaseReceiptFile(branchId, receipt.id, file);
      }
      onChanged(await getPurchaseReceipt(branchId, receipt.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo subir el archivo.');
      try {
        onChanged(await getPurchaseReceipt(branchId, receipt.id));
      } catch {
        /* se conserva la vista actual */
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function removeFile(fileId: number, name: string) {
    if (!window.confirm(`¿Quitar "${name}" de esta recepción?`)) return;
    setDeletingFileId(fileId);
    setError(null);
    try {
      await deletePurchaseReceiptFile(branchId, receipt.id, fileId);
      onChanged({ ...receipt, files: files.filter((f) => f.id !== fileId) });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo quitar el archivo.');
    } finally {
      setDeletingFileId(null);
    }
  }

  return (
    <AdminDialog
      titleId="receipt-detail-title"
      title={`Recepción ${receipt.container ? '· ' + receipt.container : '#' + receipt.id}`}
      onClose={onClose}
      busy={saving || uploading}
      dirty={dirty}
      className="mj-modal-xl mj-receipt-modal"
    >
      <div className="mj-modal-body">
        <dl className="mj-receipt-facts">
          <div>
            <dt>Fecha</dt>
            <dd>{formatDate(receipt.received_at)}</dd>
          </div>
          <div>
            <dt>Proveedor</dt>
            <dd>{receipt.supplier ?? '—'}</dd>
          </div>
          <div>
            <dt>Documento</dt>
            <dd>{receipt.document ?? '—'}</dd>
          </div>
          <div>
            <dt>Registró</dt>
            <dd>
              {receipt.source === 'migrated' ? 'Sistema anterior' : (receipt.user_name ?? '—')}
            </dd>
          </div>
        </dl>
        {receipt.source === 'migrated' && (
          <p className="mj-field-hint">
            Recepción importada del sistema anterior como historial: no volvió a sumar stock.
          </p>
        )}
        {receipt.note && <p className="mj-receipt-note">{receipt.note}</p>}
        <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
        <FeedbackBanner kind="success" message={notice} onDismiss={() => setNotice(null)} />

        {editing && (
          <div className="mj-receipt-correct-bar">
            <div className="mj-field">
              <label className="mj-label" htmlFor="receipt-correct-reason">
                Motivo de la corrección
              </label>
              <select
                id="receipt-correct-reason"
                className="mj-input"
                value={reasonChoice}
                onChange={(e) => setReasonChoice(e.target.value)}
                disabled={saving}
              >
                {CORRECTION_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
                <option value="Otro">Otro motivo</option>
              </select>
            </div>
            {reasonChoice === 'Otro' && (
              <div className="mj-field">
                <label className="mj-label" htmlFor="receipt-correct-other">
                  Describe el motivo
                </label>
                <input
                  id="receipt-correct-other"
                  className="mj-input"
                  maxLength={500}
                  value={reasonOther}
                  onChange={(e) => setReasonOther(e.target.value)}
                  disabled={saving}
                />
              </div>
            )}
            <p className="mj-field-hint">
              Escribe la cantidad que realmente llegó. La diferencia se suma o se resta del stock y queda
              registrada con tu nombre.
            </p>
          </div>
        )}

        <div className="mj-table-wrap">
          <table className="mj-table mj-stack-table">
            <thead>
              <tr>
                <th scope="col">Producto</th>
                <th scope="col" className="is-num">
                  Unidades
                </th>
                <th scope="col" className="is-num">
                  Costo unitario
                </th>
                <th scope="col" className="is-num">
                  Subtotal
                </th>
              </tr>
            </thead>
            <tbody>
              {receipt.lines.map((l) => {
                const raw = units[l.sku] ?? String(l.units);
                const shown = editing && /^\d{1,7}$/.test(raw.trim()) ? Number(raw) : l.units;
                const diff = shown - l.units;
                return (
                  <tr key={l.product_id}>
                    <td data-label="Producto">
                      <div className="mj-receipt-product">
                        {l.image_url ? (
                          <img src={l.image_url} alt="" loading="lazy" />
                        ) : (
                          <span className="mj-receipt-thumb-empty" aria-hidden="true" />
                        )}
                        <div>
                          <div className="mj-cart-name">{l.name}</div>
                          <span className="mj-sku-pill">{l.sku}</span>
                        </div>
                      </div>
                    </td>
                    <td data-label="Unidades" className="is-num">
                      {editing ? (
                        <div className="mj-receipt-correct-cell">
                          <input
                            className="mj-input mj-receipt-units"
                            inputMode="numeric"
                            aria-label={`Unidades que llegaron de ${l.sku}`}
                            value={raw}
                            onChange={(e) => setUnits((u) => ({ ...u, [l.sku]: e.target.value }))}
                            disabled={saving}
                          />
                          {diff !== 0 && (
                            <span className={diff > 0 ? 'mj-receipt-delta is-up' : 'mj-receipt-delta is-down'}>
                              {diff > 0 ? '+' : '−'}
                              {unitsFormat.format(Math.abs(diff))}
                            </span>
                          )}
                        </div>
                      ) : (
                        unitsFormat.format(l.units)
                      )}
                    </td>
                    <td data-label="Costo unitario" className="is-num">
                      {l.unit_cost_cents === null ? '—' : formatCentsToBolivianos(l.unit_cost_cents)}
                    </td>
                    <td data-label="Subtotal" className="is-num">
                      {l.unit_cost_cents === null
                        ? '—'
                        : formatCentsToBolivianos(l.unit_cost_cents * shown)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td className="is-num">{unitsFormat.format(receipt.total_units + (editing ? delta : 0))}</td>
                <td />
                <td className="is-num">
                  {editing
                    ? ''
                    : receipt.total_cost_cents === null
                      ? '—'
                      : formatCentsToBolivianos(receipt.total_cost_cents)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {!editing && (
          <section className="mj-receipt-section" aria-labelledby="receipt-files-title">
            <div className="mj-receipt-section-head">
              <h3 id="receipt-files-title">Factura y fotos</h3>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || files.length >= 12}
              >
                {uploading ? 'Subiendo…' : 'Adjuntar archivo'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept={FILE_ACCEPT}
                multiple
                className="mj-sr-only"
                tabIndex={-1}
                aria-label="Adjuntar factura o fotos"
                onChange={(e) => void uploadFiles(e.target.files)}
              />
            </div>
            {files.length === 0 ? (
              <p className="mj-field-hint">
                Sin archivos. Adjunta la factura, la guía o fotos del contenedor (JPG, PNG, WebP o PDF, hasta
                10 MB).
              </p>
            ) : (
              <ul className="mj-receipt-files">
                {files.map((f) => (
                  <li key={f.id}>
                    <a href={f.url} target="_blank" rel="noopener noreferrer" className="mj-receipt-file-link">
                      {f.is_image ? (
                        <img src={f.url} alt="" loading="lazy" />
                      ) : (
                        <span className="mj-receipt-file-pdf" aria-hidden="true">
                          PDF
                        </span>
                      )}
                      <span className="mj-receipt-file-name">{f.name}</span>
                      <span className="mj-receipt-file-meta">{formatBytes(f.size_bytes)}</span>
                    </a>
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm mj-receipt-remove"
                      onClick={() => void removeFile(f.id, f.name)}
                      disabled={deletingFileId === f.id}
                      aria-label={`Quitar ${f.name}`}
                    >
                      <TrashIcon />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {!editing && corrections.length > 0 && (
          <section className="mj-receipt-section" aria-labelledby="receipt-corrections-title">
            <div className="mj-receipt-section-head">
              <h3 id="receipt-corrections-title">Correcciones</h3>
            </div>
            <ol className="mj-receipt-corrections">
              {corrections.map((c) => (
                <li key={c.id}>
                  <div className="mj-receipt-correction-head">
                    <strong>{c.reason}</strong>
                    <span className={c.delta_units >= 0 ? 'mj-receipt-delta is-up' : 'mj-receipt-delta is-down'}>
                      {c.delta_units >= 0 ? '+' : '−'}
                      {unitsFormat.format(Math.abs(c.delta_units))} u.
                    </span>
                    <span className="mj-receipt-file-meta">
                      {formatDate(c.created_at)} · {c.user_name ?? '—'}
                    </span>
                  </div>
                  <ul>
                    {c.lines.map((l) => (
                      <li key={l.sku}>
                        <span className="mj-sku-pill">{l.sku}</span> {l.name}:{' '}
                        <span className="mj-tabular">
                          {unitsFormat.format(l.units_before)} → {unitsFormat.format(l.units_after)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
      <div className="mj-modal-footer">
        {editing ? (
          <>
            <button
              type="button"
              className="mj-btn mj-btn-ghost"
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="mj-btn mj-btn-primary"
              onClick={() => void saveCorrection()}
              disabled={saving || changedLines.length === 0 || invalidLine || reason === ''}
            >
              {saving
                ? 'Guardando…'
                : changedLines.length === 0
                  ? 'Guardar corrección'
                  : `Guardar corrección (${delta > 0 ? '+' : delta < 0 ? '−' : ''}${unitsFormat.format(Math.abs(delta))} u.)`}
            </button>
          </>
        ) : (
          <>
            {canCorrect && (
              <button type="button" className="mj-btn mj-btn-secondary" onClick={startEditing}>
                Corregir cantidades
              </button>
            )}
            <button type="button" className="mj-btn mj-btn-primary" onClick={onClose}>
              Cerrar
            </button>
          </>
        )}
      </div>
    </AdminDialog>
  );
}

interface NewReceiptDialogProps {
  branchId: number;
  branchName: string;
  onClose: () => void;
  onCreated: (receipt: PurchaseReceiptDetail) => void;
}

function NewReceiptDialog({ branchId, branchName, onClose, onCreated }: NewReceiptDialogProps) {
  const [header, setHeader] = useState<DraftHeader>(EMPTY_HEADER);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [updateCost, setUpdateCost] = useState(true);
  const [lookup, setLookup] = useState('');
  const [results, setResults] = useState<AdminProduct[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const lookupRef = useRef<HTMLInputElement>(null);

  const dirty =
    lines.length > 0 || Object.values(header).some((v) => v.trim() !== '') || lookup.trim() !== '';

  function addProduct(p: AdminProduct) {
    setLines((current) => {
      const existing = current.find((l) => l.productId === p.id);
      if (existing) {
        // Volver a escanear el mismo producto suma una unidad.
        return current.map((l) =>
          l.productId === p.id ? { ...l, units: String((lineUnits(l) ?? 0) + 1) } : l,
        );
      }
      if (current.length >= MAX_LINES) return current;
      return [
        ...current,
        {
          key: `${p.id}`,
          productId: p.id,
          sku: p.sku,
          name: p.name,
          imageUrl: p.image_urls[0] ?? null,
          units: '1',
          costBs: centsToDecimalInput(p.cost_cents),
          previousCostCents: p.cost_cents,
        },
      ];
    });
    setLookup('');
    setResults(null);
    setLookupError(null);
    lookupRef.current?.focus();
  }

  async function search() {
    const term = lookup.trim();
    if (!term) return;
    setSearching(true);
    setLookupError(null);
    try {
      const page = await listAdminProducts({ q: term, perPage: 8 });
      const exact = page.data.find((p) => p.sku === term);
      if (exact) {
        addProduct(exact);
        return;
      }
      if (page.data.length === 0) setLookupError(`No hay productos que coincidan con «${term}».`);
      setResults(page.data);
    } catch (err) {
      setLookupError(err instanceof ApiError ? err.message : 'No se pudo buscar el producto.');
    } finally {
      setSearching(false);
    }
  }

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setLines((current) => current.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setFieldErrors({});
  }

  const summary = useMemo(() => {
    let units = 0;
    let cost = 0;
    let allCosted = lines.length > 0;
    let invalid = false;
    for (const l of lines) {
      const u = lineUnits(l);
      const c = lineCost(l);
      if (u === null || c.error) invalid = true;
      units += u ?? 0;
      if (c.cents === null) allCosted = false;
      else cost += (u ?? 0) * c.cents;
    }
    return { units, cost: allCosted ? cost : null, invalid };
  }, [lines]);

  async function submit() {
    setError(null);
    if (lines.length === 0) {
      setError('Agrega al menos un producto.');
      return;
    }
    if (summary.invalid) {
      setError('Revisa las cantidades y los costos marcados.');
      return;
    }
    const opt = (v: string) => (v.trim() ? v.trim() : null);
    setSaving(true);
    try {
      const created = await createPurchaseReceipt(branchId, {
        supplier: opt(header.supplier),
        container: opt(header.container),
        document: opt(header.document),
        note: opt(header.note),
        update_cost: updateCost,
        lines: lines.map((l) => ({
          sku: l.sku,
          units: lineUnits(l) as number,
          unit_cost_cents: lineCost(l).cents,
        })),
      });
      onCreated(created);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setFieldErrors(err.fieldErrors ?? {});
      } else setError('No se pudo registrar la recepción.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminDialog
      titleId="new-receipt-title"
      title="Nueva recepción"
      onClose={onClose}
      busy={saving}
      dirty={dirty}
      className="mj-modal-xl mj-receipt-modal"
    >
      <div className="mj-modal-body">
        {error && <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />}

        <div className="mj-receipt-header-grid">
          <div className="mj-field">
            <label className="mj-label" htmlFor="rec-container">
              Contenedor o lote
            </label>
            <input
              id="rec-container"
              className="mj-input"
              placeholder="Ej.: 2026-12"
              maxLength={255}
              value={header.container}
              onChange={(e) => setHeader({ ...header, container: e.target.value })}
              disabled={saving}
            />
          </div>
          <div className="mj-field">
            <label className="mj-label" htmlFor="rec-supplier">
              Proveedor
            </label>
            <input
              id="rec-supplier"
              className="mj-input"
              maxLength={255}
              value={header.supplier}
              onChange={(e) => setHeader({ ...header, supplier: e.target.value })}
              disabled={saving}
            />
          </div>
          <div className="mj-field">
            <label className="mj-label" htmlFor="rec-document">
              Documento
            </label>
            <input
              id="rec-document"
              className="mj-input"
              placeholder="Orden, factura o póliza"
              maxLength={255}
              value={header.document}
              onChange={(e) => setHeader({ ...header, document: e.target.value })}
              disabled={saving}
            />
          </div>
        </div>

        <div className="mj-field">
          <label className="mj-label" htmlFor="rec-lookup">
            Agregar producto
          </label>
          <form
            className="mj-receipt-lookup"
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <input
              id="rec-lookup"
              ref={lookupRef}
              className="mj-input"
              placeholder="Escanea el SKU o escribe el nombre"
              value={lookup}
              onChange={(e) => {
                setLookup(e.target.value);
                setLookupError(null);
              }}
              disabled={saving || lines.length >= MAX_LINES}
              autoComplete="off"
            />
            <button
              type="submit"
              className="mj-btn mj-btn-secondary"
              disabled={saving || searching || !lookup.trim()}
            >
              <SearchIcon size={16} />
              {searching ? 'Buscando…' : 'Buscar'}
            </button>
          </form>
          {lookupError && <span className="mj-field-error">{lookupError}</span>}
          {results && results.length > 0 && (
            <ul className="mj-receipt-results" aria-label="Resultados de búsqueda">
              {results.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => addProduct(p)}>
                    {p.image_urls[0] ? (
                      <img src={p.image_urls[0]} alt="" loading="lazy" />
                    ) : (
                      <span className="mj-receipt-thumb-empty" aria-hidden="true" />
                    )}
                    <span className="mj-receipt-result-name">{p.name}</span>
                    <span className="mj-sku-pill">{p.sku}</span>
                    {!p.active && <span className="mj-badge mj-badge-neutral">Inactivo</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {lines.length === 0 ? (
          <div className="mj-empty-state mj-receipt-empty">
            Escanea o busca los productos que llegaron. Cada uno suma al stock de {branchName}.
          </div>
        ) : (
          <div className="mj-table-wrap">
            <table className="mj-table mj-stack-table mj-receipt-lines">
              <thead>
                <tr>
                  <th scope="col">Producto</th>
                  <th scope="col">Unidades</th>
                  <th scope="col">Costo unitario (Bs)</th>
                  <th scope="col" className="is-num">
                    Subtotal
                  </th>
                  <th scope="col">
                    <span className="mj-sr-only">Quitar</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => {
                  const u = lineUnits(l);
                  const c = lineCost(l);
                  const serverUnits = fieldErrors[`lines.${i}.units`];
                  const serverCost = fieldErrors[`lines.${i}.unit_cost_cents`];
                  const serverSku = fieldErrors[`lines.${i}.sku`];
                  return (
                    <tr key={l.key}>
                      <td data-label="Producto">
                        <div className="mj-receipt-product">
                          {l.imageUrl ? (
                            <img src={l.imageUrl} alt="" loading="lazy" />
                          ) : (
                            <span className="mj-receipt-thumb-empty" aria-hidden="true" />
                          )}
                          <div>
                            <div className="mj-cart-name">{l.name}</div>
                            <span className="mj-sku-pill">{l.sku}</span>
                            {serverSku && <span className="mj-field-error">{serverSku[0]}</span>}
                          </div>
                        </div>
                      </td>
                      <td data-label="Unidades">
                        <input
                          className={`mj-input mj-receipt-qty ${u === null || serverUnits ? 'has-error' : ''}`}
                          inputMode="numeric"
                          aria-label={`Unidades de ${l.name}`}
                          value={l.units}
                          maxLength={7}
                          onChange={(e) => updateLine(l.key, { units: e.target.value })}
                          disabled={saving}
                        />
                      </td>
                      <td data-label="Costo unitario">
                        <input
                          className={`mj-input mj-receipt-cost ${c.error || serverCost ? 'has-error' : ''}`}
                          inputMode="decimal"
                          aria-label={`Costo unitario de ${l.name}`}
                          placeholder="Sin costo"
                          value={l.costBs}
                          maxLength={20}
                          onChange={(e) => updateLine(l.key, { costBs: e.target.value })}
                          disabled={saving}
                        />
                        {l.previousCostCents !== null &&
                          c.cents !== null &&
                          c.cents !== l.previousCostCents && (
                            <span className="mj-field-hint">
                              Antes {formatCentsToBolivianos(l.previousCostCents)}
                            </span>
                          )}
                      </td>
                      <td data-label="Subtotal" className="is-num">
                        {u !== null && c.cents !== null
                          ? formatCentsToBolivianos(u * c.cents)
                          : '—'}
                      </td>
                      <td className="mj-receipt-action-cell">
                        <button
                          type="button"
                          className="mj-btn mj-btn-ghost mj-btn-sm mj-receipt-remove"
                          onClick={() =>
                            setLines((current) => current.filter((x) => x.key !== l.key))
                          }
                          aria-label={`Quitar ${l.name}`}
                          disabled={saving}
                        >
                          <TrashIcon />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="mj-receipt-bottom">
          <label className="mj-receipt-check">
            <input
              type="checkbox"
              checked={updateCost}
              onChange={(e) => setUpdateCost(e.target.checked)}
              disabled={saving}
            />
            Guardar estos costos como costo actual de cada producto
          </label>
          <div className="mj-field">
            <label className="mj-label" htmlFor="rec-note">
              Nota
            </label>
            <input
              id="rec-note"
              className="mj-input"
              maxLength={500}
              placeholder="Opcional: cajas dañadas, faltantes, etc."
              value={header.note}
              onChange={(e) => setHeader({ ...header, note: e.target.value })}
              disabled={saving}
            />
          </div>
        </div>
      </div>
      <div className="mj-modal-footer is-sticky mj-receipt-footer">
        <div className="mj-receipt-total" aria-live="polite">
          <strong>{unitsFormat.format(summary.units)} u.</strong> en {lines.length}{' '}
          {lines.length === 1 ? 'producto' : 'productos'}
          {summary.cost !== null && <> · {formatCentsToBolivianos(summary.cost)}</>}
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
          {saving ? 'Registrando…' : 'Registrar recepción'}
        </button>
      </div>
    </AdminDialog>
  );
}
