import { useRemembered } from '../utils/viewMemory';
import { SlidingMarker } from '../components/SlidingMarker';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  createRegisterCashMovement,
  getCurrentRegisterSession,
  getRegisterSessionDetail,
  getSaleDetail,
  listAdminUsers,
  listAssignedBranches,
  listBranchRegisterSessions,
  listRegisterSessionMovements,
  listRegisterSessionSales,
} from '../api/client';
import { ApiError } from '../api/errors';
import { ArrowDownInIcon, ArrowUpOutIcon } from '../components/CashierIcons';
import { CloseRegisterModal } from '../components/CloseRegisterModal';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BranchIcon,
  CartIcon,
  ClipboardCheckIcon,
  LinkBranchIcon,
  ReceiptIcon,
  RefreshIcon,
  RegisterIcon,
} from '../components/Icons';
import { SaleDetailModal } from '../components/SaleDetailModal';
import type {
  AppScreen,
  Branch,
  CashMovementRecord,
  CashMovementType,
  CreateCashMovementPayload,
  MeResponse,
  RegisterSessionDetail,
  RegisterSessionDetailExtended,
  RegisterSessionListItem,
  SaleDetailResponse,
  SelectedWorkstation,
  SessionSaleRecord,
  SessionStatusFilter,
} from '../types/api';
import {
  resolveIdempotentSlot,
  type PendingIdempotentSlot,
} from '../utils/idempotency';
import { formatServerDateTime } from '../utils/datetime';
import { returnBadge } from '../utils/saleReturns';
import { formatCentsToBolivianos, formatNullableCents, parseMoneyInput } from '../utils/money';

interface CashSessionsScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  onSelectWorkstation: (ws: SelectedWorkstation | null) => void;
  onNavigate: (screen: AppScreen) => void;
}

/** Tope del contrato para un movimiento de caja: Bs 100,000. */
const MAX_MOVEMENT_CENTS = 10_000_000;
const REASON_MAX = 255;

function formatDateTime(value: string | null): string {
  if (!value) return 'En curso';
  return formatServerDateTime(value, value);
}

function signedBs(cents: number): string {
  if (cents === 0) return formatCentsToBolivianos(0);
  return `${cents > 0 ? '+' : '−'}${formatCentsToBolivianos(Math.abs(cents))}`;
}

function diffClass(cents: number | null): string {
  if (cents === null) return '';
  if (cents === 0) return 'cb-tone-ok';
  return cents < 0 ? 'cb-tone-short' : 'cb-tone-over';
}

