import { peekView, rememberView, useRemembered } from '../utils/viewMemory';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { useAdminBranch } from '../hooks/adminBranch';
import { ApiError } from '../api/errors';
import { AdminDialog } from '../components/AdminDialog';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { BranchIcon, CartIcon, QrCodeIcon, RefreshIcon, SearchIcon } from '../components/Icons';
import type {
  AppScreen,
  Branch,
  MeResponse,
  QrAttemptRecord,
  QrAttemptSnapshotLine,
  QrPayerInfo,
  RegisterSessionListItem,
  SaleDetailResponse,
  SelectedWorkstation,
} from '../types/api';
import { formatServerDateTime } from '../utils/datetime';
import { formatCentsToBolivianos } from '../utils/money';

interface CashierQrPaymentsScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  qrCheckoutEnabled?: boolean;
  qrReconciliationEnabled?: boolean;
  onNavigate: (screen: AppScreen) => void;
  /** Administración: abre «Por revisar», donde se resuelven los cobros dudosos. */
  onReview?: () => void;
  embedded?: boolean;
}

type QrGroup = 'paid' | 'unpaid' | 'review' | 'cancelled';
type QrListFilter = 'all' | QrGroup;
type Feedback = { kind: 'error' | 'info' | 'success'; text: string };

const SESSIONS_PER_PAGE = 20;

const FILTERS: Array<{ id: QrListFilter; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'paid', label: 'Pagados' },
  { id: 'unpaid', label: 'Sin pagar' },
  { id: 'review', label: 'En revisión' },
  { id: 'cancelled', label: 'Cancelados' },
];

function groupOf(attempt: QrAttemptRecord): QrGroup {
  if (attempt.status === 'completed') return 'paid';
  if (attempt.status === 'cancelled') return 'cancelled';
  if (attempt.status === 'review' || attempt.status === 'unknown') return 'review';
  return 'unpaid';
}

