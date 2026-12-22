import { rememberView } from '../utils/viewMemory';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  createAdminRegister,
  forceCloseRegisterSession,
  listAdminBranches,
  listAssignedBranches,
  listAdminRegisters,
  updateAdminRegister,
} from '../api/client';
import { ApiError } from '../api/errors';
import { AdminDialog, ClockIcon, PencilIcon, PowerIcon } from '../components/AdminDialog';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { BranchIcon, ChevronLeftIcon, PlusIcon, RefreshIcon } from '../components/Icons';
import { confirmDiscard } from '../hooks/useDialog';
import type { AdminRegister, Branch, CloseRegisterSessionResponse } from '../types/api';
import { formatServerDateTime } from '../utils/datetime';
import { resolveIdempotentSlot, type PendingIdempotentSlot } from '../utils/idempotency';
import { MAX_POS_MONEY_CENTS, formatCentsToBolivianos, parseMoneyInput } from '../utils/money';
import { validateUniqueName } from './AdminBranchesScreen';

interface AdminRegistersScreenProps {
  initialBranchId: number | null;
  /** Vuelve a la lista de sucursales, desde donde se abre esta pantalla. */
  onBack?: () => void;
}

const NAME_MAX = 255;
/** Tope del contado al cerrar (contrato §7): Bs 1,000,000. */
const MAX_COUNTED_CENTS = Math.min(100_000_000, MAX_POS_MONEY_CENTS);
const REASON_MIN = 5;
const REASON_MAX = 255;

function sortByName<T extends { id: number; name: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id - b.id);
}

