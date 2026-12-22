import { useRemembered } from '../utils/viewMemory';
import { SlidingMarker } from '../components/SlidingMarker';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  assignUserBranches,
  createAdminUser,
  listAdminBranches,
  listAdminUsers,
  listRoleSections,
  resetAdminUserPassword,
  updateAdminUser,
} from '../api/client';
import { ApiError } from '../api/errors';
import { AdminDialog, CloseIcon, KeyIcon, PencilIcon } from '../components/AdminDialog';
import { RoleAccessTable } from '../components/RoleAccessTable';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { confirmDiscard } from '../hooks/useDialog';
import { PlusIcon, RefreshIcon } from '../components/Icons';
import type { AdminUser, Branch, MeResponse, RoleMatrix, UserRole } from '../types/api';
import { getUtf8ByteLength } from '../utils/money';

interface AdminUsersScreenProps {
  onRoleSectionsChanged?: () => void;
  onCapabilitiesChanged?: () => void;
  currentUser: MeResponse;
  /** Ya no se usa: las sucursales se eligen en el mismo formulario del usuario. */
  onAssignBranchesForUser?: (userId: number) => void;
}

const NAME_MAX = 255;
const EMAIL_MAX = 255;
const PASSWORD_MIN = 12;

/** Correo: sin espacios y en minúsculas mientras se escribe. */
export function normalizeEmailInput(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

/** Devuelve el motivo en español si la contraseña no sirve, o null si es válida. */
export function validateNewPassword(password: string): string | null {
  if (!password) return 'Escribe una contraseña.';
  if (password.trim() === '') return 'La contraseña no puede ser solo espacios.';
  if (password.length < PASSWORD_MIN) return `Usa al menos ${PASSWORD_MIN} caracteres.`;
  if (getUtf8ByteLength(password) > 72 || password.includes('\0')) {
    return 'La contraseña es demasiado larga. Usa una más corta.';
  }
  return null;
}

function looksLikeEmail(value: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
}

function sortUsers(list: AdminUser[]): AdminUser[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id - b.id);
}

const BASE_ROLES: Record<UserRole, { name: string; badge: string }> = {
  cashier: { name: 'Cajera', badge: 'mj-badge-neutral' },
  warehouse: { name: 'Almacén', badge: 'mj-badge-success' },
  admin: { name: 'Administrador', badge: 'mj-badge-info' },
};

interface RoleOption {
  key: string;
  name: string;
}

const BASE_ROLE_OPTIONS: RoleOption[] = Object.entries(BASE_ROLES).map(([key, { name }]) => ({ key, name }));

/** Los roles creados se identifican con «custom-{id}», igual que en el servidor. */
function roleKeyOf(user: AdminUser): string {
  return user.custom_role_id ? `custom-${user.custom_role_id}` : user.role;
}

function RoleBadge({ user }: { user: AdminUser }) {
  const base = BASE_ROLES[user.role];
  return <span className={`mj-badge ${base.badge}`}>{user.custom_role_id ? user.role_name : base.name}</span>;
}

function StatusBadge({ active }: { active: boolean }) {
  return (
    <span className={`mj-badge ${active ? 'mj-badge-success' : 'mj-badge-neutral'}`}>
      <span className={`mj-dot ${active ? '' : 'is-hollow'}`} aria-hidden="true" />
      {active ? 'Activo' : 'Inactivo'}
    </span>
  );
}

function FieldErrors({ messages }: { messages?: string[] }) {
  if (!messages || messages.length === 0) return null;
  return (
    <>
      {messages.map((m, i) => (
        <span key={i} className="mj-field-error" role="alert">
          {m}
        </span>
      ))}
    </>
  );
}

function sameIds(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  const sorted = [...b].sort((x, y) => x - y);
  return [...a].sort((x, y) => x - y).every((id, i) => id === sorted[i]);
}

