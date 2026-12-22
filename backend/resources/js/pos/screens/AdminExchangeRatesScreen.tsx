import React, { useCallback, useEffect, useState } from 'react';
import {
  getAdminExchangeRates,
  previewAdminExchangeRates,
  updateAdminExchangeRates,
} from '../api/client';
import { ApiError } from '../api/errors';
import { AdminDialog } from '../components/AdminDialog';
import { WarningIcon } from '../components/AdminIcons';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { CheckCircleIcon, PackageIcon, RefreshIcon, TagIcon } from '../components/Icons';
import type {
  AppScreen,
  ExchangeRateHistoryRecord,
  ExchangeRatesMap,
  ExchangeRatesPreviewResponse,
  ExchangeRateType,
  MinWholesaleMarginInfo,
} from '../types/api';
import { formatServerDateTime } from '../utils/datetime';
import { formatCentsToBolivianos } from '../utils/money';
import { setNavigationGuard } from '../utils/navigationGuard';

interface AdminExchangeRatesScreenProps {
  onNavigate: (screen: AppScreen) => void;
}

const FX_GUARD_KEY = 'admin-exchange-rates';

const DEFAULT_MIN_MARGIN: MinWholesaleMarginInfo = {
  margin_cents: 100,
  margin_decimal: '1.00',
  updated_at: null,
  updated_by_user_id: null,
  updated_by_user_name: null,
  floored_products_count: 0,
};

const RATE_DESCRIPTIONS: Record<
  ExchangeRateType,
  { title: string; formulaHint: string; fieldKey: string }
> = {
  purchase: {
    title: 'Compra',
    formulaHint: 'Calcula Costo de compra Bs conservando 2 decimales.',
    fieldKey: 'purchase_rate',
  },
  retail: {
    title: 'Público',
    formulaHint: 'Calcula Precio público Bs (1 a 2 u.) redondeando hacia arriba al boliviano entero.',
    fieldKey: 'retail_rate',
  },
  wholesale: {
    title: 'Mayorista',
    formulaHint: 'Calcula Precio mayorista Bs (desde 3 u.) redondeando hacia arriba al boliviano entero.',
    fieldKey: 'wholesale_rate',
  },
};

function formatUsdCents(cents: number): string {
  const whole = Math.trunc(cents / 100);
  const frac = String(Math.abs(cents % 100)).padStart(2, '0');
  return `USD ${whole}.${frac}`;
}