function statusOf(attempt: QrAttemptRecord): { label: string; badge: string } {
  switch (groupOf(attempt)) {
    case 'paid':
      return { label: `Pagado${attempt.sale?.id ? ` · Venta #${attempt.sale.id}` : ''}`, badge: 'mj-badge-success' };
    case 'cancelled':
      return { label: 'Cancelado', badge: 'mj-badge-neutral' };
    case 'review':
      return {
        label: attempt.bank_reported_paid ? 'Pago por revisar' : 'Por verificar',
        badge: 'mj-badge-danger',
      };
    default:
      return { label: attempt.status === 'pending' ? 'Sin pagar' : 'Preparando QR', badge: 'mj-badge-warning' };
  }
}

function extractLines(snapshot: QrAttemptRecord['cart_snapshot']): QrAttemptSnapshotLine[] {
  if (!snapshot) return [];
  if (Array.isArray(snapshot)) return snapshot;
  if (Array.isArray(snapshot.lines)) return snapshot.lines;
  return [];
}

/** El banco manda fecha y hora por separado, ya en hora de Bolivia: «21/12/2026, 11:57». */
function formatBankDate(payer: QrPayerInfo | null | undefined): string | null {
  if (!payer?.payment_date && !payer?.payment_time) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(payer.payment_date ?? '');
  const date = iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : payer.payment_date;
  return [date, payer.payment_time?.slice(0, 5)].filter(Boolean).join(', ');
}

/** Todos los cobros del turno: los totales, los filtros y la búsqueda valen para el turno completo. */
async function loadAllAttempts(sessionId: number): Promise<QrAttemptRecord[]> {
  const first = await listSessionQrAttempts(sessionId, 1);
  const all = [...first.data];
  for (let page = 2; page <= first.last_page; page += 1) {
    all.push(...(await listSessionQrAttempts(sessionId, page)).data);
  }
  // Un QR nuevo durante la carga corre las páginas y puede repetir uno.
  return [...new Map(all.map((attempt) => [attempt.public_id, attempt])).values()];
}

/** La cajera ve sus turnos; administración la abre dentro de «Cobros QR», con la sucursal del menú. */
export function CashierQrPaymentsScreen({
  user,
  workstation,
  qrCheckoutEnabled = false,
  qrReconciliationEnabled = false,
  onNavigate,
  onReview,
  embedded = false,
}: CashierQrPaymentsScreenProps) {
  const menuBranchId = useAdminBranch()?.branchId ?? null;
  const canVerifyExistingQr = qrCheckoutEnabled || qrReconciliationEnabled;
  const isCashier = user.role === 'cashier';
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(workstation?.branchId ?? null);
  const [sessions, setSessions] = useState<RegisterSessionListItem[]>([]);
  const [sessionsPage, setSessionsPage] = useState({ current: 1, last: 1 });
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(workstation?.sessionId ?? null);
  const [attempts, setAttempts] = useState<QrAttemptRecord[]>([]);
  const [filter, setFilter] = useRemembered<QrListFilter>('qrShift.filter', 'all');
  const [searchQuery, setSearchQuery] = useRemembered('qrShift.search', '');
  const [loadingContext, setLoadingContext] = useState(true);
  const [loadingAttempts, setLoadingAttempts] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [qrPreview, setQrPreview] = useState<QrAttemptRecord | null>(null);
  const [detail, setDetail] = useState<{ attempt: QrAttemptRecord; sale: SaleDetailResponse | null } | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  // Si se cambia de turno o sucursal a media carga, la respuesta anterior se descarta.
  const attemptsRequest = useRef(0);
  const contextRequest = useRef(0);

  const showError = useCallback((err: unknown, fallback: string) => {
    setFeedback({ kind: 'error', text: err instanceof ApiError ? err.message : fallback });
  }, []);

  const loadAttempts = useCallback(
    async (sessionId: number) => {
      const request = ++attemptsRequest.current;
      setLoadingAttempts(true);
      setLoadFailed(false);
      setFeedback(null);
      try {
        const all = await loadAllAttempts(sessionId);
        if (request === attemptsRequest.current) setAttempts(all);
      } catch (err) {
        if (request !== attemptsRequest.current) return;
        setAttempts([]);
        setLoadFailed(true);
        showError(err, 'No se pudieron cargar los cobros QR del turno.');
      } finally {
        if (request === attemptsRequest.current) setLoadingAttempts(false);
      }
    },
    [showError],
  );

  function selectSession(sessionId: number) {
    rememberView('qrShift.session', sessionId);
    setSelectedSessionId(sessionId);
    setAttempts([]);
    setFilter('all');
    setSearchQuery('');
    void loadAttempts(sessionId);
  }

  const loadBranchContext = useCallback(
    async (branchId: number, preferredSessionId?: number | null) => {
      const request = ++contextRequest.current;
      attemptsRequest.current += 1;
      setLoadingContext(true);
      setLoadFailed(false);
      setFeedback(null);
      setAttempts([]);
      try {
        const [activeSession, sessionPage] = await Promise.all([
          getCurrentRegisterSession(branchId),
          listBranchRegisterSessions({ branchId, status: 'all', page: 1, perPage: SESSIONS_PER_PAGE }),
        ]);
        if (request !== contextRequest.current) return;
        setSessions(sessionPage.data);
        setSessionsPage({ current: 1, last: sessionPage.last_page });
        const chosenId =
          preferredSessionId && sessionPage.data.some((s) => s.id === preferredSessionId)
            ? preferredSessionId
            : activeSession?.id ?? sessionPage.data[0]?.id ?? null;
        setSelectedSessionId(chosenId);
        if (chosenId !== null) await loadAttempts(chosenId);
      } catch (err) {
        if (request !== contextRequest.current) return;
        setLoadFailed(true);
        showError(err, 'No se pudieron consultar los turnos de caja.');
      } finally {
        if (request === contextRequest.current) setLoadingContext(false);
      }
    },
    [loadAttempts, showError],
  );

  useEffect(() => {
    let mounted = true;
    async function init() {
      setLoadingContext(true);
      try {
        const assigned = await listAssignedBranches();
        if (!mounted) return;
        setBranches(assigned);
        const preferred = [menuBranchId, workstation?.branchId].find((id) => assigned.some((b) => b.id === id));
        const initialBranchId = preferred ?? assigned[0]?.id ?? null;
        setSelectedBranchId(initialBranchId);
        if (initialBranchId !== null) {
          // El turno que se estaba revisando; si no eligió ninguno, el de su caja.
          await loadBranchContext(initialBranchId, peekView<number>('qrShift.session') ?? workstation?.sessionId ?? null);
        }
        else setLoadingContext(false);
      } catch (err) {
        if (!mounted) return;
        setLoadFailed(true);
        showError(err, 'No se pudieron cargar tus sucursales.');
        setLoadingContext(false);
      }
    }
    void init();
    return () => {
      mounted = false;
    };
  }, [loadBranchContext, menuBranchId, showError, workstation?.branchId, workstation?.sessionId]);

  async function loadOlderSessions() {
    if (selectedBranchId === null) return;
    const request = contextRequest.current;
    setLoadingOlder(true);
    try {
      const next = await listBranchRegisterSessions({
        branchId: selectedBranchId,
        status: 'all',
        page: sessionsPage.current + 1,
        perPage: SESSIONS_PER_PAGE,
      });
      if (request !== contextRequest.current) return;
      setSessions((prev) => [...prev, ...next.data.filter((s) => !prev.some((p) => p.id === s.id))]);
      setSessionsPage({ current: next.current_page, last: next.last_page });
    } catch (err) {
      if (request === contextRequest.current) showError(err, 'No se pudieron cargar los turnos anteriores.');
    } finally {
      setLoadingOlder(false);
    }
  }

  async function verifyAttempt(attempt: QrAttemptRecord) {
    if (!canVerifyExistingQr || checkingId) return;
    setCheckingId(attempt.public_id);
    setFeedback(null);
    try {
      const result = await checkQrAttempt(attempt.public_id);
      const updated = await getQrAttempt(attempt.public_id);
      setAttempts((prev) => prev.map((item) => (item.public_id === attempt.public_id ? updated : item)));
      if (result.status === 'completed' && result.sale_id !== null) {
        const payer = updated.payer_info?.sender_name;
        setFeedback({
          kind: 'success',
          text: `Pago confirmado${payer ? ` de ${payer}` : ''}. Se registró la venta #${result.sale_id} por ${formatCentsToBolivianos(updated.total_cents)}.`,
        });
      } else if (result.status === 'pending') {
        setFeedback({ kind: 'info', text: 'El banco dice que este QR todavía no fue pagado.' });
      } else if (result.status === 'cancelled') {
        setFeedback({ kind: 'info', text: 'Este QR está cancelado.' });
      } else {
        setFeedback({
          kind: 'info',
          text: 'Todavía no se pudo confirmar este pago. Quedó en revisión: no entregues la mercadería hasta confirmarlo.',
        });
      }
    } catch (err) {
      showError(err, 'No se pudo consultar el pago. Intenta de nuevo.');
    } finally {
      setCheckingId(null);
    }
  }

  async function openDetail(attempt: QrAttemptRecord) {
    setOpeningId(attempt.public_id);
    setFeedback(null);
    try {
      const [fresh, sale] = await Promise.all([
        getQrAttempt(attempt.public_id),
        attempt.sale?.id ? getSaleDetail(attempt.sale.id) : Promise.resolve(null),
      ]);
      setDetail({ attempt: fresh, sale });
    } catch (err) {
      showError(err, 'No se pudo abrir el detalle del cobro.');
    } finally {
      setOpeningId(null);
    }
  }

  const summary = useMemo(() => {
    const counts: Record<QrListFilter, number> = { all: attempts.length, paid: 0, unpaid: 0, review: 0, cancelled: 0 };
    let paidCents = 0;
    for (const attempt of attempts) {
      const group = groupOf(attempt);
      counts[group] += 1;
      if (group === 'paid') paidCents += attempt.total_cents;
    }
    return { counts, paidCents };
  }, [attempts]);

  const visible = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return attempts.filter((a) => {
      if (filter !== 'all' && groupOf(a) !== filter) return false;
      if (!q) return true;
      return [
        a.payer_info?.sender_name,
        a.payer_info?.sender_bank_name,
        a.payer_info?.sender_bank_code,
        a.payer_info?.transaction_id,
        a.payer_info?.sender_account_masked,
        a.public_id,
        a.commercial_reference,
        a.sale?.id ? `venta ${a.sale.id} #${a.sale.id}` : '',
        formatCentsToBolivianos(a.total_cents),
        ...extractLines(a.cart_snapshot).map((l) => `${l.sku} ${l.name ?? ''}`),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [attempts, filter, searchQuery]);

  const loading = loadingContext || loadingAttempts;
  const firstLoad = loading && attempts.length === 0;
  // Turno vacío: se ofrece ir directo al más reciente que sí tuvo cobros.
  const lastWithQr = sessions.find((s) => s.id !== selectedSessionId && (s.qr_count ?? 0) > 0) ?? null;

  function sessionLabel(s: RegisterSessionListItem): string {
    const parts = [s.register_name];
    if (!isCashier && s.user_name) parts.push(s.user_name);
    parts.push(formatServerDateTime(s.opened_at));
    if (!s.closed_at) parts.push('abierto');
    if (s.qr_count !== undefined) parts.push(s.qr_count === 0 ? 'sin QR' : `${s.qr_count} QR`);
    return parts.join(' · ');
  }

  function renderEmpty() {
    if (loadFailed) {
      return (
        <>
          <h3>No se pudieron cargar los cobros</h3>
          <button
            type="button"
            className="mj-btn mj-btn-secondary"
            onClick={() => {
              if (sessions.length > 0 && selectedSessionId !== null) void loadAttempts(selectedSessionId);
              else if (selectedBranchId !== null) void loadBranchContext(selectedBranchId, selectedSessionId);
              else window.location.reload();
            }}
          >
            Reintentar
          </button>
        </>
      );
    }
    if (sessions.length === 0) {
      return (
        <>
          <h3>Todavía no hay turnos de caja</h3>
          <p>{isCashier ? 'Abre tu caja para empezar a cobrar con QR.' : 'Los cobros aparecen cuando una cajera abre su caja.'}</p>
        </>
      );
    }
    if (attempts.length > 0) {
      return (
        <>
          <h3>Ningún cobro coincide</h3>
          <button
            type="button"
            className="mj-btn mj-btn-secondary"
            onClick={() => {
              setFilter('all');
              setSearchQuery('');
            }}
          >
            Ver todos
          </button>
        </>
      );
    }
    return (
      <>
        <h3>Este turno no tiene cobros QR</h3>
        {lastWithQr ? (
          <button type="button" className="mj-btn mj-btn-secondary" onClick={() => selectSession(lastWithQr.id)}>
            Ver el último turno con cobros
          </button>
        ) : (
          <p>Cuando se genere un código QR en esta caja, lo verás aquí.</p>
        )}
      </>
    );
  }

  const detailLines = detail ? detail.sale?.lines ?? extractLines(detail.attempt.cart_snapshot) : [];
  const detailPayer = detail?.attempt.payer_info;

  return (
    <section className="mj-page">
      {!embedded && (
        <div className="mj-page-header">
          <div>
            <h1 className="mj-page-title">Pagos QR de Caja</h1>
            <p className="mj-page-subtitle">Revisa si un cliente ya pagó su QR y quién hizo el pago.</p>
          </div>
          <div className="mj-page-actions">
            <button type="button" className="mj-btn mj-btn-primary mj-btn-sm" onClick={() => onNavigate('pos')}>
              <CartIcon size={15} />
              <span>Ir al Punto de Venta</span>
            </button>
          </div>
        </div>
      )}

      {feedback && <FeedbackBanner kind={feedback.kind} message={feedback.text} onDismiss={() => setFeedback(null)} />}

      {branches.length > 1 && menuBranchId === null && (
        <div className="mj-branch-tabs" role="tablist" aria-label="Sucursales asignadas">
          {branches.map((b) => (
            <button
              key={b.id}
              type="button"
              role="tab"
              aria-selected={b.id === selectedBranchId}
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

      <div className="mj-qrp-shift">
        <div className="mj-field">
          <label className="mj-label" htmlFor="cashier-qr-session-select">
            {isCashier ? 'Tu turno' : 'Turno de caja'}
          </label>
          <select
            id="cashier-qr-session-select"
            className="mj-select"
            value={selectedSessionId ?? ''}
            disabled={loadingContext || sessions.length === 0}
            onChange={(e) => selectSession(Number(e.target.value))}
          >
            {sessions.length === 0 ? (
              <option value="">{loadingContext ? 'Cargando turnos…' : 'Sin turnos registrados'}</option>
            ) : (
              sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {sessionLabel(s)}
                </option>
              ))
            )}
          </select>
        </div>
        {sessionsPage.current < sessionsPage.last && (
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            disabled={loadingOlder || loadingContext}
            onClick={() => void loadOlderSessions()}
          >
            {loadingOlder ? 'Cargando…' : 'Agregar turnos anteriores'}
          </button>
        )}
        {selectedSessionId !== null && (
          <button
            type="button"
            className="mj-btn mj-btn-secondary mj-btn-sm"
            onClick={() => void loadAttempts(selectedSessionId)}
            disabled={loading}
          >
            <RefreshIcon size={15} />
            <span>{loading ? 'Actualizando…' : 'Actualizar'}</span>
          </button>
        )}
      </div>

      <div className="mj-qrp-list" aria-busy={loading}>
        {attempts.length > 0 && (
          <>
            <div className="mj-qrp-head">
              <div className="mj-qrp-total">
                <strong>{formatCentsToBolivianos(summary.paidCents)}</strong>
                <span>
                  {summary.counts.paid === 1 ? 'cobrado en 1 pago QR' : `cobrados en ${summary.counts.paid} pagos QR`}
                </span>
              </div>
              <div className="mj-qrp-search">
                <SearchIcon size={16} />
                <input
                  type="search"
                  className="mj-input"
                  placeholder="Cliente, banco, monto o producto"
                  aria-label="Buscar en pagos QR de caja"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>
            <div className="mj-qrp-filters" role="group" aria-label="Filtrar por estado">
              {FILTERS.filter(({ id }) => id === 'all' || id === filter || summary.counts[id] > 0).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={filter === id}
                  className={`mj-btn mj-btn-sm ${filter === id ? 'mj-btn-primary' : 'mj-btn-secondary'}`}
                  onClick={() => setFilter(id)}
                >
                  {label} ({summary.counts[id]})
                </button>
              ))}
            </div>
          </>
        )}

        {firstLoad ? (
          <div className="mj-empty-state" role="status">
            <div className="mj-spinner" />
            <p>Cargando cobros QR…</p>
          </div>
        ) : visible.length === 0 ? (
          <div className="mj-empty-state">
            <QrCodeIcon size={28} />
            {renderEmpty()}
          </div>
        ) : (
          <table className="mj-qrp-table">
            <thead>
              <tr>
                <th>Estado</th>
                <th>Quién pagó</th>
                <th className="is-money">Monto</th>
                <th>Fecha</th>
                <th>Productos</th>
                <th>
                  <span className="mj-sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((item) => {
                const lines = extractLines(item.cart_snapshot);
                const payer = item.payer_info;
                const status = statusOf(item);
                const group = groupOf(item);
                const cash = item.cash_amount_cents ?? 0;
                const canCheck =
                  (item.status === 'pending' || item.status === 'unknown') && canVerifyExistingQr && item.user_id === user.id;
                return (
                  <tr key={item.public_id}>
                    <td>
                      <span className={`mj-badge ${status.badge}`}>{status.label}</span>
                    </td>
                    <td>
                      {payer?.sender_name ? (
                        <strong>{payer.sender_name}</strong>
                      ) : (
                        <span className="mj-field-hint">
                          {group === 'paid' || item.bank_reported_paid ? 'El banco no envió el nombre' : 'Sin pago registrado'}
                        </span>
                      )}
                      {payer?.sender_bank_name && <small>{payer.sender_bank_name}</small>}
                      {payer?.sender_account_masked && <small>Cta. {payer.sender_account_masked}</small>}
                    </td>
                    <td className="is-money">
                      <strong>{formatCentsToBolivianos(item.total_cents)}</strong>
                      {cash > 0 && <small>más {formatCentsToBolivianos(cash)} en efectivo</small>}
                    </td>
                    <td>
                      {formatBankDate(payer) ?? formatServerDateTime(item.created_at)}
                      {payer?.transaction_id && <small>Tx #{payer.transaction_id}</small>}
                    </td>
                    <td>
                      {lines.slice(0, 2).map((l, index) => (
                        <div key={index}>
                          {l.units} × {l.name ?? l.sku}
                        </div>
                      ))}
                      {lines.length > 2 && <small>y {lines.length - 2} más</small>}
                    </td>
                    <td>
                      <div className="mj-qrp-actions">
                        {canCheck && (
                          <button
                            type="button"
                            className="mj-btn mj-btn-primary mj-btn-sm"
                            disabled={checkingId !== null}
                            onClick={() => void verifyAttempt(item)}
                          >
                            {checkingId === item.public_id ? 'Consultando…' : 'Verificar si pagó'}
                          </button>
                        )}
                        {item.status === 'pending' && canVerifyExistingQr && (
                          <button type="button" className="mj-btn mj-btn-secondary mj-btn-sm" onClick={() => setQrPreview(item)}>
                            Ver QR
                          </button>
                        )}
                        {group === 'review' && onReview && (
                          <button type="button" className="mj-btn mj-btn-primary mj-btn-sm" onClick={onReview}>
                            Ir a revisar
                          </button>
                        )}
                        <button
                          type="button"
                          className="mj-btn mj-btn-secondary mj-btn-sm"
                          disabled={openingId !== null}
                          onClick={() => void openDetail(item)}
                        >
                          {openingId === item.public_id ? 'Abriendo…' : 'Ver detalle'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {qrPreview && (
        <AdminDialog titleId="qrp-code-title" title="QR sin pagar" onClose={() => setQrPreview(null)}>
          <div className="mj-qrp-code">
            <strong>{formatCentsToBolivianos(qrPreview.total_cents)}</strong>
            <img src={getQrAttemptImageUrl(qrPreview.public_id)} alt="Código QR para que el cliente pague" />
          </div>
          <div className="mj-qrp-actions">
            <button type="button" className="mj-btn mj-btn-secondary" onClick={() => setQrPreview(null)}>
              Cerrar
            </button>
            {qrPreview.user_id === user.id && (
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                disabled={checkingId !== null}
                onClick={() => {
                  const current = qrPreview;
                  setQrPreview(null);
                  void verifyAttempt(current);
                }}
              >
                Verificar si pagó
              </button>
            )}
          </div>
        </AdminDialog>
      )}

      {detail && (
        <AdminDialog
          titleId="qrp-detail-title"
          title={detail.attempt.sale?.id ? `Cobro QR de la venta #${detail.attempt.sale.id}` : 'Detalle del cobro QR'}
          onClose={() => setDetail(null)}
        >
          <dl className="mj-qrp-data">
            <div>
              <dt>Monto QR</dt>
              <dd>{formatCentsToBolivianos(detail.attempt.total_cents)}</dd>
            </div>
            <div>
              <dt>Estado</dt>
              <dd>{statusOf(detail.attempt).label}</dd>
            </div>
            {(detail.attempt.cash_amount_cents ?? 0) > 0 && (
              <div>
                <dt>Además, en efectivo</dt>
                <dd>{formatCentsToBolivianos(detail.attempt.cash_amount_cents ?? 0)}</dd>
              </div>
            )}
            {detailPayer ? (
              <>
                <div>
                  <dt>Quién pagó</dt>
                  <dd>{detailPayer.sender_name ?? 'El banco no envió el nombre'}</dd>
                </div>
                <div>
                  <dt>Banco y cuenta</dt>
                  <dd>
                    {[detailPayer.sender_bank_name, detailPayer.sender_account_masked].filter(Boolean).join(' · ') || '—'}
                  </dd>
                </div>
                <div>
                  <dt>Fecha del pago</dt>
                  <dd>{formatBankDate(detailPayer) ?? '—'}</dd>
                </div>
                <div>
                  <dt>Número de transacción</dt>
                  <dd>{detailPayer.transaction_id ?? '—'}</dd>
                </div>
              </>
            ) : (
              <div>
                <dt>QR generado</dt>
                <dd>{formatServerDateTime(detail.attempt.created_at)}</dd>
              </div>
            )}
            <div>
              <dt>Referencia para el banco</dt>
              <dd>{detail.attempt.commercial_reference ?? detail.attempt.public_id}</dd>
            </div>
          </dl>
          {detailLines.length > 0 && (
            <ul className="mj-qrp-lines">
              {detailLines.map((line, index) => (
                <li key={index}>
                  <span>
                    {line.name ?? line.sku}
                    <small>
                      {line.sku} · {line.units} u. × {formatCentsToBolivianos(line.unit_price_cents)}
                    </small>
                  </span>
                  <strong>{formatCentsToBolivianos(line.subtotal_cents)}</strong>
                </li>
              ))}
            </ul>
          )}
          <div className="mj-qrp-actions">
            <button type="button" className="mj-btn mj-btn-secondary" onClick={() => setDetail(null)}>
              Cerrar
            </button>
          </div>
        </AdminDialog>
      )}
    </section>
  );
}
