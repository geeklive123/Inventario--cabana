import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createAdminBranch,
  listAdminBranches,
  listAdminUsers,
  updateAdminBranch,
} from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { PlusIcon, RefreshIcon, RegisterIcon } from '../components/Icons';
import type { AdminUser, Branch } from '../types/api';

interface AdminBranchesScreenProps {
  onManageBranchRegisters: (branchId: number) => void;
}

export function AdminBranchesScreen({ onManageBranchRegisters }: AdminBranchesScreenProps) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Crear sucursal
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createFieldErrors, setCreateFieldErrors] = useState<Record<string, string[]>>({});

  // Editar sucursal (modal)
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [editName, setEditName] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editFieldErrors, setEditFieldErrors] = useState<Record<string, string[]>>({});

  const loadBranches = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [branchesList, usersList] = await Promise.all([
        listAdminBranches(),
        listAdminUsers(),
      ]);
      setBranches(branchesList);
      setUsers(usersList);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudo cargar el listado de sucursales.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBranches();
  }, [loadBranches]);

  const assignedCountByBranch = useMemo(() => {
    const counts = new Map<number, number>();
    for (const u of users) {
      for (const bId of u.branch_ids) {
        counts.set(bId, (counts.get(bId) ?? 0) + 1);
      }
    }
    return counts;
  }, [users]);

  async function handleCreateBranch(event: React.FormEvent) {
    event.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setCreateFieldErrors({});

    const trimmed = newName.trim();
    if (!trimmed) {
      setCreateFieldErrors({ name: ['Ingresa el nombre de la nueva sucursal.'] });
      return;
    }

    setCreating(true);
    try {
      const created = await createAdminBranch(trimmed);
      setBranches((prev) =>
        [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id - b.id),
      );
      setNewName('');
      setSuccessMsg(
        `Sucursal «${created.name}» creada correctamente. Recuerda asignar al personal autorizado y registrar sus cajas.`,
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
        setCreateFieldErrors(err.fieldErrors);
      } else {
        setErrorMsg('No fue posible crear la sucursal.');
      }
    } finally {
      setCreating(false);
    }
  }

  function openRenameModal(branch: Branch) {
    setEditingBranch(branch);
    setEditName(branch.name);
    setEditError(null);
    setEditFieldErrors({});
  }

  async function handleRenameSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!editingBranch) return;
    setEditError(null);
    setEditFieldErrors({});
    setSuccessMsg(null);

    const trimmed = editName.trim();
    if (!trimmed) {
      setEditFieldErrors({ name: ['El nombre de la sucursal es obligatorio.'] });
      return;
    }

    setEditSaving(true);
    try {
      const updated = await updateAdminBranch(editingBranch.id, trimmed);
      setBranches((prev) =>
        prev
          .map((b) => (b.id === updated.id ? updated : b))
          .sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id - b.id),
      );
      setEditingBranch(null);
      setSuccessMsg(`Sucursal renombrada a «${updated.name}».`);
    } catch (err) {
      if (err instanceof ApiError) {
        setEditError(err.message);
        setEditFieldErrors(err.fieldErrors);
      } else {
        setEditError('No fue posible renombrar la sucursal.');
      }
    } finally {
      setEditSaving(false);
    }
  }

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">Administración · Tiendas</div>
          <h1 className="mj-page-title">Administración de sucursales</h1>
          <p className="mj-page-subtitle">
            Registra nuevas sucursales de Importadora Cabana o actualiza sus nombres. Las sucursales no
            se eliminan para preservar el historial de inventario y cajas.
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            onClick={() => void loadBranches()}
            disabled={loading}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />

      <div className="mj-card">
        <h2 className="mj-card-title" style={{ marginBottom: 12 }}>
          Registrar nueva sucursal
        </h2>
        <form
          onSubmit={handleCreateBranch}
          style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}
          noValidate
        >
          <div style={{ flex: '1 1 260px' }}>
            <input
              type="text"
              className={`mj-input ${createFieldErrors.name ? 'has-error' : ''}`}
              placeholder="Nombre único de la sucursal (ej. Sucursal Central, Norte...)"
              aria-label="Nombre de la nueva sucursal"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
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
            <span>{creating ? 'Creando...' : 'Crear sucursal'}</span>
          </button>
        </form>
        <p className="mj-field-hint" style={{ marginTop: 10, marginBottom: 0 }}>
          Nota: Crear una sucursal no asigna automáticamente a tu usuario para operar caja en ella.
        </p>
      </div>

      <div className="mj-card">
        <div className="mj-card-header">
          <h2 className="mj-card-title">Sucursales registradas ({branches.length})</h2>
        </div>

        {loading ? (
          <div className="mj-empty-state">
            <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
            <p>Cargando sucursales...</p>
          </div>
        ) : branches.length === 0 ? (
          <div className="mj-empty-state">
            <h3>No hay sucursales registradas</h3>
            <p>Utiliza el formulario superior para crear la primera sucursal.</p>
          </div>
        ) : (
          <div className="mj-table-wrap">
            <table className="mj-table">
              <thead>
                <tr>
                  <th style={{ width: 90 }}>ID</th>
                  <th>Nombre de la sucursal</th>
                  <th>Personal asignado</th>
                  <th style={{ textAlign: 'right' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {branches.map((b) => {
                  const staffCount = assignedCountByBranch.get(b.id) ?? 0;
                  return (
                    <tr key={b.id}>
                      <td>
                        <span className="mj-badge mj-badge-neutral">#{b.id}</span>
                      </td>
                      <td style={{ fontWeight: 800, color: 'var(--mj-ink)' }}>{b.name}</td>
                      <td>
                        <span className="mj-badge mj-badge-purple">
                          {staffCount} {staffCount === 1 ? 'usuario' : 'usuarios'}
                        </span>
                      </td>
                      <td>
                        <div className="mj-row-actions">
                          <button
                            type="button"
                            className="mj-btn mj-btn-ghost mj-btn-sm"
                            onClick={() => openRenameModal(b)}
                          >
                            Renombrar
                          </button>
                          <button
                            type="button"
                            className="mj-btn mj-btn-secondary mj-btn-sm"
                            onClick={() => onManageBranchRegisters(b.id)}
                          >
                            <RegisterIcon size={15} />
                            <span>Administrar cajas</span>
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
      </div>

      {editingBranch && (
        <div
          className="mj-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-rename-branch-title"
        >
          <div className="mj-modal">
            <div className="mj-modal-header">
              <h2 id="modal-rename-branch-title" className="mj-modal-title">
                Renombrar sucursal #{editingBranch.id}
              </h2>
              <button
                type="button"
                className="mj-banner-close"
                onClick={() => setEditingBranch(null)}
                aria-label="Cerrar ventana"
              >
                ✕
              </button>
            </div>

            <FeedbackBanner kind="error" message={editError} onDismiss={() => setEditError(null)} />

            <form className="mj-form-grid" onSubmit={handleRenameSubmit} noValidate>
              <div className="mj-field">
                <label className="mj-label" htmlFor="edit-branch-name">
                  Nuevo nombre de la sucursal
                </label>
                <input
                  id="edit-branch-name"
                  type="text"
                  className={`mj-input ${editFieldErrors.name ? 'has-error' : ''}`}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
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
                  onClick={() => setEditingBranch(null)}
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
