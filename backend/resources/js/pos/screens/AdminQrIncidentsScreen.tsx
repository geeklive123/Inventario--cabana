import { useRemembered } from '../utils/viewMemory';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  apiRequest,
  dismissAdminQrIncident,
  getAdminQrIncidentDetail,
  listAdminQrIncidents,
  listAssignedBranches,
  retryAdminQrIncident,
} from '../api/client';
import { ApiError } from '../api/errors';
import { useAdminBranch } from '../hooks/adminBranch';
import { DateField } from '../components/DateField';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BranchIcon,
  CheckCircleIcon,
  QrCodeIcon,
  RefreshIcon,
  ShieldIcon,
} from '../components/Icons';
import { QrPaymentModal } from '../components/QrPaymentModal';
import {
  SIMULATED_QR_INCIDENT_DETAILS,
  SIMULATED_QR_INCIDENTS,
  SIMULATED_QR_SVG_DATA_URI,
} from '../data/mockQrUiPreview';
import type {
  AdminQrIncidentDetailResponse,
  Branch,
  MeResponse,
  QrAttemptRecord,
} from '../types/api';
import { isLocalQrDesignPreviewEnabled } from '../utils/env';
import { formatServerDateTime } from '../utils/datetime';
import { formatCentsToBolivianos } from '../utils/money';

interface AdminQrIncidentsScreenProps {
  user: MeResponse;
  /** Dentro de «Cobros QR»: el título lo pone la sección. */
  embedded?: boolean;
}

type LabQrScenario =
  | 'closed'
  | 'waiting'
  | 'verifying'
  | 'completed'
  | 'comm_error'
  | 'expired'
  | 'recovered'
  | 'review_paid';

const STATUS_LABELS: Record<string, string> = {
  prepared: 'Preparado',
  generating: 'Generando QR',
  pending: 'Esperando pago',
  unknown: 'Estado incierto',
  review: 'En revisión',
  completed: 'Finalizado',
  cancelled: 'Cancelado',
};

const EVENT_LABELS: Record<string, string> = {
  created: 'Intento creado',
  transition: 'Cambio de estado',
  generation_claimed: 'Generación iniciada',
  generation_result: 'QR generado',
  generation_uncertain: 'Generación sin respuesta',
  generated: 'QR generado',
  bank_checked: 'Consulta al banco',
  bank_check_failed: 'Consulta al banco fallida',
  payment_observed: 'Pago detectado',
  admin_retry: 'Reintento de administración',
  admin_dismissed: 'Cerrado como no cobrado',
  cancelled: 'Cancelado',
  completed: 'Venta registrada',
};

function statusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return STATUS_LABELS[status] ?? status;
}

function eventLabel(event: string): string {
  return EVENT_LABELS[event] ?? event.replace(/_/g, ' ');
}

const reconciliationLabels: Record<string, string> = {
  pending: 'Pendiente',
  late: 'Tardío',
  duplicate: 'Duplicado',
  unassociated: 'Sin asociación',
  mismatch: 'Datos no coinciden',
  registered: 'Registrado',
};

function statusBadge(status: string) {
  if (status === 'review') {
    return (
      <span className="mj-badge mj-badge-danger">
        <span className="mj-dot" aria-hidden="true" />
        En revisión
      </span>
    );
  }
  if (status === 'unknown') {
    return (
      <span className="mj-badge mj-badge-warning">
        <span className="mj-dot" aria-hidden="true" />
        Estado incierto
      </span>
    );
  }
  if (status === 'completed') {
    return (
      <span className="mj-badge mj-badge-success">
        <span className="mj-dot" aria-hidden="true" />
        Finalizado
      </span>
    );
  }
  return <span className="mj-badge mj-badge-neutral">{statusLabel(status)}</span>;
}

