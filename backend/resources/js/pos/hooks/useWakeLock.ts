import { useEffect } from 'react';

/** Mantiene la pantalla encendida mientras `active`. Donde el navegador no lo permite, no hace nada. */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let finished = false;

    async function acquire() {
      if (finished || document.visibilityState === 'hidden' || (lock && !lock.released)) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (finished) void next.release();
        else lock = next;
      } catch {
        // Batería baja o permiso negado: la pantalla sigue su comportamiento normal.
      }
    }

    // El sistema lo suelta al cambiar de app: se pide de nuevo al volver.
    const onVisible = () => void acquire();
    void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      finished = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}