export function AdminExchangeRatesScreen({ onNavigate }: AdminExchangeRatesScreenProps) {
  const [rates, setRates] = useState<ExchangeRatesMap | null>(null);
  const [minMargin, setMinMargin] = useState<MinWholesaleMarginInfo>(DEFAULT_MIN_MARGIN);
  const [catalogSummary, setCatalogSummary] = useState<{
    total_products: number;
    usd_linked_products: number;
    legacy_or_unpriced_products: number;
  } | null>(null);
  const [history, setHistory] = useState<ExchangeRateHistoryRecord[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyLastPage, setHistoryLastPage] = useState(1);
  const [historyTotal, setHistoryTotal] = useState(0);

  const [purchaseInput, setPurchaseInput] = useState('');
  const [retailInput, setRetailInput] = useState('');
  const [wholesaleInput, setWholesaleInput] = useState('');
  const [minMarginInput, setMinMarginInput] = useState('1.00');
  const [noteInput, setNoteInput] = useState('');

  const [loading, setLoading] = useState(true);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [preview, setPreview] = useState<ExchangeRatesPreviewResponse | null>(null);

  const isDirty =
    rates !== null &&
    (purchaseInput.trim() !== rates.purchase.rate_decimal ||
      retailInput.trim() !== rates.retail.rate_decimal ||
      wholesaleInput.trim() !== rates.wholesale.rate_decimal ||
      minMarginInput.trim() !== minMargin.margin_decimal);

  useEffect(() => {
    setNavigationGuard(
      FX_GUARD_KEY,
      isDirty
        ? 'Tienes cambios de tipo de cambio o margen mayorista sin confirmar. ¿Salir y descartar los valores ingresados?'
        : null,
    );
    return () => setNavigationGuard(FX_GUARD_KEY, null);
  }, [isDirty]);

  const loadData = useCallback(async (targetPage = 1, resetInputs = true) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await getAdminExchangeRates(targetPage, 15);
      const nextMargin = res.min_wholesale_margin ?? DEFAULT_MIN_MARGIN;
      setRates(res.rates);
      setMinMargin(nextMargin);
      setCatalogSummary(res.catalog_summary);
      setHistory(res.history.data);
      setHistoryPage(res.history.current_page);
      setHistoryLastPage(Math.max(1, res.history.last_page));
      setHistoryTotal(res.history.total);
      if (resetInputs) {
        setPurchaseInput(res.rates.purchase.rate_decimal);
        setRetailInput(res.rates.retail.rate_decimal);
        setWholesaleInput(res.rates.wholesale.rate_decimal);
        setMinMarginInput(nextMargin.margin_decimal);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : 'No se pudo cargar la configuración de tipos de cambio.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(1, true);
  }, [loadData]);

  function handleResetInputs() {
    if (!rates) return;
    setPurchaseInput(rates.purchase.rate_decimal);
    setRetailInput(rates.retail.rate_decimal);
    setWholesaleInput(rates.wholesale.rate_decimal);
    setMinMarginInput(minMargin.margin_decimal);
    setNoteInput('');
    setFieldErrors({});
    setPreview(null);
  }

  async function handleRequestPreview(event: React.FormEvent) {
    event.preventDefault();
    if (previewLoading || saving) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setFieldErrors({});

    setPreviewLoading(true);
    try {
      const marginChangedLocally = minMarginInput.trim() !== minMargin.margin_decimal;
      const res = await previewAdminExchangeRates({
        purchase_rate: purchaseInput.trim(),
        retail_rate: retailInput.trim(),
        wholesale_rate: wholesaleInput.trim(),
        ...(marginChangedLocally || minMarginInput.trim() !== ''
          ? { min_wholesale_margin_bs: minMarginInput.trim() }
          : {}),
      });
      if (!res.has_changes) {
        setErrorMsg(
          'Los tipos de cambio y el margen mínimo mayorista coinciden con los valores vigentes. Modifica al menos uno para previsualizar.',
        );
        return;
      }
      setPreview(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudo calcular la vista previa del impacto.');
      }
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleConfirmApply() {
    if (saving || !preview) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await updateAdminExchangeRates({
        purchase_rate: purchaseInput.trim(),
        retail_rate: retailInput.trim(),
        wholesale_rate: wholesaleInput.trim(),
        ...(minMarginInput.trim() !== ''
          ? { min_wholesale_margin_bs: minMarginInput.trim() }
          : {}),
        note: noteInput.trim() || null,
        expected_previous_scaled: preview.expected_previous_scaled,
        ...(preview.expected_previous_margin_cents !== undefined
          ? { expected_previous_margin_cents: preview.expected_previous_margin_cents }
          : {}),
      });
      const nextMargin = res.min_wholesale_margin ?? DEFAULT_MIN_MARGIN;
      setRates(res.rates);
      setMinMargin(nextMargin);
      setCatalogSummary(res.catalog_summary);
      setHistory(res.history.data);
      setHistoryPage(res.history.current_page);
      setHistoryLastPage(Math.max(1, res.history.last_page));
      setHistoryTotal(res.history.total);
      setPurchaseInput(res.rates.purchase.rate_decimal);
      setRetailInput(res.rates.retail.rate_decimal);
      setWholesaleInput(res.rates.wholesale.rate_decimal);
      setMinMarginInput(nextMargin.margin_decimal);
      setNoteInput('');
      setPreview(null);
      setSuccessMsg(
        `Configuración comercial actualizada correctamente. Productos recalculados: ${res.total_distinct_updated_products}.`,
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudieron aplicar los nuevos tipos de cambio.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mj-exchange-rates-screen">
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Tipos de cambio</h1>
          <p className="mj-page-subtitle">
            Tipos de cambio comerciales internos (Bs/USD) y margen mínimo mayorista para recalcular Costo de compra, Precio público y Precio mayorista.
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-secondary mj-btn-sm"
            onClick={() => onNavigate('admin-bulk-prices')}
          >
            <PackageIcon size={16} />
            <span>Edición masiva de precios</span>
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-secondary mj-btn-sm"
            onClick={() => onNavigate('admin-products')}
          >
            <PackageIcon size={16} />
            <span>Ir a productos</span>
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            onClick={() => void loadData(historyPage, !isDirty)}
            disabled={loading || saving}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />

      {loading && !rates ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
          <p>Cargando tipos de cambio comerciales…</p>
        </div>
      ) : rates ? (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(235px, 1fr))',
              gap: 14,
              marginBottom: 16,
            }}
          >
            {(['purchase', 'retail', 'wholesale'] as ExchangeRateType[]).map((type) => {
              const info = rates[type];
              const meta = RATE_DESCRIPTIONS[type];
              return (
                <div key={type} className="mj-card" style={{ padding: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span className="mj-badge mj-badge-info">
                      <TagIcon size={14} />
                      <span>Tipo de cambio {meta.title}</span>
                    </span>
                    <span className="mj-product-cell-meta">
                      {info.linked_products_count}{' '}
                      {info.linked_products_count === 1 ? 'producto vinculado' : 'productos vinculados'}
                    </span>
                  </div>
                  <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--mj-ink)', letterSpacing: '-0.02em' }}>
                    {info.rate_decimal}{' '}
                    <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--mj-ink-secondary)' }}>Bs/USD</span>
                  </div>
                  <p style={{ margin: '8px 0 10px', fontSize: 12.5, color: 'var(--mj-ink-secondary)' }}>
                    {meta.formulaHint}
                  </p>
                  <div style={{ borderTop: '1px solid var(--mj-border)', paddingTop: 8, fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                    <div>
                      Última modificación:{' '}
                      <strong style={{ color: 'var(--mj-ink-secondary)' }}>
                        {formatServerDateTime(info.updated_at, 'Configuración inicial')}
                      </strong>
                    </div>
                    <div>
                      Responsable:{' '}
                      <strong style={{ color: 'var(--mj-ink-secondary)' }}>
                        {info.updated_by_user_name ?? 'Configuración inicial'}
                      </strong>
                    </div>
                  </div>
                </div>
              );
            })}

            <div className="mj-card" style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span className="mj-badge mj-badge-wholesale">
                  <TagIcon size={14} />
                  <span>Margen mín. mayorista</span>
                </span>
                <span className="mj-product-cell-meta">
                  {minMargin.floored_products_count}{' '}
                  {minMargin.floored_products_count === 1 ? 'producto elevado' : 'productos elevados'}
                </span>
              </div>
              <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--mj-ink)', letterSpacing: '-0.02em' }}>
                Bs {minMargin.margin_decimal}
              </div>
              <p style={{ margin: '8px 0 10px', fontSize: 12.5, color: 'var(--mj-ink-secondary)' }}>
                Eleva automáticamente Precio mayorista Bs al entero superior si la ganancia sobre Costo de compra Bs es menor a este monto.
              </p>
              <div style={{ borderTop: '1px solid var(--mj-border)', paddingTop: 8, fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                <div>
                  Última modificación:{' '}
                  <strong style={{ color: 'var(--mj-ink-secondary)' }}>
                    {formatServerDateTime(minMargin.updated_at, 'Configuración inicial')}
                  </strong>
                </div>
                <div>
                  Responsable:{' '}
                  <strong style={{ color: 'var(--mj-ink-secondary)' }}>
                    {minMargin.updated_by_user_name ?? 'Configuración inicial'}
                  </strong>
                </div>
              </div>
            </div>
          </div>

          <div className="mj-card" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>Actualizar tipos de cambio y margen mayorista</h2>
                <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--mj-ink-secondary)' }}>
                  Los tres tipos de cambio son independientes. Solo se recalcularán los precios en Bs afectados por los valores que modifiques.
                </p>
              </div>
              {catalogSummary && (
                <div className="mj-badge mj-badge-neutral">
                  Catálogo: {catalogSummary.usd_linked_products} vinculados a USD · {catalogSummary.total_products} total
                </div>
              )}
            </div>

            <form onSubmit={handleRequestPreview} noValidate>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                  gap: 12,
                  marginBottom: 14,
                }}
              >
                <div className="mj-field">
                  <label className="mj-label" htmlFor="fx-purchase-input">
                    Tipo de cambio Compra (Bs/USD) *
                  </label>
                  <input
                    id="fx-purchase-input"
                    type="text"
                    inputMode="decimal"
                    className={`mj-input ${fieldErrors.purchase_rate ? 'has-error' : ''}`}
                    value={purchaseInput}
                    onChange={(e) => setPurchaseInput(e.target.value)}
                    disabled={previewLoading || saving}
                    required
                  />
                  <span className="mj-field-hint">Vigente: {rates.purchase.rate_decimal} Bs/USD (Costo de compra)</span>
                  {fieldErrors.purchase_rate?.map((m, idx) => (
                    <span key={idx} className="mj-field-error" role="alert">
                      {m}
                    </span>
                  ))}
                </div>

                <div className="mj-field">
                  <label className="mj-label" htmlFor="fx-retail-input">
                    Tipo de cambio Público (Bs/USD) *
                  </label>
                  <input
                    id="fx-retail-input"
                    type="text"
                    inputMode="decimal"
                    className={`mj-input ${fieldErrors.retail_rate ? 'has-error' : ''}`}
                    value={retailInput}
                    onChange={(e) => setRetailInput(e.target.value)}
                    disabled={previewLoading || saving}
                    required
                  />
                  <span className="mj-field-hint">Vigente: {rates.retail.rate_decimal} Bs/USD (Precio público)</span>
                  {fieldErrors.retail_rate?.map((m, idx) => (
                    <span key={idx} className="mj-field-error" role="alert">
                      {m}
                    </span>
                  ))}
                </div>

                <div className="mj-field">
                  <label className="mj-label" htmlFor="fx-wholesale-input">
                    Tipo de cambio Mayorista (Bs/USD) *
                  </label>
                  <input
                    id="fx-wholesale-input"
                    type="text"
                    inputMode="decimal"
                    className={`mj-input ${fieldErrors.wholesale_rate ? 'has-error' : ''}`}
                    value={wholesaleInput}
                    onChange={(e) => setWholesaleInput(e.target.value)}
                    disabled={previewLoading || saving}
                    required
                  />
                  <span className="mj-field-hint">Vigente: {rates.wholesale.rate_decimal} Bs/USD (Precio mayorista)</span>
                  {fieldErrors.wholesale_rate?.map((m, idx) => (
                    <span key={idx} className="mj-field-error" role="alert">
                      {m}
                    </span>
                  ))}
                </div>

                <div className="mj-field">
                  <label className="mj-label" htmlFor="fx-min-margin-input">
                    Margen mínimo mayorista (Bs) *
                  </label>
                  <input
                    id="fx-min-margin-input"
                    type="text"
                    inputMode="decimal"
                    className={`mj-input ${fieldErrors.min_wholesale_margin_bs ? 'has-error' : ''}`}
                    value={minMarginInput}
                    onChange={(e) => setMinMarginInput(e.target.value)}
                    disabled={previewLoading || saving}
                    required
                  />
                  <span className="mj-field-hint">Vigente: Bs {minMargin.margin_decimal} sobre Costo de compra Bs</span>
                  {fieldErrors.min_wholesale_margin_bs?.map((m, idx) => (
                    <span key={idx} className="mj-field-error" role="alert">
                      {m}
                    </span>
                  ))}
                </div>
              </div>

              <div className="mj-field" style={{ marginBottom: 14 }}>
                <label className="mj-label" htmlFor="fx-note-input">
                  Motivo u observación comercial (opcional)
                </label>
                <input
                  id="fx-note-input"
                  type="text"
                  className="mj-input"
                  placeholder="Ej. Ajuste semanal de cotización comercial interna"
                  maxLength={255}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  disabled={previewLoading || saving}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
                {isDirty && (
                  <button
                    type="button"
                    className="mj-btn mj-btn-ghost"
                    onClick={handleResetInputs}
                    disabled={previewLoading || saving}
                  >
                    Restablecer valores vigentes
                  </button>
                )}
                <button
                  type="submit"
                  className="mj-btn mj-btn-primary"
                  disabled={!isDirty || previewLoading || saving}
                >
                  {previewLoading ? 'Calculando impacto…' : 'Vista previa del impacto'}
                </button>
              </div>
            </form>
          </div>

          <div className="mj-card">
            <h2 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 800 }}>
              Historial de modificaciones
            </h2>

            {history.length === 0 ? (
              <div className="mj-empty-state" style={{ padding: '24px 12px' }}>
                <p style={{ margin: 0 }}>Todavía no se registraron modificaciones manuales de tipos de cambio.</p>
              </div>
            ) : (
              <>
                <div className="mj-table-wrap">
                  <table className="mj-table">
                    <thead>
                      <tr>
                        <th>Fecha</th>
                        <th>Tipo</th>
                        <th>Anterior</th>
                        <th>Nuevo</th>
                        <th>Productos recalculados</th>
                        <th>Responsable</th>
                        <th>Observación</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((item) => {
                        const unit =
                          item.unit ?? (item.rate_type === 'min_wholesale_margin' ? 'Bs' : 'Bs/USD');
                        return (
                          <tr key={item.id}>
                            <td>{formatServerDateTime(item.created_at)}</td>
                            <td>
                              <span className="mj-badge mj-badge-info">{item.rate_label}</span>
                            </td>
                            <td>
                              {item.previous_rate_decimal
                                ? unit === 'Bs'
                                  ? `Bs ${item.previous_rate_decimal}`
                                  : `${item.previous_rate_decimal} Bs/USD`
                                : '—'}
                            </td>
                            <td style={{ fontWeight: 800 }}>
                              {unit === 'Bs'
                                ? `Bs ${item.new_rate_decimal}`
                                : `${item.new_rate_decimal} Bs/USD`}
                            </td>
                            <td>{item.affected_products_count}</td>
                            <td>{item.user_name}</td>
                            <td>{item.note || '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {historyLastPage > 1 && (
                  <div className="mj-pagination">
                    <div>
                      Página <strong>{historyPage}</strong> de <strong>{historyLastPage}</strong> ·{' '}
                      {historyTotal} registros
                    </div>
                    <div className="mj-pagination-controls">
                      <button
                        type="button"
                        className="mj-btn mj-btn-ghost mj-btn-sm"
                        disabled={historyPage <= 1 || loading}
                        onClick={() => void loadData(historyPage - 1, false)}
                      >
                        Anterior
                      </button>
                      <button
                        type="button"
                        className="mj-btn mj-btn-ghost mj-btn-sm"
                        disabled={historyPage >= historyLastPage || loading}
                        onClick={() => void loadData(historyPage + 1, false)}
                      >
                        Siguiente
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      ) : null}

      {preview && (
        <AdminDialog
          titleId="fx-preview-dialog-title"
          title="Confirmar actualización de tipos de cambio"
          onClose={() => {
            if (!saving) setPreview(null);
          }}
          busy={saving}
          className="mj-modal-lg"
        >
          <div style={{ display: 'grid', gap: 14 }}>
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 10,
                background: 'var(--mj-info-soft, #EAF6FC)',
                border: '1px solid var(--mj-border)',
                fontSize: 13.5,
              }}
            >
              <strong>Impacto total:</strong> Se recalcularán de forma transaccional{' '}
              <strong>{preview.total_distinct_affected_products}</strong>{' '}
              {preview.total_distinct_affected_products === 1 ? 'producto vinculado' : 'productos vinculados'}.
              Las ventas históricas y los intentos QR ya generados no se modifican.
            </div>

            {(preview.wholesale_above_retail_warnings_count ?? 0) > 0 && (
              <div
                role="alert"
                style={{
                  padding: '10px 14px',
                  borderRadius: 10,
                  background: '#FFFBEB',
                  border: '1px solid #F59E0B',
                  color: '#92400E',
                  fontSize: 13,
                }}
              >
                <WarningIcon /> Atención:{' '}
                <strong>{preview.wholesale_above_retail_warnings_count}</strong>{' '}
                {preview.wholesale_above_retail_warnings_count === 1
                  ? 'producto quedaría'
                  : 'productos quedarían'}{' '}
                con Precio mayorista Bs mayor al Precio público Bs con estos parámetros.
              </div>
            )}

            {(['purchase', 'retail', 'wholesale'] as ExchangeRateType[]).map((type) => {
              const item = preview.rates[type];
              if (!item.changed) {
                return (
                  <div
                    key={type}
                    style={{
                      padding: '10px 14px',
                      borderRadius: 8,
                      border: '1px solid var(--mj-border)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: 13,
                      color: 'var(--mj-ink-secondary)',
                    }}
                  >
                    <span>
                      <strong>{item.label}:</strong> sin cambio ({item.new_rate_decimal} Bs/USD)
                    </span>
                    <span>No modifica sus precios en Bs</span>
                  </div>
                );
              }

              return (
                <div
                  key={type}
                  style={{
                    padding: 14,
                    borderRadius: 10,
                    border: '1px solid var(--mj-primary, #007EBA)',
                    background: '#FFFFFF',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      marginBottom: 10,
                    }}
                  >
                    <div>
                      <span className="mj-badge mj-badge-info" style={{ marginRight: 8 }}>
                        {item.label}
                      </span>
                      <span style={{ fontSize: 14 }}>
                        Anterior: <strong>{item.previous_rate_decimal} Bs/USD</strong> → Nuevo:{' '}
                        <strong style={{ color: 'var(--mj-primary, #007EBA)' }}>
                          {item.new_rate_decimal} Bs/USD
                        </strong>
                      </span>
                    </div>
                    <span className="mj-badge mj-badge-warning">
                      <WarningIcon />
                      {item.affected_products_count}{' '}
                      {item.affected_products_count === 1 ? 'producto afectado' : 'productos afectados'}
                    </span>
                  </div>

                  {item.samples.length > 0 ? (
                    <div className="mj-table-wrap">
                      <table className="mj-table" style={{ fontSize: 12.5 }}>
                        <thead>
                          <tr>
                            <th>SKU</th>
                            <th>Producto</th>
                            <th>Base USD</th>
                            <th>Precio Bs anterior</th>
                            <th>Precio Bs nuevo</th>
                          </tr>
                        </thead>
                        <tbody>
                          {item.samples.map((s) => (
                            <tr key={s.product_id}>
                              <td>
                                <span className="mj-sku-pill">{s.sku}</span>
                              </td>
                              <td>{s.name}</td>
                              <td>{formatUsdCents(s.usd_cents)}</td>
                              <td>{formatCentsToBolivianos(s.previous_bs_cents)}</td>
                              <td style={{ fontWeight: 800, color: 'var(--mj-primary, #007EBA)' }}>
                                {formatCentsToBolivianos(s.new_bs_cents)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div style={{ fontSize: 12.5, color: 'var(--mj-ink-muted)' }}>
                      Aún no hay productos con precio base USD en {item.label.toLowerCase()}. El nuevo tipo de cambio quedará vigente para futuras asignaciones.
                    </div>
                  )}
                </div>
              );
            })}

            {preview.margin_change && (
              preview.margin_change.changed ? (
                <div
                  style={{
                    padding: 14,
                    borderRadius: 10,
                    border: '1px solid var(--mj-primary, #007EBA)',
                    background: '#FFFFFF',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      marginBottom: 10,
                    }}
                  >
                    <div>
                      <span className="mj-badge mj-badge-wholesale" style={{ marginRight: 8 }}>
                        {preview.margin_change.label}
                      </span>
                      <span style={{ fontSize: 14 }}>
                        Anterior: <strong>Bs {preview.margin_change.previous_margin_decimal}</strong> → Nuevo:{' '}
                        <strong style={{ color: 'var(--mj-primary, #007EBA)' }}>
                          Bs {preview.margin_change.new_margin_decimal}
                        </strong>
                      </span>
                    </div>
                    <span className="mj-badge mj-badge-warning">
                      <WarningIcon />
                      {preview.margin_change.affected_products_count}{' '}
                      {preview.margin_change.affected_products_count === 1
                        ? 'producto afectado'
                        : 'productos afectados'}
                    </span>
                  </div>

                  {preview.margin_change.samples.length > 0 ? (
                    <div className="mj-table-wrap">
                      <table className="mj-table" style={{ fontSize: 12.5 }}>
                        <thead>
                          <tr>
                            <th>SKU</th>
                            <th>Producto</th>
                            <th>Mayorista USD</th>
                            <th>Mayorista Bs anterior</th>
                            <th>Mayorista Bs nuevo</th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.margin_change.samples.map((s) => (
                            <tr key={s.product_id}>
                              <td>
                                <span className="mj-sku-pill">{s.sku}</span>
                              </td>
                              <td>{s.name}</td>
                              <td>{formatUsdCents(s.usd_cents)}</td>
                              <td>{formatCentsToBolivianos(s.previous_bs_cents)}</td>
                              <td style={{ fontWeight: 800, color: 'var(--mj-primary, #007EBA)' }}>
                                {formatCentsToBolivianos(s.new_bs_cents)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div style={{ fontSize: 12.5, color: 'var(--mj-ink-muted)' }}>
                      Ningún producto vinculado cambia de Precio mayorista Bs con este margen, pero el nuevo piso quedará vigente.
                    </div>
                  )}
                </div>
              ) : (
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: 8,
                    border: '1px solid var(--mj-border)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 13,
                    color: 'var(--mj-ink-secondary)',
                  }}
                >
                  <span>
                    <strong>{preview.margin_change.label}:</strong> sin cambio (Bs{' '}
                    {preview.margin_change.new_margin_decimal})
                  </span>
                  <span>Piso mayorista conservado</span>
                </div>
              )
            )}

            <div className="mj-modal-footer">
              <button
                type="button"
                className="mj-btn mj-btn-ghost"
                onClick={() => setPreview(null)}
                disabled={saving}
              >
                Volver a editar
              </button>
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                onClick={() => void handleConfirmApply()}
                disabled={saving}
              >
                <CheckCircleIcon size={17} />
                <span>{saving ? 'Aplicando cambios…' : 'Confirmar y actualizar precios'}</span>
              </button>
            </div>
          </div>
        </AdminDialog>
      )}
    </div>
  );
}
