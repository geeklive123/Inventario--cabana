import React, { useCallback, useEffect, useState } from 'react';
import {
  createAdminRegister,
  listAdminBranches,
  listAssignedBranches,
  listAdminRegisters,
  updateAdminRegister,
} from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { BranchIcon, PlusIcon, RefreshIcon } from '../components/Icons';
import type { AdminRegister, Branch } from '../types/api';

interface AdminRegistersScreenProps {
  initialBranchId: number | null;
}

export function AdminRegistersScreen({ initialBranchId }: AdminRegistersScreenProps) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(initialBranchId);
  const [registers, setRegisters] = useState<AdminRegister[]>([]);

  const [loadingBranches, setLoadingBranches] = useState(true);
  const [loadingRegisters, setLoadingRegisters] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Crear caja
  const [newRegisterName, setNewRegisterName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createFieldErrors, setCreateFieldErrors] = useState<Record<string, string[]>>({});

  // Renombrar caja
  const [editingRegister, setEditingRegister] = useState<AdminRegister | null>(null);
  const [editRegisterName, setEditRegisterName] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editFieldErrors, setEditFieldErrors] = useState<Record<string, string[]>>({});

  const loadRegistersForBranch = useCallback(async (branchId: number) => {
    setLoadingRegisters(true);
    setErrorMsg(null);
    try {
      const list = await listAdminRegisters(branchId);
      setRegisters(list);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudieron consultar las cajas de la sucursal.');
      }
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
      const targetId =
        initialBranchId && list.some((b) => b.id === initialBranchId)
          ? initialBranchId
          : assigned.length === 1 && list.some((b) => b.id === assigned[0].id) ? assigned[0].id : null;
      setSelectedBranchId(targetId);
      if (targetId !== null) {
        await loadRegistersForBranch(targetId);
      } else {
        setRegisters([]);
        if (assigned.length > 1) setErrorMsg('Hay varias sucursales asignadas; selecciona una y solicita su revisión al administrador.');
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudieron cargar las sucursales.');
      }
    } finally {
      setLoadingBranches(false);
    }
  }, [initialBranchId, loadRegistersForBranch]);

  useEffect(() => {
    void loadBranches();
  }, [loadBranches]);

  function handleSelectBranch(branchId: number) {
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
    setCreateFieldErrors({});

    const trimmed = newRegisterName.trim();
    if (!trimmed) {
      setCreateFieldErrors({ name: ['Ingresa un nombre para la caja (ej. Caja 1).'] });
      return;
    }

    setCreating(true);
    try {
      const created = await createAdminRegister(selectedBranchId, trimmed);
      setRegisters((prev) =>
        [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id - b.id),
      );
      setNewRegisterName('');
      setSuccessMsg(`Caja «${created.name}» agregada a la sucursal.`);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
        setCreateFieldErrors(err.fieldErrors);
      } else {
        setErrorMsg('No fue posible registrar la caja.');
      }
    } finally {
      setCreating(false);
    }
  }

  function openRenameModal(reg: AdminRegister) {
    setEditingRegister(reg);
    setEditRegisterName(reg.name);
    setEditError(null);
    setEditFieldErrors({});
  }

  async function handleRenameSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!editingRegister || selectedBranchId === null) return;

    setEditError(null);
    setEditFieldErrors({});
    setSuccessMsg(null);

    const trimmed = editRegisterName.trim();
    if (!trimmed) {
      setEditFieldErrors({ name: ['El nombre de la caja es obligatorio.'] });
      return;
    }

    setEditSaving(true);
    try {
      const updated = await updateAdminRegister(selectedBranchId, editingRegister.id, trimmed);
      setRegisters((prev) =>
        prev
          .map((r) => (r.id === updated.id ? updated : r))
          .sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id - b.id),
      );
      setEditingRegister(null);
      setSuccessMsg(`Caja renombrada a «${updated.name}».`);
    } catch (err) {
      if (err instanceof ApiError) {
        setEditError(err.message);
        setEditFieldErrors(err.fieldErrors);
      } else {
        setEditError('No fue posible renombrar la caja.');
      }
    } finally {
      setEditSaving(false);
    }
  }

  const activeBranch = branches.find((b) => b.id === selectedBranchId) ?? null;

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">Administración · Puntos de cobro</div>
          <h1 className="mj-page-title">Administración de cajas por sucursal</h1>
          <p className="mj-page-subtitle">
            Selecciona una sucursal para ver el estado de sus cajas (abierta o cerrada), crear
            nuevas cajas o renombrarlas. Las cajas pertenecen de forma fija a su sucursal.
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            onClick={() =>
              selectedBranchId !== null
                ? void loadRegistersForBranch(selectedBranchId)
                : void loadBranches()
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
          <p>Cargando sucursales...</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <BranchIcon size={28} />
          <h3>Aún no existen sucursales</h3>
          <p>Primero registra al menos una sucursal para poder crear sus cajas.</p>
        </div>
      ) : (
        <>
          <div className="mj-branch-tabs" role="tablist" aria-label="Sucursales" style={{ display: branches.length === 1 && activeBranch ? 'none' : undefined }}>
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

          {activeBranch && (
            <>
              <div className="mj-card">
                <h2 className="mj-card-title" style={{ marginBottom: 12 }}>
                  Agregar caja en {activeBranch.name}
                </h2>
                <form
                  onSubmit={handleCreateRegister}
                  style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}
                  noValidate
                >
                  <div style={{ flex: '1 1 260px' }}>
                    <input
                      type="text"
                      className={`mj-input ${createFieldErrors.name ? 'has-error' : ''}`}
                      placeholder="Nombre único en esta sucursal (ej. Caja 1, Caja Principal...)"
                      aria-label="Nombre de la nueva caja"
                      value={newRegisterName}
                      onChange={(e) => setNewRegisterName(e.target.value)}
                      disabled={creating}
                    />
                    {createFieldErrors.name?.map((m, i) => (
                      <div key={i} className="mj-field-error" style={{ marginTop: 5 }}>
                        {m}
                      </div>
                    ))}
                  </div>
                  <button type="submit" className="mj-btn mj-btn-primary" disabled={creating}>
                    <PlusIcon />
                    <span>{creating ? 'Creando caja...' : 'Crear caja'}</span>
                  </button>
                </form>
              </div>

              <div className="mj-card">
                <div className="mj-card-header">
                  <h2 className="mj-card-title">
                    Cajas de {activeBranch.name} ({registers.length})
                  </h2>
                </div>

                {loadingRegisters ? (
                  <div className="mj-empty-state">
                    <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
                    <p>Consultando cajas de {activeBranch.name}...</p>
                  </div>
                ) : registers.length === 0 ? (
                  <div className="mj-empty-state">
                    <h3>Esta sucursal todavía no tiene cajas</h3>
                    <p>Agrega la primera caja usando el formulario superior.</p>
                  </div>
                ) : (
                  <div className="mj-table-wrap">
                    <table className="mj-table">
                      <thead>
                        <tr>
                          <th style={{ width: 90 }}>ID</th>
                          <th>Nombre de la caja</th>
                          <th>Estado actual</th>
                          <th style={{ textAlign: 'right' }}>Acciones</th>
                        </tr>
                      </thead>
                      <tbody>
                        {registers.map((reg) => (
                          <tr key={reg.id}>
                            <td>
                              <span className="mj-badge mj-badge-neutral">#{reg.id}</span>
                            </td>
                            <td style={{ fontWeight: 800, color: 'var(--mj-ink)' }}>{reg.name}</td>
                            <td>
                              {reg.is_open ? (
                                <span className="mj-badge mj-badge-gold">
                                  ● Abierta (sesión en curso)
                                </span>
                              ) : (
                                <span className="mj-badge mj-badge-teal">○ Cerrada (libre)</span>
                              )}
                            </td>
                            <td>
                              <div className="mj-row-actions">
                                <button
                                  type="button"
                                  className="mj-btn mj-btn-ghost mj-btn-sm"
                                  onClick={() => openRenameModal(reg)}
                                >
                                  Renombrar
                                </button>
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
        <div
          className="mj-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-rename-register-title"
        >
          <div className="mj-modal">
            <div className="mj-modal-header">
              <h2 id="modal-rename-register-title" className="mj-modal-title">
                Renombrar caja en {activeBranch.name}
              </h2>
              <button
                type="button"
                className="mj-banner-close"
                onClick={() => setEditingRegister(null)}
                aria-label="Cerrar ventana"
              >
                ✕
              </button>
            </div>

            <FeedbackBanner kind="error" message={editError} onDismiss={() => setEditError(null)} />

            <form className="mj-form-grid" onSubmit={handleRenameSubmit} noValidate>
              <div className="mj-field">
                <label className="mj-label" htmlFor="edit-register-name">
                  Nombre de la caja
                </label>
                <input
                  id="edit-register-name"
                  type="text"
                  className={`mj-input ${editFieldErrors.name ? 'has-error' : ''}`}
                  value={editRegisterName}
                  onChange={(e) => setEditRegisterName(e.target.value)}
                  disabled={editSaving}
                  required
                />
                {editFieldErrors.name?.map((m, i) => (
                  <span key={i} className="mj-field-error">
                    {m}
                  </span>
                ))}
              </div>

              <div className="mj-modal-footer">
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost"
                  onClick={() => setEditingRegister(null)}
                  disabled={editSaving}
                >
                  Cancelar
                </button>
                <button type="submit" className="mj-btn mj-btn-primary" disabled={editSaving}>
                  {editSaving ? 'Guardando...' : 'Guardar nombre'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
