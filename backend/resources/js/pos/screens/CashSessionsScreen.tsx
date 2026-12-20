import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  closeRegisterSession,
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
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BranchIcon,
  CartIcon,
  CashIcon,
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
import {
  formatCentsToBolivianos,
  formatNullableCents,
  MAX_POS_MONEY_CENTS,
  parseBolivianosToCents,
} from '../utils/money';

interface CashSessionsScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  onSelectWorkstation: (ws: SelectedWorkstation | null) => void;
  onNavigate: (screen: AppScreen) => void;
}

function formatDateTime(value: string | null): string {
  if (!value) return 'En curso (abierta)';
  const normalized = value.includes('T') ? value : value.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('es-BO', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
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
  const [statusFilter, setStatusFilter] = useState<SessionStatusFilter>('all');
  const [sessionsPage, setSessionsPage] = useState(1);
  const [sessionsLastPage, setSessionsLastPage] = useState(1);
  const [sessionsTotal, setSessionsTotal] = useState(0);

  // Sesión inspeccionada (resumen/cierre + ventas + movimientos)
  const [inspectedSession, setInspectedSession] = useState<RegisterSessionDetail | null>(null);
  const [detailTab, setDetailTab] = useState<'sales' | 'movements'>('sales');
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

  // Modal de Cierre individual con Idempotency-Key
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [countedBs, setCountedBs] = useState('');
  const [closeSaving, setCloseSaving] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closeUncertain, setCloseUncertain] = useState(false);
  const closeSlotRef = useRef<
    PendingIdempotentSlot<{ session_id: number; counted_cents: number }> | null
  >(null);

  const resolveUserLabel = useCallback(
    (userId: number): string => {
      if (userId === user.id) return `${user.name} (Tú · #${userId})`;
      const found = userNamesById.get(userId);
      return found ? `${found} (#${userId})` : `Usuario #${userId}`;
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

      if (assigned.length > 1) {
        setSelectedBranchId(null);
        setPageError('Hay varias sucursales asignadas; selecciona una y solicita su revisión al administrador.');
        return;
      }

      const ws = workstationRef.current;
      const chosen =
        (ws && assigned.find((b) => b.id === ws.branchId)) ?? assigned[0];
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
      const cents = parseBolivianosToCents(mvAmountBs, MAX_POS_MONEY_CENTS);
      if (cents === null || cents < 1) {
        localErrors.amount_cents = ['Ingresa un monto positivo mayor a Bs. 0.00.'];
      } else if (
        mvType === 'out' &&
        myCurrentSession.expected_cash_cents !== null &&
        cents > myCurrentSession.expected_cash_cents
      ) {
        localErrors.amount_cents = [
          `Efectivo esperado insuficiente (${formatCentsToBolivianos(myCurrentSession.expected_cash_cents)} disponibles).`,
        ];
      }

      const trimmedReason = mvReason.trim();
      if (!trimmedReason) {
        localErrors.reason = ['El motivo del ingreso o egreso es obligatorio.'];
      } else if (trimmedReason.length > 255) {
        localErrors.reason = ['El motivo no debe superar los 255 caracteres.'];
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
        `${slot.payload.type === 'in' ? 'Ingreso' : 'Egreso'} #${res.movement_id} por ${formatCentsToBolivianos(slot.payload.amount_cents)} registrado${
          replayed ? ' (reintento seguro confirmado sin duplicar)' : ''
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
        setMvError('No fue posible registrar el movimiento de efectivo.');
      }
    } finally {
      setMvSaving(false);
    }
  }

  function handleMovementFormSubmit(event: React.FormEvent) {
    event.preventDefault();
    void submitCashMovement(mvUncertain);
  }

  // ==================== CIERRE INDIVIDUAL CON IDEMPOTENCY-KEY ====================
  function openCloseModal() {
    if (!myCurrentSession) return;
    closeSlotRef.current = null;
    setCloseUncertain(false);
    setCountedBs('');
    setCloseError(null);
    setCloseModalOpen(true);
  }

  const previewDifferenceCents = useMemo(() => {
    if (!myCurrentSession || myCurrentSession.expected_cash_cents === null) return null;
    const counted = parseBolivianosToCents(countedBs, MAX_POS_MONEY_CENTS);
    if (counted === null) return null;
    return counted - myCurrentSession.expected_cash_cents;
  }, [countedBs, myCurrentSession]);

  async function submitCloseCurrentSession(useLockedSlot = false) {
    if (!myCurrentSession || !activeBranch || closeSaving) return;

    setCloseError(null);

    let slot = closeSlotRef.current;
    if (!useLockedSlot || !slot) {
      const counted = parseBolivianosToCents(countedBs, MAX_POS_MONEY_CENTS);
      if (counted === null) {
        setCloseError('Ingresa el monto físico contado en bolivianos (ej. 0.00 o 320.50).');
        return;
      }
      slot = resolveIdempotentSlot(
        closeSlotRef.current,
        `close-session:${myCurrentSession.id}`,
        { session_id: myCurrentSession.id, counted_cents: counted },
        'close',
      );
      closeSlotRef.current = slot;
    }

    const closingSessionId = myCurrentSession.id;
    setCloseSaving(true);
    try {
      const { data: closedRes, replayed } = await closeRegisterSession(
        closingSessionId,
        slot.payload.counted_cents,
        slot.key,
      );
      closeSlotRef.current = null;
      setCloseUncertain(false);
      setCloseModalOpen(false);
      onSelectWorkstation(null);
      setPageSuccess(
        `Sesión #${closingSessionId} cerrada. Esperado: ${formatCentsToBolivianos(closedRes.expected_cash_cents)} · Contado: ${formatCentsToBolivianos(closedRes.counted_cents)} · Diferencia: ${closedRes.difference_cents > 0 ? '+' : ''}${formatCentsToBolivianos(closedRes.difference_cents)}${
          replayed ? ' (reintento seguro confirmado)' : ''
        }.`,
      );
      await loadBranchOverview(
        activeBranch.id,
        activeBranch.name,
        statusFilter,
        1,
        closingSessionId,
      );
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.isUncertainNetwork) {
          setCloseUncertain(true);
          setCloseError(err.message);
        } else {
          if (err.status === 409) {
            closeSlotRef.current = null;
          }
          setCloseUncertain(false);
          setCloseError(err.message);
        }
      } else {
        setCloseError('No fue posible cerrar la sesión de caja.');
      }
    } finally {
      setCloseSaving(false);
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

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">Operación · Control de Efectivo</div>
          <h1 className="mj-page-title">Sesión activa, movimientos y cierres</h1>
          <p className="mj-page-subtitle">
            Consulta el efectivo esperado de tu turno, registra ingresos o retiros justificados,
            ejecuta tu cierre individual y audita cierres anteriores.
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
              <span>Ir al Punto de Venta</span>
            </button>
          )}
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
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
          <p>Cargando sucursales...</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <BranchIcon size={30} />
          <h3>Sin sucursales asignadas</h3>
          {isAdmin ? (
            <>
              <p>Asígnate al menos una sucursal para consultar sesiones y cierres de caja.</p>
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
            <p>Solicita a administración que habilite tu sucursal de trabajo.</p>
          )}
        </div>
      ) : (
        <>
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

          {/* BLOQUE 1: SESIÓN ACTIVA PROPIA EN ESTA SUCURSAL */}
          <div className="mj-card" style={{ marginBottom: 20 }}>
            {!myCurrentSession ? (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 14,
                }}
              >
                <div>
                  <h2 className="mj-card-title">
                    No tienes una sesión abierta en {activeBranch?.name}
                  </h2>
                  <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--mj-ink-secondary)' }}>
                    Para cobrar ventas o registrar ingresos/egresos de efectivo debes abrir una caja
                    a tu nombre. Aún puedes consultar los cierres históricos más abajo.
                  </p>
                </div>
                <button
                  type="button"
                  className="mj-btn mj-btn-primary"
                  onClick={() => onNavigate('workstation')}
                >
                  <RegisterIcon size={18} />
                  <span>Ir a Sucursal y caja</span>
                </button>
              </div>
            ) : (
              <>
                <div className="mj-card-header">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="mj-badge mj-badge-teal">
                        ● Tu sesión activa #{myCurrentSession.id}
                      </span>
                      <span className="mj-badge mj-badge-purple">
                        {myCurrentSession.register_name}
                      </span>
                    </div>
                    <h2 className="mj-card-title" style={{ marginTop: 6 }}>
                      Control de efectivo de tu turno actual
                    </h2>
                    <div style={{ fontSize: 12.5, color: 'var(--mj-ink-muted)' }}>
                      Abierta: {formatDateTime(myCurrentSession.opened_at)} · Efectivo esperado =
                      apertura + ventas en efectivo + ingresos − egresos
                    </div>
                  </div>

                  <button
                    type="button"
                    className="mj-btn mj-btn-accent"
                    onClick={openCloseModal}
                  >
                    Cerrar mi caja (Arqueo)
                  </button>
                </div>

                <div className="mj-detail-grid">
                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">Apertura</div>
                    <div className="mj-detail-box-value">
                      {formatCentsToBolivianos(myCurrentSession.opening_cents)}
                    </div>
                  </div>

                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">+ Ventas efectivo</div>
                    <div className="mj-detail-box-value" style={{ color: 'var(--mj-teal-ink)' }}>
                      {formatCentsToBolivianos(myCurrentSession.cash_sales_cents)}
                    </div>
                  </div>

                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">+ Ingresos caja</div>
                    <div className="mj-detail-box-value" style={{ color: 'var(--mj-purple)' }}>
                      {formatCentsToBolivianos(myCurrentSession.cash_in_cents)}
                    </div>
                  </div>

                  <div className="mj-detail-box">
                    <div className="mj-detail-box-label">− Egresos / Retiros</div>
                    <div className="mj-detail-box-value" style={{ color: 'var(--mj-red-ink)' }}>
                      {formatCentsToBolivianos(myCurrentSession.cash_out_cents)}
                    </div>
                  </div>

                  <div
                    className="mj-detail-box"
                    style={{
                      background: 'var(--mj-purple-soft)',
                      borderColor: 'var(--mj-purple)',
                    }}
                  >
                    <div className="mj-detail-box-label" style={{ color: 'var(--mj-purple)' }}>
                      = Efectivo esperado
                    </div>
                    <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
                      {formatNullableCents(myCurrentSession.expected_cash_cents)}
                    </div>
                  </div>
                </div>

                {/* FORMULARIO INGRESOS / EGRESOS */}
                <div className="mj-form-section" style={{ marginTop: 14 }}>
                  <h3 className="mj-form-section-title">
                    Registrar ingreso o egreso de efectivo (Sesión #{myCurrentSession.id})
                  </h3>

                  {mvUncertain ? (
                    <div className="mj-uncertain-box" role="alert">
                      <h3>Movimiento con respuesta incierta por conexión</h3>
                      <p>
                        {mvError ??
                          'No se confirmó si el servidor registró el movimiento. Reintenta con la misma clave para no duplicarlo o actualiza la lista.'}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        <button
                          type="button"
                          className="mj-btn mj-btn-primary mj-btn-sm"
                          onClick={() => void submitCashMovement(true)}
                          disabled={mvSaving}
                        >
                          {mvSaving
                            ? 'Reintentando...'
                            : 'Reintentar movimiento seguro (misma clave)'}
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
                          Consultar movimientos en servidor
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
                          Desbloquear formulario
                        </button>
                      </div>
                    </div>
                  ) : (
                    <FeedbackBanner
                      kind="error"
                      message={mvError}
                      onDismiss={() => setMvError(null)}
                    />
                  )}

                  <form className="mj-form-grid" onSubmit={handleMovementFormSubmit} noValidate>
                    <div className="mj-form-row-3">
                      <div className="mj-field">
                        <label className="mj-label" htmlFor="cash-mv-type">
                          Tipo de movimiento *
                        </label>
                        <select
                          id="cash-mv-type"
                          className="mj-select"
                          value={mvType}
                          onChange={(e) => setMvType(e.target.value as CashMovementType)}
                          disabled={mvSaving || mvUncertain}
                        >
                          <option value="in">Ingreso de efectivo (+)</option>
                          <option value="out">Egreso / retiro de efectivo (−)</option>
                        </select>
                      </div>

                      <div className="mj-field">
                        <label className="mj-label" htmlFor="cash-mv-amount">
                          Monto en Bolivianos (Bs.) *
                        </label>
                        <input
                          id="cash-mv-amount"
                          type="text"
                          inputMode="decimal"
                          className={`mj-input ${mvFieldErrors.amount_cents ? 'has-error' : ''}`}
                          placeholder="Ej. 50.00"
                          value={mvAmountBs}
                          onChange={(e) => setMvAmountBs(e.target.value)}
                          disabled={mvSaving || mvUncertain}
                          required
                        />
                        {mvFieldErrors.amount_cents?.map((m, i) => (
                          <span key={i} className="mj-field-error">
                            {m}
                          </span>
                        ))}
                      </div>

                      <div className="mj-field">
                        <label className="mj-label" htmlFor="cash-mv-reason">
                          Motivo obligatorio *
                        </label>
                        <input
                          id="cash-mv-reason"
                          type="text"
                          className={`mj-input ${mvFieldErrors.reason ? 'has-error' : ''}`}
                          placeholder={
                            mvType === 'in'
                              ? 'Ej. Cambio sencillo adicional'
                              : 'Ej. Retiro parcial a bóveda'
                          }
                          value={mvReason}
                          onChange={(e) => setMvReason(e.target.value)}
                          disabled={mvSaving || mvUncertain}
                          required
                        />
                        {mvFieldErrors.reason?.map((m, i) => (
                          <span key={i} className="mj-field-error">
                            {m}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                      }}
                    >
                      <span className="mj-field-hint">
                        No se admite retirar más del efectivo esperado actual en caja. Protegido con
                        Idempotency-Key.
                      </span>
                      <button
                        type="submit"
                        className="mj-btn mj-btn-primary mj-btn-sm"
                        disabled={mvSaving || mvUncertain}
                      >
                        <CashIcon size={16} />
                        <span>
                          {mvSaving
                            ? 'Registrando...'
                            : mvType === 'in'
                              ? 'Registrar ingreso'
                              : 'Registrar egreso'}
                        </span>
                      </button>
                    </div>
                  </form>
                </div>
              </>
            )}
          </div>

          {/* BLOQUE 2: CONSULTA DE SESIONES, VENTAS, MOVIMIENTOS Y CIERRES */}
          <div className="mj-assignment-layout">
            {/* COLUMNA IZQUIERDA: LISTA DE SESIONES / CIERRES */}
            <div className="mj-card">
              <div className="mj-card-header" style={{ marginBottom: 10 }}>
                <h2 className="mj-card-title">
                  {isAdmin ? 'Sesiones de la sucursal' : 'Tus sesiones y cierres'} ({sessionsTotal})
                </h2>
              </div>

              <div className="mj-subtabs" style={{ marginBottom: 12 }}>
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
                  Cierres
                </button>
              </div>

              {loadingBranchData ? (
                <div className="mj-empty-state" style={{ padding: '22px 10px' }}>
                  <div className="mj-spinner" style={{ margin: '0 auto 10px' }} />
                  <p>Cargando sesiones...</p>
                </div>
              ) : sessions.length === 0 ? (
                <div className="mj-empty-state" style={{ padding: '22px 10px' }}>
                  <p style={{ marginBottom: 0 }}>No hay sesiones para el filtro seleccionado.</p>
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
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 800, fontSize: 13.5 }}>
                              Sesión #{s.id} · {s.register_name}
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)' }}>
                              {resolveUserLabel(s.user_id)}
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)' }}>
                              {formatDateTime(s.opened_at)}
                            </div>
                          </div>
                          <span
                            className={`mj-badge ${
                              isOpen ? 'mj-badge-teal' : 'mj-badge-neutral'
                            }`}
                          >
                            {isOpen ? 'Abierta' : 'Cerrada'}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {sessionsLastPage > 1 && activeBranch && (
                    <div className="mj-pagination">
                      <span style={{ fontSize: 12 }}>
                        Pág. {sessionsPage}/{sessionsLastPage}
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
                          Ant.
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
                          Sig.
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* COLUMNA DERECHA: DETALLE DE SESIÓN / CIERRE, VENTAS Y MOVIMIENTOS */}
            <div className="mj-card">
              {loadingInspected ? (
                <div className="mj-empty-state">
                  <div className="mj-spinner" style={{ margin: '0 auto 10px' }} />
                  <p>Consultando detalle de la sesión...</p>
                </div>
              ) : !inspectedSession ? (
                <div className="mj-empty-state">
                  <ReceiptIcon size={28} />
                  <h3>Selecciona una sesión o cierre</h3>
                  <p>
                    Elige una sesión de la lista izquierda para revisar sus arqueos, ventas y
                    movimientos de efectivo.
                  </p>
                </div>
              ) : (
                <>
                  <div className="mj-card-header">
                    <div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <span className="mj-badge mj-badge-purple">
                          Sesión #{inspectedSession.id} · {inspectedSession.register_name}
                        </span>
                        <span
                          className={`mj-badge ${
                            inspectedSession.closed_at === null
                              ? 'mj-badge-teal'
                              : 'mj-badge-neutral'
                          }`}
                        >
                          {inspectedSession.closed_at === null
                            ? '● Sesión abierta'
                            : '○ Sesión cerrada'}
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: 13,
                          color: 'var(--mj-ink-secondary)',
                          marginTop: 6,
                        }}
                      >
                        Responsable: <strong>{resolveUserLabel(inspectedSession.user_id)}</strong> ·
                        Apertura: {formatDateTime(inspectedSession.opened_at)}
                        {inspectedSession.closed_at &&
                          ` · Cierre: ${formatDateTime(inspectedSession.closed_at)}`}
                      </div>
                    </div>
                  </div>

                  {isAdmin &&
                    inspectedSession.closed_at === null &&
                    inspectedSession.user_id !== user.id && (
                      <FeedbackBanner
                        kind="info"
                        message="Modo supervisión: como administrador asignado puedes consultar en tiempo real esta sesión, pero solo su responsable puede registrar ventas, movimientos o cerrarla."
                      />
                    )}

                  {/* RESUMEN FINANCIERO Y CIERRE (mostrando null histórico como "No disponible") */}
                  <div className="mj-detail-grid">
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
                      <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)' }}>
                        QR: Bs. 0.00 (no habilitado)
                      </div>
                    </div>

                    <div className="mj-detail-box">
                      <div className="mj-detail-box-label">Ingresos / Egresos</div>
                      <div className="mj-detail-box-value" style={{ fontSize: 13.5 }}>
                        <span style={{ color: 'var(--mj-teal-ink)' }}>
                          +{formatCentsToBolivianos(inspectedSession.cash_in_cents)}
                        </span>{' '}
                        /{' '}
                        <span style={{ color: 'var(--mj-red-ink)' }}>
                          −{formatCentsToBolivianos(inspectedSession.cash_out_cents)}
                        </span>
                      </div>
                    </div>

                    <div className="mj-detail-box">
                      <div className="mj-detail-box-label">Efectivo esperado</div>
                      <div className="mj-detail-box-value">
                        {formatNullableCents(inspectedSession.expected_cash_cents, 'No disponible')}
                      </div>
                    </div>

                    <div className="mj-detail-box">
                      <div className="mj-detail-box-label">Efectivo contado</div>
                      <div className="mj-detail-box-value">
                        {inspectedSession.closed_at === null
                          ? 'Pendiente de cierre'
                          : formatNullableCents(inspectedSession.counted_cents, 'No disponible')}
                      </div>
                    </div>

                    <div className="mj-detail-box">
                      <div className="mj-detail-box-label">Diferencia de cierre</div>
                      <div
                        className="mj-detail-box-value"
                        style={{
                          color:
                            inspectedSession.difference_cents === null
                              ? 'var(--mj-ink-muted)'
                              : inspectedSession.difference_cents === 0
                                ? 'var(--mj-teal-ink)'
                                : inspectedSession.difference_cents < 0
                                  ? 'var(--mj-red)'
                                  : 'var(--mj-purple)',
                        }}
                      >
                        {inspectedSession.closed_at === null
                          ? 'Pendiente de cierre'
                          : inspectedSession.difference_cents === null
                            ? 'No disponible'
                            : `${inspectedSession.difference_cents > 0 ? '+' : ''}${formatCentsToBolivianos(inspectedSession.difference_cents)}`}
                      </div>
                    </div>
                  </div>

                  {/* SUBPESTAÑAS: VENTAS Y MOVIMIENTOS DE EFECTIVO */}
                  <div className="mj-subtabs" style={{ marginTop: 18 }}>
                    <button
                      type="button"
                      className={`mj-subtab-btn ${detailTab === 'sales' ? 'is-active' : ''}`}
                      onClick={() => setDetailTab('sales')}
                    >
                      <span>Ventas de la sesión</span>
                      <span className="mj-badge mj-badge-purple">{salesTotal}</span>
                    </button>
                    <button
                      type="button"
                      className={`mj-subtab-btn ${detailTab === 'movements' ? 'is-active' : ''}`}
                      onClick={() => setDetailTab('movements')}
                    >
                      <span>Ingresos y egresos</span>
                      <span className="mj-badge mj-badge-neutral">{movementsTotal}</span>
                    </button>
                  </div>

                  {detailTab === 'sales' ? (
                    sessionSales.length === 0 ? (
                      <div className="mj-empty-state" style={{ padding: '22px 12px' }}>
                        <p style={{ marginBottom: 0 }}>
                          No hay ventas registradas en esta sesión de caja.
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="mj-table-wrap">
                          <table className="mj-table">
                            <thead>
                              <tr>
                                <th>Venta / Fecha</th>
                                <th>Total</th>
                                <th>Recibido</th>
                                <th>Cambio</th>
                                <th style={{ textAlign: 'right' }}>Detalle</th>
                              </tr>
                            </thead>
                            <tbody>
                              {sessionSales.map((sale) => (
                                <tr key={sale.id}>
                                  <td>
                                    <span className="mj-badge mj-badge-purple">
                                      Venta #{sale.id}
                                    </span>
                                    <div
                                      style={{
                                        fontSize: 12,
                                        color: 'var(--mj-ink-muted)',
                                        marginTop: 3,
                                      }}
                                    >
                                      {formatDateTime(sale.created_at)}
                                    </div>
                                  </td>
                                  <td style={{ fontWeight: 800 }}>
                                    {formatCentsToBolivianos(sale.total_cents)}
                                  </td>
                                  <td>
                                    {formatNullableCents(sale.received_cents, 'No disponible')}
                                  </td>
                                  <td>
                                    {formatNullableCents(sale.change_cents, 'No disponible')}
                                  </td>
                                  <td style={{ textAlign: 'right' }}>
                                    <button
                                      type="button"
                                      className="mj-btn mj-btn-ghost mj-btn-sm"
                                      onClick={() => void handleOpenSaleDetail(sale.id)}
                                    >
                                      Ver líneas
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
                                onClick={() =>
                                  void inspectSessionById(
                                    inspectedSession.id,
                                    salesPage - 1,
                                    movementsPage,
                                  )
                                }
                              >
                                Anterior
                              </button>
                              <button
                                type="button"
                                className="mj-btn mj-btn-ghost mj-btn-sm"
                                disabled={salesPage >= salesLastPage}
                                onClick={() =>
                                  void inspectSessionById(
                                    inspectedSession.id,
                                    salesPage + 1,
                                    movementsPage,
                                  )
                                }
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
                      <p style={{ marginBottom: 0 }}>
                        No se han registrado ingresos ni egresos manuales en esta sesión.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="mj-table-wrap">
                        <table className="mj-table">
                          <thead>
                            <tr>
                              <th>Fecha</th>
                              <th>Tipo</th>
                              <th>Monto</th>
                              <th>Motivo</th>
                              <th>Responsable</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sessionMovements.map((mv) => (
                              <tr key={mv.id}>
                                <td style={{ fontSize: 13 }}>{formatDateTime(mv.created_at)}</td>
                                <td>
                                  <span
                                    className={`mj-badge ${
                                      mv.type === 'in' ? 'mj-badge-teal' : 'mj-badge-red'
                                    }`}
                                  >
                                    {mv.type === 'in' ? '+ Ingreso' : '− Egreso'}
                                  </span>
                                </td>
                                <td
                                  className={
                                    mv.type === 'in' ? 'mj-delta-pos' : 'mj-delta-neg'
                                  }
                                >
                                  {mv.type === 'in' ? '+' : '−'}
                                  {formatCentsToBolivianos(mv.amount_cents)}
                                </td>
                                <td>{mv.reason}</td>
                                <td style={{ fontSize: 13 }}>{resolveUserLabel(mv.user_id)}</td>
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
                              onClick={() =>
                                void inspectSessionById(
                                  inspectedSession.id,
                                  salesPage,
                                  movementsPage - 1,
                                )
                              }
                            >
                              Anterior
                            </button>
                            <button
                              type="button"
                              className="mj-btn mj-btn-ghost mj-btn-sm"
                              disabled={movementsPage >= movementsLastPage}
                              onClick={() =>
                                void inspectSessionById(
                                  inspectedSession.id,
                                  salesPage,
                                  movementsPage + 1,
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
                </>
              )}
            </div>
          </div>
        </>
      )}

      {/* MODAL CIERRE DE SESIÓN ACTIVA */}
      {closeModalOpen && myCurrentSession && (
        <div
          className="mj-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-cash-close-title"
        >
          <div className="mj-modal">
            <div className="mj-modal-header">
              <h2 id="modal-cash-close-title" className="mj-modal-title">
                Cerrar {myCurrentSession.register_name} (Sesión #{myCurrentSession.id})
              </h2>
              <button
                type="button"
                className="mj-banner-close"
                onClick={() => !closeSaving && setCloseModalOpen(false)}
                aria-label="Cerrar ventana"
              >
                ✕
              </button>
            </div>

            <FeedbackBanner
              kind="warning"
              message="El arqueo cerrará definitivamente tu sesión actual. En entorno de desarrollo local evita cerrar sesiones demo reservadas si no estás ejecutando una prueba de cierre."
            />

            <div className="mj-detail-grid" style={{ marginTop: 0 }}>
              <div className="mj-detail-box">
                <div className="mj-detail-box-label">Efectivo esperado en caja</div>
                <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
                  {formatNullableCents(myCurrentSession.expected_cash_cents)}
                </div>
              </div>
              {previewDifferenceCents !== null && (
                <div className="mj-detail-box">
                  <div className="mj-detail-box-label">Diferencia estimada</div>
                  <div
                    className="mj-detail-box-value"
                    style={{
                      fontSize: 19,
                      color:
                        previewDifferenceCents === 0
                          ? 'var(--mj-teal-ink)'
                          : previewDifferenceCents < 0
                            ? 'var(--mj-red)'
                            : 'var(--mj-purple)',
                    }}
                  >
                    {previewDifferenceCents > 0 ? '+' : ''}
                    {formatCentsToBolivianos(previewDifferenceCents)}
                  </div>
                </div>
              )}
            </div>

            {closeUncertain ? (
              <div className="mj-uncertain-box" role="alert">
                <h3>Respuesta incierta al cerrar sesión</h3>
                <p>
                  {closeError ??
                    'Se interrumpió la conexión durante el cierre. Reintenta con la misma clave para obtener el resultado sin duplicar.'}
                </p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="mj-btn mj-btn-primary mj-btn-sm"
                    onClick={() => void submitCloseCurrentSession(true)}
                    disabled={closeSaving}
                  >
                    {closeSaving ? 'Reintentando...' : 'Reintentar cierre seguro (misma clave)'}
                  </button>
                </div>
              </div>
            ) : (
              <FeedbackBanner
                kind="error"
                message={closeError}
                onDismiss={() => setCloseError(null)}
              />
            )}

            <form
              className="mj-form-grid"
              onSubmit={(e) => {
                e.preventDefault();
                void submitCloseCurrentSession(closeUncertain);
              }}
              noValidate
            >
              <div className="mj-field">
                <label className="mj-label" htmlFor="close-session-counted-bs">
                  Efectivo físico contado (Bs.) *
                </label>
                <input
                  id="close-session-counted-bs"
                  type="text"
                  inputMode="decimal"
                  className="mj-input"
                  placeholder="0.00"
                  value={countedBs}
                  onChange={(e) => setCountedBs(e.target.value)}
                  disabled={closeSaving || closeUncertain}
                  required
                />
              </div>

              <div className="mj-modal-footer">
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost"
                  onClick={() => setCloseModalOpen(false)}
                  disabled={closeSaving}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="mj-btn mj-btn-accent"
                  disabled={closeSaving || closeUncertain}
                >
                  {closeSaving ? 'Cerrando caja...' : 'Confirmar cierre'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <SaleDetailModal sale={selectedSaleDetail} onClose={() => setSelectedSaleDetail(null)} />
    </div>
  );
}
