import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  getCurrentRegisterSession,
  listAssignedBranches,
  listBranchRegisters,
  openRegisterSession,
} from '../api/client';
import { ApiError } from '../api/errors';
import { CashierModal } from '../components/CashierModal';
import { XIcon } from '../components/CashierIcons';
import { useAdminBranch } from '../hooks/adminBranch';
import { CloseRegisterModal } from '../components/CloseRegisterModal';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BranchIcon,
  CartIcon,
  ClipboardCheckIcon,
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
import { formatCentsToBolivianos, parseMoneyInput } from '../utils/money';
import { useHasSection } from '../utils/roleSections';

/** Tope razonable para el monto inicial de una caja. */
const MAX_OPENING_CENTS = 10_000_000;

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
  // Administración parte de la sucursal del menú. Las cajeras no tienen ese menú: la eligen aquí.
  const branchScope = useAdminBranch();
  const menuBranchId = branchScope?.branchId ?? null;
  const menuLoading = branchScope?.loading ?? false;
  // Con sucursal en el menú no se repite el selector aquí.
  const picksBranchHere = menuBranchId === null && branches.length > 1;
  const menuBranchRef = useRef(menuBranchId);
  menuBranchRef.current = menuBranchId;
  const appliedMenuBranchRef = useRef<number | null>(null);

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
  // Administración sin punto de venta: llega aquí solo a cerrar su caja, no a abrir otra.
  const canOpenRegister = useHasSection()('pos');
  const [openingTarget, setOpeningTarget] = useState<PosRegister | null>(null);
  const [openingAmountBs, setOpeningAmountBs] = useState('');
  const [openTouched, setOpenTouched] = useState(false);
  const [openSaving, setOpenSaving] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [openUncertain, setOpenUncertain] = useState(false);
  const openSlotRef = useRef<
    PendingIdempotentSlot<{ register_id: number; opening_cents: number }> | null
  >(null);

  // Ventana de cierre de caja (la lógica vive en CloseRegisterModal)
  const [closingTarget, setClosingTarget] = useState<{
    register: PosRegister;
    sessionId: number;
  } | null>(null);
  const [lastCloseSummary, setLastCloseSummary] = useState<CloseRegisterSessionResponse | null>(
    null,
  );

  // Si se cambia rápido de sucursal, una respuesta atrasada no pisa las cajas de la actual.
  const registersRequestRef = useRef(0);
  const loadRegisters = useCallback(async (branchId: number) => {
    const request = ++registersRequestRef.current;
    const isCurrent = () => request === registersRequestRef.current;
    setLoadingRegisters(true);
    setErrorMsg(null);
    try {
      const list = await listBranchRegisters(branchId);
      if (isCurrent()) setRegisters(list);
      return list;
    } catch (err) {
      if (!isCurrent()) return [];
      setRegisters([]);
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No fue posible consultar las cajas de la sucursal.');
      }
      return [];
    } finally {
      if (isCurrent()) setLoadingRegisters(false);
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

      const currentWs = workstationRef.current;
      const menuBranch = menuBranchRef.current;
      appliedMenuBranchRef.current = menuBranch;
      const isAssigned = (id: number | null | undefined) => assigned.some((b) => b.id === id);
      // Su caja abierta manda (solo puede tener una); después, la sucursal que ya eligió.
      const preferredBranchId =
        detectedSession?.branchId ??
        (isAssigned(menuBranch) ? menuBranch : null) ??
        (isAssigned(currentWs?.branchId) ? currentWs!.branchId : null) ??
        (assigned.length === 1 ? assigned[0].id : null);

      if (preferredBranchId === null) {
        // Varias sucursales y ninguna elegida: la persona elige.
        setSelectedBranchId(null);
        setRegisters([]);
        return;
      }

      setSelectedBranchId(preferredBranchId);
      setRegisters(registersByBranch.get(preferredBranchId) ?? []);

      if (detectedSession && (!currentWs || !currentWs.sessionId)) {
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
    if (menuLoading) return;
    void loadAssignedData();
  }, [loadAssignedData, menuLoading]);

  const activeBranch = branches.find((b) => b.id === selectedBranchId) ?? null;

  function handleBranchChange(branch: Branch) {
    setSelectedBranchId(branch.id);
    setSuccessMsg(null);
    setLastCloseSummary(null);
    // El menú y esta pantalla muestran siempre la misma sucursal.
    appliedMenuBranchRef.current = branch.id;
    branchScope?.setBranchId(branch.id);
    void loadRegisters(branch.id);
  }

  // Cambiar la sucursal en el menú cambia las cajas que se ven aquí.
  useEffect(() => {
    if (loadingBranches || menuBranchId === null || menuBranchId === appliedMenuBranchRef.current) return;
    const branch = branches.find((b) => b.id === menuBranchId);
    if (branch) handleBranchChange(branch);
  });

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
        ? `Trabajas en ${reg.name}. Sesión #${reg.my_session_id}.`
        : `Seleccionaste ${reg.name}. Ábrela cuando vayas a cobrar.`,
    );
  }

  function openStartModal(reg: PosRegister) {
    openSlotRef.current = null;
    setOpenUncertain(false);
    setOpeningTarget(reg);
    setOpeningAmountBs('');
    setOpenTouched(false);
    setOpenError(null);
  }

  async function submitOpenSession(useLockedSlot = false) {
    if (!openingTarget || !activeBranch || openSaving) return;

    setOpenError(null);

    let slot = openSlotRef.current;
    if (!useLockedSlot || !slot) {
      const { cents } = parseMoneyInput(openingAmountBs, MAX_OPENING_CENTS);
      if (cents === null) {
        setOpenTouched(true);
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
        `${openingTarget.name} abierta con ${formatCentsToBolivianos(slot.payload.opening_cents)}. Sesión #${res.session_id}${
          replayed ? ', sin duplicar la apertura' : ''
        }. Ya puedes vender.`,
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
        setOpenError('No se pudo abrir la caja. Intenta de nuevo.');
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
        setSuccessMsg(`${current.register_name} ya estaba abierta a tu nombre. Sesión #${current.id}.`);
        await loadRegisters(activeBranch.id);
      } else {
        setOpenError('La caja todavía no figura abierta. Pulsa «Reintentar apertura»: no se abrirá dos veces.');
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
    setClosingTarget({ register: reg, sessionId: reg.my_session_id });
  }

  async function handleRegisterClosed(
    summary: CloseRegisterSessionResponse,
    replayed: boolean,
    sessionId: number,
  ) {
    const target = closingTarget;
    setLastCloseSummary(summary);
    setClosingTarget(null);
    setMyActiveAnywhere(null);
    onSelectWorkstation(null);
    setSuccessMsg(
      `${target?.register.name ?? 'Caja'} cerrada. Sesión #${sessionId} terminada${
        replayed ? ' sin duplicar el cierre' : ''
      }.`,
    );
    if (activeBranch) await loadRegisters(activeBranch.id);
  }

  const hasOpenSession = Boolean(myActiveAnywhere?.sessionId ?? workstation?.sessionId);
  const openParsed = parseMoneyInput(openingAmountBs, MAX_OPENING_CENTS);
  const openFieldError =
    openParsed.error ??
    (openTouched && openingAmountBs.trim() === ''
      ? 'Escribe con cuánto efectivo empiezas. Si no hay, escribe 0.'
      : null);

  let closeTone = 'is-ok';
  let closeLabel = 'Cuadró exacto';
  if (lastCloseSummary && lastCloseSummary.difference_cents < 0) {
    closeTone = 'is-short';
    closeLabel = 'Faltó efectivo';
  } else if (lastCloseSummary && lastCloseSummary.difference_cents > 0) {
    closeTone = 'is-over';
    closeLabel = 'Sobró efectivo';
  }

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Elige tu caja</h1>
          <p className="mj-page-subtitle">
            {hasOpenSession
              ? 'Tu caja está abierta. Entra para seguir cobrando.'
              : 'Ábrela con el efectivo inicial para empezar a cobrar.'}
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
            onClick={() => void loadAssignedData()}
            disabled={loadingBranches || loadingRegisters}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />

      {lastCloseSummary && (
        <div className="mj-card cb-close-result" aria-label="Resumen del cierre">
          <div className="cb-close-result-head">
            <ClipboardCheckIcon size={20} />
            <h2 className="mj-card-title">Caja cerrada</h2>
            <span className={`cb-diff-pill ${closeTone}`}>{closeLabel}</span>
          </div>
          <dl className="cb-close-summary is-inline">
            <div>
              <dt>Ventas en efectivo</dt>
              <dd>{formatCentsToBolivianos(lastCloseSummary.cash_sales_cents)}</dd>
            </div>
            <div>
              <dt>Ventas con tarjeta</dt>
              <dd>{formatCentsToBolivianos(lastCloseSummary.card_sales_cents ?? 0)}</dd>
            </div>
            <div>
              <dt>Ventas por QR</dt>
              <dd>{formatCentsToBolivianos(lastCloseSummary.qr_sales_cents)}</dd>
            </div>
            <div>
              <dt>Ingresos</dt>
              <dd>{formatCentsToBolivianos(lastCloseSummary.cash_in_cents)}</dd>
            </div>
            <div>
              <dt>Retiros</dt>
              <dd>{formatCentsToBolivianos(lastCloseSummary.cash_out_cents)}</dd>
            </div>
            <div>
              <dt>Esperado</dt>
              <dd>{formatCentsToBolivianos(lastCloseSummary.expected_cash_cents)}</dd>
            </div>
            <div>
              <dt>Contado</dt>
              <dd>{formatCentsToBolivianos(lastCloseSummary.counted_cents)}</dd>
            </div>
            <div className={`is-total ${closeTone}`}>
              <dt>Diferencia</dt>
              <dd>
                {lastCloseSummary.difference_cents > 0 ? '+' : ''}
                {formatCentsToBolivianos(lastCloseSummary.difference_cents)}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {myActiveAnywhere &&
        selectedBranchId !== null &&
        myActiveAnywhere.branchId !== selectedBranchId && (
          <div className="mj-banner mj-banner-info">
            <div className="mj-banner-body" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="mj-banner-text">
                Ya tienes abierta{' '}
                <strong>
                  {myActiveAnywhere.branchName} · {myActiveAnywhere.registerName}
                </strong>
                . Solo puedes tener una caja abierta a la vez.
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
          <p>Buscando tus cajas…</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <BranchIcon size={30} />
          <h3>No tienes una sucursal asignada</h3>
          {isAdmin ? (
            <>
              <p>Asígnate una sucursal para poder abrir una caja.</p>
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
            <p>Pide a administración que te asigne la sucursal donde trabajas hoy.</p>
          )}
        </div>
      ) : (
        <>
          <h2 className="mj-section-title mj-ws-step" style={{ display: picksBranchHere ? undefined : 'none' }}>
            Elige tu sucursal
          </h2>
          <div className="mj-branch-tabs" role="tablist" aria-label="Sucursales asignadas" style={{ display: picksBranchHere ? undefined : 'none' }}>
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
                    <span className="mj-badge mj-badge-success" style={{ marginLeft: 4 }}>
                      <span className="mj-dot" aria-hidden="true" />
                      Tu caja
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {activeBranch && (
            <div>
              <h2 className="mj-section-title mj-ws-step">
                {branches.length > 1 ? `Cajas de ${activeBranch.name}` : activeBranch.name}
              </h2>

              {loadingRegisters ? (
                <div className="mj-card mj-empty-state">
                  <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
                  <p>Cargando cajas…</p>
                </div>
              ) : registers.length === 0 ? (
                <div className="mj-card mj-empty-state">
                  <RegisterIcon size={28} />
                  <h3>No hay cajas en {activeBranch.name}</h3>
                  <p>
                    {isAdmin
                      ? 'Crea las cajas de esta tienda en «Sucursales y cajas».'
                      : 'Pide a administración que habilite una caja en esta sucursal.'}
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

                    let stateText = '';
                    if (isMine) stateText = 'Abierta a tu nombre.';
                    else if (isOccupiedByOther) stateText = 'La está usando otra persona.';
                    else if (blockedByOtherOwnSession) stateText = 'Libre. Cierra tu caja actual para usar esta.';

                    return (
                      <div
                        key={reg.id}
                        className={`mj-register-card ${isMine ? 'is-mine' : ''} ${
                          isSelected ? 'is-selected' : ''
                        } ${isOccupiedByOther ? 'is-occupied' : ''}`}
                      >
                        <div>
                          <div className="mj-register-head">
                            <h3 className="mj-register-title">{reg.name}</h3>
                            {isMine ? (
                              <span className="mj-reg-state is-mine">
                                <span className="mj-dot" aria-hidden="true" />
                                Tu sesión #{reg.my_session_id}
                              </span>
                            ) : isOccupiedByOther ? (
                              <span className="mj-reg-state is-busy">
                                <span className="mj-dot" aria-hidden="true" />
                                Ocupada
                              </span>
                            ) : (
                              <span className="mj-reg-state is-free">
                                <span className="mj-dot is-hollow" aria-hidden="true" />
                                Libre
                              </span>
                            )}
                          </div>
                          {stateText && <p className="cb-register-text">{stateText}</p>}
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {isMine && (
                            <>
                              <button
                                type="button"
                                className="mj-btn mj-btn-primary mj-btn-block"
                                onClick={() => {
                                  handleSelectRegisterOnly(reg);
                                  onNavigate('pos');
                                }}
                              >
                                <CartIcon size={16} />
                                <span>Ir a vender</span>
                              </button>
                              <button
                                type="button"
                                className="mj-btn mj-btn-secondary mj-btn-block"
                                onClick={() => openCloseModal(reg)}
                              >
                                <ClipboardCheckIcon size={16} />
                                <span>Cerrar caja</span>
                              </button>
                            </>
                          )}

                          {!reg.is_open && !blockedByOtherOwnSession && canOpenRegister && (
                            <>
                              <button
                                type="button"
                                className="mj-btn mj-btn-primary mj-btn-block"
                                onClick={() => openStartModal(reg)}
                              >
                                <RegisterIcon size={16} />
                                <span>Abrir caja</span>
                              </button>
                            </>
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

      {/* VENTANA ABRIR CAJA */}
      {openingTarget && activeBranch && (
        <CashierModal
          labelledBy="modal-open-register-title"
          onClose={() => setOpeningTarget(null)}
          busy={openSaving || openUncertain}
        >
          <div className="mj-modal-header">
            <div>
              <h2 id="modal-open-register-title" className="mj-modal-title">
                Abrir {openingTarget.name}
              </h2>
              <div className="cb-muted-sm">{activeBranch.name}</div>
            </div>
            <button
              type="button"
              className="mj-banner-close cb-modal-close"
              onClick={() => !openSaving && !openUncertain && setOpeningTarget(null)}
              disabled={openSaving || openUncertain}
              aria-label="Cerrar ventana"
            >
              <XIcon size={18} />
            </button>
          </div>

          {openUncertain ? (
            <div className="mj-uncertain-box" role="alert">
              <h3>No sabemos si la caja se abrió</h3>
              <p>
                {openError ??
                  'Se cortó la conexión. Reintenta o consulta el estado: no se abrirá dos veces.'}
              </p>
              <div className="cb-actions-row">
                <button
                  type="button"
                  className="mj-btn mj-btn-primary mj-btn-sm"
                  onClick={() => void submitOpenSession(true)}
                  disabled={openSaving}
                >
                  {openSaving ? 'Reintentando…' : 'Reintentar apertura'}
                </button>
                <button
                  type="button"
                  className="mj-btn mj-btn-secondary mj-btn-sm"
                  onClick={() => void handleVerifyOpenAfterUncertain()}
                  disabled={openSaving}
                >
                  Consultar estado de la caja
                </button>
              </div>
            </div>
          ) : (
            <FeedbackBanner kind="error" message={openError} onDismiss={() => setOpenError(null)} />
          )}

          <form className="mj-form-grid" onSubmit={handleConfirmOpenSession} noValidate>
            <div className="mj-field">
              <label className="mj-label" htmlFor="opening-amount-bs">
                Monto inicial en efectivo
              </label>
              <input
                id="opening-amount-bs"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                maxLength={20}
                className={`mj-input cb-money-input ${openFieldError ? 'has-error' : ''}`}
                placeholder="Ej. 100"
                value={openingAmountBs}
                onChange={(e) => setOpeningAmountBs(e.target.value)}
                onBlur={() => setOpenTouched(true)}
                disabled={openSaving || openUncertain}
                required
                aria-invalid={openFieldError ? true : undefined}
                aria-describedby={openFieldError ? 'opening-amount-error' : 'opening-amount-hint'}
              />
              {openFieldError ? (
                <span id="opening-amount-error" className="mj-field-error">
                  {openFieldError}
                </span>
              ) : (
                <span id="opening-amount-hint" className="mj-field-hint">
                  El efectivo que dejas en la caja para dar cambio.
                </span>
              )}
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
                disabled={openSaving || openUncertain || openParsed.cents === null}
              >
                <RegisterIcon size={16} />
                <span>{openSaving ? 'Abriendo caja…' : 'Abrir caja'}</span>
              </button>
            </div>
          </form>
        </CashierModal>
      )}

      {/* VENTANA CERRAR CAJA */}
      {closingTarget && (
        <CloseRegisterModal
          sessionId={closingTarget.sessionId}
          registerName={closingTarget.register.name}
          onCancel={() => setClosingTarget(null)}
          onClosed={(summary, replayed, sessionId) => void handleRegisterClosed(summary, replayed, sessionId)}
        />
      )}
    </div>
  );
}
