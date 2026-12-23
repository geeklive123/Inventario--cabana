import React, { useMemo, useRef, useState } from 'react';
import {
  confirmAdminProductPricesExcel,
  downloadAdminProductPricesExcel,
  previewAdminProductPricesExcel,
} from '../api/client';
import { ApiError } from '../api/errors';
import type {
  PriceExcelConfirmItemPayload,
  PriceExcelFieldAction,
  PriceExcelPreviewResponse,
  PriceExcelPreviewRow,
} from '../types/api';
import { formatNullableCents } from '../utils/money';
import {
  applyAutomaticRetailFloorPreview,
  calculateCostBsCentsPreview,
  calculateSaleBsCentsPreview,
  calculateWholesaleBsCentsPreview,
  DEFAULT_MIN_WHOLESALE_MARGIN_CENTS,
  formatUsdCents,
} from '../utils/usdPricing';
import { AdminDialog } from './AdminDialog';
import { WarningIcon } from './AdminIcons';
import { FeedbackBanner } from './FeedbackBanner';
import { CheckCircleIcon, ImportReviewIcon } from './Icons';

interface BulkPriceExcelToolsProps {
  onImportConfirmed: (updatedCount: number) => void;
  disabled?: boolean;
}

interface ExplicitClearOverrides {
  cost?: boolean;
  retail?: boolean;
  wholesale?: boolean;
}

