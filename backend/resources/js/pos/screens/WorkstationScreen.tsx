import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  closeRegisterSession,
  getCurrentRegisterSession,
  getRegisterSessionDetail,
  listAssignedBranches,
  listBranchRegisters,
  openRegisterSession,
} from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BranchIcon,
  CartIcon,
  CashIcon,
  CheckCircleIcon,
  LinkBranchIcon,
  RefreshIcon,
  RegisterIcon,
} from '../components/Icons';
import type {
  AppScreen,
  Branch,
  CloseRegisterSessionResponse,
  MeResponse,
  PosRegister,
  SelectedWorkstation,
} from '../types/api';
import {
  resolveIdempotentSlot,
  type PendingIdempotentSlot,
} from '../utils/idempotency';
import {
  formatCentsToBolivianos,
  MAX_POS_MONEY_CENTS,
  parseBolivianosToCents,
} from '../utils/money';

interface WorkstationScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  onSelectWorkstation: (ws: SelectedWorkstation | null) => void;
  onNavigate: (screen: AppScreen) => void;
}

export function WorkstationScreen({
  user,
  workstation,
  onSelectWorkstation,
  onNavigate,
}: WorkstationScreenProps) {
  const isAdmin = user.role === 'admin';

  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(
    workstation?.branchId ?? null,
  );
  const [registers, setRegisters] = useState<PosRegister[]>([]);
  const [myActiveAnywhere, setMyActiveAnywhere] = useState<SelectedWorkstation | null>(null);
  const workstationRef = useRef(workstation);
  workstationRef.current = workstation;

  const [loadingBranches, setLoadingBranches] = useState(true);
  const [loadingRegisters, setLoadingRegisters] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Modal abrir sesión de caja (con Idempotency-Key estable por operación)
  const [openingTarget, setOpeningTarget] = useState<PosRegister | null>(null);
  const [openingAmountBs, setOpeningAmountBs] = useState('0.00');
  const [openSaving, setOpenSaving] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [openUncertain, setOpenUncertain] = useState(false);
  const openSlotRef = useRef<
    PendingIdempotentSlot<{ register_id: number; opening_cents: number }> | null
  >(null);

  // Modal cerrar sesión de caja (con Idempotency-Key estable por operación)
  const [closingTarget, setClosingTarget] = useState<{
    register: PosRegister;
    sessionId: number;
  } | null>(null);
  const [countedAmountBs, setCountedAmountBs] = useState('0.00');
  const [closeSaving, setCloseSaving] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closeUncertain, setCloseUncertain] = useState(false);
  const closeSlotRef = useRef<
    PendingIdempotentSlot<{ session_id: number; counted_cents: number }> | null
  >(null);
  const [lastCloseSummary, setLastCloseSummary] = useState<CloseRegisterSessionResponse | null>(
    null,
  );

  const loadRegisters = useCallback(async (branchId: number) => {
    setLoadingRegisters(true);
    setErrorMsg(null);
    try {
      const list = await listBranchRegisters(branchId);
      setRegisters(list);
      return list;
    } catch (err) {
      setRegisters([]);
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No fue posible consultar las cajas de la sucursal.');
      }
      return [];
    } finally {
      setLoadingRegisters(false);
    }
  }, []);

  const loadAssignedData = useCallback(async () => {
    setLoadingBranches(true);
    setErrorMsg(null);
    try {
      const assigned = await listAssignedBranches();
      setBranches(assigned);

      if (assigned.length === 0) {
        setSelectedBranchId(null);
        setRegisters([]);
        setMyActiveAnywhere(null);
        return;
      }

      let detectedSession: SelectedWorkstation | null = null;
      const registersByBranch = new Map<number, PosRegister[]>();

      for (const b of assigned) {
        const list = await listBranchRegisters(b.id);
        registersByBranch.set(b.id, list);
        const mine = list.find((r) => r.my_session_id !== null);
        if (mine && !detectedSession) {
          detectedSession = {
            branchId: b.id,
            branchName: b.name,
            registerId: mine.id,
            registerName: mine.name,
            sessionId: mine.my_session_id,
            isOpen: mine.is_open,
          };
        }
      }

      setMyActiveAnywhere(detectedSession);

      if (assigned.length > 1) {
        setSelectedBranchId(null);
        setRegisters([]);
        setErrorMsg('Hay varias sucursales asignadas; selecciona una y solicita su revisión al administrador.');
        return;
      }

      const currentWs = workstationRef.current;
      const preferredBranchId =
        (currentWs && assigned.some((b) => b.id === currentWs.branchId)
          ? currentWs.branchId
          : null) ??
        detectedSession?.branchId ??
        assigned[0].id;

      setSelectedBranchId(preferredBranchId);
      setRegisters(registersByBranch.get(preferredBranchId) ?? []);

      if (detectedSession && !currentWs) {
        onSelectWorkstation(detectedSession);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudieron consultar tus sucursales asignadas.');
      }
    } finally {
      setLoadingBranches(false);
    }
  }, [onSelectWorkstation]);

  useEffect(() => {
    void loadAssignedData();
  }, [loadAssignedData]);

  const activeBranch = branches.find((b) => b.id === selectedBranchId) ?? null;

  function handleBranchChange(branch: Branch) {
    setSelectedBranchId(branch.id);
    setSuccessMsg(null);
    setLastCloseSummary(null);
    void loadRegisters(branch.id);
  }

  function handleSelectRegisterOnly(reg: PosRegister) {
    if (!activeBranch) return;
    const nextWs: SelectedWorkstation = {
      branchId: activeBranch.id,
      branchName: activeBranch.name,
      registerId: reg.id,
      registerName: reg.name,
      sessionId: reg.my_session_id,
      isOpen: reg.is_open,
    };
    onSelectWorkstation(nextWs);
    setSuccessMsg(
      reg.my_session_id
        ? `Puesto activo confirmado: ${activeBranch.name} · ${reg.name} (Sesión #${reg.my_session_id}).`
        : `Seleccionaste ${activeBranch.name} · ${reg.name}. Abre el turno cuando estés lista para cobrar.`,
    );
  }

  function openStartModal(reg: PosRegister) {
    openSlotRef.current = null;
    setOpenUncertain(false);
    setOpeningTarget(reg);
    setOpeningAmountBs('0.00');
    setOpenError(null);
  }

  async function submitOpenSession(useLockedSlot = false) {
    if (!openingTarget || !activeBranch || openSaving) return;

    setOpenError(null);

    let slot = openSlotRef.current;
    if (!useLockedSlot || !slot) {
      const cents = parseBolivianosToCents(openingAmountBs, MAX_POS_MONEY_CENTS);
      if (cents === null) {
        setOpenError('Ingresa un monto inicial válido en bolivianos (ejemplo: 0 o 150.50).');
        return;
      }
      slot = resolveIdempotentSlot(
        openSlotRef.current,
        'open-session',
        { register_id: openingTarget.id, opening_cents: cents },
        'open',
      );
      openSlotRef.current = slot;
    }

    setOpenSaving(true);
    try {
      const { data: res, replayed } = await openRegisterSession(
        slot.payload.register_id,
        slot.payload.opening_cents,
        slot.key,
      );
      openSlotRef.current = null;
      setOpenUncertain(false);

      const updatedWs: SelectedWorkstation = {
        branchId: activeBranch.id,
        branchName: activeBranch.name,
        registerId: openingTarget.id,
        registerName: openingTarget.name,
        sessionId: res.session_id,
        isOpen: true,
      };
      onSelectWorkstation(updatedWs);
      setMyActiveAnywhere(updatedWs);
      setOpeningTarget(null);
      setLastCloseSummary(null);
      setSuccessMsg(
        `¡Turno abierto en ${activeBranch.name} · ${openingTarget.name}! Sesión #${res.session_id} con apertura de ${formatCentsToBolivianos(slot.payload.opening_cents)}${
          replayed ? ' (reintento seguro confirmado sin duplicar apertura)' : ''
        }.`,
      );
      await loadRegisters(activeBranch.id);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.isUncertainNetwork) {
          setOpenUncertain(true);
          setOpenError(err.message);
        } else {
          if (err.status === 409) {
            openSlotRef.current = null;
          }
          setOpenUncertain(false);
          setOpenError(err.message);
        }
      } else {
        setOpenError('No fue posible abrir la sesión de caja.');
      }
    } finally {
      setOpenSaving(false);
    }
  }

  function handleConfirmOpenSession(event: React.FormEvent) {
    event.preventDefault();
    void submitOpenSession(openUncertain);
  }

  async function handleVerifyOpenAfterUncertain() {
    if (!activeBranch || !openingTarget) return;
    setOpenSaving(true);
    setOpenError(null);
    try {
      const current = await getCurrentRegisterSession(activeBranch.id);
      if (current && current.register_id === openingTarget.id) {
        openSlotRef.current = null;
        setOpenUncertain(false);
        const updatedWs: SelectedWorkstation = {
          branchId: activeBranch.id,
          branchName: activeBranch.name,
          registerId: current.register_id,
          registerName: current.register_name,
          sessionId: current.id,
          isOpen: true,
        };
        onSelectWorkstation(updatedWs);
        setMyActiveAnywhere(updatedWs);
        setOpeningTarget(null);
        setSuccessMsg(
          `Se verificó en el servidor que tu sesión #${current.id} en ${current.register_name} ya estaba abierta.`,
        );
        await loadRegisters(activeBranch.id);
      } else {
        setOpenError(
          'El servidor aún no registra una sesión abierta en esta caja. Puedes pulsar «Reintentar apertura segura» usando la misma clave.',
        );
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setOpenError(err.message);
      }
    } finally {
      setOpenSaving(false);
    }
  }

  function openCloseModal(reg: PosRegister) {
    if (reg.my_session_id === null) return;
    closeSlotRef.current = null;
    setCloseUncertain(false);
    setClosingTarget({ register: reg, sessionId: reg.my_session_id });
    setCountedAmountBs('0.00');
    setCloseError(null);
  }

  async function submitCloseSession(useLockedSlot = false) {
    if (!closingTarget || !activeBranch || closeSaving) return;

    setCloseError(null);

    let slot = closeSlotRef.current;
    if (!useLockedSlot || !slot) {
      const cents = parseBolivianosToCents(countedAmountBs, MAX_POS_MONEY_CENTS);
      if (cents === null) {
        setCloseError('Ingresa el efectivo físico contado en bolivianos (ejemplo: 0 o 250.00).');
        return;
      }
      slot = resolveIdempotentSlot(
        closeSlotRef.current,
        `close-session:${closingTarget.sessionId}`,
        { session_id: closingTarget.sessionId, counted_cents: cents },
        'close',
      );
      closeSlotRef.current = slot;
    }

    setCloseSaving(true);
    try {
      const { data: summary, replayed } = await closeRegisterSession(
        slot.payload.session_id,
        slot.payload.counted_cents,
        slot.key,
      );
      closeSlotRef.current = null;
      setCloseUncertain(false);
      setLastCloseSummary(summary);
      setClosingTarget(null);
      setMyActiveAnywhere(null);
      onSelectWorkstation(null);
      setSuccessMsg(
        `Sesión #${closingTarget.sessionId} de ${closingTarget.register.name} cerrada correctamente${
          replayed ? ' (reintento seguro confirmado)' : ''
        }.`,
      );
      await loadRegisters(activeBranch.id);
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

  function handleConfirmCloseSession(event: React.FormEvent) {
    event.preventDefault();
    void submitCloseSession(closeUncertain);
  }

  async function handleVerifyCloseAfterUncertain() {
    if (!closingTarget || !activeBranch) return;
    setCloseSaving(true);
    setCloseError(null);
    try {
      const detail = await getRegisterSessionDetail(closingTarget.sessionId);
      if (detail.closed_at !== null) {
        closeSlotRef.current = null;
        setCloseUncertain(false);
        setLastCloseSummary({
          cash_sales_cents: detail.cash_sales_cents,
          qr_sales_cents: detail.qr_sales_cents,
          cash_in_cents: detail.cash_in_cents,
          cash_out_cents: detail.cash_out_cents,
          expected_cash_cents: detail.expected_cash_cents ?? 0,
          counted_cents: detail.counted_cents ?? 0,
          difference_cents: detail.difference_cents ?? 0,
        });
        setClosingTarget(null);
        setMyActiveAnywhere(null);
        onSelectWorkstation(null);
        setSuccessMsg(
          `Se verificó en el servidor que la sesión #${detail.id} ya había quedado cerrada.`,
        );
        await loadRegisters(activeBranch.id);
      } else {
        setCloseError(
          'La sesión sigue abierta en el servidor. Puedes pulsar «Reintentar cierre seguro» con la misma clave.',
        );
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setCloseError(err.message);
      }
    } finally {
      setCloseSaving(false);
    }
  }

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">Operación de Tienda</div>
          <h1 className="mj-page-title">Selección de sucursal y caja</h1>
          <p className="mj-page-subtitle">
            Elige una de tus sucursales autorizadas y abre turno en una caja disponible, o retoma tu
            sesión de caja activa para ir al Punto de Venta.
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-secondary mj-btn-sm"
            onClick={() => onNavigate('cash-sessions')}
          >
            <CashIcon size={16} />
            <span>Movimientos y cierres</span>
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            onClick={() => void loadAssignedData()}
            disabled={loadingBranches || loadingRegisters}
          >
            <RefreshIcon />
            <span>Actualizar estado</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />

      {lastCloseSummary && (
        <div className="mj-card" style={{ marginBottom: 18, borderColor: '#a7f3d0' }}>
          <h2 className="mj-card-title" style={{ marginBottom: 10 }}>
            Resumen de cierre individual de caja
          </h2>
          <div className="mj-stats-grid" style={{ marginBottom: 0 }}>
            <div className="mj-stat-card">
              <div>
                <div className="mj-stat-label">Ventas en efectivo</div>
                <div className="mj-stat-value" style={{ fontSize: 20 }}>
                  {formatCentsToBolivianos(lastCloseSummary.cash_sales_cents)}
                </div>
                <div className="mj-stat-note">
                  Ingresos: {formatCentsToBolivianos(lastCloseSummary.cash_in_cents)} · Egresos:{' '}
                  {formatCentsToBolivianos(lastCloseSummary.cash_out_cents)}
                </div>
              </div>
            </div>
            <div className="mj-stat-card">
              <div>
                <div className="mj-stat-label">Efectivo esperado</div>
                <div className="mj-stat-value" style={{ fontSize: 20 }}>
                  {formatCentsToBolivianos(lastCloseSummary.expected_cash_cents)}
                </div>
              </div>
            </div>
            <div className="mj-stat-card">
              <div>
                <div className="mj-stat-label">Efectivo contado</div>
                <div className="mj-stat-value" style={{ fontSize: 20 }}>
                  {formatCentsToBolivianos(lastCloseSummary.counted_cents)}
                </div>
              </div>
            </div>
            <div className="mj-stat-card">
              <div>
                <div className="mj-stat-label">Diferencia (Contado − Esperado)</div>
                <div
                  className="mj-stat-value"
                  style={{
                    fontSize: 20,
                    color:
                      lastCloseSummary.difference_cents === 0
                        ? 'var(--mj-teal-ink)'
                        : lastCloseSummary.difference_cents < 0
                          ? 'var(--mj-red)'
                          : 'var(--mj-purple)',
                  }}
                >
                  {lastCloseSummary.difference_cents > 0 ? '+' : ''}
                  {formatCentsToBolivianos(lastCloseSummary.difference_cents)}
                </div>
                <div className="mj-stat-note">
                  {lastCloseSummary.difference_cents === 0
                    ? 'Cuadre exacto'
                    : lastCloseSummary.difference_cents > 0
                      ? 'Sobrante en caja'
                      : 'Faltante en caja'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {workstation && (
        <div
          className="mj-card"
          style={{
            marginBottom: 20,
            background: 'linear-gradient(135deg, #f5edfc 0%, #fdf2f8 100%)',
            borderColor: 'var(--mj-purple-border)',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div className="mj-stat-icon is-teal">
                <CheckCircleIcon size={22} />
              </div>
              <div>
                <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--mj-purple)' }}>
                  PUESTO DE ATENCIÓN SELECCIONADO
                </div>
                <div style={{ fontSize: 17, fontWeight: 900, color: 'var(--mj-ink)' }}>
                  {workstation.branchName} · {workstation.registerName}
                </div>
                <div style={{ fontSize: 13, color: 'var(--mj-ink-secondary)' }}>
                  {workstation.sessionId
                    ? `Sesión activa #${workstation.sessionId} lista para vender`
                    : 'Caja seleccionada en estado cerrado (abre turno para registrar ventas)'}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {workstation.sessionId ? (
                <>
                  <button
                    type="button"
                    className="mj-btn mj-btn-primary mj-btn-sm"
                    onClick={() => onNavigate('pos')}
                  >
                    <CartIcon size={16} />
                    <span>Ir al Punto de Venta</span>
                  </button>
                  <button
                    type="button"
                    className="mj-btn mj-btn-secondary mj-btn-sm"
                    onClick={() => onNavigate('cash-sessions')}
                  >
                    <CashIcon size={16} />
                    <span>Movimientos y cierre</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost mj-btn-sm"
                  onClick={() => onSelectWorkstation(null)}
                >
                  Cambiar selección
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {myActiveAnywhere &&
        selectedBranchId !== null &&
        myActiveAnywhere.branchId !== selectedBranchId && (
          <div className="mj-banner mj-banner-info">
            <div className="mj-banner-body" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
              <span>
                Ya tienes una sesión abierta en{' '}
                <strong>
                  {myActiveAnywhere.branchName} · {myActiveAnywhere.registerName}
                </strong>{' '}
                (Sesión #{myActiveAnywhere.sessionId}). Solo puedes mantener una caja abierta a la
                vez.
              </span>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => {
                  const b = branches.find((item) => item.id === myActiveAnywhere.branchId);
                  if (b) handleBranchChange(b);
                }}
              >
                Ir a mi caja abierta
              </button>
            </div>
          </div>
        )}

      {loadingBranches ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
          <p>Consultando tus sucursales asignadas...</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <BranchIcon size={30} />
          <h3>Sin sucursales asignadas para operar caja</h3>
          {isAdmin ? (
            <>
              <p>
                Tu cuenta tiene rol Administrador, pero también necesitas asignarte explícitamente
                una sucursal para abrir o usar una caja.
              </p>
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                onClick={() => onNavigate('admin-assignments')}
              >
                <LinkBranchIcon size={18} />
                <span>Asignarme una sucursal</span>
              </button>
            </>
          ) : (
            <p>
              Solicita al administrador de Importadora Cabana que asigne tu cuenta a la sucursal donde
              trabajarás hoy.
            </p>
          )}
        </div>
      ) : (
        <>
          <div style={{ display: branches.length === 1 ? 'none' : undefined, marginBottom: 8, fontSize: 13, fontWeight: 800, color: 'var(--mj-ink)' }}>
            1. Elige tu sucursal ({branches.length}{' '}
            {branches.length === 1 ? 'disponible' : 'disponibles'})
          </div>
          <div className="mj-branch-tabs" role="tablist" aria-label="Sucursales asignadas" style={{ display: branches.length === 1 ? 'none' : undefined }}>
            {branches.map((b) => {
              const isSelected = b.id === selectedBranchId;
              const hasMySession = myActiveAnywhere?.branchId === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`mj-branch-tab ${isSelected ? 'is-active' : ''}`}
                  onClick={() => handleBranchChange(b)}
                >
                  <BranchIcon size={17} />
                  <span>{b.name}</span>
                  {hasMySession && (
                    <span
                      className="mj-badge mj-badge-teal"
                      style={{ marginLeft: 4, padding: '1px 7px', fontSize: 11 }}
                    >
                      Tu caja activa
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {activeBranch && (
            <div>
              <div
                style={{
                  marginBottom: 12,
                  fontSize: 13,
                  fontWeight: 800,
                  color: 'var(--mj-ink)',
                }}
              >
                2. Elige una caja en {activeBranch.name}
              </div>

              {loadingRegisters ? (
                <div className="mj-card mj-empty-state">
                  <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
                  <p>Cargando cajas de {activeBranch.name}...</p>
                </div>
              ) : registers.length === 0 ? (
                <div className="mj-card mj-empty-state">
                  <RegisterIcon size={28} />
                  <h3>No hay cajas configuradas en {activeBranch.name}</h3>
                  <p>
                    {isAdmin
                      ? 'Ve a «Cajas por sucursal» para registrar las cajas de esta tienda.'
                      : 'Solicita al administrador que habilite al menos una caja en esta sucursal.'}
                  </p>
                </div>
              ) : (
                <div className="mj-registers-grid">
                  {registers.map((reg) => {
                    const isMine = reg.is_open && reg.my_session_id !== null;
                    const isOccupiedByOther = reg.is_open && reg.my_session_id === null;
                    const isSelected =
                      workstation?.branchId === activeBranch.id &&
                      workstation?.registerId === reg.id;
                    const blockedByOtherOwnSession = !isMine && myActiveAnywhere !== null;

                    return (
                      <div
                        key={reg.id}
                        className={`mj-register-card ${isMine ? 'is-mine' : ''} ${
                          isSelected ? 'is-selected' : ''
                        } ${isOccupiedByOther ? 'is-occupied' : ''}`}
                      >
                        <div>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              marginBottom: 10,
                            }}
                          >
                            <span className="mj-badge mj-badge-neutral">Caja #{reg.id}</span>
                            {isMine ? (
                              <span className="mj-badge mj-badge-teal">
                                ● Tu sesión #{reg.my_session_id}
                              </span>
                            ) : isOccupiedByOther ? (
                              <span className="mj-badge mj-badge-gold">● Ocupada</span>
                            ) : (
                              <span className="mj-badge mj-badge-purple">○ Disponible</span>
                            )}
                          </div>

                          <h3 className="mj-register-title">{reg.name}</h3>
                          <p
                            style={{
                              margin: '6px 0 0',
                              fontSize: 13,
                              color: 'var(--mj-ink-secondary)',
                            }}
                          >
                            {isMine
                              ? 'Esta caja está abierta a tu nombre y lista para trabajar.'
                              : isOccupiedByOther
                                ? 'Actualmente abierta por otra persona. No se puede seleccionar.'
                                : 'Caja cerrada y libre para iniciar tu turno.'}
                          </p>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {isMine && (
                            <>
                              <button
                                type="button"
                                className="mj-btn mj-btn-primary mj-btn-sm mj-btn-block"
                                onClick={() => {
                                  handleSelectRegisterOnly(reg);
                                  onNavigate('pos');
                                }}
                              >
                                <CartIcon size={15} />
                                <span>Operar en Punto de Venta</span>
                              </button>
                              <button
                                type="button"
                                className="mj-btn mj-btn-secondary mj-btn-sm mj-btn-block"
                                onClick={() => handleSelectRegisterOnly(reg)}
                              >
                                {isSelected
                                  ? '✓ Caja activa seleccionada'
                                  : 'Continuar en mi caja abierta'}
                              </button>
                              <button
                                type="button"
                                className="mj-btn mj-btn-ghost mj-btn-sm mj-btn-block"
                                onClick={() => openCloseModal(reg)}
                              >
                                Cerrar turno (arqueo)
                              </button>
                            </>
                          )}

                          {!reg.is_open && (
                            <>
                              <button
                                type="button"
                                className="mj-btn mj-btn-primary mj-btn-sm mj-btn-block"
                                onClick={() => openStartModal(reg)}
                                disabled={blockedByOtherOwnSession}
                                title={
                                  blockedByOtherOwnSession
                                    ? 'Ya tienes otra sesión de caja abierta'
                                    : undefined
                                }
                              >
                                Abrir turno en esta caja
                              </button>
                              <button
                                type="button"
                                className="mj-btn mj-btn-secondary mj-btn-sm mj-btn-block"
                                onClick={() => handleSelectRegisterOnly(reg)}
                                disabled={blockedByOtherOwnSession}
                              >
                                {isSelected ? '✓ Seleccionada' : 'Seleccionar sin abrir'}
                              </button>
                            </>
                          )}

                          {isOccupiedByOther && (
                            <button
                              type="button"
                              className="mj-btn mj-btn-ghost mj-btn-sm mj-btn-block"
                              disabled
                            >
                              No disponible
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* MODAL ABRIR CAJA CON IDEMPOTENCY-KEY */}
      {openingTarget && activeBranch && (
        <div
          className="mj-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-open-register-title"
        >
          <div className="mj-modal">
            <div className="mj-modal-header">
              <h2 id="modal-open-register-title" className="mj-modal-title">
                Abrir {openingTarget.name} · {activeBranch.name}
              </h2>
              <button
                type="button"
                className="mj-banner-close"
                onClick={() => !openSaving && setOpeningTarget(null)}
                aria-label="Cerrar ventana"
              >
                ✕
              </button>
            </div>

            {openUncertain ? (
              <div className="mj-uncertain-box" role="alert">
                <h3>Respuesta incierta por conexión</h3>
                <p>
                  {openError ??
                    'No se recibió confirmación del servidor. Conservamos la misma clave de seguridad para evitar aperturas duplicadas.'}
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="mj-btn mj-btn-primary mj-btn-sm"
                    onClick={() => void submitOpenSession(true)}
                    disabled={openSaving}
                  >
                    {openSaving ? 'Reintentando...' : 'Reintentar apertura segura (misma clave)'}
                  </button>
                  <button
                    type="button"
                    className="mj-btn mj-btn-secondary mj-btn-sm"
                    onClick={() => void handleVerifyOpenAfterUncertain()}
                    disabled={openSaving}
                  >
                    Verificar sesión en servidor
                  </button>
                </div>
              </div>
            ) : (
              <FeedbackBanner
                kind="error"
                message={openError}
                onDismiss={() => setOpenError(null)}
              />
            )}

            <form className="mj-form-grid" onSubmit={handleConfirmOpenSession} noValidate>
              <div className="mj-field">
                <label className="mj-label" htmlFor="opening-amount-bs">
                  Monto inicial en efectivo (Bs.)
                </label>
                <input
                  id="opening-amount-bs"
                  type="text"
                  inputMode="decimal"
                  className="mj-input"
                  placeholder="0.00"
                  value={openingAmountBs}
                  onChange={(e) => setOpeningAmountBs(e.target.value)}
                  disabled={openSaving || openUncertain}
                  required
                />
                <span className="mj-field-hint">
                  Protegido con Idempotency-Key en centavos enteros exactos.
                </span>
              </div>

              <div className="mj-modal-footer">
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost"
                  onClick={() => setOpeningTarget(null)}
                  disabled={openSaving}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="mj-btn mj-btn-primary"
                  disabled={openSaving || openUncertain}
                >
                  {openSaving ? 'Abriendo caja...' : 'Confirmar apertura'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CERRAR CAJA CON IDEMPOTENCY-KEY */}
      {closingTarget && activeBranch && (
        <div
          className="mj-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-close-register-title"
        >
          <div className="mj-modal">
            <div className="mj-modal-header">
              <h2 id="modal-close-register-title" className="mj-modal-title">
                Cerrar {closingTarget.register.name} (Sesión #{closingTarget.sessionId})
              </h2>
              <button
                type="button"
                className="mj-banner-close"
                onClick={() => !closeSaving && setClosingTarget(null)}
                aria-label="Cerrar ventana"
              >
                ✕
              </button>
            </div>

            <FeedbackBanner
              kind="warning"
              message="Atención: Esta acción registrará el arqueo y cerrará tu sesión actual en la base de datos. Si estás revisando la sesión demo previamente abierta en entorno local, cancela para conservarla abierta."
            />

            {closeUncertain ? (
              <div className="mj-uncertain-box" role="alert">
                <h3>Respuesta incierta al cerrar caja</h3>
                <p>
                  {closeError ??
                    'Se perdió la conexión al enviar el cierre. Reintenta con la misma clave o consulta el estado de la sesión.'}
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="mj-btn mj-btn-primary mj-btn-sm"
                    onClick={() => void submitCloseSession(true)}
                    disabled={closeSaving}
                  >
                    {closeSaving ? 'Reintentando...' : 'Reintentar cierre seguro (misma clave)'}
                  </button>
                  <button
                    type="button"
                    className="mj-btn mj-btn-secondary mj-btn-sm"
                    onClick={() => void handleVerifyCloseAfterUncertain()}
                    disabled={closeSaving}
                  >
                    Consultar estado en servidor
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

            <form className="mj-form-grid" onSubmit={handleConfirmCloseSession} noValidate>
              <div className="mj-field">
                <label className="mj-label" htmlFor="counted-amount-bs">
                  Efectivo físico contado en caja (Bs.)
                </label>
                <input
                  id="counted-amount-bs"
                  type="text"
                  inputMode="decimal"
                  className="mj-input"
                  placeholder="0.00"
                  value={countedAmountBs}
                  onChange={(e) => setCountedAmountBs(e.target.value)}
                  disabled={closeSaving || closeUncertain}
                  required
                />
                <span className="mj-field-hint">
                  El servidor calculará el efectivo esperado y registrará la diferencia exacta.
                </span>
              </div>

              <div className="mj-modal-footer">
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost"
                  onClick={() => setClosingTarget(null)}
                  disabled={closeSaving}
                >
                  Conservar abierta
                </button>
                <button
                  type="submit"
                  className="mj-btn mj-btn-accent"
                  disabled={closeSaving || closeUncertain}
                >
                  {closeSaving ? 'Cerrando sesión...' : 'Confirmar cierre de caja'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
