import { useCallback, useEffect, useMemo, useState } from 'react';
import { assignUserBranches, listAdminBranches, listAdminUsers } from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { BranchIcon, RefreshIcon } from '../components/Icons';
import type { AdminUser, Branch } from '../types/api';

interface AdminAssignmentsScreenProps {
  initialUserId: number | null;
}

export function AdminAssignmentsScreen({ initialUserId }: AdminAssignmentsScreenProps) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(initialUserId);
  const [draftBranchIds, setDraftBranchIds] = useState<number[]>([]);
  const [userSearch, setUserSearch] = useState('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [usersList, branchesList] = await Promise.all([
        listAdminUsers(),
        listAdminBranches(),
      ]);
      setUsers(usersList);
      setBranches(branchesList);

      setSelectedUserId((prevId) => {
        const targetId = initialUserId ?? prevId ?? usersList[0]?.id ?? null;
        const found = usersList.find((u) => u.id === targetId) ?? usersList[0] ?? null;
        setDraftBranchIds(found ? [...found.branch_ids] : []);
        return found ? found.id : null;
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudieron cargar los datos de usuarios y sucursales.');
      }
    } finally {
      setLoading(false);
    }
  }, [initialUserId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (initialUserId !== null && users.length > 0) {
      const target = users.find((u) => u.id === initialUserId);
      if (target) {
        setSelectedUserId(target.id);
        setDraftBranchIds([...target.branch_ids]);
      }
    }
  }, [initialUserId, users]);

  const selectedUser = useMemo(
    () => users.find((u) => u.id === selectedUserId) ?? null,
    [users, selectedUserId],
  );

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q),
    );
  }, [users, userSearch]);

  const hasChanges = useMemo(() => {
    if (!selectedUser) return false;
    const orig = [...selectedUser.branch_ids].sort((a, b) => a - b);
    const curr = [...draftBranchIds].sort((a, b) => a - b);
    if (orig.length !== curr.length) return true;
    return orig.some((val, idx) => val !== curr[idx]);
  }, [selectedUser, draftBranchIds]);

  function handleSelectUser(u: AdminUser) {
    setSelectedUserId(u.id);
    setDraftBranchIds([...u.branch_ids]);
    setErrorMsg(null);
    setSuccessMsg(null);
  }

  function toggleBranch(branchId: number) {
    setSuccessMsg(null);
    setErrorMsg(null);
    setDraftBranchIds((prev) =>
      prev.includes(branchId) ? prev.filter((id) => id !== branchId) : [...prev, branchId],
    );
  }

  function selectAllBranches() {
    setSuccessMsg(null);
    setErrorMsg(null);
    setDraftBranchIds(branches.map((b) => b.id));
  }

  function clearAllBranches() {
    setSuccessMsg(null);
    setErrorMsg(null);
    setDraftBranchIds([]);
  }

  async function handleSaveAssignments() {
    if (!selectedUser) return;
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const sortedUnique = Array.from(new Set(draftBranchIds)).sort((a, b) => a - b);
      const updated = await assignUserBranches(selectedUser.id, sortedUnique);
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setDraftBranchIds([...updated.branch_ids]);
      setSuccessMsg(
        `Sucursales actualizadas para ${updated.name} (${updated.branch_ids.length} asignadas).`,
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudo guardar la asignación de sucursales.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">Administración · Accesos por tienda</div>
          <h1 className="mj-page-title">Asignación de sucursales a usuarios</h1>
          <p className="mj-page-subtitle">
            Selecciona un usuario y define en qué sucursales está autorizado para consultar y abrir
            cajas. Incluso los administradores requieren asignación explícita para operar caja.
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            onClick={() => void loadData()}
            disabled={loading}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />

      {loading ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
          <p>Cargando usuarios y sucursales...</p>
        </div>
      ) : (
        <div className="mj-assignment-layout">
          <div className="mj-card">
            <h2 className="mj-card-title" style={{ marginBottom: 12 }}>
              1. Elegir persona
            </h2>
            <input
              type="search"
              className="mj-input"
              style={{ marginBottom: 12 }}
              placeholder="Filtrar por nombre o correo..."
              aria-label="Filtrar usuario"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
            />

            <div className="mj-user-picker-list" role="listbox" aria-label="Usuarios">
              {filteredUsers.map((u) => {
                const isSelected = u.id === selectedUserId;
                return (
                  <button
                    key={u.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`mj-user-picker-item ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => handleSelectUser(u)}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 800,
                          fontSize: 13.5,
                          color: 'var(--mj-ink)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {u.name}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                        {u.role === 'admin' ? 'Admin' : 'Cajera'} ·{' '}
                        {u.active ? 'Activo' : 'Inactivo'}
                      </div>
                    </div>
                    <span className="mj-badge mj-badge-purple">{u.branch_ids.length}</span>
                  </button>
                );
              })}

              {filteredUsers.length === 0 && (
                <p style={{ fontSize: 13, color: 'var(--mj-ink-muted)', textAlign: 'center' }}>
                  Sin coincidencias.
                </p>
              )}
            </div>
          </div>

          <div className="mj-card">
            {!selectedUser ? (
              <div className="mj-empty-state">
                <h3>Selecciona un usuario</h3>
                <p>Elige una persona de la lista izquierda para gestionar sus sucursales.</p>
              </div>
            ) : (
              <>
                <div className="mj-card-header">
                  <div>
                    <h2 className="mj-card-title">2. Sucursales de {selectedUser.name}</h2>
                    <div style={{ fontSize: 13, color: 'var(--mj-ink-secondary)', marginTop: 2 }}>
                      {selectedUser.email} ·{' '}
                      <span
                        className={`mj-badge ${
                          selectedUser.role === 'admin' ? 'mj-badge-purple' : 'mj-badge-pink'
                        }`}
                      >
                        {selectedUser.role === 'admin' ? 'Administrador' : 'Cajera'}
                      </span>{' '}
                      {!selectedUser.active && (
                        <span className="mj-badge mj-badge-red">Cuenta inactiva</span>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm"
                      onClick={selectAllBranches}
                      disabled={branches.length === 0 || saving}
                    >
                      Marcar todas
                    </button>
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm"
                      onClick={clearAllBranches}
                      disabled={draftBranchIds.length === 0 || saving}
                    >
                      Quitar todas
                    </button>
                  </div>
                </div>

                {branches.length === 0 ? (
                  <div className="mj-empty-state">
                    <BranchIcon size={28} />
                    <h3>Aún no hay sucursales registradas</h3>
                    <p>Crea primero una sucursal en el módulo de Sucursales para poder asignarla.</p>
                  </div>
                ) : (
                  <div className="mj-branch-check-grid">
                    {branches.map((branch) => {
                      const checked = draftBranchIds.includes(branch.id);
                      return (
                        <label
                          key={branch.id}
                          className={`mj-branch-check-card ${checked ? 'is-checked' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleBranch(branch.id)}
                            disabled={saving}
                          />
                          <div>
                            <div style={{ fontWeight: 800, color: 'var(--mj-ink)' }}>
                              {branch.name}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                              ID #{branch.id} · {checked ? 'Autorizada' : 'Sin acceso'}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}

                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    paddingTop: 16,
                    borderTop: '1px solid var(--mj-border)',
                  }}
                >
                  <div style={{ fontSize: 13, color: 'var(--mj-ink-secondary)' }}>
                    {hasChanges ? (
                      <strong style={{ color: 'var(--mj-purple)' }}>
                        ● Tienes cambios pendientes por guardar ({draftBranchIds.length}{' '}
                        seleccionadas)
                      </strong>
                    ) : (
                      <span>
                        Asignación al día ({selectedUser.branch_ids.length} sucursales activas)
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: 10 }}>
                    {hasChanges && (
                      <button
                        type="button"
                        className="mj-btn mj-btn-ghost"
                        onClick={() => setDraftBranchIds([...selectedUser.branch_ids])}
                        disabled={saving}
                      >
                        Descartar
                      </button>
                    )}
                    <button
                      type="button"
                      className="mj-btn mj-btn-primary"
                      onClick={handleSaveAssignments}
                      disabled={!hasChanges || saving}
                    >
                      {saving ? 'Guardando asignación...' : 'Guardar sucursales'}
                    </button>
                  </div>
                </div>

                <p className="mj-field-hint" style={{ marginTop: 12, marginBottom: 0 }}>
                  Regla de integridad: el backend impide retirar una sucursal en la que el usuario
                  mantenga una sesión de caja abierta.
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
