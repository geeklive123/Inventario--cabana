import { useEffect, useState } from 'react';
import {
  createCustomRole,
  deleteCustomRole,
  getPosQuickPriceSetting,
  listRoleSections,
  renameCustomRole,
  resetBaseRoles,
  updatePosQuickPriceSetting,
  updateRoleSection,
} from '../api/client';
import { ApiError } from '../api/errors';
import { AdminDialog, PencilIcon } from './AdminDialog';
import { FeedbackBanner } from './FeedbackBanner';
import { PlusIcon, RefreshIcon } from './Icons';
import type {
  PosQuickPriceGlobalSettingResponse,
  RoleColumn,
  RoleMatrix,
  UserRole,
} from '../types/api';
import { formatServerDateTime } from '../utils/datetime';

const errorText = (err: unknown) => (err instanceof ApiError ? err.message : 'No se pudo guardar. Intenta de nuevo.');

interface RoleAccessTableProps {
  /** Cambió algún rol: su nombre, sus permisos o la lista. */
  onChanged?: (matrix: RoleMatrix) => void;
  /** Cambió el interruptor global de capacidades POS. */
  onGlobalSettingChanged?: () => void;
}

/** Vistas del sistema en filas y roles en columnas. Cada interruptor se guarda al tocarlo. */
export function RoleAccessTable({ onChanged, onGlobalSettingChanged }: RoleAccessTableProps) {
  const [matrix, setMatrix] = useState<RoleMatrix | null>(null);
  const [globalQuickPrice, setGlobalQuickPrice] =
    useState<PosQuickPriceGlobalSettingResponse | null>(null);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [dialog, setDialog] = useState<RoleColumn | 'new' | null>(null);

  useEffect(() => {
    listRoleSections()
      .then(setMatrix)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'No se pudieron cargar los roles.'));
    getPosQuickPriceSetting()
      .then(setGlobalQuickPrice)
      .catch(() => {
        // Si un entorno simulado no expone este ajuste, se omite la tarjeta global sin bloquear la matriz de roles.
      });
  }, []);

  async function handleToggleGlobalQuickPrice() {
    if (!globalQuickPrice || savingGlobal) return;
    const nextEnabled = !globalQuickPrice.enabled;
    setSavingGlobal(true);
    setError(null);
    setSuccess(null);
    try {
      const updated = await updatePosQuickPriceSetting(nextEnabled);
      setGlobalQuickPrice(updated);
      setSuccess(
        nextEnabled
          ? 'Interruptor global activado: los roles con permiso «Asignar precios pendientes desde POS» ya pueden cargar precios en USD desde caja.'
          : 'Interruptor global desactivado: ninguna caja podrá asignar precios desde POS.',
      );
      onGlobalSettingChanged?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSavingGlobal(false);
    }
  }

  function apply(next: RoleMatrix, message: string) {
    setMatrix(next);
    setSuccess(message);
    onChanged?.(next);
  }

  async function run(action: () => Promise<RoleMatrix>, message: string) {
    if (saving) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      apply(await action(), message);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  function handleReset() {
    const ok = window.confirm(
      '¿Restablecer los 3 roles base a sus permisos iniciales? Los roles que creaste no cambian.',
    );
    if (ok) void run(resetBaseRoles, 'Los roles base volvieron a sus permisos iniciales.');
  }

  const baseChanged = matrix?.roles.some((role) => role.changed) ?? false;

  return (
    <>
      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      <FeedbackBanner kind="success" message={success} onDismiss={() => setSuccess(null)} />

      {globalQuickPrice !== null && (
        <div className="mj-card" style={{ marginBottom: 14 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ minWidth: 240, flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 15 }}>
                  Interruptor global: Asignación rápida de precios USD desde POS
                </strong>
                <span
                  className={`mj-badge ${
                    globalQuickPrice.enabled ? 'mj-badge-success' : 'mj-badge-neutral'
                  }`}
                >
                  {globalQuickPrice.enabled ? 'Activado globalmente' : 'Desactivado por defecto'}
                </span>
              </div>
              <p className="mj-field-hint" style={{ margin: '4px 0 0' }}>
                Control general independiente de los permisos por rol. Para que una cajera asigne precios pendientes en USD, deben estar activos tanto este interruptor global como el permiso del rol en la tabla inferior. Al desactivarlo, el servidor bloquea nuevas asignaciones de inmediato.
              </p>
              {globalQuickPrice.updated_at && (
                <p className="mj-field-hint" style={{ margin: '4px 0 0', fontSize: 11.5 }}>
                  Último cambio: {formatServerDateTime(globalQuickPrice.updated_at)}
                  {globalQuickPrice.updated_by_user_name
                    ? ` · por ${globalQuickPrice.updated_by_user_name}`
                    : ''}
                </p>
              )}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={globalQuickPrice.enabled}
              aria-label="Interruptor global de asignación rápida de precios USD desde POS"
              className="mj-roles-switch"
              disabled={savingGlobal}
              onClick={() => void handleToggleGlobalQuickPrice()}
            >
              <span
                className={`mj-bulk-switch-track ${globalQuickPrice.enabled ? 'is-on-blue' : ''}`}
                aria-hidden="true"
              >
                <span className="mj-bulk-switch-thumb" />
              </span>
            </button>
          </div>
        </div>
      )}

      <div className="mj-card">
        <div className="mj-roles-bar">
          <p className="mj-field-hint">
            Cada cambio se guarda al instante y vale para todas las cuentas de ese rol. Quien esté dentro lo verá en su menú
            al recargar la página.
          </p>
          <div className="mj-roles-actions">
            <button
              type="button"
              className="mj-btn mj-btn-secondary"
              onClick={handleReset}
              disabled={saving || !baseChanged}
              title={baseChanged ? undefined : 'Los roles base ya tienen sus permisos iniciales'}
            >
              <RefreshIcon />
              <span>Restablecer roles base</span>
            </button>
            <button
              type="button"
              className="mj-btn mj-btn-primary"
              onClick={() => setDialog('new')}
              disabled={saving || matrix === null}
            >
              <PlusIcon />
              <span>Nuevo rol</span>
            </button>
          </div>
        </div>

        {matrix === null ? (
          !error && (
            <div className="mj-empty-state">
              <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
              <p>Cargando roles…</p>
            </div>
          )
        ) : (
          <div className="mj-roles-scroll" tabIndex={0} role="region" aria-label="Vistas por rol">
            <table className="mj-roles-table">
              <thead>
                <tr>
                  <th scope="col">Vista</th>
                  {matrix.roles.map((role) => (
                    <th key={role.key} scope="col">
                      <span className="mj-roles-name">
                        {role.name}
                        {role.id !== null && (
                          <button
                            type="button"
                            className="mj-roles-edit"
                            onClick={() => setDialog(role)}
                            aria-label={`Editar el rol ${role.name}`}
                            title="Cambiar nombre o eliminar"
                          >
                            <PencilIcon size={15} />
                          </button>
                        )}
                      </span>
                      {role.id !== null && <span className="mj-roles-meta">Parte de {role.base_name}</span>}
                      <span className="mj-roles-meta">
                        {role.users_count === 1 ? '1 cuenta' : `${role.users_count} cuentas`}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.views.map((view) => (
                  <tr key={view.key}>
                    <th scope="row">
                      <strong>{view.label}</strong>
                      <span>{view.description}</span>
                    </th>
                    {matrix.roles.map((role) => {
                      const cell = role.cells[view.key];
                      if (cell.locked) {
                        return (
                          <td key={role.key} title={cell.note ?? undefined}>
                            <span className={`mj-roles-fixed ${cell.enabled ? 'is-on' : ''}`} aria-hidden="true">
                              {cell.enabled ? 'Siempre' : '—'}
                            </span>
                            <span className="mj-sr-only">{cell.note}</span>
                          </td>
                        );
                      }
                      return (
                        <td key={role.key}>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={cell.enabled}
                            aria-label={`${view.label} para ${role.name}`}
                            className="mj-roles-switch"
                            disabled={saving}
                            onClick={() =>
                              void run(
                                () => updateRoleSection(role.key, view.key, !cell.enabled),
                                `${role.name}: «${view.label}» ${cell.enabled ? 'apagado' : 'activado'}.`,
                              )
                            }
                          >
                            <span className={`mj-bulk-switch-track ${cell.enabled ? 'is-on-blue' : ''}`} aria-hidden="true">
                              <span className="mj-bulk-switch-thumb" />
                            </span>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mj-field-hint">«Siempre»: el rol no funciona sin esa vista. «—»: ese rol no puede tenerla.</p>
      </div>

      {dialog && matrix && (
        <RoleDialog
          role={dialog === 'new' ? null : dialog}
          bases={matrix.roles.filter((role) => role.id === null)}
          onClose={() => setDialog(null)}
          onDone={(next, message) => {
            setDialog(null);
            setError(null);
            apply(next, message);
          }}
        />
      )}
    </>
  );
}

interface RoleDialogProps {
  /** null: rol nuevo. */
  role: RoleColumn | null;
  bases: RoleColumn[];
  onClose: () => void;
  onDone: (matrix: RoleMatrix, message: string) => void;
}

function RoleDialog({ role, bases, onClose, onDone }: RoleDialogProps) {
  const [name, setName] = useState(role?.name ?? '');
  const [base, setBase] = useState<UserRole>(role?.base ?? 'cashier');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cleanName = name.trim().replace(/\s+/g, ' ');

  async function run(action: () => Promise<RoleMatrix>, message: string) {
    setSaving(true);
    setError(null);
    try {
      onDone(await action(), message);
    } catch (err) {
      const fields = err instanceof ApiError ? Object.values(err.fieldErrors).flat() : [];
      setError(fields[0] ?? errorText(err));
      setSaving(false);
    }
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!cleanName) {
      setError('Escribe el nombre del rol.');
      return;
    }
    if (role?.id != null) {
      const id = role.id;
      void run(() => renameCustomRole(id, cleanName), `El rol ahora se llama «${cleanName}».`);
    } else {
      void run(
        () => createCustomRole(cleanName, base),
        `Rol «${cleanName}» creado. Ajusta sus vistas en la tabla y asígnalo en «Cuentas».`,
      );
    }
  }

  function handleDelete() {
    if (role?.id == null) return;
    const id = role.id;
    if (!window.confirm(`¿Eliminar el rol «${role.name}»?`)) return;
    void run(() => deleteCustomRole(id), `Rol «${role.name}» eliminado.`);
  }

  return (
    <AdminDialog
      titleId="modal-role-title"
      title={role ? 'Editar rol' : 'Nuevo rol'}
      onClose={onClose}
      busy={saving}
      dirty={name !== (role?.name ?? '')}
    >
      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      <form className="mj-form-grid" onSubmit={handleSubmit} noValidate>
        <div className="mj-field">
          <label className="mj-label" htmlFor="role-name">
            Nombre del rol
          </label>
          <input
            id="role-name"
            type="text"
            className="mj-input"
            placeholder="Supervisora de caja"
            value={name}
            maxLength={40}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            disabled={saving}
          />
        </div>
        {!role && (
          <div className="mj-field">
            <label className="mj-label" htmlFor="role-base">
              Parte de
            </label>
            <select
              id="role-base"
              className="mj-select"
              value={base}
              onChange={(e) => setBase(e.target.value as UserRole)}
              disabled={saving}
            >
              {bases.map((b) => (
                <option key={b.key} value={b.base}>
                  {b.name}
                </option>
              ))}
            </select>
            <span className="mj-field-hint">
              Empieza con las mismas vistas y reglas de ese rol. Después cambias sus vistas en la tabla; el rol del que parte
              ya no se puede cambiar.
            </span>
          </div>
        )}
        {role && role.users_count > 0 && (
          <span className="mj-field-hint">
            Para eliminarlo, primero cambia el rol de {role.users_count === 1 ? 'la cuenta que lo usa' : `las ${role.users_count} cuentas que lo usan`}.
          </span>
        )}
        <div className="mj-modal-footer is-sticky">
          {role && (
            <button
              type="button"
              className="mj-btn mj-btn-ghost mj-roles-delete"
              onClick={handleDelete}
              disabled={saving || role.users_count > 0}
            >
              Eliminar rol
            </button>
          )}
          <button type="button" className="mj-btn mj-btn-ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="mj-btn mj-btn-primary" disabled={saving || (role !== null && cleanName === role.name)}>
            {saving ? 'Guardando…' : role ? 'Guardar nombre' : 'Crear rol'}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}