/** Sucursales de la persona: las cajeras venden en ellas; administración ve sus datos. */
function BranchPicker({
  branches,
  value,
  onChange,
  disabled,
  errors,
}: {
  branches: Branch[];
  value: number[];
  onChange: (ids: number[]) => void;
  disabled: boolean;
  errors?: string[];
}) {
  return (
    <fieldset className="mj-field mj-branch-picker" data-field="branch_ids">
      <legend className="mj-label">Sucursales</legend>
      {branches.length === 0 ? (
        <span className="mj-field-hint">Todavía no hay sucursales. Créalas en «Sucursales y cajas».</span>
      ) : (
        <div className="mj-branch-picker-list">
          {branches.map((b) => {
            const checked = value.includes(b.id);
            return (
              <label key={b.id} className={`mj-branch-picker-item ${checked ? 'is-checked' : ''}`}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange(e.target.checked ? [...value, b.id] : value.filter((id) => id !== b.id))
                  }
                />
                <span>{b.name}</span>
              </label>
            );
          })}
        </div>
      )}
      <span className="mj-field-hint">
        Las cajeras venden en estas sucursales, almacén maneja su stock y administración ve sus ventas y cajas.
      </span>
      <FieldErrors messages={errors} />
    </fieldset>
  );
}

function focusFirstError(form: HTMLFormElement | null, fields: string[]) {
  if (!form) return;
  for (const field of fields) {
    const el = form.querySelector<HTMLElement>(`[data-field="${field}"]`);
    if (el) {
      el.focus();
      return;
    }
  }
}