export function AdminQrIncidentsScreen({ user, embedded = false }: AdminQrIncidentsScreenProps) {
  const allowDesignLab = isLocalQrDesignPreviewEnabled();

  const [reconcileDate, setReconcileDate] = useState('');
  const [reconcileReason, setReconcileReason] = useState('');
  const [reconcileItems, setReconcileItems] = useState<Array<{qr_id:string; classification:string; amount:string; currency:string}>>([]);
  const [reconcileMessage, setReconcileMessage] = useState('');
  const [reconciling, setReconciling] = useState(false);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(null);
  const [loadingBranches, setLoadingBranches] = useState(true);
  // Administración usa la sucursal activa del menú.
  const branchScope = useAdminBranch();
  const scopedBranchId = branchScope?.branchId ?? null;
  const detailPanelRef = useRef<HTMLDivElement>(null);
  const scopedBranchRef = useRef(scopedBranchId);
  scopedBranchRef.current = scopedBranchId;

  const [incidents, setIncidents] = useState<QrAttemptRecord[]>([]);
  const [page, setPage] = useRemembered('qr.page', 1);
  const [lastPage, setLastPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [backendPendingNotice, setBackendPendingNotice] = useState<string | null>(null);

  // Modo simulado claramente identificado, exclusivo de pruebas / ?qr_preview=1
  const [usingSimulatedIncidents, setUsingSimulatedIncidents] = useState(false);
  const [labScenario, setLabScenario] = useState<LabQrScenario>('closed');

  // Detalle e intento de reintento auditado
  const [selectedDetail, setSelectedDetail] = useState<AdminQrIncidentDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [retryReason, setRetryReason] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [dismissReason, setDismissReason] = useState('');
  const [dismissing, setDismissing] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const startPageRef = useRef(page);
  const loadIncidentsForBranch = useCallback(async (branchId: number, targetPage: number) => {
    setLoadingList(true);
    setErrorMsg(null);
    setBackendPendingNotice(null);
    setUsingSimulatedIncidents(false);
    try {
      const res = await listAdminQrIncidents(branchId, targetPage, 25);
      // La página en la que estaba ya no existe: va a la última.
      if (res.data.length === 0 && targetPage > 1 && res.last_page < targetPage) {
        await loadIncidentsForBranch(branchId, Math.max(1, res.last_page));
        return;
      }
      setIncidents(res.data);
      setPage(res.current_page);
      setLastPage(Math.max(1, res.last_page));
      setTotal(res.total);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 503)) {
        setIncidents([]);
        setTotal(0);
        setBackendPendingNotice(
          'Los endpoints de incidencias QR aún no están integrados o habilitados en esta rama del servidor.',
        );
      } else if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No fue posible consultar las incidencias QR de la sucursal.');
      }
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadBranches = useCallback(async () => {
    setLoadingBranches(true);
    setErrorMsg(null);
    try {
      const assigned = await listAssignedBranches();
      setBranches(assigned);
      if (assigned.length > 0) {
        const scoped = scopedBranchRef.current;
        const firstId =
          scoped !== null && assigned.some((b) => b.id === scoped) ? scoped : assigned[0].id;
        setSelectedBranchId(firstId);
        await loadIncidentsForBranch(firstId, startPageRef.current);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudieron consultar las sucursales asignadas.');
      }
    } finally {
      setLoadingBranches(false);
    }
  }, [loadIncidentsForBranch]);

  useEffect(() => {
    if (scopedBranchId === null || loadingBranches) return;
    if (scopedBranchId !== selectedBranchId && branches.some((b) => b.id === scopedBranchId)) {
      setSelectedBranchId(scopedBranchId);
      setSelectedDetail(null);
      void loadIncidentsForBranch(scopedBranchId, 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedBranchId, loadingBranches]);

  useEffect(() => {
    void loadBranches();
  }, [loadBranches]);

  function handleLoadSimulatedIncidents() {
    if (!allowDesignLab) return;
    setUsingSimulatedIncidents(true);
    setBackendPendingNotice(null);
    setErrorMsg(null);
    setIncidents(SIMULATED_QR_INCIDENTS);
    setTotal(SIMULATED_QR_INCIDENTS.length);
    setPage(1);
    setLastPage(1);
    setSelectedDetail(SIMULATED_QR_INCIDENT_DETAILS.qri_sim_review_stock_01);
  }

  // Con la lista y el detalle apilados, «Revisar» lleva al detalle para que no quede fuera de vista.
  function revealDetail() {
    const panel = detailPanelRef.current;
    if (!panel || typeof panel.scrollIntoView !== 'function') return;
    const rect = panel.getBoundingClientRect();
    if (rect.top > window.innerHeight * 0.6) {
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  async function handleInspectIncident(publicId: string) {
    setDetailError(null);
    setSuccessMsg(null);
    setRetryReason('');
    setDismissReason('');

    if (usingSimulatedIncidents && allowDesignLab) {
      const sim = SIMULATED_QR_INCIDENT_DETAILS[publicId];
      if (sim) {
        setSelectedDetail(sim);
        requestAnimationFrame(revealDetail);
      }
      return;
    }

    setLoadingDetail(true);
    try {
      const detail = await getAdminQrIncidentDetail(publicId);
      setSelectedDetail(detail);
      requestAnimationFrame(revealDetail);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No fue posible cargar el detalle de la incidencia QR.');
      }
    } finally {
      setLoadingDetail(false);
    }
  }

  async function handleRetrySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDetail || retrying) return;

    const trimmed = retryReason.trim();
    if (trimmed === '') {
      setDetailError('Escribe el motivo del reintento.');
      return;
    }

    if (usingSimulatedIncidents) {
      setDetailError(
        'Con datos de ejemplo no se registran ventas.',
      );
      return;
    }

    setRetrying(true);
    setDetailError(null);
    setSuccessMsg(null);
    try {
      const res = await retryAdminQrIncident(selectedDetail.attempt.public_id, {
        reason: trimmed,
      });
      setRetryReason('');
      if (res.status === 'completed' && res.sale_id !== null) {
        setSuccessMsg(
          `Cobro resuelto: Venta #${res.sale_id} finalizada.`,
        );
      } else {
        setSuccessMsg(
          `Reintento registrado. Estado actual: ${statusLabel(res.status)}.`,
        );
      }
      if (selectedBranchId !== null) {
        await loadIncidentsForBranch(selectedBranchId, page);
      }
      const refreshed = await getAdminQrIncidentDetail(selectedDetail.attempt.public_id);
      setSelectedDetail(refreshed);
    } catch (err) {
      if (err instanceof ApiError) {
        setDetailError(err.message);
      } else {
        setDetailError('No fue posible ejecutar el reintento administrativo.');
      }
    } finally {
      setRetrying(false);
    }
  }

  async function handleDismissSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDetail || dismissing) return;
    const trimmed = dismissReason.trim();
    if (trimmed === '') {
      setDetailError('Escribe por qué el cobro no se pagó.');
      return;
    }
    if (usingSimulatedIncidents) {
      setDetailError('Con datos de ejemplo no se cierran cobros.');
      return;
    }
    if (
      typeof window.confirm === 'function' &&
      !window.confirm(
        `¿Cerrar el cobro de ${formatCentsToBolivianos(selectedDetail.attempt.total_cents)} como no cobrado? No se registra venta y la caja podrá cerrarse.`,
      )
    ) {
      return;
    }
    setDismissing(true);
    setDetailError(null);
    setSuccessMsg(null);
    try {
      await dismissAdminQrIncident(selectedDetail.attempt.public_id, { reason: trimmed });
      setDismissReason('');
      setSelectedDetail(null);
      setSuccessMsg('Cobro cerrado como no cobrado. Queda en su historial y la caja ya puede cerrarse.');
      if (selectedBranchId !== null) await loadIncidentsForBranch(selectedBranchId, 1);
    } catch (err) {
      setDetailError(err instanceof ApiError ? err.message : 'No se pudo cerrar el cobro.');
    } finally {
      setDismissing(false);
    }
  }

  async function reconcileByDate() {
    if (!selectedBranchId || !reconcileDate || !reconcileReason.trim() || reconciling) return;
    setReconciling(true); setReconcileMessage('');
    try {
      const result=await apiRequest<{id:number; items:Array<{qr_id:string;classification:string;amount:string;currency:string}>}>(
        `/api/admin/branches/${selectedBranchId}/qr-reconciliations`,{method:'POST',body:{date:reconcileDate,reason:reconcileReason.trim()}});
      setReconcileItems(result.items); setReconcileMessage(`Consulta registrada #${result.id}. No se modificaron ventas.`);
    } catch { setReconcileMessage('No se pudo consultar la conciliación. Verifica permisos y el estado del servidor.'); }
    finally { setReconciling(false); }
  }
  return (
    <div>
      <div className="mj-page-header">
        <div>
          {!embedded && <h1 className="mj-page-title">Incidencias QR</h1>}
          <p className="mj-page-subtitle">
            Cobros QR que quedaron sin terminar. Revisa lo que reportó el banco antes de resolverlos.
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
            onClick={() =>
              selectedBranchId !== null && void loadIncidentsForBranch(selectedBranchId, page)
            }
            disabled={loadingList || selectedBranchId === null}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {/* LABORATORIO VISUAL EXCLUSIVO DE PRUEBAS / PREVIEW LOCAL (?qr_preview=1) */}
      {allowDesignLab && (
        <div className="mj-sim-banner">
          <div className="mj-sim-banner-title">
            <QrCodeIcon size={18} />
            <span>
              ENTORNO DE PRUEBA VISUAL UI-09 — Datos simulados aislados (sin ventas ni stock real)
            </span>
          </div>
          <div style={{ fontSize: 13, marginBottom: 10 }}>
            Revisa cómo se ven los estados del cobro QR con datos de ejemplo:
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={handleLoadSimulatedIncidents}
            >
              Cargar incidencias simuladas
            </button>
            <button
              type="button"
              className="mj-btn mj-btn-primary mj-btn-sm"
              onClick={() => setLabScenario('waiting')}
            >
              1. Espera con QR
            </button>
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={() => setLabScenario('verifying')}
            >
              2. Verificando
            </button>
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={() => setLabScenario('completed')}
            >
              3. Confirmación exitosa
            </button>
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={() => setLabScenario('comm_error')}
            >
              4. Error comunicación
            </button>
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={() => setLabScenario('expired')}
            >
              5. QR expirado
            </button>
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={() => setLabScenario('recovered')}
            >
              6. Recuperación pendiente
            </button>
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={() => setLabScenario('review_paid')}
            >
              7. Pago con incidencia
            </button>
          </div>
        </div>
      )}

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />
      <FeedbackBanner
        kind="info"
        message={backendPendingNotice}
        onDismiss={() => setBackendPendingNotice(null)}
      />

      {loadingBranches ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
          <p>Cargando tus sucursales…</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <BranchIcon size={28} />
          <h3>No tienes sucursales asignadas</h3>
          <p>Asígnate una sucursal desde «Usuarios» para revisar sus cobros QR.</p>
        </div>
      ) : (
        <>
          {!branchScope && branches.length > 1 && (
            <div className="mj-branch-tabs" style={{ marginBottom: 14 }}>
              {branches.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`mj-branch-tab ${b.id === selectedBranchId ? 'is-active' : ''}`}
                  onClick={() => {
                    setSelectedBranchId(b.id);
                    setSelectedDetail(null);
                    void loadIncidentsForBranch(b.id, 1);
                  }}
                >
                  <BranchIcon size={16} />
                  <span>{b.name}</span>
                </button>
              ))}
            </div>
          )}

          <div className="mj-qr-admin-layout">
            {/* LISTADO DE INCIDENCIAS REVIEW / UNKNOWN */}
            <div className="mj-card" style={{ marginBottom: 0 }}>
              <div className="mj-card-header">
                <h2 className="mj-card-title">
                  {total === 0
                    ? 'Cobros por revisar'
                    : `${total} ${total === 1 ? 'cobro por revisar' : 'cobros por revisar'}`}
                  {usingSimulatedIncidents && (
                    <span className="mj-badge mj-badge-warning" style={{ marginLeft: 8 }}>
                      Datos de ejemplo
                    </span>
                  )}
                </h2>
              </div>

              {loadingList ? (
                <div className="mj-empty-state">
                  <div className="mj-spinner" style={{ margin: '0 auto 10px' }} />
                  <p>Cargando cobros…</p>
                </div>
              ) : incidents.length === 0 ? (
                <div className="mj-empty-state" style={{ padding: '28px 16px' }}>
                  <CheckCircleIcon size={28} />
                  <h3>Todo en orden</h3>
                  <p>No hay cobros QR por revisar en esta sucursal.</p>
                </div>
              ) : (
                <div className="mj-table-wrap">
                  <table className="mj-table mj-table-compact mj-stack-table">
                    <thead>
                      <tr>
                        <th>Cobro</th>
                        <th>Estado</th>
                        <th>Pago en el banco</th>
                        <th style={{ textAlign: 'right' }}>Importe</th>
                        <th style={{ textAlign: 'right' }}>Acción</th>
                      </tr>
                    </thead>
                    <tbody>
                      {incidents.map((item) => {
                        const isSelected = selectedDetail?.attempt.public_id === item.public_id;
                        return (
                          <tr
                            key={item.public_id}
                            style={
                              isSelected ? { background: 'var(--cb-blue-soft)' } : undefined
                            }
                          >
                            <td className="is-stack-title">
                              <div>
                                <span className="mj-sku-pill" title={item.public_id}>
                                  {item.public_id}
                                </span>
                                {item.created_at && (
                                  <div
                                    style={{
                                      fontSize: 12,
                                      color: 'var(--cb-text-secondary)',
                                      marginTop: 2,
                                    }}
                                  >
                                    {formatServerDateTime(item.created_at)}
                                  </div>
                                )}
                              </div>
                            </td>
                            <td data-label="Estado">{statusBadge(item.status)}</td>
                            <td data-label="Pago en el banco">
                              {item.bank_payment_confirmed ? (
                                <span className="mj-badge mj-badge-success">Confirmado</span>
                              ) : item.bank_reported_paid ? (
                                <span className="mj-badge mj-badge-warning">Reportado</span>
                              ) : (
                                <span className="mj-badge mj-badge-neutral">Sin confirmar</span>
                              )}
                            </td>
                            <td
                              data-label="Importe"
                              style={{
                                textAlign: 'right',
                                fontWeight: 800,
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              {formatCentsToBolivianos(item.total_cents)}
                            </td>
                            <td className="is-stack-actions" style={{ textAlign: 'right' }}>
                              <button
                                type="button"
                                className="mj-btn mj-btn-secondary mj-btn-sm"
                                onClick={() => void handleInspectIncident(item.public_id)}
                                disabled={loadingDetail}
                              >
                                Revisar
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
                      disabled={page <= 1 || loadingList || selectedBranchId === null}
                      onClick={() =>
                        selectedBranchId !== null &&
                        void loadIncidentsForBranch(selectedBranchId, page - 1)
                      }
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm"
                      disabled={page >= lastPage || loadingList || selectedBranchId === null}
                      onClick={() =>
                        selectedBranchId !== null &&
                        void loadIncidentsForBranch(selectedBranchId, page + 1)
                      }
                    >
                      Siguiente
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* PANEL DE DETALLE, EVIDENCIA BANCARIA, EVENTOS Y REINTENTO AUDITADO */}
            <div className="mj-card" style={{ marginBottom: 0 }} ref={detailPanelRef}>
              {!selectedDetail ? (
                <div className="mj-empty-state" style={{ padding: '32px 16px' }}>
                  <QrCodeIcon size={28} />
                  <h3>Elige un cobro</h3>
                  <p>Pulsa «Revisar» para ver lo que reportó el banco y su historial.</p>
                </div>
              ) : (
                <div>
                  <div className="mj-card-header" style={{ marginBottom: 10 }}>
                    <div>
                      <span className="mj-sku-pill" title={selectedDetail.attempt.public_id}>
                        {selectedDetail.attempt.public_id}
                      </span>
                      <h2 className="mj-card-title" style={{ marginTop: 4 }}>
                        Importe:{' '}
                        {formatCentsToBolivianos(selectedDetail.attempt.total_cents)}
                      </h2>
                    </div>
                    {statusBadge(selectedDetail.attempt.status)}
                  </div>

                  <FeedbackBanner
                    kind="error"
                    message={detailError}
                    onDismiss={() => setDetailError(null)}
                  />

                  <div className="mj-qr-evidence-grid" style={{ marginBottom: 12 }}>
                    <div
                      className={`mj-qr-evidence-pill ${
                        selectedDetail.bank_reported_paid ? 'is-confirmed' : 'is-pending'
                      }`}
                    >
                      <span>Pago reportado por banco</span>
                      <strong>{selectedDetail.bank_reported_paid ? 'Sí' : 'No'}</strong>
                    </div>
                    <div
                      className={`mj-qr-evidence-pill ${
                        selectedDetail.bank_payment_confirmed ? 'is-confirmed' : 'is-pending'
                      }`}
                    >
                      <span>QR, monto y moneda</span>
                      <strong>
                        {selectedDetail.bank_payment_confirmed ? 'Confirmados' : 'Sin confirmar'}
                      </strong>
                    </div>
                    <div
                      className={`mj-qr-evidence-pill ${
                        selectedDetail.reference_verified ? 'is-confirmed' : 'is-pending'
                      }`}
                    >
                      <span>Referencia comercial</span>
                      <strong>
                        {selectedDetail.reference_verified ? 'Verificada' : 'Pendiente'}
                      </strong>
                    </div>
                  </div>

                  {selectedDetail.sale_id !== null && (
                    <div className="mj-qr-rule-note" style={{ marginBottom: 12 }}>
                      <CheckCircleIcon size={17} />
                      <span>
                        Venta registrada: <strong>Venta #{selectedDetail.sale_id}</strong>
                      </span>
                    </div>
                  )}

                  {/* BITÁCORA INMUTABLE DE EVENTOS */}
                  <div style={{ marginBottom: 14 }}>
                    <div className="mj-label" style={{ marginBottom: 6 }}>
                      Historial
                    </div>
                    <div className="mj-table-wrap">
                      <table className="mj-table mj-table-compact mj-stack-table">
                        <thead>
                          <tr>
                            <th>Evento</th>
                            <th>Fecha</th>
                            <th>Estado</th>
                            <th>Detalle</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedDetail.events.data.map((ev) => (
                            <tr key={ev.id}>
                              <td className="is-stack-title" style={{ fontWeight: 700 }}>
                                {eventLabel(ev.event)}
                              </td>
                              <td data-label="Fecha" style={{ fontSize: 12 }}>
                                {formatServerDateTime(ev.created_at)}
                              </td>
                              <td data-label="Estado" style={{ fontSize: 12 }}>
                                {ev.from_status ? `${statusLabel(ev.from_status)} → ` : ''}
                                <strong>{statusLabel(ev.to_status)}</strong>
                              </td>
                              <td data-label="Detalle" style={{ fontSize: 12 }}>
                                {ev.reason ?? '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* REINTENTO AUDITADO (SOLO CON EVIDENCIA YA VERIFICADA EN SERVIDOR) */}
                  <form className="mj-form-grid" onSubmit={handleRetrySubmit} noValidate>
                    <div className="mj-qr-rule-note">
                      <ShieldIcon size={16} />
                      <span>
                        Esto <strong>no confirma pagos a mano</strong>: solo vuelve a intentar
                        registrar la venta si el banco ya confirmó el pago.
                      </span>
                    </div>

                    <div className="mj-field">
                      <label className="mj-label" htmlFor="qr-incident-retry-reason">
                        Motivo obligatorio para reintento de finalización *
                      </label>
                      <input
                        id="qr-incident-retry-reason"
                        type="text"
                        className="mj-input"
                        maxLength={255}
                        placeholder="Ej. Se repuso el stock tras el conteo"
                        value={retryReason}
                        onChange={(e) => setRetryReason(e.target.value)}
                        disabled={retrying || selectedDetail.sale_id !== null}
                      />
                    </div>

                    <button
                      type="submit"
                      className="mj-btn mj-btn-primary"
                      disabled={retrying || selectedDetail.sale_id !== null}
                    >
                      <RefreshIcon size={16} />
                      <span>
                        {retrying
                          ? 'Reintentando…'
                          : 'Reintentar finalización con evidencia verificada'}
                      </span>
                    </button>
                  </form>

                  {/* CIERRE COMO NO COBRADO: solo sin pago reportado ni venta */}
                  {selectedDetail.sale_id === null &&
                    !selectedDetail.bank_reported_paid &&
                    !selectedDetail.bank_payment_confirmed && (
                      <form
                        className="mj-form-grid mj-qr-dismiss"
                        onSubmit={handleDismissSubmit}
                        noValidate
                      >
                        <div className="mj-label">¿El cliente no pagó?</div>
                        <p className="mj-qr-dismiss-help">
                          Ciérralo como no cobrado para liberar la caja. No se registra venta ni se
                          mueve stock. Si el pago aparece después en el banco, la conciliación lo
                          vuelve a abrir.
                        </p>
                        <div className="mj-field">
                          <label className="mj-label" htmlFor="qr-incident-dismiss-reason">
                            Motivo *
                          </label>
                          <input
                            id="qr-incident-dismiss-reason"
                            type="text"
                            className="mj-input"
                            maxLength={255}
                            placeholder="Ej. El cliente no pagó y pagó en efectivo"
                            value={dismissReason}
                            onChange={(e) => setDismissReason(e.target.value)}
                            disabled={dismissing}
                          />
                        </div>
                        <button type="submit" className="mj-btn mj-btn-secondary" disabled={dismissing}>
                          {dismissing ? 'Cerrando…' : 'Marcar como no cobrado'}
                        </button>
                      </form>
                    )}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      <section className="mj-card mj-qr-reconcile" aria-labelledby="qr-reconcile-title">
        <div className="mj-card-header">
          <h2 className="mj-card-title" id="qr-reconcile-title">Conciliación por fecha</h2>
          <span className="mj-product-cell-meta">Solo consulta: no registra ventas ni devoluciones</span>
        </div>
        <div className="mj-qr-reconcile-row">
          <label className="mj-field">
            <span className="mj-label">Fecha</span>
            <DateField aria-label="Fecha" clearable value={reconcileDate} onChange={setReconcileDate} />
          </label>
          <label className="mj-field">
            <span className="mj-label">Motivo</span>
            <input className="mj-input" value={reconcileReason} maxLength={255} placeholder="Ej. Cierre del día" onChange={(e) => setReconcileReason(e.target.value)} />
          </label>
          <button className="mj-btn mj-btn-secondary" type="button" onClick={() => void reconcileByDate()} disabled={reconciling || !selectedBranchId || !reconcileDate || !reconcileReason.trim()}>
            {reconciling ? 'Consultando…' : 'Consultar pagos'}
          </button>
        </div>
        {reconcileMessage && <p role="status">{reconcileMessage}</p>}
        {reconcileItems.map((item, index) => (
          <p key={`${item.qr_id}-${index}`}>
            {item.qr_id} · {reconciliationLabels[item.classification] ?? item.classification} · {item.currency} {item.amount}
          </p>
        ))}
      </section>

      {/* VENTANA MODAL DEL LABORATORIO DE ESTADOS UI-09 (SOLO EN MODO PRUEBA) */}
      {allowDesignLab && labScenario !== 'closed' && (
        <QrPaymentModal
          open={true}
          publicId="qri_sim_cabana_01"
          status={
            labScenario === 'completed'
              ? 'completed'
              : labScenario === 'review_paid'
                ? 'review'
                : labScenario === 'comm_error'
                  ? 'unknown'
                  : 'pending'
          }
          totalCents={5700}
          cashierName={user.name}
          registerLabel="Caja 1 · Sesión #1"
          linesSummary="1 línea · 3 u."
          lockedLines={[
            {
              sku: '6970244642226',
              name: 'JUEGO DE BLOQUES',
              units: 3,
              unit_price_cents: 1900,
              subtotal_cents: 5700,
            },
          ]}
          imageUrl={SIMULATED_QR_SVG_DATA_URI}
          imageAvailable={labScenario !== 'comm_error'}
          checking={labScenario === 'verifying'}
          generating={false}
          isExpired={labScenario === 'expired'}
          isRecovered={labScenario === 'recovered'}
          communicationError={
            labScenario === 'comm_error'
              ? 'Tiempo de espera agotado al consultar /api/qr-attempts/qri_sim_cabana_01/check. El intento continúa protegido.'
              : null
          }
          issueCode={labScenario === 'review_paid' ? 'sale_finalize_failed' : null}
          bankPaymentConfirmed={labScenario === 'review_paid'}
          bankReportedPaid={labScenario === 'review_paid'}
          saleId={labScenario === 'completed' ? 804 : null}
          isSimulationPreview={true}
          onCheckNow={() => setLabScenario('verifying')}
          onMinimizeLocked={() => setLabScenario('closed')}
          onFinishCompleted={() => setLabScenario('closed')}
        />
      )}
    </div>
  );
}
