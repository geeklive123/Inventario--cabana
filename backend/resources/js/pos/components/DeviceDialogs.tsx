import { useEffect, useState } from 'react';
import { ApiError } from '../api/errors';
import {
  disablePush,
  enablePush,
  getPushSettings,
  pushSupport,
  readPush,
  savePushTopics,
  sendTestPush,
  type PushSettings,
  type PushTopic,
  type PushTopics,
} from '../utils/push';
import { AdminDialog } from './AdminDialog';
import { FeedbackBanner } from './FeedbackBanner';

/** iPhone y iPad no dejan poner un botón que instale: hay que mostrar los pasos. */
export function InstallHelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <AdminDialog titleId="install-title" title="Instalar en tu iPhone o iPad" onClose={onClose} className="mj-device-dialog">
      <ol className="mj-steps">
        <li>
          Toca <strong>Compartir</strong> en el navegador (el cuadrado con una flecha hacia arriba).
        </li>
        <li>
          Elige <strong>Agregar a inicio</strong>.
        </li>
        <li>
          Toca <strong>Agregar</strong> y abre «Cabana» desde la pantalla de inicio.
        </li>
      </ol>
    </AdminDialog>
  );
}

const TOPIC_TEXT: Record<PushTopic, [string, string]> = {
  qr_review: ['Cobro QR por revisar', 'Un pago quedó sin confirmar y bloquea la caja.'],
  cash_difference: ['Caja cerrada con diferencia', 'Faltó o sobró efectivo al cerrar un turno.'],
  out_of_stock: ['Producto agotado', 'Una venta se llevó las últimas unidades.'],
};

const SUPPORT_TEXT: Record<Exclude<ReturnType<typeof pushSupport>, 'ok'>, string> = {
  'ios-install':
    'En iPhone y iPad los avisos llegan solo a la app instalada. Usa «Instalar app», ábrela desde la pantalla de inicio y actívalos ahí.',
  https: 'Los avisos solo funcionan cuando el sistema se abre con una dirección https.',
  unsupported: 'Este navegador no puede recibir avisos. Prueba con Chrome, Edge o Firefox.',
};

/** Avisos en este equipo: activarlos, elegir cuáles y probarlos. */
export function PushDialog({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState<PushSettings | null>(null);
  const [active, setActive] = useState<PushTopics | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const support = pushSupport();

  const fail = (err: unknown) =>
    setError(err instanceof ApiError || err instanceof Error ? err.message : 'No se pudo completar. Inténtalo de nuevo.');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const loaded = await getPushSettings();
        const current = loaded.public_key ? await readPush(loaded.public_key) : null;
        if (cancelled) return;
        setSettings(loaded);
        setActive(current);
      } catch (err) {
        if (!cancelled) fail(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      setSuccess(await action());
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const key = settings?.public_key ?? null;
  const topics = settings?.topics ?? [];
  const unavailable =
    support !== 'ok'
      ? SUPPORT_TEXT[support]
      : settings && !key
        ? 'Los avisos todavía no están configurados en el servidor.'
        : settings && topics.length === 0
          ? 'Tu rol no tiene activas las secciones que envían avisos.'
          : null;

  return (
    <AdminDialog titleId="push-title" title="Avisos en este equipo" onClose={onClose} busy={busy} className="mj-device-dialog">
      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      <FeedbackBanner kind="success" message={success} onDismiss={() => setSuccess(null)} />
      {loading ? (
        <p className="mj-field-hint">Cargando…</p>
      ) : unavailable ? (
        <p>{unavailable}</p>
      ) : key ? (
        <>
          <p className="mj-device-lead">
            {active
              ? 'Te llegan aunque la app esté cerrada. Elige cuáles quieres recibir aquí.'
              : 'Te llegarán aunque la app esté cerrada, de las sucursales que tienes asignadas.'}
          </p>
          <ul className="mj-push-topics">
            {topics.map((topic) => (
              <li key={topic}>
                <label>
                  {active && (
                    <input
                      type="checkbox"
                      checked={active[topic] !== false}
                      disabled={busy}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        void run(async () => {
                          setActive(await savePushTopics(key, { ...active, [topic]: checked }));
                          return null;
                        });
                      }}
                    />
                  )}
                  <span>
                    <strong>{TOPIC_TEXT[topic][0]}</strong>
                    <small>{TOPIC_TEXT[topic][1]}</small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="mj-device-actions">
            {active ? (
              <>
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await disablePush();
                      setActive(null);
                      return 'Este equipo ya no recibirá avisos.';
                    })
                  }
                >
                  Apagar avisos
                </button>
                <button
                  type="button"
                  className="mj-btn mj-btn-primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await sendTestPush();
                      return 'Aviso enviado. Si no aparece, revisa que el equipo no esté en «No molestar».';
                    })
                  }
                >
                  Enviar uno de prueba
                </button>
              </>
            ) : (
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    setActive(await enablePush(key));
                    return 'Listo. Este equipo recibirá los avisos.';
                  })
                }
              >
                {busy ? 'Activando…' : 'Activar avisos'}
              </button>
            )}
          </div>
          {active && <p className="mj-field-hint">Si cierras sesión en este equipo, los avisos se apagan.</p>}
        </>
      ) : null}
    </AdminDialog>
  );
}
