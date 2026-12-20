import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createAdminUser,
  listAdminBranches,
  listAdminUsers,
  updateAdminUser,
} from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { LinkBranchIcon, PlusIcon, RefreshIcon } from '../components/Icons';
import type { AdminUser, Branch, MeResponse, UserRole } from '../types/api';
import { getUtf8ByteLength } from '../utils/money';

interface AdminUsersScreenProps {
  currentUser: MeResponse;
  onAssignBranchesForUser: (userId: number) => void;
}

export function AdminUsersScreen({
  currentUser,
  onAssignBranchesForUser,
}: AdminUsersScreenProps) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [lastCreatedUserId, setLastCreatedUserId] = useState<number | null>(null);

  // Filtros
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Modal Crear
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createRole, setCreateRole] = useState<UserRole>('cashier');
  const [createPassword, setCreatePassword] = useState('');
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [createSaving, setCreateSaving] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createFieldErrors, setCreateFieldErrors] = useState<Record<string, string[]>>({});

  // Modal Editar
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('cashier');
  const [editActive, setEditActive] = useState(true);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editFieldErrors, setEditFieldErrors] = useState<Record<string, string[]>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [usersList, branchesList] = await Promise.all([
        listAdminUsers(),
        listAdminBranches(),
      ]);
      setUsers(usersList);
      setBranches(branchesList);
    } catch (err) {
      if (err instanceof ApiError) {
        setPageError(err.message);
      } else {
        setPageError('No se pudo cargar el listado de usuarios.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const branchMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const b of branches) {
      map.set(b.id, b.name);
    }
    return map;
  }, [branches]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (statusFilter === 'active' && !u.active) return false;
      if (statusFilter === 'inactive' && u.active) return false;
      if (q && !u.name.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [users, search, roleFilter, statusFilter]);

  function openCreateModal() {
    setCreateName('');
    setCreateEmail('');
    setCreateRole('cashier');
    setCreatePassword('');
    setShowCreatePassword(false);
    setCreateError(null);
    setCreateFieldErrors({});
    setCreateOpen(true);
  }

  function closeCreateModal() {
    setCreatePassword('');
    setCreateOpen(false);
  }

  async function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    setCreateError(null);
    setCreateFieldErrors({});
    setSuccessMsg(null);

    const trimmedName = createName.trim();
    const trimmedEmail = createEmail.trim();
    const byteLength = getUtf8ByteLength(createPassword);

    if (!trimmedName || !trimmedEmail || !createPassword) {
      setCreateError('Completa el nombre, correo electrónico y contraseña inicial.');
      return;
    }
    if (createPassword.length < 12) {
      setCreateFieldErrors({
        password: ['La contraseña debe tener al menos 12 caracteres.'],
      });
      return;
    }
    if (byteLength > 72 || createPassword.includes('\0')) {
      setCreateFieldErrors({
        password: ['La contraseña admite como máximo 72 bytes UTF-8 y no admite caracteres nulos.'],
      });
      return;
    }

    setCreateSaving(true);
    try {
      const created = await createAdminUser({
        name: trimmedName,
        email: trimmedEmail,
        role: createRole,
        password: createPassword,
      });
      // Limpiar inmediatamente la contraseña de la memoria del componente
      setCreatePassword('');
      setCreateOpen(false);
      setUsers((prev) =>
        [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id - b.id),
      );
      setLastCreatedUserId(created.id);
      setSuccessMsg(
        `Cuenta creada para ${created.name} (${created.email}). Entrega su contraseña por un canal seguro y asígnale sus sucursales de trabajo.`,
      );
    } catch (err) {
      setCreatePassword('');
      if (err instanceof ApiError) {
        setCreateError(err.message);
        setCreateFieldErrors(err.fieldErrors);
      } else {
        setCreateError('No fue posible registrar el usuario.');
      }
    } finally {
      setCreateSaving(false);
    }
  }

  function openEditModal(target: AdminUser) {
    setEditingUser(target);
    setEditName(target.name);
    setEditEmail(target.email);
    setEditRole(target.role);
    setEditActive(target.active);
    setEditError(null);
    setEditFieldErrors({});
  }

  async function handleEditSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!editingUser) return;

    setEditError(null);
    setEditFieldErrors({});
    setSuccessMsg(null);

    const trimmedName = editName.trim();
    const trimmedEmail = editEmail.trim();
    if (!trimmedName || !trimmedEmail) {
      setEditError('El nombre y el correo electrónico son obligatorios.');
      return;
    }

    setEditSaving(true);
    try {
      const updated = await updateAdminUser(editingUser.id, {
        name: trimmedName,
        email: trimmedEmail,
        role: editRole,
        active: editActive,
      });
      setUsers((prev) =>
        prev
          .map((u) => (u.id === updated.id ? updated : u))
          .sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id - b.id),
      );
      setEditingUser(null);
      setLastCreatedUserId(null);
      setSuccessMsg(`Datos actualizados correctamente para ${updated.name}.`);
    } catch (err) {
      if (err instanceof ApiError) {
        setEditError(err.message);
        setEditFieldErrors(err.fieldErrors);
      } else {
        setEditError('No fue posible guardar los cambios del usuario.');
      }
    } finally {
      setEditSaving(false);
    }
  }

  const isEditingSelf = editingUser?.id === currentUser.id;
  const passwordBytes = getUtf8ByteLength(createPassword);

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">Administración · Personal</div>
          <h1 className="mj-page-title">Usuarios</h1>
          <p className="mj-page-subtitle">
            Crea cuentas para cajeras o administradores, edita sus datos o activa/desactiva el
            acceso sin borrar registros históricos.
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
          <button type="button" className="mj-btn mj-btn-primary" onClick={openCreateModal}>
            <PlusIcon />
            <span>Nuevo usuario</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={pageError} onDismiss={() => setPageError(null)} />

      {successMsg && (
        <div className="mj-banner mj-banner-success" role="status">
          <div className="mj-banner-body" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
            <span>{successMsg}</span>
            {lastCreatedUserId && (
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => onAssignBranchesForUser(lastCreatedUserId)}
              >
                <LinkBranchIcon size={16} />
                <span>Asignar sucursales ahora</span>
              </button>
            )}
          </div>
          <button
            type="button"
            className="mj-banner-close"
            onClick={() => {
              setSuccessMsg(null);
              setLastCreatedUserId(null);
            }}
            aria-label="Cerrar aviso"
          >
            ✕
          </button>
        </div>
      )}

      <div className="mj-card">
        <div className="mj-toolbar">
          <div className="mj-toolbar-search">
            <input
              type="search"
              className="mj-input"
              placeholder="Buscar por nombre o correo..."
              aria-label="Buscar usuarios por nombre o correo"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <select
            className="mj-select"
            style={{ width: 'auto', minWidth: 165 }}
            aria-label="Filtrar por rol"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'all' | UserRole)}
          >
            <option value="all">Todos los roles</option>
            <option value="admin">Administradores</option>
            <option value="cashier">Cajeras</option>
          </select>

          <select
            className="mj-select"
            style={{ width: 'auto', minWidth: 165 }}
            aria-label="Filtrar por estado"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
          >
            <option value="all">Todos los estados</option>
            <option value="active">Solo activos</option>
            <option value="inactive">Solo inactivos</option>
          </select>
        </div>

        {loading ? (
          <div className="mj-empty-state">
            <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
            <p>Cargando usuarios...</p>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="mj-empty-state">
            <h3>No se encontraron usuarios</h3>
            <p>Prueba cambiando los filtros de búsqueda o registra una nueva cuenta.</p>
          </div>
        ) : (
          <div className="mj-table-wrap">
            <table className="mj-table">
              <thead>
                <tr>
                  <th>Usuario</th>
                  <th>Rol</th>
                  <th>Estado</th>
                  <th>Sucursales asignadas</th>
                  <th style={{ textAlign: 'right' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div style={{ fontWeight: 800, color: 'var(--mj-ink)' }}>
                        {u.name}{' '}
                        {u.id === currentUser.id && (
                          <span className="mj-badge mj-badge-neutral" style={{ marginLeft: 4 }}>
                            Tú
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--mj-ink-muted)' }}>{u.email}</div>
                    </td>
                    <td>
                      <span
                        className={`mj-badge ${
                          u.role === 'admin' ? 'mj-badge-purple' : 'mj-badge-pink'
                        }`}
                      >
                        {u.role === 'admin' ? 'Administrador' : 'Cajera'}
                      </span>
                    </td>
                    <td>
                      <span className={`mj-badge ${u.active ? 'mj-badge-teal' : 'mj-badge-red'}`}>
                        {u.active ? '● Activo' : '○ Inactivo'}
                      </span>
                    </td>
                    <td>
                      {u.branch_ids.length === 0 ? (
                        <span style={{ fontSize: 12.5, color: 'var(--mj-ink-muted)' }}>
                          Sin sucursales
                        </span>
                      ) : (
                        <div className="mj-chip-list">
                          {u.branch_ids.map((bId) => (
                            <span key={bId} className="mj-badge mj-badge-neutral">
                              {branchMap.get(bId) ?? `Sucursal #${bId}`}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="mj-row-actions">
                        <button
                          type="button"
                          className="mj-btn mj-btn-ghost mj-btn-sm"
                          onClick={() => openEditModal(u)}
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          className="mj-btn mj-btn-secondary mj-btn-sm"
                          onClick={() => onAssignBranchesForUser(u.id)}
                        >
                          <LinkBranchIcon size={15} />
                          <span>Sucursales</span>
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

      {/* MODAL CREAR USUARIO */}
      {createOpen && (
        <div
          className="mj-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-create-user-title"
        >
          <div className="mj-modal">
            <div className="mj-modal-header">
              <h2 id="modal-create-user-title" className="mj-modal-title">
                Crear nuevo usuario
              </h2>
              <button
                type="button"
                className="mj-banner-close"
                onClick={closeCreateModal}
                aria-label="Cerrar ventana"
              >
                ✕
              </button>
            </div>

            <FeedbackBanner
              kind="error"
              message={createError}
              onDismiss={() => setCreateError(null)}
            />

            <form className="mj-form-grid" onSubmit={handleCreateSubmit} noValidate>
              <div className="mj-field">
                <label className="mj-label" htmlFor="create-user-name">
                  Nombre completo
                </label>
                <input
                  id="create-user-name"
                  type="text"
                  className={`mj-input ${createFieldErrors.name ? 'has-error' : ''}`}
                  placeholder="Ej. Ana Flores"
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
                  disabled={createSaving}
                  required
                />
                {createFieldErrors.name?.map((m, i) => (
                  <span key={i} className="mj-field-error">
                    {m}
                  </span>
                ))}
              </div>

              <div className="mj-form-row-2">
                <div className="mj-field">
                  <label className="mj-label" htmlFor="create-user-email">
                    Correo electrónico
                  </label>
                  <input
                    id="create-user-email"
                    type="email"
                    className={`mj-input ${createFieldErrors.email ? 'has-error' : ''}`}
                    placeholder="cajera@example.test"
                    value={createEmail}
                    onChange={(e) => setCreateEmail(e.target.value)}
                    disabled={createSaving}
                    required
                  />
                  {createFieldErrors.email?.map((m, i) => (
                    <span key={i} className="mj-field-error">
                      {m}
                    </span>
                  ))}
                </div>

                <div className="mj-field">
                  <label className="mj-label" htmlFor="create-user-role">
                    Rol
                  </label>
                  <select
                    id="create-user-role"
                    className={`mj-select ${createFieldErrors.role ? 'has-error' : ''}`}
                    value={createRole}
                    onChange={(e) => setCreateRole(e.target.value as UserRole)}
                    disabled={createSaving}
                  >
                    <option value="cashier">Cajera</option>
                    <option value="admin">Administrador</option>
                  </select>
                  {createFieldErrors.role?.map((m, i) => (
                    <span key={i} className="mj-field-error">
                      {m}
                    </span>
                  ))}
                </div>
              </div>

              <div className="mj-field">
                <label className="mj-label" htmlFor="create-user-password">
                  Contraseña inicial
                </label>
                <div className="mj-input-wrap">
                  <input
                    id="create-user-password"
                    type={showCreatePassword ? 'text' : 'password'}
                    className={`mj-input ${createFieldErrors.password ? 'has-error' : ''}`}
                    style={{ paddingRight: 84 }}
                    placeholder="Mínimo 12 caracteres"
                    autoComplete="new-password"
                    value={createPassword}
                    onChange={(e) => setCreatePassword(e.target.value)}
                    disabled={createSaving}
                    required
                  />
                  <button
                    type="button"
                    className="mj-input-suffix-btn"
                    onClick={() => setShowCreatePassword((v) => !v)}
                  >
                    {showCreatePassword ? 'Ocultar' : 'Mostrar'}
                  </button>
                </div>
                <span className="mj-field-hint">
                  Entre 12 caracteres y 72 bytes UTF-8 ({createPassword.length} caracteres ·{' '}
                  {passwordBytes}/72 bytes). Entrega esta contraseña por un canal seguro; no se
                  guardará en el navegador.
                </span>
                {createFieldErrors.password?.map((m, i) => (
                  <span key={i} className="mj-field-error">
                    {m}
                  </span>
                ))}
              </div>

              <div className="mj-modal-footer">
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost"
                  onClick={closeCreateModal}
                  disabled={createSaving}
                >
                  Cancelar
                </button>
                <button type="submit" className="mj-btn mj-btn-primary" disabled={createSaving}>
                  {createSaving ? 'Creando cuenta...' : 'Crear usuario'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL EDITAR USUARIO */}
      {editingUser && (
        <div
          className="mj-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-edit-user-title"
        >
          <div className="mj-modal">
            <div className="mj-modal-header">
              <h2 id="modal-edit-user-title" className="mj-modal-title">
                Editar usuario
              </h2>
              <button
                type="button"
                className="mj-banner-close"
                onClick={() => setEditingUser(null)}
                aria-label="Cerrar ventana"
              >
                ✕
              </button>
            </div>

            <FeedbackBanner kind="error" message={editError} onDismiss={() => setEditError(null)} />

            {isEditingSelf && (
              <FeedbackBanner
                kind="info"
                message="Estás editando tu propia cuenta. Por seguridad no puedes quitarte el rol de administrador ni desactivar tu cuenta."
              />
            )}

            <form className="mj-form-grid" onSubmit={handleEditSubmit} noValidate>
              <div className="mj-field">
                <label className="mj-label" htmlFor="edit-user-name">
                  Nombre completo
                </label>
                <input
                  id="edit-user-name"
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

              <div className="mj-field">
                <label className="mj-label" htmlFor="edit-user-email">
                  Correo electrónico
                </label>
                <input
                  id="edit-user-email"
                  type="email"
                  className={`mj-input ${editFieldErrors.email ? 'has-error' : ''}`}
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  disabled={editSaving}
                  required
                />
                {editFieldErrors.email?.map((m, i) => (
                  <span key={i} className="mj-field-error">
                    {m}
                  </span>
                ))}
              </div>

              <div className="mj-form-row-2">
                <div className="mj-field">
                  <label className="mj-label" htmlFor="edit-user-role">
                    Rol
                  </label>
                  <select
                    id="edit-user-role"
                    className={`mj-select ${editFieldErrors.role ? 'has-error' : ''}`}
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as UserRole)}
                    disabled={editSaving}
                  >
                    <option value="cashier">Cajera</option>
                    <option value="admin">Administrador</option>
                  </select>
                  {editFieldErrors.role?.map((m, i) => (
                    <span key={i} className="mj-field-error">
                      {m}
                    </span>
                  ))}
                </div>

                <div className="mj-field">
                  <label className="mj-label" htmlFor="edit-user-active">
                    Estado de la cuenta
                  </label>
                  <select
                    id="edit-user-active"
                    className={`mj-select ${editFieldErrors.active ? 'has-error' : ''}`}
                    value={editActive ? 'true' : 'false'}
                    onChange={(e) => setEditActive(e.target.value === 'true')}
                    disabled={editSaving}
                  >
                    <option value="true">Activo (puede ingresar)</option>
                    <option value="false">Inactivo (acceso bloqueado)</option>
                  </select>
                  {editFieldErrors.active?.map((m, i) => (
                    <span key={i} className="mj-field-error">
                      {m}
                    </span>
                  ))}
                </div>
              </div>

              <span className="mj-field-hint">
                Nota: No es posible desactivar ni cambiar el rol a un usuario que tenga una sesión
                de caja abierta. El cambio de contraseña por API no está incluido en este sprint.
              </span>

              <div className="mj-modal-footer">
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost"
                  onClick={() => setEditingUser(null)}
                  disabled={editSaving}
                >
                  Cancelar
                </button>
                <button type="submit" className="mj-btn mj-btn-primary" disabled={editSaving}>
                  {editSaving ? 'Guardando...' : 'Guardar cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