export function CashSessionsScreen({
  user,
  workstation,
  onSelectWorkstation,
  onNavigate,
}: CashSessionsScreenProps) {
  const isAdmin = user.role === 'admin';

  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(
    workstation?.branchId ?? null,
  );
  const workstationRef = useRef(workstation);
  workstationRef.current = workstation;

  const [userNamesById, setUserNamesById] = useState<Map<number, string>>(new Map());

  // Sesión abierta propia en la sucursal actual
  const [myCurrentSession, setMyCurrentSession] = useState<RegisterSessionDetail | null>(null);

  // Listado paginado de sesiones / cierres en la sucursal
  const [sessions, setSessions] = useState<RegisterSessionListItem[]>([]);
  const [statusFilter, setStatusFilter] = useRemembered<SessionStatusFilter>('shift.status', 'all');
  const [sessionsPage, setSessionsPage] = useState(1);
  const [sessionsLastPage, setSessionsLastPage] = useState(1);
  const [sessionsTotal, setSessionsTotal] = useState(0);

  // Sesión inspeccionada (resumen/cierre + ventas + movimientos)
  const [inspectedSession, setInspectedSession] = useState<RegisterSessionDetail | null>(null);
  const [detailTab, setDetailTab] = useRemembered<'sales' | 'movements'>('shift.detailTab', 'sales');
  const [sessionSales, setSessionSales] = useState<SessionSaleRecord[]>([]);
  const [salesPage, setSalesPage] = useState(1);
  const [salesLastPage, setSalesLastPage] = useState(1);
  const [salesTotal, setSalesTotal] = useState(0);

  const [sessionMovements, setSessionMovements] = useState<CashMovementRecord[]>([]);
  const [movementsPage, setMovementsPage] = useState(1);
  const [movementsLastPage, setMovementsLastPage] = useState(1);
  const [movementsTotal, setMovementsTotal] = useState(0);

  const [selectedSaleDetail, setSelectedSaleDetail] = useState<SaleDetailResponse | null>(null);

  const [loadingBranches, setLoadingBranches] = useState(true);
  const [loadingBranchData, setLoadingBranchData] = useState(false);
  const [loadingInspected, setLoadingInspected] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageSuccess, setPageSuccess] = useState<string | null>(null);

  // Formulario de Ingreso / Egreso con motivo e Idempotency-Key
  const [mvType, setMvType] = useState<CashMovementType>('in');
  const [mvAmountBs, setMvAmountBs] = useState('');
  const [mvReason, setMvReason] = useState('');
  const [mvSaving, setMvSaving] = useState(false);
  const [mvError, setMvError] = useState<string | null>(null);
  const [mvFieldErrors, setMvFieldErrors] = useState<Record<string, string[]>>({});
  const [mvUncertain, setMvUncertain] = useState(false);
  const mvSlotRef = useRef<PendingIdempotentSlot<CreateCashMovementPayload> | null>(null);

  // Ventana de cierre (la lógica vive en CloseRegisterModal)
  const [closeModalOpen, setCloseModalOpen] = useState(false);

  const resolveUserLabel = useCallback(
    (userId: number): string => {
      if (userId === user.id) return user.name;
      return userNamesById.get(userId) ?? `Usuario #${userId}`;
    },
    [user.id, user.name, userNamesById],
  );

  const inspectSessionById = useCallback(
    async (sessionId: number, slPage = 1, mvPage = 1) => {
      setLoadingInspected(true);
      try {
        const [detail, salesRes, mvRes] = await Promise.all([
          getRegisterSessionDetail(sessionId),
          listRegisterSessionSales(sessionId, slPage, 15),
          listRegisterSessionMovements(sessionId, mvPage, 15),
        ]);
        setInspectedSession(detail);

        setSessionSales(salesRes.data);
        setSalesPage(salesRes.current_page);
        setSalesLastPage(Math.max(1, salesRes.last_page));
        setSalesTotal(salesRes.total);

        setSessionMovements(mvRes.data);
        setMovementsPage(mvRes.current_page);
        setMovementsLastPage(Math.max(1, mvRes.last_page));
        setMovementsTotal(mvRes.total);
      } catch (err) {
        if (err instanceof ApiError) {
          setPageError(err.message);
        } else {
          setPageError('No fue posible consultar el detalle de la sesión.');
        }
      } finally {
        setLoadingInspected(false);
      }
    },
    [],
  );

  const loadBranchOverview = useCallback(
    async (
      branchId: number,
      branchName: string,
      filter: SessionStatusFilter,
      targetPage: number,
      preferredInspectId?: number | null,
    ) => {
      setLoadingBranchData(true);
      setPageError(null);
      try {
        const [currentSession, listRes] = await Promise.all([
          getCurrentRegisterSession(branchId),
          listBranchRegisterSessions({
            branchId,
            status: filter,
            page: targetPage,
            perPage: 15,
          }),
        ]);

        setMyCurrentSession(currentSession);
        setSessions(listRes.data);
        setSessionsPage(listRes.current_page);
        setSessionsLastPage(Math.max(1, listRes.last_page));
        setSessionsTotal(listRes.total);

        if (currentSession) {
          onSelectWorkstation({
            branchId,
            branchName,
            registerId: currentSession.register_id,
            registerName: currentSession.register_name,
            sessionId: currentSession.id,
            isOpen: true,
          });
        }

        const idToInspect =
          preferredInspectId ?? currentSession?.id ?? listRes.data[0]?.id ?? null;
        if (idToInspect !== null) {
          await inspectSessionById(idToInspect, 1, 1);
        } else {
          setInspectedSession(null);
          setSessionSales([]);
          setSessionMovements([]);
        }
      } catch (err) {
        if (err instanceof ApiError) {
          setPageError(err.message);
        } else {
          setPageError('No se pudo cargar la información de sesiones de caja.');
        }
      } finally {
        setLoadingBranchData(false);
      }
    },
    [inspectSessionById, onSelectWorkstation],
  );

  const loadInitialBranches = useCallback(async () => {
    setLoadingBranches(true);
    setPageError(null);
    try {
      const assigned = await listAssignedBranches();
      setBranches(assigned);

      if (isAdmin) {
        try {
          const usersList = await listAdminUsers();
          const map = new Map<number, string>();
          for (const u of usersList) map.set(u.id, u.name);
          setUserNamesById(map);
        } catch {
          // Respaldo a ID numérico
        }
      }

      if (assigned.length === 0) {
        setSelectedBranchId(null);
        return;
      }

      const ws = workstationRef.current;
      const chosen =
        (ws && assigned.find((b) => b.id === ws.branchId)) ??
        (assigned.length === 1 ? assigned[0] : null);
      if (!chosen) {
        // Varias sucursales y sin caja elegida: la persona elige.
        setSelectedBranchId(null);
        return;
      }
      setSelectedBranchId(chosen.id);
      await loadBranchOverview(chosen.id, chosen.name, 'all', 1);
    } catch (err) {
      if (err instanceof ApiError) {
        setPageError(err.message);
      } else {
        setPageError('No se pudieron cargar tus sucursales asignadas.');
      }
    } finally {
      setLoadingBranches(false);
    }
  }, [isAdmin, loadBranchOverview]);

  useEffect(() => {
    void loadInitialBranches();
  }, [loadInitialBranches]);

  const activeBranch = branches.find((b) => b.id === selectedBranchId) ?? null;

  function handleSelectBranch(branch: Branch) {
    setSelectedBranchId(branch.id);
    setPageSuccess(null);
    setMvUncertain(false);
    mvSlotRef.current = null;
    void loadBranchOverview(branch.id, branch.name, statusFilter, 1);
  }

  function handleStatusFilterChange(next: SessionStatusFilter) {
    setStatusFilter(next);
    if (!activeBranch) return;
    void loadBranchOverview(activeBranch.id, activeBranch.name, next, 1, inspectedSession?.id);
  }

  // ==================== INGRESOS Y EGRESOS CON IDEMPOTENCY-KEY ====================
  async function submitCashMovement(useLockedSlot = false) {
    if (!myCurrentSession || !activeBranch || mvSaving) return;

    setMvError(null);
    setMvFieldErrors({});
    setPageSuccess(null);

    let slot = mvSlotRef.current;
    if (!useLockedSlot || !slot) {
      const localErrors: Record<string, string[]> = {};
      const parsedAmount = parseMoneyInput(mvAmountBs, MAX_MOVEMENT_CENTS);
      const cents = parsedAmount.cents;
      if (parsedAmount.error) {
        localErrors.amount_cents = [parsedAmount.error];
      } else if (cents === null) {
        localErrors.amount_cents = ['Escribe el monto, por ejemplo 50 o 50,50.'];
      } else if (cents < 1) {
        localErrors.amount_cents = ['El monto debe ser mayor a Bs. 0.00.'];
      } else if (
        mvType === 'out' &&
        myCurrentSession.expected_cash_cents !== null &&
        cents > myCurrentSession.expected_cash_cents
      ) {
        localErrors.amount_cents = [
          `No puedes retirar más de lo que hay en caja: ${formatCentsToBolivianos(myCurrentSession.expected_cash_cents)}.`,
        ];
      }

      const trimmedReason = mvReason.trim();
      if (!trimmedReason) {
        localErrors.reason = ['Escribe el motivo, por ejemplo «Cambio para la caja».'];
      } else if (trimmedReason.length < 3) {
        localErrors.reason = ['El motivo es muy corto.'];
      } else if (trimmedReason.length > REASON_MAX) {
        localErrors.reason = [`El motivo admite hasta ${REASON_MAX} caracteres.`];
      }

      if (Object.keys(localErrors).length > 0 || cents === null) {
        setMvFieldErrors(localErrors);
        return;
      }

      const payload: CreateCashMovementPayload = {
        type: mvType,
        amount_cents: cents,
        reason: trimmedReason,
      };
      slot = resolveIdempotentSlot(
        mvSlotRef.current,
        `cash-movement:${myCurrentSession.id}`,
        payload,
        'cashmv',
      );
      mvSlotRef.current = slot;
    }

    setMvSaving(true);
    try {
      const { data: res, replayed } = await createRegisterCashMovement(
        myCurrentSession.id,
        slot.payload,
        slot.key,
      );
      mvSlotRef.current = null;
      setMvUncertain(false);
      setMvAmountBs('');
      setMvReason('');
      setPageSuccess(
        `${slot.payload.type === 'in' ? 'Ingreso' : 'Retiro'} #${res.movement_id} por ${formatCentsToBolivianos(slot.payload.amount_cents)} registrado${
          replayed ? ' sin duplicarlo' : ''
        }.`,
      );
      await loadBranchOverview(
        activeBranch.id,
        activeBranch.name,
        statusFilter,
        sessionsPage,
        myCurrentSession.id,
      );
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.isUncertainNetwork) {
          setMvUncertain(true);
          setMvError(err.message);
        } else {
          if (err.status === 409) {
            mvSlotRef.current = null;
          }
          setMvUncertain(false);
          setMvError(err.message);
          setMvFieldErrors(err.fieldErrors);
        }
      } else {
        setMvError('No se pudo registrar el movimiento. Intenta de nuevo.');
      }
    } finally {
      setMvSaving(false);
    }
  }

  function handleMovementFormSubmit(event: React.FormEvent) {
    event.preventDefault();
    void submitCashMovement(mvUncertain);
  }

  // ==================== CIERRE DE CAJA ====================
  function openCloseModal() {
    if (!myCurrentSession) return;
    setCloseModalOpen(true);
  }

  async function handleSessionClosed(
    closedRes: { expected_cash_cents: number; counted_cents: number; difference_cents: number },
    replayed: boolean,
    closingSessionId: number,
  ) {
    setCloseModalOpen(false);
    onSelectWorkstation(null);
    setPageSuccess(
      `Caja cerrada. Sesión #${closingSessionId} cerrada · Esperado ${formatCentsToBolivianos(closedRes.expected_cash_cents)} · Contado ${formatCentsToBolivianos(closedRes.counted_cents)} · Diferencia ${signedBs(closedRes.difference_cents)}${
        replayed ? ' · sin duplicar el cierre' : ''
      }.`,
    );
    if (activeBranch) {
      await loadBranchOverview(activeBranch.id, activeBranch.name, statusFilter, 1, closingSessionId);
    }
  }

  async function handleOpenSaleDetail(saleId: number) {
    try {
      const detail = await getSaleDetail(saleId);
      setSelectedSaleDetail(detail);
    } catch (err) {
      if (err instanceof ApiError) {
        setPageError(err.message);
      } else {
        setPageError('No se pudo cargar el detalle de la venta.');
      }
    }
  }

  const inspectedExtended = inspectedSession as RegisterSessionDetailExtended | null;
  const inspectedIsMyOpenSession =
    inspectedSession !== null &&
    myCurrentSession !== null &&
    inspectedSession.id === myCurrentSession.id &&
    inspectedSession.closed_at === null;
  const mvAmountError = mvFieldErrors.amount_cents?.[0] ?? null;
  const mvReasonError = mvFieldErrors.reason?.[0] ?? null;

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Mi turno</h1>
          <p className="mj-page-subtitle">
            Efectivo de tu caja, ingresos y retiros, y el cierre al terminar el día.
          </p>
        </div>

        <div className="mj-page-actions">
          {myCurrentSession && (
            <button
              type="button"
              className="mj-btn mj-btn-primary mj-btn-sm"
              onClick={() => onNavigate('pos')}
            >
              <CartIcon size={16} />
              <span>Ir a vender</span>
            </button>
          )}
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
            onClick={() =>
              activeBranch
                ? void loadBranchOverview(
                    activeBranch.id,
                    activeBranch.name,
                    statusFilter,
                    sessionsPage,
                    inspectedSession?.id,
                  )
                : void loadInitialBranches()
            }
            disabled={loadingBranches || loadingBranchData}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={pageError} onDismiss={() => setPageError(null)} />
      <FeedbackBanner kind="success" message={pageSuccess} onDismiss={() => setPageSuccess(null)} />

      {loadingBranches ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
          <p>Cargando tu caja…</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <BranchIcon size={30} />
          <h3>No tienes una sucursal asignada</h3>
          {isAdmin ? (
            <>
              <p>Asígnate una sucursal para ver sus cajas y cierres.</p>
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                onClick={() => onNavigate('admin-assignments')}
              >
                <LinkBranchIcon size={18} />
                <span>Asignarme sucursales</span>
              </button>
            </>
          ) : (
            <p>Pide a administración que te asigne tu sucursal de trabajo.</p>
          )}
        </div>
      ) : (
        <>
          {!activeBranch && <h2 className="mj-section-title">Elige tu sucursal</h2>}
          <div className="mj-branch-tabs" role="tablist" aria-label="Sucursales asignadas" style={{ display: branches.length === 1 ? 'none' : undefined }}>
            {branches.map((b) => (
              <button
                key={b.id}
                type="button"
                role="tab"
                aria-selected={b.id === selectedBranchId}
                className={`mj-branch-tab ${b.id === selectedBranchId ? 'is-active' : ''}`}
                onClick={() => handleSelectBranch(b)}
              >
                <BranchIcon size={17} />
                <span>{b.name}</span>
              </button>
            ))}
          </div>

          {/* BLOQUE 1: CAJA ABIERTA PROPIA */}
          <div className="mj-card" style={{ marginBottom: 20 }}>
            {!myCurrentSession ? (
              <div className="cb-ws-current-row">
                <div>
                  <h2 className="mj-card-title">No tienes una caja abierta</h2>
                  <p className="cb-card-text">
                    Abre una caja desde «Punto de venta» para cobrar y registrar ingresos o retiros. Abajo
                    están tus cierres anteriores.
                  </p>
                </div>
                <button
                  type="button"
                  className="mj-btn mj-btn-primary"
                  onClick={() => onNavigate('pos')}
                >
                  <RegisterIcon size={18} />
                  <span>Abrir una caja</span>
                </button>
              </div>
            ) : (
              <>
                <div className="mj-card-header">
                  <div>
                    <div className="cb-badge-row">
                      <span className="mj-badge mj-badge-success">
                        <span className="mj-dot" aria-hidden="true" />
                        Abierta · Sesión #{myCurrentSession.id}
                      </span>
                      <span className="mj-badge mj-badge-info">{myCurrentSession.register_name}</span>
                    </div>
                    <h2 className="mj-card-title" style={{ marginTop: 6 }}>
                      Efectivo de tu turno
                    </h2>
                    <div className="cb-muted-sm">
                      Abierta el {formatDateTime(myCurrentSession.opened_at)}
                    </div>
                  </div>

                  <button type="button" className="mj-btn mj-btn-accent" onClick={openCloseModal}>
                    <ClipboardCheckIcon size={16} />
                    <span>Cerrar caja</span>
                  </button>
                </div>

                <div className="mj-detail-grid cb-kpi-grid">
                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">Apertura</div>
                    <div className="mj-detail-box-value">
                      {formatCentsToBolivianos(myCurrentSession.opening_cents)}
                    </div>
                  </div>
                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">Ventas en efectivo</div>
                    <div className="mj-detail-box-value cb-tone-ok">
                      {formatCentsToBolivianos(myCurrentSession.cash_sales_cents)}
                    </div>
                  </div>
                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">Ventas con tarjeta (terminal)</div>
                    <div className="mj-detail-box-value">
                      {formatCentsToBolivianos(myCurrentSession.card_sales_cents ?? 0)}
                    </div>
                  </div>
                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">Ventas por QR (banco)</div>
                    <div className="mj-detail-box-value">
                      {formatCentsToBolivianos(myCurrentSession.qr_sales_cents)}
                    </div>
                  </div>
                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">Ingresos</div>
                    <div className="mj-detail-box-value cb-tone-ok">
                      {formatCentsToBolivianos(myCurrentSession.cash_in_cents)}
                    </div>
                  </div>
                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">Retiros</div>
                    <div className="mj-detail-box-value cb-tone-short">
                      {formatCentsToBolivianos(myCurrentSession.cash_out_cents)}
                    </div>
                  </div>
                  <div className="mj-detail-box cb-detail-box-strong">
                    <div className="mj-detail-box-label">Debe haber en caja</div>
                    <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
                      {formatNullableCents(myCurrentSession.expected_cash_cents)}
                    </div>
                  </div>
                </div>

                {/* FORMULARIO INGRESOS / RETIROS */}
                <div className="mj-form-section" style={{ marginTop: 14 }}>
                  <h3 className="mj-form-section-title">Registrar ingreso o retiro</h3>

                  {mvUncertain ? (
                    <div className="mj-uncertain-box" role="alert">
                      <h3>No sabemos si el movimiento se guardó</h3>
                      <p>
                        {mvError ??
                          'Se cortó la conexión. Reintenta o revisa la lista: no se registrará dos veces.'}
                      </p>
                      <div className="cb-actions-row">
                        <button
                          type="button"
                          className="mj-btn mj-btn-primary mj-btn-sm"
                          onClick={() => void submitCashMovement(true)}
                          disabled={mvSaving}
                        >
                          {mvSaving ? 'Reintentando…' : 'Reintentar movimiento'}
                        </button>
                        <button
                          type="button"
                          className="mj-btn mj-btn-secondary mj-btn-sm"
                          onClick={() => {
                            if (activeBranch) {
                              void loadBranchOverview(
                                activeBranch.id,
                                activeBranch.name,
                                statusFilter,
                                sessionsPage,
                                myCurrentSession.id,
                              );
                            }
                          }}
                          disabled={mvSaving}
                        >
                          Revisar movimientos
                        </button>
                        <button
                          type="button"
                          className="mj-btn mj-btn-ghost mj-btn-sm"
                          onClick={() => {
                            mvSlotRef.current = null;
                            setMvUncertain(false);
                            setMvError(null);
                          }}
                          disabled={mvSaving}
                        >
                          Ya lo revisé, desbloquear
                        </button>
                      </div>
                    </div>
                  ) : (
                    <FeedbackBanner kind="error" message={mvError} onDismiss={() => setMvError(null)} />
                  )}

                  <form className="mj-form-grid" onSubmit={handleMovementFormSubmit} noValidate>
                    <fieldset className="cb-segmented" disabled={mvSaving || mvUncertain}>
                      <legend className="mj-label">Tipo</legend>
                      <label className={`cb-segment ${mvType === 'in' ? 'is-active is-in' : ''}`}>
                        <input
                          type="radio"
                          name="cash-mv-type"
                          value="in"
                          checked={mvType === 'in'}
                          onChange={() => setMvType('in')}
                        />
                        <ArrowDownInIcon size={17} />
                        <span>Ingreso</span>
                      </label>
                      <label className={`cb-segment ${mvType === 'out' ? 'is-active is-out' : ''}`}>
                        <input
                          type="radio"
                          name="cash-mv-type"
                          value="out"
                          checked={mvType === 'out'}
                          onChange={() => setMvType('out')}
                        />
                        <ArrowUpOutIcon size={17} />
                        <span>Retiro</span>
                      </label>
                    </fieldset>

                    <div className="cb-mv-fields">
                      <div className="mj-field">
                        <label className="mj-label" htmlFor="cash-mv-amount">
                          Monto
                        </label>
                        <input
                          id="cash-mv-amount"
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          maxLength={20}
                          className={`mj-input cb-money-input ${mvAmountError ? 'has-error' : ''}`}
                          placeholder="Ej. 50"
                          value={mvAmountBs}
                          onChange={(e) => {
                            setMvAmountBs(e.target.value);
                            if (mvFieldErrors.amount_cents) {
                              setMvFieldErrors(({ amount_cents: _drop, ...rest }) => rest);
                            }
                          }}
                          disabled={mvSaving || mvUncertain}
                          required
                          aria-invalid={mvAmountError ? true : undefined}
                          aria-describedby={mvAmountError ? 'cash-mv-amount-error' : 'cash-mv-amount-hint'}
                        />
                        {mvAmountError ? (
                          <span id="cash-mv-amount-error" className="mj-field-error">
                            {mvAmountError}
                          </span>
                        ) : (
                          <span id="cash-mv-amount-hint" className="mj-field-hint">
                            {mvType === 'out' && myCurrentSession.expected_cash_cents !== null
                              ? `Puedes retirar hasta ${formatCentsToBolivianos(myCurrentSession.expected_cash_cents)}.`
                              : 'Efectivo que entra a la caja.'}
                          </span>
                        )}
                      </div>

                      <div className="mj-field">
                        <label className="mj-label" htmlFor="cash-mv-reason">
                          Motivo
                        </label>
                        <input
                          id="cash-mv-reason"
                          type="text"
                          autoComplete="off"
                          maxLength={REASON_MAX}
                          className={`mj-input ${mvReasonError ? 'has-error' : ''}`}
                          placeholder={mvType === 'in' ? 'Ej. Cambio para la caja' : 'Ej. Entrega a gerencia'}
                          value={mvReason}
                          onChange={(e) => {
                            setMvReason(e.target.value);
                            if (mvFieldErrors.reason) {
                              setMvFieldErrors(({ reason: _drop, ...rest }) => rest);
                            }
                          }}
                          disabled={mvSaving || mvUncertain}
                          required
                          aria-invalid={mvReasonError ? true : undefined}
                          aria-describedby={mvReasonError ? 'cash-mv-reason-error' : undefined}
                        />
                        {mvReasonError && (
                          <span id="cash-mv-reason-error" className="mj-field-error">
                            {mvReasonError}
                          </span>
                        )}
                      </div>

                      <button
                        type="submit"
                        className="mj-btn mj-btn-primary cb-mv-submit"
                        disabled={mvSaving || mvUncertain}
                      >
                        {mvType === 'in' ? <ArrowDownInIcon size={16} /> : <ArrowUpOutIcon size={16} />}
                        <span>
                          {mvSaving
                            ? 'Registrando…'
                            : mvType === 'in'
                              ? 'Registrar ingreso'
                              : 'Registrar retiro'}
                        </span>
                      </button>
                    </div>
                  </form>
                </div>
              </>
            )}
          </div>

          {/* BLOQUE 2: SESIONES, VENTAS, MOVIMIENTOS Y CIERRES.
              Sin ninguna sesión todavía (cuenta nueva) no hay nada que listar ni elegir. */}
          {!loadingBranchData && sessionsTotal === 0 && statusFilter === 'all' ? null : (
          <div className="mj-assignment-layout">
            <div className="mj-card">
              <div className="mj-card-header" style={{ marginBottom: 10 }}>
                <h2 className="mj-card-title cb-title-count">
                  {isAdmin ? 'Sesiones de la sucursal' : 'Tus sesiones'}
                  <span className="mj-badge mj-badge-neutral">{sessionsTotal}</span>
                </h2>
              </div>

              <div className="mj-subtabs" style={{ marginBottom: 12 }}>
                <SlidingMarker />
                <button
                  type="button"
                  className={`mj-subtab-btn ${statusFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => handleStatusFilterChange('all')}
                >
                  Todas
                </button>
                <button
                  type="button"
                  className={`mj-subtab-btn ${statusFilter === 'open' ? 'is-active' : ''}`}
                  onClick={() => handleStatusFilterChange('open')}
                >
                  Abiertas
                </button>
                <button
                  type="button"
                  className={`mj-subtab-btn ${statusFilter === 'closed' ? 'is-active' : ''}`}
                  onClick={() => handleStatusFilterChange('closed')}
                >
                  Cerradas
                </button>
              </div>

              {loadingBranchData ? (
                <div className="mj-empty-state" style={{ padding: '22px 10px' }}>
                  <div className="mj-spinner" style={{ margin: '0 auto 10px' }} />
                  <p>Cargando sesiones…</p>
                </div>
              ) : sessions.length === 0 ? (
                <div className="mj-empty-state" style={{ padding: '22px 10px' }}>
                  <p style={{ marginBottom: 0 }}>No hay sesiones con este filtro.</p>
                </div>
              ) : (
                <>
                  <div className="mj-user-picker-list">
                    {sessions.map((s) => {
                      const isSelected = inspectedSession?.id === s.id;
                      const isOpen = s.closed_at === null;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className={`mj-user-picker-item ${isSelected ? 'is-selected' : ''}`}
                          onClick={() => void inspectSessionById(s.id, 1, 1)}
                          aria-pressed={isSelected}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 800, fontSize: 13.5 }}>
                              Sesión #{s.id} · {s.register_name}
                            </div>
                            {isAdmin && <div className="cb-muted-sm">{resolveUserLabel(s.user_id)}</div>}
                            <div className="cb-muted-sm">{formatDateTime(s.opened_at)}</div>
                          </div>
                          <span className={`mj-badge ${isOpen ? 'mj-badge-success' : 'mj-badge-neutral'}`}>
                            <span className={`mj-dot ${isOpen ? '' : 'is-hollow'}`} aria-hidden="true" />
                            {isOpen ? 'Abierta' : 'Cerrada'}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {sessionsLastPage > 1 && activeBranch && (
                    <div className="mj-pagination">
                      <span style={{ fontSize: 12 }}>
                        Página {sessionsPage} de {sessionsLastPage}
                      </span>
                      <div className="mj-pagination-controls">
                        <button
                          type="button"
                          className="mj-btn mj-btn-ghost mj-btn-sm"
                          disabled={sessionsPage <= 1}
                          onClick={() =>
                            void loadBranchOverview(
                              activeBranch.id,
                              activeBranch.name,
                              statusFilter,
                              sessionsPage - 1,
                              inspectedSession?.id,
                            )
                          }
                        >
                          Anterior
                        </button>
                        <button
                          type="button"
                          className="mj-btn mj-btn-ghost mj-btn-sm"
                          disabled={sessionsPage >= sessionsLastPage}
                          onClick={() =>
                            void loadBranchOverview(
                              activeBranch.id,
                              activeBranch.name,
                              statusFilter,
                              sessionsPage + 1,
                              inspectedSession?.id,
                            )
                          }
                        >
                          Siguiente
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="mj-card">
              {loadingInspected ? (
                <div className="mj-empty-state">
                  <div className="mj-spinner" style={{ margin: '0 auto 10px' }} />
                  <p>Cargando la sesión…</p>
                </div>
              ) : !inspectedSession ? (
                <div className="mj-empty-state">
                  <ReceiptIcon size={28} />
                  <h3>Elige una sesión</h3>
                  <p>Selecciona una sesión de la lista para ver sus ventas, movimientos y cierre.</p>
                </div>
              ) : (
                <>
                  <div className="mj-card-header">
                    <div>
                      <div className="cb-badge-row">
                        <h2 className="mj-card-title" style={{ margin: 0 }}>
                          Sesión #{inspectedSession.id} · {inspectedSession.register_name}
                        </h2>
                        <span
                          className={`mj-badge ${
                            inspectedSession.closed_at === null ? 'mj-badge-success' : 'mj-badge-neutral'
                          }`}
                        >
                          <span
                            className={`mj-dot ${inspectedSession.closed_at === null ? '' : 'is-hollow'}`}
                            aria-hidden="true"
                          />
                          {inspectedSession.closed_at === null ? 'Abierta' : 'Cerrada'}
                        </span>
                      </div>
                      <div className="cb-muted-sm" style={{ marginTop: 6 }}>
                        {resolveUserLabel(inspectedSession.user_id)} · Apertura{' '}
                        {formatDateTime(inspectedSession.opened_at)}
                        {inspectedSession.closed_at &&
                          ` · Cierre ${formatDateTime(inspectedSession.closed_at)}`}
                      </div>
                    </div>
                  </div>

                  {isAdmin &&
                    inspectedSession.closed_at === null &&
                    inspectedSession.user_id !== user.id && (
                      <FeedbackBanner
                        kind="info"
                        message="Solo quien abrió esta caja puede vender, registrar movimientos o cerrarla."
                      />
                    )}

                  {inspectedIsMyOpenSession ? (
                    <p className="cb-card-text">Es tu caja abierta: las cifras están arriba.</p>
                  ) : (
                    <div className="mj-detail-grid cb-kpi-grid">
                      <div className="mj-detail-box">
                        <div className="mj-detail-box-label">Apertura</div>
                        <div className="mj-detail-box-value">
                          {formatCentsToBolivianos(inspectedSession.opening_cents)}
                        </div>
                      </div>
                      <div className="mj-detail-box">
                        <div className="mj-detail-box-label">Ventas en efectivo</div>
                        <div className="mj-detail-box-value">
                          {formatCentsToBolivianos(inspectedSession.cash_sales_cents)}
                        </div>
                      </div>
                      <div className="mj-detail-box">
                        <div className="mj-detail-box-label">Ventas con tarjeta (terminal)</div>
                        <div className="mj-detail-box-value">
                          {formatCentsToBolivianos(inspectedSession.card_sales_cents ?? 0)}
                        </div>
                      </div>
                      <div className="mj-detail-box">
                        <div className="mj-detail-box-label">Ventas por QR (banco)</div>
                        <div className="mj-detail-box-value">
                          {formatCentsToBolivianos(inspectedSession.qr_sales_cents)}
                        </div>
                      </div>
                      <div className="mj-detail-box">
                        <div className="mj-detail-box-label">Ingresos</div>
                        <div className="mj-detail-box-value cb-tone-ok">
                          {formatCentsToBolivianos(inspectedSession.cash_in_cents)}
                        </div>
                      </div>
                      <div className="mj-detail-box">
                        <div className="mj-detail-box-label">Retiros</div>
                        <div className="mj-detail-box-value cb-tone-short">
                          {formatCentsToBolivianos(inspectedSession.cash_out_cents)}
                        </div>
                      </div>
                      <div className="mj-detail-box">
                        <div className="mj-detail-box-label">Esperado</div>
                        <div className="mj-detail-box-value">
                          {formatNullableCents(inspectedSession.expected_cash_cents, 'No disponible')}
                        </div>
                      </div>
                      <div className="mj-detail-box">
                        <div className="mj-detail-box-label">Contado</div>
                        <div className="mj-detail-box-value">
                          {inspectedSession.closed_at === null
                            ? 'Sin cerrar'
                            : formatNullableCents(inspectedSession.counted_cents, 'No disponible')}
                        </div>
                      </div>
                      <div className="mj-detail-box">
                        <div className="mj-detail-box-label">Diferencia</div>
                        <div className={`mj-detail-box-value ${diffClass(inspectedSession.difference_cents)}`}>
                          {inspectedSession.closed_at === null
                            ? 'Sin cerrar'
                            : inspectedSession.difference_cents === null
                              ? 'No disponible'
                              : signedBs(inspectedSession.difference_cents)}
                        </div>
                      </div>
                    </div>
                  )}

                  {inspectedExtended?.difference_note && (
                    <div className="cb-note-box">
                      <strong>Motivo de la diferencia</strong>
                      <span>{inspectedExtended.difference_note}</span>
                    </div>
                  )}
                  {inspectedExtended?.forced_close && (
                    <div className="cb-note-box is-warning">
                      <strong>Cerrada por administración</strong>
                      <span>{inspectedExtended.close_reason ?? 'Sin motivo registrado'}</span>
                    </div>
                  )}

                  <div className="mj-subtabs" style={{ marginTop: 18 }}>
                    <SlidingMarker />
                    <button
                      type="button"
                      className={`mj-subtab-btn ${detailTab === 'sales' ? 'is-active' : ''}`}
                      onClick={() => setDetailTab('sales')}
                    >
                      <span>Ventas</span>
                      <span className="mj-badge mj-badge-neutral">{salesTotal}</span>
                    </button>
                    <button
                      type="button"
                      className={`mj-subtab-btn ${detailTab === 'movements' ? 'is-active' : ''}`}
                      onClick={() => setDetailTab('movements')}
                    >
                      <span>Ingresos y retiros</span>
                      <span className="mj-badge mj-badge-neutral">{movementsTotal}</span>
                    </button>
                  </div>

                  {detailTab === 'sales' ? (
                    sessionSales.length === 0 ? (
                      <div className="mj-empty-state" style={{ padding: '22px 12px' }}>
                        <p style={{ marginBottom: 0 }}>Todavía no hay ventas en esta sesión.</p>
                      </div>
                    ) : (
                      <>
                        <div className="mj-table-wrap">
                          <table className="mj-table mj-stack-table">
                            <thead>
                              <tr>
                                <th>Venta</th>
                                <th>Total</th>
                                <th>Recibido</th>
                                <th>Cambio</th>
                                <th style={{ textAlign: 'right' }}>Detalle</th>
                              </tr>
                            </thead>
                            <tbody>
                              {sessionSales.map((sale) => (
                                <tr key={sale.id}>
                                  <td data-label="">
                                    <div>
                                      <div className="cb-badge-row">
                                        <strong>Venta #{sale.id}</strong>
                                        <span className="mj-badge mj-badge-neutral">
                                          {sale.payment_method === 'mixed'
                                            ? 'Mixto'
                                            : sale.payment_method === 'qr'
                                              ? 'QR'
                                              : sale.payment_method === 'card'
                                                ? 'Tarjeta'
                                                : 'Efectivo'}
                                        </span>
                                        {returnBadge(sale.return_status) && (
                                          <span className={`mj-badge ${returnBadge(sale.return_status)?.badge}`}>
                                            {returnBadge(sale.return_status)?.label}
                                          </span>
                                        )}
                                      </div>
                                      <div className="cb-muted-sm">{formatDateTime(sale.created_at)}</div>
                                    </div>
                                  </td>
                                  <td className="mj-money" data-label="Total" style={{ fontWeight: 800 }}>
                                    {formatCentsToBolivianos(sale.total_cents)}
                                    {(sale.credit_cents ?? 0) > 0 && (
                                      <div className="cb-muted-sm">
                                        Con devolución: −{formatCentsToBolivianos(sale.credit_cents ?? 0)}
                                      </div>
                                    )}
                                  </td>
                                  <td className="mj-money" data-label="Recibido">{formatNullableCents(sale.received_cents, 'No disponible')}</td>
                                  <td className="mj-money" data-label="Cambio">{formatNullableCents(sale.change_cents, 'No disponible')}</td>
                                  <td className="is-stack-actions" style={{ textAlign: 'right' }}>
                                    <button
                                      type="button"
                                      className="mj-btn mj-btn-ghost mj-btn-sm"
                                      onClick={() => void handleOpenSaleDetail(sale.id)}
                                    >
                                      <ReceiptIcon size={15} />
                                      <span>Ver detalle</span>
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        {salesLastPage > 1 && (
                          <div className="mj-pagination">
                            <span>
                              Página {salesPage} de {salesLastPage}
                            </span>
                            <div className="mj-pagination-controls">
                              <button
                                type="button"
                                className="mj-btn mj-btn-ghost mj-btn-sm"
                                disabled={salesPage <= 1}
                                onClick={() => void inspectSessionById(inspectedSession.id, salesPage - 1, movementsPage)}
                              >
                                Anterior
                              </button>
                              <button
                                type="button"
                                className="mj-btn mj-btn-ghost mj-btn-sm"
                                disabled={salesPage >= salesLastPage}
                                onClick={() => void inspectSessionById(inspectedSession.id, salesPage + 1, movementsPage)}
                              >
                                Siguiente
                              </button>
                            </div>
                          </div>
                        )}
                      </>
                    )
                  ) : sessionMovements.length === 0 ? (
                    <div className="mj-empty-state" style={{ padding: '22px 12px' }}>
                      <p style={{ marginBottom: 0 }}>No hay ingresos ni retiros en esta sesión.</p>
                    </div>
                  ) : (
                    <>
                      <div className="mj-table-wrap">
                        <table className="mj-table mj-stack-table">
                          <thead>
                            <tr>
                              <th>Fecha</th>
                              <th>Tipo</th>
                              <th>Monto</th>
                              <th>Motivo</th>
                              {isAdmin && <th>Responsable</th>}
                            </tr>
                          </thead>
                          <tbody>
                            {sessionMovements.map((mv) => (
                              <tr key={mv.id}>
                                <td className="mj-money" data-label="Fecha" style={{ fontSize: 13 }}>{formatDateTime(mv.created_at)}</td>
                                <td data-label="Tipo">
                                  <span className={`mj-badge ${mv.type === 'in' ? 'mj-badge-success' : 'mj-badge-danger'}`}>
                                    {mv.type === 'in' ? <ArrowDownInIcon size={13} /> : <ArrowUpOutIcon size={13} />}
                                    {mv.type === 'in' ? 'Ingreso' : 'Retiro'}
                                  </span>
                                </td>
                                <td className={`mj-money ${mv.type === 'in' ? 'mj-delta-pos' : 'mj-delta-neg'}`} data-label="Monto">
                                  {mv.type === 'in' ? '+' : '−'}
                                  {formatCentsToBolivianos(mv.amount_cents)}
                                </td>
                                <td className="cb-wrap-anywhere" data-label="Motivo">{mv.reason}</td>
                                {isAdmin && <td data-label="Responsable" style={{ fontSize: 13 }}>{resolveUserLabel(mv.user_id)}</td>}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {movementsLastPage > 1 && (
                        <div className="mj-pagination">
                          <span>
                            Página {movementsPage} de {movementsLastPage}
                          </span>
                          <div className="mj-pagination-controls">
                            <button
                              type="button"
                              className="mj-btn mj-btn-ghost mj-btn-sm"
                              disabled={movementsPage <= 1}
                              onClick={() => void inspectSessionById(inspectedSession.id, salesPage, movementsPage - 1)}
                            >
                              Anterior
                            </button>
                            <button
                              type="button"
                              className="mj-btn mj-btn-ghost mj-btn-sm"
                              disabled={movementsPage >= movementsLastPage}
                              onClick={() => void inspectSessionById(inspectedSession.id, salesPage, movementsPage + 1)}
                            >
                              Siguiente
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </div>
          )}
        </>
      )}

      {closeModalOpen && myCurrentSession && (
        <CloseRegisterModal
          sessionId={myCurrentSession.id}
          registerName={myCurrentSession.register_name}
          initialDetail={myCurrentSession}
          onCancel={() => setCloseModalOpen(false)}
          onClosed={(res, replayed, id) => void handleSessionClosed(res, replayed, id)}
        />
      )}

      <SaleDetailModal
        sale={selectedSaleDetail}
        onClose={() => setSelectedSaleDetail(null)}
        onChanged={(updated) => {
          setSelectedSaleDetail(updated);
          if (activeBranch) {
            void loadBranchOverview(activeBranch.id, activeBranch.name, statusFilter, sessionsPage, inspectedSession?.id);
          }
        }}
      />
    </div>
  );
}
