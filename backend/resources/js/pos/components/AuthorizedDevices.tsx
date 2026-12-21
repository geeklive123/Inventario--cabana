import React, { useCallback, useEffect, useState } from 'react';
import { authorizeThisDevice, listPosDevices, revokePosDevice } from '../api/client';
import { ApiError } from '../api/errors';
import type { PosDevice } from '../types/api';
import { FeedbackBanner } from './FeedbackBanner';

const dateFormat = new Intl.DateTimeFormat('es-BO', { day: '2-digit', month: 'short', year: 'numeric' });

/**
 * Cajas desde las que las cajeras pueden entrar con PIN. Un equipo solo se autoriza desde él mismo:
 * el administrador entra en la caja, escribe su nombre y la deja habilitada.
 */
export function AuthorizedDevices() {
  const [devices, setDevices] = useState<PosDevice[] | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [revokingId, setRevokingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setDevices(await listPosDevices());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudieron cargar los equipos.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const current = devices?.find((d) => d.is_current) ?? null;

  async function authorize(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Escribe un nombre para reconocer este equipo, por ejemplo «Caja 1 Central».');
      return;
    }
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const device = await authorizeThisDevice(trimmed);
      setName('');
      setSuccess(`Este equipo quedó autorizado como «${device.name}». Las cajeras ya pueden entrar aquí con PIN.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo autorizar este equipo.');
    } finally {
      setSaving(false);
    }
  }

  async function revoke(device: PosDevice) {
    const warning = device.is_current
      ? `¿Quitar la autorización de este equipo («${device.name}»)? Aquí ya no se podrá entrar con PIN.`
      : `¿Quitar la autorización de «${device.name}»? En ese equipo ya no se podrá entrar con PIN.`;
    if (!window.confirm(warning)) return;
    setRevokingId(device.id);
    setError(null);
    setSuccess(null);
    try {
      await revokePosDevice(device.id);
      setSuccess(`«${device.name}» ya no está autorizado.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo quitar la autorización.');
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <section className="mj-card mj-devices" aria-labelledby="devices-title">
      <div className="mj-devices-head">
        <div>
          <h2 id="devices-title" className="mj-devices-title">
            Equipos autorizados para PIN
          </h2>
          <p className="mj-field-hint">
            Las cajeras con PIN solo pueden entrar así desde estos equipos. En cualquier otro deben usar su
            correo y contraseña.
          </p>
        </div>
      </div>

      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      <FeedbackBanner kind="success" message={success} onDismiss={() => setSuccess(null)} />

      {current ? (
        <p className="mj-devices-current">
          Estás en <strong>{current.name}</strong>, que ya está autorizado.
        </p>
      ) : (
        <form className="mj-devices-form" onSubmit={authorize} noValidate>
          <div className="mj-field">
            <label className="mj-label" htmlFor="device-name">
              Autorizar este equipo
            </label>
            <input
              id="device-name"
              className="mj-input"
              placeholder="Ej. Caja 1 Central"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={saving}
            />
          </div>
          <button type="submit" className="mj-btn mj-btn-secondary" disabled={saving}>
            {saving ? 'Autorizando…' : 'Autorizar este equipo'}
          </button>
        </form>
      )}

      {devices === null ? (
        <p className="mj-field-hint">Cargando equipos…</p>
      ) : devices.length === 0 ? (
        <p className="mj-field-hint">Todavía no hay equipos autorizados.</p>
      ) : (
        <ul className="mj-devices-list">
          {devices.map((d) => (
            <li key={d.id}>
              <div>
                <span className="mj-devices-name">
                  {d.name}
                  {d.is_current && <span className="mj-badge mj-badge-neutral">Este equipo</span>}
                </span>
                <span className="mj-devices-meta">
                  Autorizado {dateFormat.format(new Date(d.created_at))}
                  {d.created_by_name ? ` por ${d.created_by_name}` : ''}
                  {' · '}
                  {d.last_used_at
                    ? `último ingreso con PIN ${dateFormat.format(new Date(d.last_used_at))}`
                    : 'sin ingresos con PIN'}
                </span>
              </div>
              <button
                type="button"
                className="mj-btn mj-btn-ghost mj-btn-sm"
                onClick={() => void revoke(d)}
                disabled={revokingId === d.id}
              >
                {revokingId === d.id ? 'Quitando…' : 'Quitar'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