export function AdminUsersScreen({
  currentUser,
  onRoleSectionsChanged,
  onCapabilitiesChanged,
}: AdminUsersScreenProps) {
  const [tab, setTab] = useRemembered<'accounts' | 'roles'>('users.tab', 'accounts');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [search, setSearch] = useRemembered('users.search', '');
  const [roleFilter, setRoleFilter] = useRemembered('users.role', 'all');
  // Las cuentas dadas de baja se conservan por su historial, pero no ocupan la lista de cada día.
  const [statusFilter, setStatusFilter] = useRemembered<'all' | 'active' | 'inactive'>('users.status', 'active');

  const [roles, setRoles] = useState<RoleOption[]>(BASE_ROLE_OPTIONS);

  const applyRoles = useCallback((matrix: RoleMatrix) => {
    if (Array.isArray(matrix?.roles)) setRoles(matrix.roles.map(({ key, name }) => ({ key, name })));
  }, []);

  const [createOpen, setCreateOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const [passwordUser, setPasswordUser] = useState<AdminUser | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [usersList, branchesList] = await Promise.all([listAdminUsers(), listAdminBranches()]);
      setUsers(usersList);
      setBranches(branchesList);
      // Si no se pueden leer los roles creados, quedan los 4 base.
      listRoleSections().then(applyRoles).catch(() => {});
    } catch (err) {
      setPageError(err instanceof ApiError ? err.message : 'No se pudo cargar la lista de usuarios.');
    } finally {
      setLoading(false);
    }
  }, [applyRoles]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const branchMap = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);

  const inactiveCount = users.filter((u) => !u.active).length;
  const matchingUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && roleKeyOf(u) !== roleFilter) return false;
      if (q && !u.name.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [users, search, roleFilter]);
  const filteredUsers = matchingUsers.filter((u) => statusFilter === 'all' || u.active === (statusFilter === 'active'));
  // Quien busca a alguien dado de baja se entera de que la cuenta existe.
  const hiddenInactive =
    statusFilter === 'active' && search.trim() !== '' ? matchingUsers.length - filteredUsers.length : 0;

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Usuarios y roles</h1>
          <p className="mj-page-subtitle">
            {tab === 'accounts'
              ? 'Crea cuentas, elige sus sucursales o desactívalas sin perder su historial.'
              : 'Elige qué vistas tiene cada rol, o crea uno a tu medida.'}
          </p>
        </div>

        {tab === 'accounts' && (
          <div className="mj-page-actions">
            <button
              type="button"
              className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
              onClick={() => void loadData()}
              disabled={loading}
            >
              <RefreshIcon />
              <span>Actualizar</span>
            </button>
            <button
              type="button"
              className="mj-btn mj-btn-primary"
              onClick={() => {
                setSuccessMsg(null);
                setCreateOpen(true);
              }}
            >
              <PlusIcon />
              <span>Nuevo usuario</span>
            </button>
          </div>
        )}
      </div>

      <div className="mj-subtabs" role="tablist" aria-label="Secciones de Usuarios y roles" style={{ marginBottom: 16 }}>
        <SlidingMarker />
        {(
          [
            ['accounts', 'Cuentas'],
            ['roles', 'Roles'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`mj-subtab-btn ${tab === key ? 'is-active' : ''}`}
            onClick={() => {
              setSuccessMsg(null);
              setTab(key);
              // Un rol pudo cambiar de nombre: la lista de cuentas lo muestra.
              if (key === 'accounts' && tab !== key) void loadData();
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'roles' && (
        <RoleAccessTable
          onChanged={(matrix) => {
            applyRoles(matrix);
            if (!matrix.roles.some((r) => r.key === roleFilter)) setRoleFilter('all');
            onRoleSectionsChanged?.();
          }}
          onGlobalSettingChanged={onCapabilitiesChanged}
        />
      )}

      <FeedbackBanner kind="error" message={pageError} onDismiss={() => setPageError(null)} />

      {successMsg && (
        <div className="mj-banner mj-banner-success" role="status">
          <div className="mj-banner-body mj-people-banner-body">
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            className="mj-banner-close"
            onClick={() => setSuccessMsg(null)}
            aria-label="Cerrar aviso"
          >
            <CloseIcon size={16} />
          </button>
        </div>
      )}

      <div className="mj-card" hidden={tab !== 'accounts'}>
        <div className="mj-toolbar">
          <div className="mj-toolbar-search">
            <input
              type="search"
              className="mj-input"
              placeholder="Buscar por nombre o correo"
              aria-label="Buscar usuarios por nombre o correo"
              value={search}
              maxLength={255}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <select
            className="mj-select mj-people-filter"
            aria-label="Filtrar por rol"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          >
            <option value="all">Todos los roles</option>
            {roles.map((r) => (
              <option key={r.key} value={r.key}>
                {r.name}
              </option>
            ))}
          </select>

          <select
            className="mj-select mj-people-filter"
            aria-label="Filtrar por estado"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
          >
            <option value="active">Activos ({users.length - inactiveCount})</option>
            <option value="inactive">Inactivos ({inactiveCount})</option>
            <option value="all">Todos ({users.length})</option>
          </select>

          {(search !== '' || roleFilter !== 'all' || statusFilter !== 'active') && (
            <button
              type="button"
              className="mj-btn mj-btn-ghost"
              onClick={() => {
                setSearch('');
                setRoleFilter('all');
                setStatusFilter('active');
              }}
            >
              Limpiar filtros
            </button>
          )}
        </div>

        {loading ? (
          <div className="mj-empty-state">
            <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
            <p>Cargando usuarios…</p>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="mj-empty-state">
            <h3>No se encontraron usuarios</h3>
            <p>
              {statusFilter === 'inactive' && inactiveCount === 0
                ? 'No hay cuentas dadas de baja.'
                : 'Cambia los filtros o crea una cuenta nueva.'}
            </p>
          </div>
        ) : (
          <div className="mj-table-wrap">
            <table className="mj-table mj-stack-table mj-people-table">
              <thead>
                <tr>
                  <th>Usuario</th>
                  <th>Rol</th>
                  <th>Estado</th>
                  <th>Sucursales</th>
                  <th style={{ textAlign: 'right' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => (
                  <tr key={u.id}>
                    <td className="is-stack-title">
                      <div className="mj-people-name">
                        <span className="mj-people-name-text">{u.name}</span>
                        {u.id === currentUser.id && (
                          <span className="mj-badge mj-badge-neutral">Tú</span>
                        )}
                        <span className="mj-people-email">{u.email}</span>
                      </div>
                    </td>
                    <td data-label="Rol">
                      <RoleBadge user={u} />
                    </td>
                    <td data-label="Estado">
                      <StatusBadge active={u.active} />
                    </td>
                    <td data-label="Sucursales">
                      {u.branch_ids.length === 0 ? (
                        <span className="mj-badge mj-badge-warning">
                          Sin sucursal: no puede trabajar
                        </span>
                      ) : (
                        <div className="mj-chip-list">
                          {u.branch_ids.map((bId) => (
                            <span key={bId} className="mj-badge mj-badge-neutral" title={branchMap.get(bId)}>
                              {branchMap.get(bId) ?? 'Sucursal sin nombre'}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="is-stack-actions">
                      <div className="mj-row-actions">
                        <button
                          type="button"
                          className="mj-btn mj-btn-ghost mj-btn-sm"
                          onClick={() => {
                            setSuccessMsg(null);
                            setEditingUser(u);
                          }}
                        >
                          <PencilIcon />
                          <span>Editar</span>
                        </button>
                        <button
                          type="button"
                          className="mj-btn mj-btn-ghost mj-btn-sm"
                          onClick={() => {
                            setSuccessMsg(null);
                            setPasswordUser(u);
                          }}
                          aria-label={`Restablecer contraseña de ${u.name}`}
                          title="Restablecer contraseña"
                        >
                          <KeyIcon />
                          <span>Contraseña</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && hiddenInactive > 0 && (
          <div className="mj-people-hidden">
            <span>
              {hiddenInactive === 1
                ? 'Hay 1 cuenta inactiva que coincide con la búsqueda.'
                : `Hay ${hiddenInactive} cuentas inactivas que coinciden con la búsqueda.`}
            </span>
            <button type="button" className="mj-btn mj-btn-ghost mj-btn-sm" onClick={() => setStatusFilter('all')}>
              {hiddenInactive === 1 ? 'Mostrarla' : 'Mostrarlas'}
            </button>
          </div>
        )}
      </div>

      {createOpen && (
        <CreateUserDialog
          users={users}
          roles={roles}
          branches={branches}
          onClose={() => setCreateOpen(false)}
          onCreated={(created, branchError) => {
            setCreateOpen(false);
            setUsers((prev) => sortUsers([...prev, created]));
            if (branchError) {
              setPageError(
                `Cuenta creada para ${created.name}, pero no se guardaron sus sucursales: ${branchError} Ábrela con «Editar» para asignarlas.`,
              );
            } else {
              setSuccessMsg(`Cuenta creada para ${created.name}. Entrégale su contraseña en persona.`);
            }
          }}
        />
      )}

      {editingUser && (
        <EditUserDialog
          user={editingUser}
          users={users}
          roles={roles}
          branches={branches}
          isSelf={editingUser.id === currentUser.id}
          onClose={() => setEditingUser(null)}
          onSaved={(updated) => {
            setUsers((prev) => sortUsers(prev.map((u) => (u.id === updated.id ? updated : u))));
            setEditingUser(null);
            setSuccessMsg(
              editingUser.active && !updated.active
                ? `La cuenta de ${updated.name} quedó inactiva.`
                : `Datos de ${updated.name} guardados.`,
            );
          }}
        />
      )}

      {passwordUser && (
        <ResetPasswordDialog
          user={passwordUser}
          onClose={() => setPasswordUser(null)}
          onDone={(target) => {
            setPasswordUser(null);
            setSuccessMsg(
              `Contraseña de ${target.name} cambiada. Entrégasela en persona; deberá usarla en su próximo ingreso.`,
            );
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Crear usuario
// ---------------------------------------------------------------------------

interface CreateUserDialogProps {
  users: AdminUser[];
  roles: RoleOption[];
  branches: Branch[];
  onClose: () => void;
  /** branchError: la cuenta se creó pero sus sucursales no se pudieron guardar. */
  onCreated: (user: AdminUser, branchError?: string) => void;
}

function CreateUserDialog({ users, roles, branches, onClose, onCreated }: CreateUserDialogProps) {
  const formRef = useRef<HTMLFormElement | null>(null);
  const [pickedBranchIds, setBranchIds] = useState<number[]>([]);
  // Con una sola sucursal no hay nada que elegir: se asigna esa.
  const branchIds = branches.length === 1 ? [branches[0].id] : pickedBranchIds;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('cashier');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  const dirty = Boolean(name.trim() || email.trim() || password);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    const trimmedName = name.trim().replace(/\s+/g, ' ');
    const cleanEmail = normalizeEmailInput(email);
    const errors: Record<string, string[]> = {};
    if (!trimmedName) errors.name = ['Escribe el nombre de la persona.'];
    if (!cleanEmail) errors.email = ['Escribe el correo con el que ingresará.'];
    else if (!looksLikeEmail(cleanEmail)) errors.email = ['Revisa el correo, por ejemplo ana@cabana.bo.'];
    else if (users.some((u) => u.email.toLowerCase() === cleanEmail)) {
      errors.email = ['Ya existe una cuenta con este correo.'];
    }
    const passwordError = validateNewPassword(password);
    if (passwordError) errors.password = [passwordError];
    if (branches.length > 0 && branchIds.length === 0) {
      errors.branch_ids = ['Marca al menos una sucursal: sin sucursal la persona no puede trabajar.'];
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      focusFirstError(formRef.current, ['name', 'email', 'password', 'branch_ids'].filter((f) => errors[f]));
      return;
    }

    setEmail(cleanEmail);
    setSaving(true);
    try {
      const created = await createAdminUser({
        name: trimmedName,
        email: cleanEmail,
        role,
        password,
      });
      setPassword('');
      if (branchIds.length === 0) {
        onCreated(created);
        return;
      }
      try {
        onCreated(await assignUserBranches(created.id, branchIds));
      } catch (assignErr) {
        onCreated(created, assignErr instanceof ApiError ? assignErr.message : 'Error de conexión.');
      }
    } catch (err) {
      // La contraseña se conserva para que la persona corrija solo el campo con error.
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        if (Object.keys(err.fieldErrors).length === 0) setError(err.message);
        window.setTimeout(
          () => focusFirstError(formRef.current, ['name', 'email', 'role', 'password'].filter((f) => err.fieldErrors[f])),
          0,
        );
      } else {
        setError('No se pudo crear la cuenta. Intenta de nuevo.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminDialog
      titleId="modal-create-user-title"
      title="Nuevo usuario"
      onClose={onClose}
      busy={saving}
      dirty={dirty}
    >
      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />

      <form ref={formRef} className="mj-form-grid" onSubmit={handleSubmit} noValidate>
        <div className="mj-field">
          <label className="mj-label" htmlFor="create-user-name">
            Nombre completo
          </label>
          <input
            id="create-user-name"
            data-field="name"
            type="text"
            className={`mj-input ${fieldErrors.name ? 'has-error' : ''}`}
            placeholder="Ana Flores"
            value={name}
            maxLength={NAME_MAX}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            disabled={saving}
            aria-invalid={Boolean(fieldErrors.name)}
          />
          <FieldErrors messages={fieldErrors.name} />
        </div>

        <div className="mj-form-row-2">
          <div className="mj-field">
            <label className="mj-label" htmlFor="create-user-email">
              Correo electrónico
            </label>
            <input
              id="create-user-email"
              data-field="email"
              type="email"
              inputMode="email"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              className={`mj-input ${fieldErrors.email ? 'has-error' : ''}`}
              placeholder="ana@cabana.bo"
              value={email}
              maxLength={EMAIL_MAX}
              onChange={(e) => setEmail(normalizeEmailInput(e.target.value))}
              disabled={saving}
              aria-invalid={Boolean(fieldErrors.email)}
            />
            <FieldErrors messages={fieldErrors.email} />
          </div>

          <div className="mj-field">
            <label className="mj-label" htmlFor="create-user-role">
              Rol
            </label>
            <select
              id="create-user-role"
              data-field="role"
              className={`mj-select ${fieldErrors.role ? 'has-error' : ''}`}
              value={role}
              onChange={(e) => setRole(e.target.value)}
              disabled={saving}
            >
              {roles.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.name}
                </option>
              ))}
            </select>
            <FieldErrors messages={fieldErrors.role} />
          </div>
        </div>

        <PasswordField
          id="create-user-password"
          label="Contraseña inicial"
          value={password}
          onChange={setPassword}
          show={showPassword}
          onToggleShow={() => setShowPassword((v) => !v)}
          disabled={saving}
          errors={fieldErrors.password}
          hint="Mínimo 12 caracteres. Entrégala en persona; no se guarda en el navegador."
        />

        {branches.length !== 1 && (
          <BranchPicker
            branches={branches}
            value={branchIds}
            onChange={(ids) => {
              setBranchIds(ids);
              setFieldErrors((prev) => ({ ...prev, branch_ids: [] }));
            }}
            disabled={saving}
            errors={fieldErrors.branch_ids?.length ? fieldErrors.branch_ids : undefined}
          />
        )}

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
            {saving ? 'Creando cuenta…' : 'Crear usuario'}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}

interface PasswordFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  show: boolean;
  onToggleShow?: () => void;
  disabled: boolean;
  errors?: string[];
  hint?: string;
  field?: string;
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  show,
  onToggleShow,
  disabled,
  errors,
  hint,
  field = 'password',
}: PasswordFieldProps) {
  return (
    <div className="mj-field">
      <label className="mj-label" htmlFor={id}>
        {label}
      </label>
      <div className="mj-input-wrap">
        <input
          id={id}
          data-field={field}
          type={show ? 'text' : 'password'}
          className={`mj-input ${errors ? 'has-error' : ''}`}
          style={onToggleShow ? { paddingRight: 84 } : undefined}
          autoComplete="new-password"
          value={value}
          maxLength={72}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          aria-invalid={Boolean(errors)}
        />
        {onToggleShow && (
          <button type="button" className="mj-input-suffix-btn" onClick={onToggleShow}>
            {show ? 'Ocultar' : 'Mostrar'}
          </button>
        )}
      </div>
      {hint && <span className="mj-field-hint">{hint}</span>}
      <FieldErrors messages={errors} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Editar usuario
// ---------------------------------------------------------------------------

interface EditUserDialogProps {
  user: AdminUser;
  users: AdminUser[];
  roles: RoleOption[];
  branches: Branch[];
  isSelf: boolean;
  onClose: () => void;
  onSaved: (user: AdminUser) => void;
}

function EditUserDialog({ user, users, roles, branches, isSelf, onClose, onSaved }: EditUserDialogProps) {
  const formRef = useRef<HTMLFormElement | null>(null);
  const [branchIds, setBranchIds] = useState<number[]>(user.branch_ids);
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [role, setRole] = useState(roleKeyOf(user));
  const branchesChanged = !sameIds(branchIds, user.branch_ids);
  const [active, setActive] = useState(user.active);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  const dataChanged =
    name !== user.name || email !== user.email || role !== roleKeyOf(user) || active !== user.active;
  const dirty = dataChanged || branchesChanged;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    const trimmedName = name.trim().replace(/\s+/g, ' ');
    const cleanEmail = normalizeEmailInput(email);
    const errors: Record<string, string[]> = {};
    if (!trimmedName) errors.name = ['Escribe el nombre de la persona.'];
    if (!cleanEmail) errors.email = ['Escribe el correo con el que ingresa.'];
    else if (!looksLikeEmail(cleanEmail)) errors.email = ['Revisa el correo, por ejemplo ana@cabana.bo.'];
    else if (users.some((u) => u.id !== user.id && u.email.toLowerCase() === cleanEmail)) {
      errors.email = ['Ya existe otra cuenta con este correo.'];
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      focusFirstError(formRef.current, ['name', 'email'].filter((f) => errors[f]));
      return;
    }

    if (user.active && !active) {
      const ok = window.confirm(
        `¿Desactivar la cuenta de ${trimmedName}? No podrá ingresar hasta que la vuelvas a activar.`,
      );
      if (!ok) return;
    }

    if (branchesChanged && branchIds.length === 0) {
      const ok = window.confirm(
        `¿Quitarle todas las sucursales a ${trimmedName}? No podrá trabajar en ninguna hasta que le asignes una.`,
      );
      if (!ok) return;
    }

    setSaving(true);
    try {
      let updated = user;
      if (dataChanged) {
        updated = await updateAdminUser(user.id, {
          name: trimmedName,
          email: cleanEmail,
          role,
          active,
        });
      }
      if (branchesChanged) updated = await assignUserBranches(user.id, branchIds);
      onSaved(updated);
    } catch (err) {
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        // Las reglas de la cuenta (caja abierta, último administrador) no son de un campo: van arriba.
        const accountError = err.fieldErrors.user?.[0];
        if (accountError || Object.keys(err.fieldErrors).length === 0) setError(accountError ?? err.message);
      } else {
        setError('No se pudieron guardar los cambios. Intenta de nuevo.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminDialog
      titleId="modal-edit-user-title"
      title="Editar usuario"
      onClose={onClose}
      busy={saving}
      dirty={dirty}
    >
      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />

      {isSelf && (
        <FeedbackBanner
          kind="info"
          message="Es tu propia cuenta: no puedes quitarte el rol de administrador ni desactivarla."
        />
      )}

      <form ref={formRef} className="mj-form-grid" onSubmit={handleSubmit} noValidate>
        <div className="mj-field">
          <label className="mj-label" htmlFor="edit-user-name">
            Nombre completo
          </label>
          <input
            id="edit-user-name"
            data-field="name"
            type="text"
            className={`mj-input ${fieldErrors.name ? 'has-error' : ''}`}
            value={name}
            maxLength={NAME_MAX}
            onChange={(e) => setName(e.target.value)}
            disabled={saving}
            aria-invalid={Boolean(fieldErrors.name)}
          />
          <FieldErrors messages={fieldErrors.name} />
        </div>

        <div className="mj-field">
          <label className="mj-label" htmlFor="edit-user-email">
            Correo electrónico
          </label>
          <input
            id="edit-user-email"
            data-field="email"
            type="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            className={`mj-input ${fieldErrors.email ? 'has-error' : ''}`}
            value={email}
            maxLength={EMAIL_MAX}
            onChange={(e) => setEmail(normalizeEmailInput(e.target.value))}
            disabled={saving}
            aria-invalid={Boolean(fieldErrors.email)}
          />
          <FieldErrors messages={fieldErrors.email} />
        </div>

        <div className="mj-form-row-2">
          <div className="mj-field">
            <label className="mj-label" htmlFor="edit-user-role">
              Rol
            </label>
            <select
              id="edit-user-role"
              className={`mj-select ${fieldErrors.role ? 'has-error' : ''}`}
              value={role}
              onChange={(e) => setRole(e.target.value)}
              disabled={saving || isSelf}
            >
              {roles.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.name}
                </option>
              ))}
            </select>
            <FieldErrors messages={fieldErrors.role} />
          </div>

          <div className="mj-field">
            <label className="mj-label" htmlFor="edit-user-active">
              Acceso
            </label>
            <select
              id="edit-user-active"
              className={`mj-select ${fieldErrors.active ? 'has-error' : ''}`}
              value={active ? 'true' : 'false'}
              onChange={(e) => setActive(e.target.value === 'true')}
              disabled={saving || isSelf}
            >
              <option value="true">Activo</option>
              <option value="false">Inactivo</option>
            </select>
            <FieldErrors messages={fieldErrors.active} />
          </div>
        </div>

        <BranchPicker
          branches={branches}
          value={branchIds}
          onChange={setBranchIds}
          disabled={saving}
          errors={fieldErrors.branch_ids}
        />

        <span className="mj-field-hint">
          Si la persona tiene una caja abierta, ciérrala antes de cambiar su rol, desactivarla o
          quitarle esa sucursal.
        </span>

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
            {saving ? 'Guardando…' : 'Guardar cambios'}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}

// ---------------------------------------------------------------------------
// Restablecer contraseña
// ---------------------------------------------------------------------------

interface ResetPasswordDialogProps {
  user: AdminUser;
  onClose: () => void;
  onDone: (user: AdminUser) => void;
}

function ResetPasswordDialog({ user, onClose, onDone }: ResetPasswordDialogProps) {
  const formRef = useRef<HTMLFormElement | null>(null);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  const dirty = Boolean(password || confirmation);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const errors: Record<string, string[]> = {};
    const passwordError = validateNewPassword(password);
    if (passwordError) errors.password = [passwordError];
    else if (confirmation !== password) errors.password_confirmation = ['Las dos contraseñas no coinciden.'];
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      focusFirstError(formRef.current, ['password', 'password_confirmation'].filter((f) => errors[f]));
      return;
    }

    setSaving(true);
    try {
      await resetAdminUserPassword(user.id, password);
      setPassword('');
      setConfirmation('');
      onDone(user);
    } catch (err) {
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        if (Object.keys(err.fieldErrors).length === 0) setError(err.message);
      } else {
        setError('No se pudo cambiar la contraseña. Intenta de nuevo.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminDialog
      titleId="modal-reset-password-title"
      title="Restablecer contraseña"
      onClose={onClose}
      busy={saving}
      dirty={dirty}
    >
      <p className="mj-people-dialog-lead">
        Nueva contraseña para <strong>{user.name}</strong> ({user.email}).
      </p>

      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />

      <form ref={formRef} className="mj-form-grid" onSubmit={handleSubmit} noValidate>
        <PasswordField
          id="reset-password-new"
          label="Nueva contraseña"
          value={password}
          onChange={setPassword}
          show={show}
          onToggleShow={() => setShow((v) => !v)}
          disabled={saving}
          errors={fieldErrors.password}
          hint="Mínimo 12 caracteres."
        />
        <PasswordField
          id="reset-password-confirm"
          label="Repite la contraseña"
          field="password_confirmation"
          value={confirmation}
          onChange={setConfirmation}
          show={show}
          disabled={saving}
          errors={fieldErrors.password_confirmation}
        />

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
            <KeyIcon />
            <span>{saving ? 'Guardando…' : 'Cambiar contraseña'}</span>
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}