export function AdminRegistersScreen({ initialBranchId, onBack }: AdminRegistersScreenProps) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(initialBranchId);
  const [registers, setRegisters] = useState<AdminRegister[]>([]);

  const [loadingBranches, setLoadingBranches] = useState(true);
  const [loadingRegisters, setLoadingRegisters] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [newRegisterName, setNewRegisterName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createFieldErrors, setCreateFieldErrors] = useState<Record<string, string[]>>({});

  const [editingRegister, setEditingRegister] = useState<AdminRegister | null>(null);
  const [forceClosing, setForceClosing] = useState<AdminRegister | null>(null);

  const loadRegistersForBranch = useCallback(async (branchId: number) => {
    setLoadingRegisters(true);
    setErrorMsg(null);
    try {
      setRegisters(await listAdminRegisters(branchId));
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'No se pudieron consultar las cajas de la sucursal.');
    } finally {
      setLoadingRegisters(false);
    }
  }, []);

  const loadBranches = useCallback(async () => {
    setLoadingBranches(true);
    setErrorMsg(null);
    try {
      const [list, assigned] = await Promise.all([listAdminBranches(), listAssignedBranches()]);
      setBranches(list);
      let targetId: number | null = null;
      if (initialBranchId && list.some((b) => b.id === initialBranchId)) targetId = initialBranchId;
      else if (assigned.length === 1 && list.some((b) => b.id === assigned[0].id)) targetId = assigned[0].id;
      else if (list.length === 1) targetId = list[0].id;
      setSelectedBranchId(targetId);
      if (targetId !== null) {
        await loadRegistersForBranch(targetId);
      } else {
        setRegisters([]);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'No se pudieron cargar las sucursales.');
    } finally {
      setLoadingBranches(false);
    }
  }, [initialBranchId, loadRegistersForBranch]);

  useEffect(() => {
    void loadBranches();
  }, [loadBranches]);

  function handleSelectBranch(branchId: number) {
    rememberView('registers.branch', branchId);
    setSelectedBranchId(branchId);
    setSuccessMsg(null);
    setCreateFieldErrors({});
    void loadRegistersForBranch(branchId);
  }

  async function handleCreateRegister(event: React.FormEvent) {
    event.preventDefault();
    if (selectedBranchId === null) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    const { name, error } = validateUniqueName(newRegisterName, registers, {
      emptyMessage: 'Escribe el nombre de la caja, por ejemplo Caja 1.',
      duplicateMessage: (existing) => `Esta sucursal ya tiene «${existing}». Usa otro nombre.`,
    });
    if (error) {
      setCreateFieldErrors({ name: [error] });
      return;
    }
    setCreateFieldErrors({});

    setCreating(true);
    try {
      const created = await createAdminRegister(selectedBranchId, name);
      setRegisters((prev) => sortByName([...prev, created]));
      setNewRegisterName('');
      setSuccessMsg(`«${created.name}» agregada a la sucursal.`);
    } catch (err) {
      if (err instanceof ApiError) {
        setCreateFieldErrors(err.fieldErrors);
        if (Object.keys(err.fieldErrors).length === 0) setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudo crear la caja. Intenta de nuevo.');
      }
    } finally {
      setCreating(false);
    }
  }

  const activeBranch = branches.find((b) => b.id === selectedBranchId) ?? null;
  const openCount = registers.filter((r) => r.is_open).length;
  const registerWord = registers.length === 1 ? 'caja' : 'cajas';
  const openWord = openCount === 1 ? 'abierta' : 'abiertas';

  return (
    <div>
      <div className="mj-page-header">
        <div>
          {onBack && (
            <button type="button" className="mj-back-link" onClick={onBack}>
              <ChevronLeftIcon size={16} />
              <span>Sucursales y cajas</span>
            </button>
          )}
          <h1 className="mj-page-title">{activeBranch ? `Cajas de ${activeBranch.name}` : 'Cajas'}</h1>
          <p className="mj-page-subtitle">
            Mira qué cajas están abiertas y quién las usa, crea cajas nuevas o cámbiales el nombre.
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
            onClick={() =>
              selectedBranchId !== null ? void loadRegistersForBranch(selectedBranchId) : void loadBranches()
            }
            disabled={loadingBranches || loadingRegisters}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />

      {loadingBranches ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
          <p>Cargando sucursales…</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <BranchIcon size={28} />
          <h3>Todavía no hay sucursales</h3>
          <p>Crea una sucursal para poder agregarle cajas.</p>
        </div>
      ) : (
        <>
          {/* Se llega desde la lista de sucursales: para ver otra se vuelve a ella. */}
          {!activeBranch && (
            <div className="mj-branch-tabs" role="tablist" aria-label="Sucursales">
              {branches.map((b) => {
                const isSelected = b.id === selectedBranchId;
                return (
                  <button
                    key={b.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`mj-branch-tab ${isSelected ? 'is-active' : ''}`}
                    onClick={() => handleSelectBranch(b.id)}
                  >
                    <BranchIcon size={17} />
                    <span>{b.name}</span>
                  </button>
                );
              })}
            </div>
          )}

          {!activeBranch && (
            <div className="mj-card mj-empty-state">
              <h3>Elige una sucursal</h3>
              <p>Selecciona una sucursal arriba para ver sus cajas.</p>
            </div>
          )}

          {activeBranch && (
            <>
              <div className="mj-card">
                <h2 className="mj-card-title" style={{ marginBottom: 12 }}>
                  Agregar caja en {activeBranch.name}
                </h2>
                <form onSubmit={handleCreateRegister} className="mj-people-inline-form" noValidate>
                  <div className="mj-people-inline-field">
                    <input
                      type="text"
                      className={`mj-input ${createFieldErrors.name ? 'has-error' : ''}`}
                      placeholder="Caja 4"
                      aria-label="Nombre de la nueva caja"
                      value={newRegisterName}
                      maxLength={NAME_MAX}
                      onChange={(e) => {
                        setNewRegisterName(e.target.value);
                        if (createFieldErrors.name) setCreateFieldErrors({});
                      }}
                      disabled={creating}
                      aria-invalid={Boolean(createFieldErrors.name)}
                    />
                    {createFieldErrors.name?.map((m, i) => (
                      <span key={i} className="mj-field-error" role="alert">
                        {m}
                      </span>
                    ))}
                  </div>
                  <button type="submit" className="mj-btn mj-btn-primary" disabled={creating}>
                    <PlusIcon />
                    <span>{creating ? 'Creando…' : 'Crear caja'}</span>
                  </button>
                </form>
              </div>

              <div className="mj-card">
                <div className="mj-card-header">
                  <h2 className="mj-card-title">
                    {registers.length} {registerWord} en {activeBranch.name}
                    {openCount > 0 && (
                      <span className="mj-people-subcount">
                        {' '}
                        · {openCount} {openWord}
                      </span>
                    )}
                  </h2>
                </div>

                {loadingRegisters ? (
                  <div className="mj-empty-state">
                    <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
                    <p>Consultando cajas…</p>
                  </div>
                ) : registers.length === 0 ? (
                  <div className="mj-empty-state">
                    <h3>Esta sucursal todavía no tiene cajas</h3>
                    <p>Agrega la primera con el formulario de arriba.</p>
                  </div>
                ) : (
                  <div className="mj-table-wrap">
                    <table className="mj-table mj-stack-table mj-people-table">
                      <thead>
                        <tr>
                          <th>Caja</th>
                          <th>Estado</th>
                          <th>En uso por</th>
                          <th style={{ textAlign: 'right' }}>Acciones</th>
                        </tr>
                      </thead>
                      <tbody>
                        {registers.map((reg) => (
                          <tr key={reg.id}>
                            <td className="is-stack-title mj-people-strong">{reg.name}</td>
                            <td data-label="Estado">
                              {reg.is_open ? (
                                <span className="mj-badge mj-badge-success">
                                  <span className="mj-dot" aria-hidden="true" />
                                  Abierta
                                </span>
                              ) : (
                                <span className="mj-badge mj-badge-neutral">
                                  <span className="mj-dot is-hollow" aria-hidden="true" />
                                  Cerrada
                                </span>
                              )}
                            </td>
                            <td data-label="En uso por">
                              {reg.is_open ? (
                                <div className="mj-people-session">
                                  <span className="mj-people-strong">
                                    {reg.open_session_user_name ?? 'Otra persona'}
                                  </span>
                                  {reg.open_session_opened_at && (
                                    <span className="mj-people-muted mj-people-since">
                                      <ClockIcon />
                                      Desde {formatServerDateTime(reg.open_session_opened_at)}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="mj-people-muted">Libre</span>
                              )}
                            </td>
                            <td className="is-stack-actions">
                              <div className="mj-row-actions">
                                <button
                                  type="button"
                                  className="mj-btn mj-btn-ghost mj-btn-sm"
                                  onClick={() => {
                                    setSuccessMsg(null);
                                    setEditingRegister(reg);
                                  }}
                                >
                                  <PencilIcon />
                                  <span>Renombrar</span>
                                </button>
                                {reg.is_open && reg.open_session_id && (
                                  <button
                                    type="button"
                                    className="mj-btn mj-btn-ghost mj-btn-sm mj-people-danger-btn"
                                    onClick={() => {
                                      setSuccessMsg(null);
                                      setForceClosing(reg);
                                    }}
                                  >
                                    <PowerIcon />
                                    <span>Forzar cierre</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}

      {editingRegister && activeBranch && (
        <RenameRegisterDialog
          register={editingRegister}
          registers={registers}
          branchId={activeBranch.id}
          branchName={activeBranch.name}
          onClose={() => setEditingRegister(null)}
          onSaved={(updated) => {
            setRegisters((prev) => sortByName(prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r))));
            setEditingRegister(null);
            setSuccessMsg(`Caja renombrada a «${updated.name}».`);
          }}
        />
      )}

      {forceClosing && activeBranch && (
        <ForceCloseDialog
          register={forceClosing}
          onClose={() => setForceClosing(null)}
          onClosed={(result) => {
            setForceClosing(null);
            const diff = result.difference_cents;
            const diffText =
              diff === 0
                ? 'sin diferencia'
                : `diferencia de ${formatCentsToBolivianos(diff)}`;
            setSuccessMsg(
              `${forceClosing.name} cerrada. Contado ${formatCentsToBolivianos(result.counted_cents)}, esperado ${formatCentsToBolivianos(result.expected_cash_cents)}, ${diffText}.`,
            );
            void loadRegistersForBranch(activeBranch.id);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Renombrar caja
// ---------------------------------------------------------------------------

interface RenameRegisterDialogProps {
  register: AdminRegister;
  registers: AdminRegister[];
  branchId: number;
  branchName: string;
  onClose: () => void;
  onSaved: (register: AdminRegister) => void;
}

function RenameRegisterDialog({
  register,
  registers,
  branchId,
  branchName,
  onClose,
  onSaved,
}: RenameRegisterDialogProps) {
  const [name, setName] = useState(register.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const dirty = name.trim() !== register.name;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const result = validateUniqueName(name, registers, {
      exceptId: register.id,
      emptyMessage: 'Escribe el nombre de la caja.',
      duplicateMessage: (existing) => `Esta sucursal ya tiene «${existing}». Usa otro nombre.`,
    });
    if (result.error) {
      setFieldErrors({ name: [result.error] });
      return;
    }
    if (result.name === register.name) {
      onClose();
      return;
    }
    setFieldErrors({});
    setSaving(true);
    try {
      onSaved(await updateAdminRegister(branchId, register.id, result.name));
    } catch (err) {
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        if (Object.keys(err.fieldErrors).length === 0) setError(err.message);
      } else {
        setError('No se pudo renombrar la caja. Intenta de nuevo.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminDialog
      titleId="modal-rename-register-title"
      title={`Renombrar caja en ${branchName}`}
      onClose={onClose}
      busy={saving}
      dirty={dirty}
    >
      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      <form className="mj-form-grid" onSubmit={handleSubmit} noValidate>
        <div className="mj-field">
          <label className="mj-label" htmlFor="edit-register-name">
            Nombre de la caja
          </label>
          <input
            id="edit-register-name"
            type="text"
            className={`mj-input ${fieldErrors.name ? 'has-error' : ''}`}
            value={name}
            maxLength={NAME_MAX}
            onChange={(e) => setName(e.target.value)}
            disabled={saving}
            aria-invalid={Boolean(fieldErrors.name)}
          />
          {fieldErrors.name?.map((m, i) => (
            <span key={i} className="mj-field-error" role="alert">
              {m}
            </span>
          ))}
        </div>

        <div className="mj-modal-footer is-sticky">
          <button
            type="button"
            className="mj-btn mj-btn-ghost"
            onClick={() => {
              if (!confirmDiscard(dirty)) return;
              onClose();
            }}
            disabled={saving}
          >
            Cancelar
          </button>
          <button type="submit" className="mj-btn mj-btn-primary" disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar nombre'}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}

// ---------------------------------------------------------------------------
// Forzar cierre de caja abandonada
// ---------------------------------------------------------------------------

interface ForceCloseDialogProps {
  register: AdminRegister;
  onClose: () => void;
  onClosed: (result: CloseRegisterSessionResponse) => void;
}

interface ForceClosePayload {
  counted_cents: number;
  reason: string;
}

function ForceCloseDialog({ register, onClose, onClosed }: ForceCloseDialogProps) {
  const [counted, setCounted] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const slotRef = useRef<PendingIdempotentSlot<ForceClosePayload> | null>(null);
  const countedRef = useRef<HTMLInputElement | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);

  const dirty = Boolean(counted.trim() || reason.trim());
  const sessionId = register.open_session_id ?? null;
  const whoName = register.open_session_user_name ?? null;
  const who = whoName ?? 'otra persona';

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (sessionId === null) return;
    setError(null);

    const errors: Record<string, string[]> = {};
    const money = parseMoneyInput(counted, MAX_COUNTED_CENTS);
    if (money.error) errors.counted_cents = [money.error];
    else if (money.cents === null) errors.counted_cents = ['Escribe el efectivo que hay en la caja. Si no hay nada, escribe 0.'];
    const cleanReason = reason.trim().replace(/\s+/g, ' ');
    if (cleanReason.length < REASON_MIN) errors.reason = ['Explica en pocas palabras por qué cierras esta caja.'];
    setFieldErrors(errors);
    if (errors.counted_cents) {
      countedRef.current?.focus();
      return;
    }
    if (errors.reason) {
      reasonRef.current?.focus();
      return;
    }

    const payload: ForceClosePayload = { counted_cents: money.cents as number, reason: cleanReason };
    const ok = window.confirm(
      `¿Cerrar ${register.name} con ${formatCentsToBolivianos(payload.counted_cents)} contados? ${
        whoName ? `${whoName} ya no podrá vender en esta caja.` : 'La persona que la abrió ya no podrá vender en ella.'
      }`,
    );
    if (!ok) return;

    // Misma clave si se reintenta exactamente el mismo cierre; nueva si cambió el contenido.
    const slot = resolveIdempotentSlot(slotRef.current, `force-close:${sessionId}`, payload, 'adm');
    slotRef.current = slot;

    setSaving(true);
    try {
      const { data } = await forceCloseRegisterSession(sessionId, payload.counted_cents, payload.reason, slot.key);
      slotRef.current = null;
      onClosed(data);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.isUncertainNetwork) {
          setError('Se cortó la conexión y no sabemos si la caja se cerró. Vuelve a presionar Cerrar caja: no se cerrará dos veces.');
        } else {
          slotRef.current = err.status === 409 ? null : slotRef.current;
          setFieldErrors(err.fieldErrors);
          if (Object.keys(err.fieldErrors).length === 0) setError(err.message);
        }
      } else {
        setError('No se pudo cerrar la caja. Intenta de nuevo.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminDialog
      titleId="modal-force-close-title"
      title={`Forzar cierre de ${register.name}`}
      onClose={onClose}
      busy={saving}
      dirty={dirty}
    >
      <p className="mj-people-dialog-lead">
        Abierta por <strong>{who}</strong>
        {register.open_session_opened_at && <> desde {formatServerDateTime(register.open_session_opened_at)}</>}.
        Cuenta el efectivo de la caja y anota el motivo; el cierre queda registrado a tu nombre.
      </p>

      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />

      <form className="mj-form-grid" onSubmit={handleSubmit} noValidate>
        <div className="mj-field">
          <label className="mj-label" htmlFor="force-close-counted">
            Efectivo contado
          </label>
          <input
            id="force-close-counted"
            ref={countedRef}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            className={`mj-input ${fieldErrors.counted_cents ? 'has-error' : ''}`}
            placeholder="Bs. 0,00"
            value={counted}
            maxLength={20}
            onChange={(e) => setCounted(e.target.value)}
            disabled={saving}
            aria-invalid={Boolean(fieldErrors.counted_cents)}
          />
          {fieldErrors.counted_cents?.map((m, i) => (
            <span key={i} className="mj-field-error" role="alert">
              {m}
            </span>
          ))}
        </div>

        <div className="mj-field">
          <label className="mj-label" htmlFor="force-close-reason">
            Motivo
          </label>
          <textarea
            id="force-close-reason"
            ref={reasonRef}
            className={`mj-textarea ${fieldErrors.reason ? 'has-error' : ''}`}
            placeholder="La cajera se fue sin cerrar la caja."
            value={reason}
            maxLength={REASON_MAX}
            rows={3}
            onChange={(e) => setReason(e.target.value)}
            disabled={saving}
            aria-invalid={Boolean(fieldErrors.reason)}
          />
          <span className="mj-field-hint">
            {reason.length}/{REASON_MAX}
          </span>
          {fieldErrors.reason?.map((m, i) => (
            <span key={i} className="mj-field-error" role="alert">
              {m}
            </span>
          ))}
        </div>

        <div className="mj-modal-footer is-sticky">
          <button
            type="button"
            className="mj-btn mj-btn-ghost"
            onClick={() => {
              if (!confirmDiscard(dirty)) return;
              onClose();
            }}
            disabled={saving}
          >
            Cancelar
          </button>
          <button type="submit" className="mj-btn mj-btn-primary mj-people-danger-solid" disabled={saving || sessionId === null}>
            <PowerIcon />
            <span>{saving ? 'Cerrando…' : 'Cerrar caja'}</span>
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}
