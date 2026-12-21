import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createAdminUser,
  listAdminBranches,
  listAdminUsers,
  resetAdminUserPassword,
  setCashierPin,
  updateAdminUser,
} from '../api/client';
import { ApiError } from '../api/errors';
import { AdminDialog, CloseIcon, KeyIcon, PencilIcon } from '../components/AdminDialog';
import { AuthorizedDevices } from '../components/AuthorizedDevices';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { confirmDiscard } from '../hooks/useDialog';
import { LinkBranchIcon, PlusIcon, RefreshIcon } from '../components/Icons';
import type { AdminUser, Branch, MeResponse, UserRole } from '../types/api';
import { getUtf8ByteLength } from '../utils/money';

interface AdminUsersScreenProps {
  currentUser: MeResponse;
  onAssignBranchesForUser: (userId: number) => void;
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

function RoleBadge({ role }: { role: UserRole }) {
  return (
    <span className={`mj-badge ${role === 'admin' ? 'mj-badge-info' : 'mj-badge-neutral'}`}>
      {role === 'admin' ? 'Administrador' : 'Cajera'}
    </span>
  );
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

export function AdminUsersScreen({ currentUser, onAssignBranchesForUser }: AdminUsersScreenProps) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [lastCreatedUserId, setLastCreatedUserId] = useState<number | null>(null);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [createOpen, setCreateOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const [passwordUser, setPasswordUser] = useState<AdminUser | null>(null);
  const [pinUser, setPinUser] = useState<AdminUser | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [usersList, branchesList] = await Promise.all([listAdminUsers(), listAdminBranches()]);
      setUsers(usersList);
      setBranches(branchesList);
    } catch (err) {
      setPageError(err instanceof ApiError ? err.message : 'No se pudo cargar la lista de usuarios.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const branchMap = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (statusFilter === 'active' && !u.active) return false;
      if (statusFilter === 'inactive' && u.active) return false;
      if (q && !u.name.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [users, search, roleFilter, statusFilter]);

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Usuarios</h1>
          <p className="mj-page-subtitle">
            Crea cuentas para cajeras y administradores, edita sus datos o desactiva el acceso sin
            perder su historial.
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
      </div>

      <FeedbackBanner kind="error" message={pageError} onDismiss={() => setPageError(null)} />

      {successMsg && (
        <div className="mj-banner mj-banner-success" role="status">
          <div className="mj-banner-body mj-people-banner-body">
            <span>{successMsg}</span>
            {lastCreatedUserId && (
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => onAssignBranchesForUser(lastCreatedUserId)}
              >
                <LinkBranchIcon size={16} />
                <span>Asignar sucursales</span>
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
            <CloseIcon size={16} />
          </button>
        </div>
      )}

      <div className="mj-card">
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
            onChange={(e) => setRoleFilter(e.target.value as 'all' | UserRole)}
          >
            <option value="all">Todos los roles</option>
            <option value="admin">Administradores</option>
            <option value="cashier">Cajeras</option>
          </select>

          <select
            className="mj-select mj-people-filter"
            aria-label="Filtrar por estado"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
          >
            <option value="all">Todos los estados</option>
            <option value="active">Activos</option>
            <option value="inactive">Inactivos</option>
          </select>
        </div>

        {loading ? (
          <div className="mj-empty-state">
            <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
            <p>Cargando usuarios…</p>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="mj-empty-state">
            <h3>No se encontraron usuarios</h3>
            <p>Cambia los filtros o crea una cuenta nueva.</p>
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
                        {u.role === 'cashier' && u.has_pin && (
                          <span className="mj-badge mj-badge-neutral">Con PIN</span>
                        )}
                        <span className="mj-people-email">{u.email}</span>
                      </div>
                    </td>
                    <td data-label="Rol">
                      <RoleBadge role={u.role} />
                    </td>
                    <td data-label="Estado">
                      <StatusBadge active={u.active} />
                    </td>
                    <td data-label="Sucursales">
                      {u.branch_ids.length === 0 ? (
                        <span className="mj-people-muted">Sin sucursales</span>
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
                        {u.role === 'cashier' && (
                          <button
                            type="button"
                            className="mj-btn mj-btn-ghost mj-btn-sm"
                            onClick={() => {
                              setSuccessMsg(null);
                              setPinUser(u);
                            }}
                            aria-label={`${u.has_pin ? 'Cambiar' : 'Asignar'} PIN de ${u.name}`}
                          >
                            <span>{u.has_pin ? 'Cambiar PIN' : 'Asignar PIN'}</span>
                          </button>
                        )}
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

      {createOpen && (
        <CreateUserDialog
          users={users}
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => {
            setCreateOpen(false);
            setUsers((prev) => sortUsers([...prev, created]));
            setLastCreatedUserId(created.id);
            setSuccessMsg(
              `Cuenta creada para ${created.name}. Entrégale su contraseña en persona y asígnale sus sucursales.`,
            );
          }}
        />
      )}

      {editingUser && (
        <EditUserDialog
          user={editingUser}
          users={users}
          isSelf={editingUser.id === currentUser.id}
          onClose={() => setEditingUser(null)}
          onSaved={(updated) => {
            setUsers((prev) => sortUsers(prev.map((u) => (u.id === updated.id ? updated : u))));
            setEditingUser(null);
            setLastCreatedUserId(null);
            setSuccessMsg(`Datos de ${updated.name} guardados.`);
          }}
        />
      )}

      {pinUser && (
        <PinDialog
          user={pinUser}
          onClose={() => setPinUser(null)}
          onDone={(target, hasPin) => {
            setPinUser(null);
            setLastCreatedUserId(null);
            setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, has_pin: hasPin } : u)));
            setSuccessMsg(
              hasPin
                ? `PIN de ${target.name} guardado. Ya puede entrar con él desde los equipos autorizados.`
                : `${target.name} ya no tiene PIN: entrará con su correo y contraseña.`,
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
            setLastCreatedUserId(null);
            setSuccessMsg(
              `Contraseña de ${target.name} cambiada. Entrégasela en persona; deberá usarla en su próximo ingreso.`,
            );
          }}
        />
      )}

      <AuthorizedDevices />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Crear usuario
// ---------------------------------------------------------------------------

interface CreateUserDialogProps {
  users: AdminUser[];
  onClose: () => void;
  onCreated: (user: AdminUser) => void;
}

function CreateUserDialog({ users, onClose, onCreated }: CreateUserDialogProps) {
  const formRef = useRef<HTMLFormElement | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('cashier');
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

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      focusFirstError(formRef.current, ['name', 'email', 'password'].filter((f) => errors[f]));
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
      onCreated(created);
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
              onChange={(e) => setRole(e.target.value as UserRole)}
              disabled={saving}
            >
              <option value="cashier">Cajera</option>
              <option value="admin">Administrador</option>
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
  isSelf: boolean;
  onClose: () => void;
  onSaved: (user: AdminUser) => void;
}

function EditUserDialog({ user, users, isSelf, onClose, onSaved }: EditUserDialogProps) {
  const formRef = useRef<HTMLFormElement | null>(null);
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [role, setRole] = useState<UserRole>(user.role);
  const [active, setActive] = useState(user.active);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  const dirty =
    name !== user.name || email !== user.email || role !== user.role || active !== user.active;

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

    setSaving(true);
    try {
      const updated = await updateAdminUser(user.id, {
        name: trimmedName,
        email: cleanEmail,
        role,
        active,
      });
      onSaved(updated);
    } catch (err) {
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        if (Object.keys(err.fieldErrors).length === 0) setError(err.message);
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
              onChange={(e) => setRole(e.target.value as UserRole)}
              disabled={saving || isSelf}
            >
              <option value="cashier">Cajera</option>
              <option value="admin">Administrador</option>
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
              <option value="true">Activo, puede ingresar</option>
              <option value="false">Inactivo, sin acceso</option>
            </select>
            <FieldErrors messages={fieldErrors.active} />
          </div>
        </div>

        <span className="mj-field-hint">
          Si la persona tiene una caja abierta, ciérrala antes de cambiar su rol o desactivarla.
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

// ---------------------------------------------------------------------------
// PIN de cajera
// ---------------------------------------------------------------------------

interface PinDialogProps {
  user: AdminUser;
  onClose: () => void;
  onDone: (user: AdminUser, hasPin: boolean) => void;
}

export function validatePin(pin: string): string | null {
  if (!/^\d{4,6}$/.test(pin)) return 'El PIN debe tener de 4 a 6 números.';
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) {
    return 'Elige un PIN menos obvio: sin números repetidos ni seguidos.';
  }
  return null;
}

function PinDialog({ user, onClose, onDone }: PinDialogProps) {
  const [pin, setPin] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  async function save(next: string | null) {
    setError(null);
    if (next !== null) {
      const problem = validatePin(next);
      setFieldError(problem);
      if (problem) return;
    }
    setSaving(true);
    try {
      const res = await setCashierPin(user.id, next);
      setPin('');
      onDone(user, res.has_pin);
    } catch (err) {
      if (err instanceof ApiError) {
        const msg = err.fieldErrors.pin?.[0];
        if (msg) setFieldError(msg);
        else setError(err.message);
      } else {
        setError('No se pudo guardar el PIN. Intenta de nuevo.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminDialog
      titleId="modal-pin-title"
      title={user.has_pin ? 'Cambiar PIN' : 'Asignar PIN'}
      onClose={onClose}
      busy={saving}
      dirty={pin !== ''}
    >
      <p className="mj-people-dialog-lead">
        PIN para que <strong>{user.name}</strong> entre rápido desde las cajas autorizadas. Fuera de esos
        equipos sigue entrando con su correo.
      </p>
      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      <form
        className="mj-form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          void save(pin);
        }}
        noValidate
      >
        <div className="mj-field">
          <label className="mj-label" htmlFor="user-pin">
            PIN nuevo
          </label>
          <input
            id="user-pin"
            className={`mj-input mj-pin-field ${fieldError ? 'has-error' : ''}`}
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={6}
            value={pin}
            onChange={(e) => {
              setFieldError(null);
              setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
            }}
            disabled={saving}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby="user-pin-hint"
            autoFocus
          />
          <span id="user-pin-hint" className="mj-field-hint">
            De 4 a 6 números, distinto al de las demás cajeras. Entrégaselo en persona.
          </span>
          {fieldError && <span className="mj-field-error">{fieldError}</span>}
        </div>
        <div className="mj-modal-footer is-sticky">
          {user.has_pin && (
            <button
              type="button"
              className="mj-btn mj-btn-ghost"
              onClick={() => {
                if (window.confirm(`¿Quitar el PIN de ${user.name}?`)) void save(null);
              }}
              disabled={saving}
            >
              Quitar PIN
            </button>
          )}
          <button type="button" className="mj-btn mj-btn-ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="mj-btn mj-btn-primary" disabled={saving || pin.length < 4}>
            {saving ? 'Guardando…' : 'Guardar PIN'}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}
