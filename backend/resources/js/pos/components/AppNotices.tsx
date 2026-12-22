import { useEffect, useRef, useState } from 'react';
import { confirmNavigation } from '../utils/navigationGuard';
import { useSaleInProgress } from '../utils/saleInProgress';
import { useServerStatus, watchServer } from '../utils/serverStatus';
import { AlertIcon, CheckCircleIcon, RefreshIcon } from './Icons';

const RECOVERED_MS = 3_000;
const SNOOZE_MS = 60 * 60_000;

/** Franja fija bajo la barra superior: corte de conexión o versión nueva. Nunca las dos a la vez. */
export function AppNotices() {
  const { connection, newVersion } = useServerStatus();
  const selling = useSaleInProgress();
  const [recovered, setRecovered] = useState(false);
  const [snoozed, setSnoozed] = useState(false);
  const wasDown = useRef(false);

  useEffect(() => watchServer(), []);

  useEffect(() => {
    if (connection !== 'ok') {
      wasDown.current = true;
      setRecovered(false);
      return;
    }
    if (!wasDown.current) return;
    wasDown.current = false;
    setRecovered(true);
    const timer = window.setTimeout(() => setRecovered(false), RECOVERED_MS);
    return () => window.clearTimeout(timer);
  }, [connection]);

  useEffect(() => {
    if (!snoozed) return;
    const timer = window.setTimeout(() => setSnoozed(false), SNOOZE_MS);
    return () => window.clearTimeout(timer);
  }, [snoozed]);

  const down = connection !== 'ok';
  const showVersion = !down && !recovered && newVersion && !selling && !snoozed;

  return (
    <div className="mj-notice-slot" role="status" aria-live="polite">
      {down && (
        <div className="mj-notice is-down">
          <AlertIcon size={18} />
          <span>
            <strong>{connection === 'no-internet' ? 'Sin internet.' : 'Sin conexión con el sistema.'}</strong> Espera a que
            vuelva para cobrar o guardar.
          </span>
        </div>
      )}
      {recovered && (
        <div className="mj-notice is-ok">
          <CheckCircleIcon size={18} />
          <span>Conexión recuperada</span>
        </div>
      )}
      {showVersion && (
        <div className="mj-notice is-version">
          <RefreshIcon size={18} />
          <span>Hay una versión nueva del sistema.</span>
          <button
            type="button"
            className="mj-notice-btn"
            onClick={() => {
              if (confirmNavigation()) window.location.reload();
            }}
          >
            Actualizar
          </button>
          <button type="button" className="mj-notice-btn is-quiet" onClick={() => setSnoozed(true)}>
            Más tarde
          </button>
        </div>
      )}
    </div>
  );
}
