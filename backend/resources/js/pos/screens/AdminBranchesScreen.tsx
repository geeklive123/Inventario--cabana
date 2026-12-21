import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createAdminBranch,
  listAdminBranches,
  listAdminUsers,
  updateAdminBranch,
} from '../api/client';
import { ApiError } from '../api/errors';
import { AdminDialog, PencilIcon, normalizeNameKey } from '../components/AdminDialog';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { PlusIcon, RefreshIcon, RegisterIcon, UsersIcon } from '../components/Icons';
import { confirmDiscard } from '../hooks/useDialog';
import type { AdminUser, Branch } from '../types/api';

interface AdminBranchesScreenProps {
  onManageBranchRegisters: (branchId: number) => void;
}

const NAME_MAX = 255;

/** Limpia espacios del nombre y devuelve el error de duplicado o vacío, si lo hay. */
export function validateUniqueName(
  raw: string,
  existing: Array<{ id: number; name: string }>,
  options: { exceptId?: number; emptyMessage: string; duplicateMessage: (name: string) => string },
): { name: string; error: string | null } {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name) return { name, error: options.emptyMessage };
  const key = normalizeNameKey(name);
  const clash = existing.find((item) => item.id !== options.exceptId && normalizeNameKey(item.name) === key);
  if (clash) return { name, error: options.duplicateMessage(clash.name) };
  return { name, error: null };
}

function sortByName<T extends { id: number; name: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id - b.id);
}

export function AdminBranchesScreen({ onManageBranchRegisters }: AdminBranchesScreenProps) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createFieldErrors, setCreateFieldErrors] = useState<Record<string, string[]>>({});

  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);

  const loadBranches = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [branchesList, usersList] = await Promise.all([listAdminBranches(), listAdminUsers()]);
      setBranches(branchesList);
      setUsers(usersList);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'No se pudo cargar la lista de sucursales.');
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
      for (const bId of u.branch_ids) counts.set(bId, (counts.get(bId) ?? 0) + 1);
    }
    return counts;
  }, [users]);

  async function handleCreateBranch(event: React.FormEvent) {
    event.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const { name, error } = validateUniqueName(newName, branches, {
      emptyMessage: 'Escribe el nombre de la sucursal.',
      duplicateMessage: (existing) => `Ya existe la sucursal «${existing}». Usa otro nombre.`,
    });
    if (error) {
      setCreateFieldErrors({ name: [error] });
      return;
    }
    setCreateFieldErrors({});

    setCreating(true);
    try {
      const created = await createAdminBranch(name);
      setBranches((prev) => sortByName([...prev, created]));
      setNewName('');
      setSuccessMsg(`Sucursal «${created.name}» creada. Ahora agrégale cajas y asigna a su personal.`);
    } catch (err) {
      if (err instanceof ApiError) {
        setCreateFieldErrors(err.fieldErrors);
        if (Object.keys(err.fieldErrors).length === 0) setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudo crear la sucursal. Intenta de nuevo.');
      }
    } finally {
      setCreating(false);
    }
  }

  const branchWord = branches.length === 1 ? 'sucursal' : 'sucursales';

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Sucursales y cajas</h1>
          <p className="mj-page-subtitle">
            Registra sucursales y administra sus cajas. No se eliminan para conservar su historial.
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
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
          Nueva sucursal
        </h2>
        <form onSubmit={handleCreateBranch} className="mj-people-inline-form" noValidate>
          <div className="mj-people-inline-field">
            <input
              type="text"
              className={`mj-input ${createFieldErrors.name ? 'has-error' : ''}`}
              placeholder="Sucursal Norte"
              aria-label="Nombre de la nueva sucursal"
              value={newName}
              maxLength={NAME_MAX}
              onChange={(e) => {
                setNewName(e.target.value);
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
            <span>{creating ? 'Creando…' : 'Crear sucursal'}</span>
          </button>
        </form>
        <p className="mj-field-hint" style={{ marginTop: 10, marginBottom: 0 }}>
          Para ver sus ventas y cajas, asígnate desde Usuarios.
        </p>
      </div>

      <div className="mj-card">
        <div className="mj-card-header">
          <h2 className="mj-card-title">
            {loading ? 'Sucursales' : `${branches.length} ${branchWord}`}
          </h2>
        </div>

        {loading ? (
          <div className="mj-empty-state">
            <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
            <p>Cargando sucursales…</p>
          </div>
        ) : branches.length === 0 ? (
          <div className="mj-empty-state">
            <h3>Todavía no hay sucursales</h3>
            <p>Crea la primera con el formulario de arriba.</p>
          </div>
        ) : (
          <div className="mj-table-wrap">
            <table className="mj-table mj-stack-table mj-people-table">
              <thead>
                <tr>
                  <th>Sucursal</th>
                  <th>Personal asignado</th>
                  <th style={{ textAlign: 'right' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {branches.map((b) => {
                  const staffCount = assignedCountByBranch.get(b.id) ?? 0;
                  return (
                    <tr key={b.id}>
                      <td className="is-stack-title mj-people-strong">{b.name}</td>
                      <td data-label="Personal asignado">
                        <span className="mj-people-count">
                          <UsersIcon size={16} />
                          {staffCount === 0
                            ? 'Nadie asignado'
                            : `${staffCount} ${staffCount === 1 ? 'persona' : 'personas'}`}
                        </span>
                      </td>
                      <td className="is-stack-actions">
                        <div className="mj-row-actions">
                          <button
                            type="button"
                            className="mj-btn mj-btn-ghost mj-btn-sm"
                            onClick={() => {
                              setSuccessMsg(null);
                              setEditingBranch(b);
                            }}
                          >
                            <PencilIcon />
                            <span>Renombrar</span>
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
        <RenameBranchDialog
          branch={editingBranch}
          branches={branches}
          onClose={() => setEditingBranch(null)}
          onSaved={(updated) => {
            setBranches((prev) => sortByName(prev.map((b) => (b.id === updated.id ? updated : b))));
            setEditingBranch(null);
            setSuccessMsg(`Sucursal renombrada a «${updated.name}».`);
          }}
        />
      )}
    </div>
  );
}

interface RenameBranchDialogProps {
  branch: Branch;
  branches: Branch[];
  onClose: () => void;
  onSaved: (branch: Branch) => void;
}

function RenameBranchDialog({ branch, branches, onClose, onSaved }: RenameBranchDialogProps) {
  const [name, setName] = useState(branch.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const dirty = name.trim() !== branch.name;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const result = validateUniqueName(name, branches, {
      exceptId: branch.id,
      emptyMessage: 'Escribe el nombre de la sucursal.',
      duplicateMessage: (existing) => `Ya existe la sucursal «${existing}». Usa otro nombre.`,
    });
    if (result.error) {
      setFieldErrors({ name: [result.error] });
      return;
    }
    if (result.name === branch.name) {
      onClose();
      return;
    }
    setFieldErrors({});
    setSaving(true);
    try {
      onSaved(await updateAdminBranch(branch.id, result.name));
    } catch (err) {
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        if (Object.keys(err.fieldErrors).length === 0) setError(err.message);
      } else {
        setError('No se pudo renombrar la sucursal. Intenta de nuevo.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminDialog
      titleId="modal-rename-branch-title"
      title={`Renombrar ${branch.name}`}
      onClose={onClose}
      busy={saving}
      dirty={dirty}
    >
      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      <form className="mj-form-grid" onSubmit={handleSubmit} noValidate>
        <div className="mj-field">
          <label className="mj-label" htmlFor="edit-branch-name">
            Nuevo nombre
          </label>
          <input
            id="edit-branch-name"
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
