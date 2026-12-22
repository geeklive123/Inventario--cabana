import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  checkQrAttempt,
  getCurrentRegisterSession,
  getQrAttempt,
  getQrAttemptImageUrl,
  getSaleDetail,
  listAssignedBranches,
  listBranchRegisterSessions,
  listSessionQrAttempts,
} from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  AlertIcon,
  BranchIcon,
  CartIcon,
  CheckCircleIcon,
  QrCodeIcon,
  RefreshIcon,
  SearchIcon,
} from '../components/Icons';
import type {
  AppScreen,
  Branch,
  MeResponse,
  QrAttemptRecord,
  QrAttemptSnapshotLine,
  RegisterSessionListItem,
  SaleDetailResponse,
  SelectedWorkstation,
} from '../types/api';
import { formatCentsToBolivianos } from '../utils/money';

interface CashierQrPaymentsScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  qrCheckoutEnabled?: boolean;
  qrReconciliationEnabled?: boolean;
  onNavigate: (screen: AppScreen) => void;
  embedded?: boolean;
}

type QrListFilter = 'all' | 'paid' | 'unpaid' | 'review' | 'cancelled';

function extractLines(snapshot: QrAttemptRecord['cart_snapshot']): QrAttemptSnapshotLine[] {
  if (!snapshot) return [];
  if (Array.isArray(snapshot)) return snapshot;
  if (Array.isArray(snapshot.lines)) return snapshot.lines;
  return [];
}

function formatLocalTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-BO', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function CashierQrPaymentsScreen({
  user,
  workstation,
  qrCheckoutEnabled = false,
  qrReconciliationEnabled = false,
  onNavigate,
  embedded = false,
}: CashierQrPaymentsScreenProps) {
  const canVerifyExistingQr = qrCheckoutEnabled || qrReconciliationEnabled;
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(
    workstation?.branchId ?? null,
  );
  const [sessions, setSessions] = useState<RegisterSessionListItem[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(
    workstation?.sessionId ?? null,
  );
  const [attempts, setAttempts] = useState<QrAttemptRecord[]>([]);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [totalRecords, setTotalRecords] = useState(0);

  const [filter, setFilter] = useState<QrListFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [loadingContext, setLoadingContext] = useState(true);
  const [loadingAttempts, setLoadingAttempts] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [previewQrAttempt, setPreviewQrAttempt] = useState<QrAttemptRecord | null>(null);
  const [selectedAttemptDetail, setSelectedAttemptDetail] = useState<{
    attempt: QrAttemptRecord;
    saleDetail: SaleDetailResponse | null;
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const loadAttemptsForSession = useCallback(async (sessionId: number, targetPage = 1) => {
    setLoadingAttempts(true);
    setErrorMsg(null);
    try {
      const res = await listSessionQrAttempts(sessionId, targetPage, 25);
      setAttempts(res.data);
      setPage(res.current_page);
      setLastPage(res.last_page);
      setTotalRecords(res.total);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : 'No se pudo cargar el listado de cobros QR de la sesión.',
      );
    } finally {
      setLoadingAttempts(false);
    }
  }, []);

  const loadBranchContext = useCallback(
    async (branchId: number, preferredSessionId?: number | null) => {
      setLoadingContext(true);
      setErrorMsg(null);
      try {
        const [activeSession, sessionPage] = await Promise.all([
          getCurrentRegisterSession(branchId),
          listBranchRegisterSessions({ branchId, status: 'all', page: 1, perPage: 20 }),
        ]);
        setSessions(sessionPage.data);
        const chosenId =
          preferredSessionId && sessionPage.data.some((s) => s.id === preferredSessionId)
            ? preferredSessionId
            : activeSession?.id ?? sessionPage.data[0]?.id ?? null;
        setSelectedSessionId(chosenId);
        if (chosenId !== null) {
          await loadAttemptsForSession(chosenId, 1);
        } else {
          setAttempts([]);
          setTotalRecords(0);
        }
      } catch (err) {
        setErrorMsg(
          err instanceof ApiError ? err.message : 'No se pudieron consultar las sesiones de caja.',
        );
      } finally {
        setLoadingContext(false);
      }
    },
    [loadAttemptsForSession],
  );

  useEffect(() => {
    let mounted = true;
    async function init() {
      setLoadingContext(true);
      try {
        const assigned = await listAssignedBranches();
        if (!mounted) return;
        setBranches(assigned);
        const initialBranchId =
          workstation?.branchId && assigned.some((b) => b.id === workstation.branchId)
            ? workstation.branchId
            : assigned[0]?.id ?? null;
        setSelectedBranchId(initialBranchId);
        if (initialBranchId !== null) {
          await loadBranchContext(initialBranchId, workstation?.sessionId ?? null);
        } else {
          setLoadingContext(false);
        }
      } catch (err) {
        if (!mounted) return;
        setErrorMsg(
          err instanceof ApiError ? err.message : 'No se pudieron cargar tus sucursales.',
        );
        setLoadingContext(false);
      }
    }
    void init();
    return () => {
      mounted = false;
    };
  }, [loadBranchContext, workstation?.branchId, workstation?.sessionId]);

  async function handleVerifyAttemptNow(attempt: QrAttemptRecord) {
    if (!canVerifyExistingQr || checkingId) return;
    setCheckingId(attempt.public_id);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const checkRes = await checkQrAttempt(attempt.public_id);
      const updated = await getQrAttempt(attempt.public_id);
      setAttempts((prev) =>
        prev.map((item) => (item.public_id === attempt.public_id ? updated : item)),
      );
      if (checkRes.status === 'completed' && checkRes.sale_id !== null) {
        const payerLabel = updated.payer_info?.sender_name
          ? ` (${updated.payer_info.sender_name})`
          : '';
        setInfoMsg(
          `¡Pago confirmado${payerLabel}! Se registró la Venta #${checkRes.sale_id} por ${formatCentsToBolivianos(updated.total_cents)}.`,
        );
      } else if (checkRes.status === 'pending') {
        setInfoMsg('El banco reporta que este código QR todavía no fue pagado.');
      } else if (checkRes.status === 'cancelled') {
        setInfoMsg('Este código QR figura como cancelado.');
      } else {
        setInfoMsg(`Estado actualizado por el servidor: ${checkRes.status}.`);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : 'Error de comunicación al consultar el estado del QR en el servidor.',
      );
    } finally {
      setCheckingId(null);
    }
  }

  async function handleOpenAttemptReceipt(attempt: QrAttemptRecord) {
    setLoadingDetail(true);
    setErrorMsg(null);
    try {
      const [freshAttempt, saleDetail] = await Promise.all([
        getQrAttempt(attempt.public_id),
        attempt.sale?.id ? getSaleDetail(attempt.sale.id) : Promise.resolve(null),
      ]);
      setSelectedAttemptDetail({ attempt: freshAttempt, saleDetail });
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'No se pudo abrir el comprobante del pago QR.',
      );
    } finally {
      setLoadingDetail(false);
    }
  }

  const summary = useMemo(() => {
    let paidCount = 0;
    let paidCents = 0;
    let unpaidCount = 0;
    let reviewCount = 0;
    let cancelledCount = 0;
    for (const a of attempts) {
      if (a.status === 'completed') {
        paidCount += 1;
        paidCents += a.total_cents;
      } else if (a.status === 'pending' || a.status === 'prepared' || a.status === 'generating') {
        unpaidCount += 1;
      } else if (a.status === 'review' || a.status === 'unknown') {
        reviewCount += 1;
      } else if (a.status === 'cancelled') {
        cancelledCount += 1;
      }
    }
    return { paidCount, paidCents, unpaidCount, reviewCount, cancelledCount };
  }, [attempts]);

  const filteredAttempts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return attempts.filter((a) => {
      if (filter === 'paid' && a.status !== 'completed') return false;
      if (
        filter === 'unpaid' &&
        a.status !== 'pending' &&
        a.status !== 'prepared' &&
        a.status !== 'generating'
      ) {
        return false;
      }
      if (filter === 'review' && a.status !== 'review' && a.status !== 'unknown') return false;
      if (filter === 'cancelled' && a.status !== 'cancelled') return false;

      if (!q) return true;
      const linesText = extractLines(a.cart_snapshot)
        .map((l) => `${l.sku} ${l.name ?? ''}`)
        .join(' ')
        .toLowerCase();
      const payerText = [
        a.payer_info?.sender_name ?? '',
        a.payer_info?.sender_bank_name ?? '',
        a.payer_info?.sender_bank_code ?? '',
        a.payer_info?.transaction_id ?? '',
        a.payer_info?.sender_account_masked ?? '',
        a.public_id,
        a.commercial_reference ?? '',
        a.sale?.id ? `venta ${a.sale.id} #${a.sale.id}` : '',
        formatCentsToBolivianos(a.total_cents),
        linesText,
      ]
        .join(' ')
        .toLowerCase();
      return payerText.includes(q);
    });
  }, [attempts, filter, searchQuery]);

  const activeSessionMeta = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) ?? null,
    [selectedSessionId, sessions],
  );

  return (
    <section className="mj-page">
      <div className="mj-page-header">
        <div>
          {!embedded && <h1 className="mj-page-title">Pagos QR de Caja</h1>}
          <p className="mj-page-subtitle">
            {embedded
              ? 'Supervisión administrativa de cobros QR autorizados y pendientes por turno y caja, con cliente pagador, banco origen, monto y transacción.'
              : 'Verifica al instante si un QR fue pagado o sigue pendiente, con nombre del cliente, banco origen, monto y número de transacción.'}
          </p>
        </div>

        <div className="mj-page-actions">
          {!embedded && (
            <button
              type="button"
              className="mj-btn mj-btn-primary mj-btn-sm"
              onClick={() => onNavigate('pos')}
            >
              <CartIcon size={15} />
              <span>Ir al Punto de Venta</span>
            </button>
          )}
          {selectedSessionId !== null && (
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={() => void loadAttemptsForSession(selectedSessionId, page)}
              disabled={loadingAttempts}
            >
              <RefreshIcon size={15} />
              <span>{loadingAttempts ? 'Actualizando...' : 'Actualizar lista'}</span>
            </button>
          )}
        </div>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      <FeedbackBanner kind="info" message={infoMsg} onDismiss={() => setInfoMsg(null)} />

      {branches.length > 1 && (
        <div className="mj-branch-tabs" role="tablist" aria-label="Sucursales asignadas">
          {branches.map((b) => (
            <button
              key={b.id}
              type="button"
              className={`mj-branch-tab ${b.id === selectedBranchId ? 'is-active' : ''}`}
              onClick={() => {
                setSelectedBranchId(b.id);
                void loadBranchContext(b.id, null);
              }}
            >
              <BranchIcon size={16} />
              <span>{b.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* SELECTOR DE SESIÓN DE CAJA (LA CAJERA SOLO VE SUS PROPIAS SESIONES) */}
      <div className="mj-card" style={{ padding: '12px 16px', marginBottom: 14 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <label
              htmlFor="cashier-qr-session-select"
              style={{ fontWeight: 700, fontSize: 13, color: 'var(--mj-ink)' }}
            >
              Turno de caja ({user.role === 'cashier' ? 'solo tus turnos' : 'sesiones de sucursal'}):
            </label>
            <select
              id="cashier-qr-session-select"
              className="mj-select mj-qr-session"
              value={selectedSessionId ?? ''}
              disabled={loadingContext || sessions.length === 0}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                if (!Number.isNaN(nextId) && nextId > 0) {
                  setSelectedSessionId(nextId);
                  void loadAttemptsForSession(nextId, 1);
                }
              }}
            >
              {sessions.length === 0 ? (
                <option value="">Sin turnos de caja registrados</option>
              ) : (
                sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    Sesión #{s.id} · {s.register_name}
                    {user.role === 'admin' && s.user_name ? ` · ${s.user_name}` : ''} ·{' '}
                    {s.closed_at ? 'Cerrada' : '● Abierta actualmente'}
                  </option>
                ))
              )}
            </select>
          </div>

          {activeSessionMeta && (
            <span
              className={`mj-badge ${activeSessionMeta.closed_at ? 'mj-badge-neutral' : 'mj-badge-green'}`}
            >
              {activeSessionMeta.closed_at
                ? `Sesión #${activeSessionMeta.id} cerrada`
                : `● Caja activa: ${activeSessionMeta.register_name} (Sesión #${activeSessionMeta.id})`}
            </span>
          )}
        </div>
      </div>

      {/* RESUMEN RÁPIDO DE COBROS QR DEL TURNO */}
      <div className="mj-qr-summary">
        <div className="mj-card" style={{ padding: '12px 16px', borderLeft: '4px solid #16a34a' }}>
          <div style={{ fontSize: 12, color: 'var(--mj-ink-secondary)', fontWeight: 600 }}>
            QR Pagados (Confirmados)
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#15803d', marginTop: 2 }}>
            {formatCentsToBolivianos(summary.paidCents)}
          </div>
          <div style={{ fontSize: 12, color: 'var(--mj-ink-secondary)' }}>
            {summary.paidCount} {summary.paidCount === 1 ? 'pago acreditado' : 'pagos acreditados'}
          </div>
        </div>

        <div className="mj-card" style={{ padding: '12px 16px', borderLeft: '4px solid var(--cb-primary)' }}>
          <div style={{ fontSize: 12, color: 'var(--mj-ink-secondary)', fontWeight: 600 }}>
            Pendientes (Sin pagar aún)
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--mj-ink)', marginTop: 2 }}>
            {summary.unpaidCount}
          </div>
          <div style={{ fontSize: 12, color: 'var(--mj-ink-secondary)' }}>
            Puedes verificar si el cliente ya pagó
          </div>
        </div>

        <div className="mj-card" style={{ padding: '12px 16px', borderLeft: '4px solid #f59e0b' }}>
          <div style={{ fontSize: 12, color: 'var(--mj-ink-secondary)', fontWeight: 600 }}>
            En revisión / Estado incierto
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#b45309', marginTop: 2 }}>
            {summary.reviewCount}
          </div>
          <div style={{ fontSize: 12, color: 'var(--mj-ink-secondary)' }}>
            Retenidos para verificación segura
          </div>
        </div>

        <div className="mj-card" style={{ padding: '12px 16px', borderLeft: '4px solid #94a3b8' }}>
          <div style={{ fontSize: 12, color: 'var(--mj-ink-secondary)', fontWeight: 600 }}>
            QR Cancelados
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#475569', marginTop: 2 }}>
            {summary.cancelledCount}
          </div>
          <div style={{ fontSize: 12, color: 'var(--mj-ink-secondary)' }}>
            Anulados sin cobro
          </div>
        </div>
      </div>

      {/* FILTROS RÁPIDOS Y BUSCADOR POR CLIENTE / BANCO / MONTO */}
      <div className="mj-card" style={{ padding: '14px 16px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            marginBottom: 12,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="tablist">
            {(
              [
                { id: 'all', label: `Todos (${attempts.length})` },
                { id: 'paid', label: `Pagados (${summary.paidCount})` },
                { id: 'unpaid', label: `Sin pagar (${summary.unpaidCount})` },
                { id: 'review', label: `En revisión (${summary.reviewCount})` },
                { id: 'cancelled', label: `Cancelados (${summary.cancelledCount})` },
              ] as Array<{ id: QrListFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`mj-btn mj-btn-sm ${
                  filter === tab.id ? 'mj-btn-primary' : 'mj-btn-secondary'
                }`}
                onClick={() => setFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: 380 }}>
            <input
              type="search"
              className="mj-input"
              style={{ height: 36, paddingLeft: 32 }}
              placeholder="Buscar cliente, banco, monto, N° transacción..."
              aria-label="Buscar en pagos QR de caja"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <span
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--mj-ink-secondary)',
                pointerEvents: 'none',
              }}
            >
              <SearchIcon size={15} />
            </span>
          </div>
        </div>

        {loadingContext || loadingAttempts ? (
          <div className="mj-empty-state" style={{ padding: '28px 16px' }}>
            <div className="mj-spinner" />
            <p>Consultando operaciones QR de la caja...</p>
          </div>
        ) : filteredAttempts.length === 0 ? (
          <div className="mj-empty-state" style={{ padding: '28px 16px' }}>
            <QrCodeIcon size={28} />
            <h3>No hay operaciones QR para este filtro</h3>
            <p>
              {selectedSessionId === null
                ? 'Abre un turno de caja para generar y consultar pagos con código QR.'
                : 'Los códigos QR generados y pagados en este turno aparecerán aquí automáticamente.'}
            </p>
          </div>
        ) : (
          <div className="mj-table-wrap">
            <table className="mj-table mj-table-compact mj-stack-table mj-qr-table">
              <thead>
                <tr>
                  <th>Estado / Venta</th>
                  <th>Cliente pagador</th>
                  <th>Banco origen</th>
                  <th>Monto</th>
                  <th>Fecha / Transacción</th>
                  <th>Productos</th>
                  <th style={{ textAlign: 'right' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredAttempts.map((item) => {
                  const lines = extractLines(item.cart_snapshot);
                  const payer = item.payer_info;
                  const isPaid = item.status === 'completed';
                  const isPending =
                    item.status === 'pending' ||
                    item.status === 'prepared' ||
                    item.status === 'generating';
                  const isReviewOrUnknown =
                    item.status === 'review' || item.status === 'unknown';

                  return (
                    <tr key={item.public_id}>
                      <td data-label="Estado">
                        <div>
                          {isPaid ? (
                            <div>
                              <span
                                className="mj-badge mj-badge-green"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                <CheckCircleIcon size={13} />
                                <span>
                                  Pagado{item.sale?.id ? ` · Venta #${item.sale.id}` : ''}
                                </span>
                              </span>
                            </div>
                          ) : isPending ? (
                            <span className="mj-badge mj-badge-amber">
                              ⏳ Sin pagar ({item.status === 'pending' ? 'QR activo' : 'Preparando'})
                            </span>
                          ) : isReviewOrUnknown ? (
                            <div>
                              <span
                                className="mj-badge mj-badge-red"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                <AlertIcon size={13} />
                                <span>
                                  {item.bank_reported_paid
                                    ? 'Abono en revisión'
                                    : 'Estado por verificar'}
                                </span>
                              </span>
                            </div>
                          ) : (
                            <span className="mj-badge mj-badge-neutral">Cancelado</span>
                          )}
                          <div
                            style={{
                              fontSize: 11,
                              color: 'var(--mj-ink-secondary)',
                              marginTop: 3,
                              fontFamily: 'monospace',
                            }}
                            title={item.public_id}
                          >
                            {item.commercial_reference
                              ? `Ref. ${item.commercial_reference}`
                              : item.public_id.slice(0, 13)}
                          </div>
                        </div>
                      </td>

                      <td data-label="Cliente">
                        {payer?.sender_name ? (
                          <div>
                            <div style={{ fontWeight: 700, color: 'var(--mj-ink)' }}>
                              {payer.sender_name}
                            </div>
                            {payer.sender_account_masked && (
                              <div style={{ fontSize: 11.5, color: 'var(--mj-ink-secondary)' }}>
                                Cta. {payer.sender_account_masked}
                              </div>
                            )}
                          </div>
                        ) : isPaid || item.bank_reported_paid ? (
                          <span style={{ fontSize: 12, color: 'var(--mj-ink-secondary)' }}>
                            Pago acreditado (sin nombre en registro previo)
                          </span>
                        ) : (
                          <span style={{ fontSize: 12, color: 'var(--mj-ink-secondary)' }}>
                            — Sin pago registrado —
                          </span>
                        )}
                      </td>

                      <td data-label="Banco">
                        {payer?.sender_bank_name ? (
                          <div>
                            <div style={{ fontWeight: 600, color: 'var(--mj-ink)' }}>
                              {payer.sender_bank_name}
                            </div>
                            {payer.sender_bank_code && (
                              <div style={{ fontSize: 11, color: 'var(--mj-ink-secondary)' }}>
                                Código {payer.sender_bank_code}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span style={{ fontSize: 12, color: 'var(--mj-ink-secondary)' }}>—</span>
                        )}
                      </td>

                      <td data-label="Monto">
                        <div>
                          <strong
                            style={{
                              fontSize: 15,
                              color: isPaid ? '#15803d' : 'var(--mj-ink)',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {formatCentsToBolivianos(item.total_cents)}
                          </strong>
                          {(item.payment_mode === 'mixed' || (item.cash_amount_cents ?? 0) > 0) && (
                            <div style={{ fontSize: 11, color: 'var(--mj-ink-secondary)', marginTop: 2 }}>
                              Mixto · Efectivo {formatCentsToBolivianos(item.cash_amount_cents ?? 0)}
                            </div>
                          )}
                        </div>
                      </td>

                      <td data-label="Fecha">
                        <div>
                          {payer?.payment_date || payer?.payment_time ? (
                            <div style={{ fontSize: 12, fontWeight: 600 }}>
                              {payer.payment_date ?? ''} {payer.payment_time ?? ''}
                            </div>
                          ) : (
                            <div style={{ fontSize: 12 }}>
                              {formatLocalTimestamp(item.created_at)}
                            </div>
                          )}
                          {payer?.transaction_id && (
                            <div
                              style={{
                                fontSize: 11.5,
                                color: 'var(--cb-primary)',
                                fontWeight: 700,
                                fontFamily: 'monospace',
                              }}
                            >
                              Tx #{payer.transaction_id}
                            </div>
                          )}
                        </div>
                      </td>

                      <td data-label="Productos">
                        {lines.length > 0 ? (
                          <div style={{ fontSize: 12, maxWidth: 230 }}>
                            {lines.slice(0, 2).map((l) => (
                              <div
                                key={`${l.sku}-${l.units}`}
                                style={{
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                                title={`${l.units}× ${l.name ?? l.sku}`}
                              >
                                <strong>{l.units}×</strong> {l.name ?? l.sku}
                              </div>
                            ))}
                            {lines.length > 2 && (
                              <div style={{ fontSize: 11, color: 'var(--mj-ink-secondary)' }}>
                                +{lines.length - 2} más
                              </div>
                            )}
                          </div>
                        ) : (
                          <span style={{ fontSize: 12, color: 'var(--mj-ink-secondary)' }}>—</span>
                        )}
                      </td>

                      <td className="is-stack-actions" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div
                          style={{
                            display: 'inline-flex',
                            gap: 6,
                            justifyContent: 'flex-end',
                            flexWrap: 'wrap',
                          }}
                        >
                          {(item.status === 'pending' || item.status === 'unknown') &&
                            canVerifyExistingQr &&
                            item.user_id === user.id && (
                              <button
                                type="button"
                                className="mj-btn mj-btn-primary mj-btn-sm"
                                disabled={checkingId === item.public_id}
                                onClick={() => void handleVerifyAttemptNow(item)}
                              >
                                {checkingId === item.public_id
                                  ? 'Consultando...'
                                  : 'Verificar si pagó'}
                              </button>
                            )}

                          {item.status === 'pending' && canVerifyExistingQr && (
                            <button
                              type="button"
                              className="mj-btn mj-btn-secondary mj-btn-sm"
                              onClick={() => setPreviewQrAttempt(item)}
                            >
                              Ver QR
                            </button>
                          )}

                          <button
                            type="button"
                            className="mj-btn mj-btn-ghost mj-btn-sm"
                            disabled={loadingDetail}
                            onClick={() => void handleOpenAttemptReceipt(item)}
                          >
                            {isPaid && item.sale?.id ? `Ver venta #${item.sale.id}` : 'Detalle'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {lastPage > 1 && selectedSessionId !== null && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginTop: 12,
              paddingTop: 10,
              borderTop: '1px solid var(--mj-border)',
            }}
          >
            <span style={{ fontSize: 12, color: 'var(--mj-ink-secondary)' }}>
              Página {page} de {lastPage} ({totalRecords} registros QR)
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                disabled={page <= 1 || loadingAttempts}
                onClick={() => void loadAttemptsForSession(selectedSessionId, page - 1)}
              >
                Anterior
              </button>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                disabled={page >= lastPage || loadingAttempts}
                onClick={() => void loadAttemptsForSession(selectedSessionId, page + 1)}
              >
                Siguiente
              </button>
            </div>
          </div>
        )}
      </div>

      {/* MODAL PARA VOLVER A MOSTRAR UN QR PENDIENTE */}
      {previewQrAttempt && (
        <div
          className="mj-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Código QR pendiente"
          onClick={() => setPreviewQrAttempt(null)}
        >
          <div
            className="mj-modal"
            style={{ maxWidth: 420, textAlign: 'center' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="mj-modal-title" style={{ marginBottom: 4 }}>
              QR pendiente de pago
            </h2>
            <p style={{ fontSize: 13, color: 'var(--mj-ink-secondary)', margin: '0 0 12px' }}>
              Importe fijo: <strong>{formatCentsToBolivianos(previewQrAttempt.total_cents)}</strong>
            </p>
            <div
              style={{
                background: '#fff',
                border: '1px solid var(--mj-border)',
                borderRadius: 10,
                padding: 12,
                display: 'inline-block',
              }}
            >
              <img
                src={getQrAttemptImageUrl(previewQrAttempt.public_id)}
                alt={`QR pendiente ${previewQrAttempt.public_id}`}
                style={{ width: 230, height: 230, objectFit: 'contain' }}
              />
            </div>
            <div
              style={{
                display: 'flex',
                gap: 8,
                justifyContent: 'center',
                marginTop: 16,
              }}
            >
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                disabled={checkingId === previewQrAttempt.public_id}
                onClick={async () => {
                  const current = previewQrAttempt;
                  setPreviewQrAttempt(null);
                  await handleVerifyAttemptNow(current);
                }}
              >
                Verificar si ya pagó
              </button>
              <button
                type="button"
                className="mj-btn mj-btn-secondary"
                onClick={() => setPreviewQrAttempt(null)}
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE DETALLE COMPLETO DEL PAGO QR Y DATOS DEL PAGADOR */}
      {selectedAttemptDetail && (
        <div
          className="mj-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Detalle de operación QR"
          onClick={() => setSelectedAttemptDetail(null)}
        >
          <div
            className="mj-modal"
            style={{ maxWidth: 560 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mj-modal-header">
              <div>
                <h2 className="mj-modal-title">
                  {selectedAttemptDetail.attempt.sale?.id
                    ? `Comprobante QR · Venta #${selectedAttemptDetail.attempt.sale.id}`
                    : 'Detalle de operación QR'}
                </h2>
                <div style={{ fontSize: 12, color: 'var(--mj-ink-secondary)' }}>
                  ID: {selectedAttemptDetail.attempt.public_id}
                </div>
              </div>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => setSelectedAttemptDetail(null)}
              >
                Cerrar
              </button>
            </div>

            <div className="mj-detail-grid" style={{ marginTop: 12, marginBottom: 14 }}>
              <div className="mj-detail-box">
                <div className="mj-detail-box-label">Monto QR</div>
                <div className="mj-detail-box-value" style={{ fontSize: 20, color: '#15803d' }}>
                  {formatCentsToBolivianos(selectedAttemptDetail.attempt.total_cents)}
                </div>
              </div>
              <div className="mj-detail-box">
                <div className="mj-detail-box-label">Estado</div>
                <div className="mj-detail-box-value" style={{ fontSize: 15 }}>
                  {selectedAttemptDetail.attempt.status === 'completed'
                    ? '✓ Pagado y registrado'
                    : selectedAttemptDetail.attempt.status === 'pending'
                      ? '⏳ Sin pagar aún'
                      : selectedAttemptDetail.attempt.status === 'cancelled'
                        ? 'Cancelado'
                        : 'En revisión'}
                </div>
              </div>
              <div className="mj-detail-box">
                <div className="mj-detail-box-label">Cliente pagador</div>
                <div className="mj-detail-box-value" style={{ fontSize: 14 }}>
                  {selectedAttemptDetail.attempt.payer_info?.sender_name ?? 'No disponible'}
                </div>
              </div>
              <div className="mj-detail-box">
                <div className="mj-detail-box-label">Banco origen</div>
                <div className="mj-detail-box-value" style={{ fontSize: 14 }}>
                  {selectedAttemptDetail.attempt.payer_info?.sender_bank_name
                    ? `${selectedAttemptDetail.attempt.payer_info.sender_bank_name}${
                        selectedAttemptDetail.attempt.payer_info.sender_bank_code
                          ? ` (${selectedAttemptDetail.attempt.payer_info.sender_bank_code})`
                          : ''
                      }`
                    : 'No disponible'}
                </div>
              </div>
              <div className="mj-detail-box">
                <div className="mj-detail-box-label">Cuenta origen</div>
                <div className="mj-detail-box-value" style={{ fontSize: 14 }}>
                  {selectedAttemptDetail.attempt.payer_info?.sender_account_masked ??
                    'No disponible'}
                </div>
              </div>
              <div className="mj-detail-box">
                <div className="mj-detail-box-label">N° Transacción / Hora banco</div>
                <div className="mj-detail-box-value" style={{ fontSize: 13 }}>
                  {selectedAttemptDetail.attempt.payer_info?.transaction_id
                    ? `#${selectedAttemptDetail.attempt.payer_info.transaction_id}`
                    : '—'}
                  {selectedAttemptDetail.attempt.payer_info?.payment_date ||
                  selectedAttemptDetail.attempt.payer_info?.payment_time
                    ? ` · ${selectedAttemptDetail.attempt.payer_info?.payment_date ?? ''} ${
                        selectedAttemptDetail.attempt.payer_info?.payment_time ?? ''
                      }`
                    : ''}
                </div>
              </div>
            </div>

            <div className="mj-table-wrap">
              <table className="mj-table mj-table-compact">
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Producto</th>
                    <th>Cant.</th>
                    <th>Unitario</th>
                    <th>Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    selectedAttemptDetail.saleDetail?.lines ??
                    extractLines(selectedAttemptDetail.attempt.cart_snapshot)
                  ).map((line) => (
                    <tr key={`${line.sku}-${line.units}`}>
                      <td>
                        <span className="mj-sku-pill">{line.sku}</span>
                      </td>
                      <td>{line.name ?? line.sku}</td>
                      <td>{line.units} u.</td>
                      <td>{formatCentsToBolivianos(line.unit_price_cents)}</td>
                      <td>
                        <strong>{formatCentsToBolivianos(line.subtotal_cents)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
