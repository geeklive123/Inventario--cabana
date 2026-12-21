import React, { useCallback, useEffect, useState } from 'react';
import {
  apiRequest,
  getAdminQrIncidentDetail,
  listAdminQrIncidents,
  listAssignedBranches,
  retryAdminQrIncident,
} from '../api/client';
import { ApiError } from '../api/errors';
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
import { formatCentsToBolivianos } from '../utils/money';

interface AdminQrIncidentsScreenProps {
  user: MeResponse;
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

const reconciliationLabels: Record<string,string> = {pending:'Pendiente',late:'Tardío',duplicate:'Duplicado',unassociated:'Sin asociación',mismatch:'Datos no coinciden',registered:'Registrado'};
function statusBadge(status: string) {
  if (status === 'review') {
    return <span className="mj-badge mj-badge-red">▲ En revisión</span>;
  }
  if (status === 'unknown') {
    return <span className="mj-badge mj-badge-gold">● Estado incierto</span>;
  }
  if (status === 'completed') {
    return <span className="mj-badge mj-badge-teal">✓ Finalizado</span>;
  }
  return <span className="mj-badge mj-badge-neutral">{status}</span>;
}

export function AdminQrIncidentsScreen({ user }: AdminQrIncidentsScreenProps) {
  const allowDesignLab = isLocalQrDesignPreviewEnabled();

  const [reconcileDate, setReconcileDate] = useState('');
  const [reconcileReason, setReconcileReason] = useState('');
  const [reconcileItems, setReconcileItems] = useState<Array<{qr_id:string; classification:string; amount:string; currency:string}>>([]);
  const [reconcileMessage, setReconcileMessage] = useState('');
  const [reconciling, setReconciling] = useState(false);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(null);
  const [loadingBranches, setLoadingBranches] = useState(true);

  const [incidents, setIncidents] = useState<QrAttemptRecord[]>([]);
  const [page, setPage] = useState(1);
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
  const [detailError, setDetailError] = useState<string | null>(null);

  const loadIncidentsForBranch = useCallback(async (branchId: number, targetPage: number) => {
    setLoadingList(true);
    setErrorMsg(null);
    setBackendPendingNotice(null);
    setUsingSimulatedIncidents(false);
    try {
      const res = await listAdminQrIncidents(branchId, targetPage, 25);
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
        const firstId = assigned[0].id;
        setSelectedBranchId(firstId);
        await loadIncidentsForBranch(firstId, 1);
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

  async function handleInspectIncident(publicId: string) {
    setDetailError(null);
    setSuccessMsg(null);
    setRetryReason('');

    if (usingSimulatedIncidents && allowDesignLab) {
      const sim = SIMULATED_QR_INCIDENT_DETAILS[publicId];
      if (sim) setSelectedDetail(sim);
      return;
    }

    setLoadingDetail(true);
    try {
      const detail = await getAdminQrIncidentDetail(publicId);
      setSelectedDetail(detail);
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
      setDetailError('Ingresa el motivo obligatorio de resolución / reintento.');
      return;
    }

    if (usingSimulatedIncidents) {
      setDetailError(
        'Modo de vista previa simulada: no se ejecutan finalizaciones ni ventas ficticias.',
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
          `Incidencia ${res.id} resuelta con evidencia bancaria previa: Venta #${res.sale_id} finalizada.`,
        );
      } else {
        setSuccessMsg(
          `Reintento registrado para ${res.id}. Estado actual devuelto por el servidor: ${res.status}.`,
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
          <div className="mj-page-eyebrow">Administración · Conciliación Bancaria</div>
          <h1 className="mj-page-title">Incidencias de cobro QR</h1>
          <p className="mj-page-subtitle">
            Revisa intentos en estado de revisión o incertidumbre, verifica indicadores de evidencia
            bancaria y reintenta la finalización únicamente cuando la evidencia ya esté validada.
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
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

      <section className="mj-card mj-form-grid" aria-label="Conciliación por fecha">
        <h2>Conciliación por fecha</h2>
        <p>Consulta para revisión administrativa; no registra ventas ni devoluciones.</p>
        <label className="mj-field">Fecha <input className="mj-input" type="date" value={reconcileDate} onChange={(e)=>setReconcileDate(e.target.value)} /></label>
        <label className="mj-field">Motivo <input className="mj-input" value={reconcileReason} maxLength={255} onChange={(e)=>setReconcileReason(e.target.value)} /></label>
        <button className="mj-btn mj-btn-secondary" type="button" onClick={()=>void reconcileByDate()} disabled={reconciling || !selectedBranchId || !reconcileDate || !reconcileReason.trim()}>Consultar pagos por fecha</button>
        {reconcileMessage && <p role="status">{reconcileMessage}</p>}
        {reconcileItems.map((item,index)=><p key={`${item.qr_id}-${index}`}>{item.qr_id} · {reconciliationLabels[item.classification] ?? item.classification} · {item.currency} {item.amount}</p>)}
      </section>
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
             El cobro QR permanece deshabilitado en el Punto de Venta normal hasta integrar la rama
            de backend. Desde este laboratorio de pruebas puedes inspeccionar todos los estados
            aprobados de la ventana de cobro QR y la vista de incidencias:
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
          <p>Consultando sucursales asignadas...</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <BranchIcon size={28} />
          <h3>Sin sucursales asignadas para revisar incidencias QR</h3>
          <p>Asígnate una sucursal en «Asignación de sucursales» para auditar sus intentos QR.</p>
        </div>
      ) : (
        <>
          {branches.length > 1 && (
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
                  Intentos que requieren atención ({total})
                  {usingSimulatedIncidents && (
                    <span className="mj-badge mj-badge-gold" style={{ marginLeft: 8 }}>
                      Simulación de prueba
                    </span>
                  )}
                </h2>
              </div>

              {loadingList ? (
                <div className="mj-empty-state">
                  <div className="mj-spinner" style={{ margin: '0 auto 10px' }} />
                  <p>Cargando incidencias QR...</p>
                </div>
              ) : incidents.length === 0 ? (
                <div className="mj-empty-state" style={{ padding: '28px 16px' }}>
                  <CheckCircleIcon size={28} />
                  <h3>Sin incidencias QR pendientes</h3>
                  <p>No existen intentos en estado de revisión o incertidumbre en esta sucursal.</p>
                </div>
              ) : (
                <div className="mj-table-wrap">
                  <table className="mj-table mj-table-compact">
                    <thead>
                      <tr>
                        <th>Intento / Sesión</th>
                        <th>Estado</th>
                        <th>Pago banco</th>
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
                            <td>
                              <span className="mj-sku-pill">{item.public_id}</span>
                              <div
                                style={{
                                  fontSize: 11,
                                  color: 'var(--cb-text-secondary)',
                                  marginTop: 2,
                                }}
                              >
                                Sesión #{item.register_session_id}
                                {item.issue_code ? ` · ${item.issue_code}` : ''}
                              </div>
                            </td>
                            <td>{statusBadge(item.status)}</td>
                            <td>
                              {item.bank_payment_confirmed ? (
                                <span className="mj-badge mj-badge-teal">Confirmado</span>
                              ) : item.bank_reported_paid ? (
                                <span className="mj-badge mj-badge-gold">Reportado</span>
                              ) : (
                                <span className="mj-badge mj-badge-neutral">Sin confirmar</span>
                              )}
                            </td>
                            <td
                              style={{
                                textAlign: 'right',
                                fontWeight: 800,
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              {formatCentsToBolivianos(item.total_cents)}
                            </td>
                            <td style={{ textAlign: 'right' }}>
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
            <div className="mj-card" style={{ marginBottom: 0 }}>
              {!selectedDetail ? (
                <div className="mj-empty-state" style={{ padding: '32px 16px' }}>
                  <QrCodeIcon size={28} />
                  <h3>Selecciona una incidencia QR</h3>
                  <p>
                    Pulsa «Revisar» en cualquier intento para inspeccionar sus indicadores de
                    evidencia bancaria, bitácora de eventos y opciones de resolución.
                  </p>
                </div>
              ) : (
                <div>
                  <div className="mj-card-header" style={{ marginBottom: 10 }}>
                    <div>
                      <span className="mj-sku-pill">{selectedDetail.attempt.public_id}</span>
                      <h2 className="mj-card-title" style={{ marginTop: 4 }}>
                        Importe bloqueado:{' '}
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
                        Venta asociada registrada: <strong>Venta #{selectedDetail.sale_id}</strong>
                      </span>
                    </div>
                  )}

                  {/* BITÁCORA INMUTABLE DE EVENTOS */}
                  <div style={{ marginBottom: 14 }}>
                    <div className="mj-label" style={{ marginBottom: 6 }}>
                      Bitácora inmutable de eventos ({selectedDetail.events.data.length})
                    </div>
                    <div className="mj-table-wrap">
                      <table className="mj-table mj-table-compact">
                        <thead>
                          <tr>
                            <th>Evento</th>
                            <th>Transición</th>
                            <th>Detalle / Motivo</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedDetail.events.data.map((ev) => (
                            <tr key={ev.id}>
                              <td style={{ fontWeight: 700 }}>{ev.event}</td>
                              <td style={{ fontSize: 12 }}>
                                {ev.from_status ?? '—'} → <strong>{ev.to_status ?? '—'}</strong>
                              </td>
                              <td style={{ fontSize: 12 }}>{ev.reason ?? '—'}</td>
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
                        Esta acción <strong>no confirma pagos manualmente</strong>. Solo registra tu
                        motivo en auditoría y solicita al servidor reintentar la finalización de
                        venta si la evidencia bancaria ya fue verificada (por ejemplo, tras reponer
                        stock controlado).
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
                        placeholder="Ej. Stock controlado ajustado tras conteo físico en tienda..."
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
                          ? 'Solicitando reintento al servidor...'
                          : 'Reintentar finalización con evidencia verificada'}
                      </span>
                    </button>
                  </form>
                </div>
              )}
            </div>
          </div>
        </>
      )}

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
          registerLabel="DEMO - Caja 1 · Sesión #1"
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