export function BulkPriceExcelTools({
  onImportConfirmed,
  disabled = false,
}: BulkPriceExcelToolsProps) {
  const [exporting, setExporting] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<PriceExcelPreviewResponse | null>(null);
  const [clearOverrides, setClearOverrides] = useState<Record<number, ExplicitClearOverrides>>({});
  const [note, setNote] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function handleExportClick() {
    if (exporting || disabled) return;
    setExporting(true);
    setErrorMsg(null);
    try {
      const { blob, filename } = await downloadAdminProductPricesExcel();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      window.alert(
        err instanceof ApiError
          ? err.message
          : 'No se pudo exportar la plantilla Excel.',
      );
    } finally {
      setExporting(false);
    }
  }

  function openImportDialog() {
    setErrorMsg(null);
    setPreview(null);
    setClearOverrides({});
    setSelectedFileName(null);
    setNote('');
    setModalOpen(true);
  }

  async function handleFileSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!/\.xlsx$/i.test(file.name)) {
      setErrorMsg('Selecciona un archivo Excel con extensión .xlsx.');
      return;
    }

    setSelectedFileName(file.name);
    setErrorMsg(null);
    setPreview(null);
    setClearOverrides({});
    setUploading(true);

    try {
      const res = await previewAdminProductPricesExcel(file);
      setPreview(res);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : 'No se pudo procesar la vista previa del archivo Excel.',
      );
    } finally {
      setUploading(false);
    }
  }

  function toggleExplicitClear(
    excelRow: number,
    field: 'cost' | 'retail' | 'wholesale',
    checked: boolean,
  ) {
    setClearOverrides((prev) => ({
      ...prev,
      [excelRow]: {
        ...(prev[excelRow] ?? {}),
        [field]: checked,
      },
    }));
  }

  const evaluatedRows = useMemo(() => {
    if (!preview) return [];
    const purchaseRate = preview.rates.purchase.rate_scaled;
    const retailRate = preview.rates.retail.rate_scaled;
    const wholesaleRate = preview.rates.wholesale.rate_scaled;
    const minMarginCents =
      preview.min_wholesale_margin?.margin_cents ?? DEFAULT_MIN_WHOLESALE_MARGIN_CENTS;

    return preview.rows.map((row) => {
      const ov = clearOverrides[row.excel_row] ?? {};

      const costAction: PriceExcelFieldAction = ov.cost ? 'clear' : row.cost_action;
      const retailAction: PriceExcelFieldAction = ov.retail ? 'clear' : row.retail_action;
      const wholesaleAction: PriceExcelFieldAction = ov.wholesale ? 'clear' : row.wholesale_action;

      const nextCostUsd = costAction === 'clear' ? null : row.proposed.cost_usd_cents;
      const nextRetailUsd = retailAction === 'clear' ? null : row.proposed.retail_usd_cents;
      const nextWholesaleUsd =
        wholesaleAction === 'clear' ? null : row.proposed.wholesale_usd_cents;

      const nextCostBs =
        costAction === 'clear'
          ? null
          : nextCostUsd !== null
            ? calculateCostBsCentsPreview(nextCostUsd, purchaseRate)
            : row.current.cost_cents;
      const nextWholesaleBs =
        wholesaleAction === 'clear'
          ? null
          : nextWholesaleUsd !== null
            ? calculateWholesaleBsCentsPreview(
                nextWholesaleUsd,
                wholesaleRate,
                nextCostBs,
                minMarginCents,
              )
            : row.current.wholesale_cents;
      const nextRetailBs =
        retailAction === 'clear'
          ? null
          : nextRetailUsd !== null
            ? nextWholesaleUsd !== null
              ? applyAutomaticRetailFloorPreview(
                  calculateSaleBsCentsPreview(nextRetailUsd, retailRate),
                  nextWholesaleBs,
                )
              : calculateSaleBsCentsPreview(nextRetailUsd, retailRate)
            : row.current.retail_cents;

      const changed =
        row.status !== 'error' &&
        row.product_id !== null &&
        (nextCostUsd !== row.current.cost_usd_cents ||
          nextRetailUsd !== row.current.retail_usd_cents ||
          nextWholesaleUsd !== row.current.wholesale_usd_cents ||
          nextCostBs !== row.current.cost_cents ||
          nextRetailBs !== row.current.retail_cents ||
          nextWholesaleBs !== row.current.wholesale_cents);

      return {
        row,
        costAction,
        retailAction,
        wholesaleAction,
        nextCostUsd,
        nextRetailUsd,
        nextWholesaleUsd,
        nextCostBs,
        nextRetailBs,
        nextWholesaleBs,
        changed,
      };
    });
  }, [preview, clearOverrides]);

  const readyRows = useMemo(
    () => evaluatedRows.filter((item) => item.row.status !== 'error' && item.changed),
    [evaluatedRows],
  );

  const canConfirmImport =
    preview !== null && preview.summary.errors === 0 && readyRows.length > 0 && !confirming;

  async function handleConfirmImport() {
    if (!canConfirmImport) return;
    setConfirming(true);
    setErrorMsg(null);
    try {
      const items: PriceExcelConfirmItemPayload[] = readyRows.map((entry) => ({
        product_id: entry.row.product_id as number,
        sku: entry.row.sku,
        expected_pricing_version: entry.row.expected_pricing_version ?? 1,
        cost_action: entry.costAction,
        retail_action: entry.retailAction,
        wholesale_action: entry.wholesaleAction,
        cost_usd_cents: entry.costAction === 'set' ? entry.nextCostUsd : null,
        retail_usd_cents: entry.retailAction === 'set' ? entry.nextRetailUsd : null,
        wholesale_usd_cents: entry.wholesaleAction === 'set' ? entry.nextWholesaleUsd : null,
      }));

      const res = await confirmAdminProductPricesExcel({
        items,
        note: note.trim() || (selectedFileName ? `Importación Excel: ${selectedFileName}` : null),
      });

      setModalOpen(false);
      onImportConfirmed(res.updated_count);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : 'No se pudo confirmar la importación de precios.',
      );
    } finally {
      setConfirming(false);
    }
  }

  function renderFieldTransition(
    row: PriceExcelPreviewRow,
    field: 'cost' | 'retail' | 'wholesale',
    action: PriceExcelFieldAction,
    nextUsd: number | null,
    nextBs: number | null,
  ) {
    const currentUsd =
      field === 'cost'
        ? row.current.cost_usd_cents
        : field === 'retail'
          ? row.current.retail_usd_cents
          : row.current.wholesale_usd_cents;
    const currentBs =
      field === 'cost'
        ? row.current.cost_cents
        : field === 'retail'
          ? row.current.retail_cents
          : row.current.wholesale_cents;
    const hasCurrentPrice = currentUsd !== null || currentBs !== null;
    const explicitChecked = Boolean(clearOverrides[row.excel_row]?.[field]);

    return (
      <div style={{ fontSize: 11.5, lineHeight: 1.35 }}>
        {action === 'clear' ? (
          <span className="mj-badge mj-badge-danger" style={{ fontSize: 11 }}>
            Eliminar → Pendiente
          </span>
        ) : action === 'set' ? (
          <div>
            <strong>{formatUsdCents(nextUsd)}</strong> →{' '}
            <span style={{ fontWeight: 800, color: '#007EBA' }}>
              {formatNullableCents(nextBs, '—')}
            </span>
          </div>
        ) : (
          <span style={{ color: 'var(--mj-ink-muted)' }}>
            Conservar ({currentUsd !== null ? formatUsdCents(currentUsd) : formatNullableCents(currentBs, 'Sin precio')})
          </span>
        )}

        {row.status !== 'error' && row.product_id !== null && hasCurrentPrice && action !== 'set' && (
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              marginTop: 3,
              fontSize: 11,
              color: 'var(--mj-ink-secondary)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={explicitChecked}
              onChange={(e) => toggleExplicitClear(row.excel_row, field, e.target.checked)}
            />
            <span>Eliminar precio</span>
          </label>
        )}
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        className="mj-btn mj-btn-secondary mj-btn-sm"
        onClick={() => void handleExportClick()}
        disabled={exporting || disabled}
      >
        <ImportReviewIcon size={16} />
        <span>{exporting ? 'Exportando…' : 'Exportar Excel (.xlsx)'}</span>
      </button>

      <button
        type="button"
        className="mj-btn mj-btn-secondary mj-btn-sm"
        onClick={openImportDialog}
        disabled={disabled}
      >
        <ImportReviewIcon size={16} />
        <span>Importar precios Excel</span>
      </button>

      {modalOpen && (
        <AdminDialog
          titleId="excel-prices-import-title"
          title="Importar precios USD desde plantilla Excel (.xlsx)"
          onClose={() => {
            if (!uploading && !confirming) setModalOpen(false);
          }}
          busy={uploading || confirming}
          className="mj-modal-lg"
        >
          <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />

          <div style={{ display: 'grid', gap: 12 }}>
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: '#F8FAFC',
                border: '1px solid var(--mj-border)',
                fontSize: 12.5,
              }}
            >
              <div>
                <strong>Reglas seguras de importación:</strong>
              </div>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                <li>Actualiza únicamente por <strong>SKU exacto</strong> (respeta ceros iniciales y espacios). Nunca crea productos nuevos ni altera nombres, fotos o existencias.</li>
                <li>Las celdas de precios vacías <strong>conservan el precio existente</strong>. Para eliminar un precio escribe <code>BORRAR</code> o marca «Eliminar precio» en la vista previa.</li>
                <li>Los precios en Bs se calculan con los tipos de cambio vigentes.</li>
              </ul>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                style={{ display: 'none' }}
                aria-label="Seleccionar archivo Excel de precios USD"
                onChange={(e) => void handleFileSelected(e)}
              />
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || confirming}
              >
                {uploading ? 'Analizando archivo Excel…' : 'Seleccionar archivo .xlsx'}
              </button>
              {selectedFileName && (
                <span style={{ fontSize: 13, fontWeight: 700 }}>{selectedFileName}</span>
              )}
            </div>

            {preview && (
              <>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                    gap: 8,
                  }}
                >
                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">Filas leídas</div>
                    <div className="mj-detail-box-value">{preview.summary.total_rows}</div>
                  </div>
                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">Por actualizar</div>
                    <div className="mj-detail-box-value" style={{ color: '#007EBA' }}>
                      {readyRows.length}
                    </div>
                  </div>
                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">Sin cambios</div>
                    <div className="mj-detail-box-value">{preview.summary.unchanged}</div>
                  </div>
                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">Filas con error</div>
                    <div
                      className="mj-detail-box-value"
                      style={{ color: preview.summary.errors > 0 ? '#DC2626' : '#16A34A' }}
                    >
                      {preview.summary.errors}
                    </div>
                  </div>
                </div>

                {preview.summary.errors > 0 && (
                  <div
                    role="alert"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: '#FEF2F2',
                      border: '1px solid #FCA5A5',
                      color: '#991B1B',
                      fontSize: 12.5,
                    }}
                  >
                    <strong>El archivo contiene {preview.summary.errors} filas con error</strong> (SKUs duplicados: {preview.summary.duplicate_rows} · SKUs inexistentes: {preview.summary.missing_products}). Corrige el archivo Excel y vuelve a cargarlo para habilitar la confirmación.
                  </div>
                )}

                <div className="mj-table-wrap" style={{ maxHeight: 330, overflow: 'auto' }}>
                  <table className="mj-table" style={{ fontSize: 12 }}>
                    <thead>
                      <tr>
                        <th>Fila</th>
                        <th>SKU exacto</th>
                        <th>Producto</th>
                        <th>COSTO_COMPRA_USD → Bs</th>
                        <th>PRECIO_PUBLICO_USD → Bs</th>
                        <th>PRECIO_MAYORISTA_USD → Bs</th>
                        <th>Validación</th>
                      </tr>
                    </thead>
                    <tbody>
                      {evaluatedRows.map((entry) => {
                        const { row } = entry;
                        return (
                          <tr
                            key={`${row.excel_row}-${row.sku}`}
                            style={{
                              background:
                                row.status === 'error'
                                  ? '#FEF2F2'
                                  : entry.changed
                                    ? '#F0FDF4'
                                    : undefined,
                            }}
                          >
                            <td>#{row.excel_row}</td>
                            <td>
                              <span
                                className="mj-sku-pill"
                                style={{ whiteSpace: 'pre' }}
                                title={`SKU exacto: "${row.sku}"`}
                              >
                                {row.sku || '—'}
                              </span>
                            </td>
                            <td>{row.product_name || '—'}</td>
                            <td>
                              {renderFieldTransition(
                                row,
                                'cost',
                                entry.costAction,
                                entry.nextCostUsd,
                                entry.nextCostBs,
                              )}
                            </td>
                            <td>
                              {renderFieldTransition(
                                row,
                                'retail',
                                entry.retailAction,
                                entry.nextRetailUsd,
                                entry.nextRetailBs,
                              )}
                            </td>
                            <td>
                              {renderFieldTransition(
                                row,
                                'wholesale',
                                entry.wholesaleAction,
                                entry.nextWholesaleUsd,
                                entry.nextWholesaleBs,
                              )}
                            </td>
                            <td>
                              {row.status === 'error' ? (
                                <div style={{ color: '#DC2626', fontWeight: 600 }}>
                                  {row.errors.map((errText, i) => (
                                    <div key={i}>
                                      <WarningIcon /> {errText}
                                    </div>
                                  ))}
                                </div>
                              ) : entry.changed ? (
                                <span className="mj-badge mj-badge-success">Lista para guardar</span>
                              ) : (
                                <span className="mj-badge mj-badge-neutral">Sin cambios</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {preview.summary.errors === 0 && readyRows.length > 0 && (
                  <div className="mj-field">
                    <label className="mj-label" htmlFor="excel-import-note">
                      Observación de auditoría (opcional)
                    </label>
                    <input
                      id="excel-import-note"
                      type="text"
                      className="mj-input"
                      maxLength={255}
                      placeholder="Ej. Actualización de precios USD desde plantilla Excel"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      disabled={confirming}
                    />
                  </div>
                )}
              </>
            )}

            <div className="mj-modal-footer">
              <button
                type="button"
                className="mj-btn mj-btn-ghost"
                onClick={() => setModalOpen(false)}
                disabled={uploading || confirming}
              >
                Cerrar
              </button>
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                disabled={!canConfirmImport}
                onClick={() => void handleConfirmImport()}
              >
                <CheckCircleIcon size={16} />
                <span>
                  {confirming
                    ? 'Importando precios…'
                    : `Confirmar importación (${readyRows.length})`}
                </span>
              </button>
            </div>
          </div>
        </AdminDialog>
      )}
    </>
  );
}
