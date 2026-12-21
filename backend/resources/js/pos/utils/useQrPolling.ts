import { useEffect, useRef } from 'react';

/** Sondeo interactivo provisional: se pausa ante errores y fuera de la ventana visible. */
export function useQrPolling(enabled: boolean, onCheck: () => void, intervalMs = 15000): void {
  const check = useRef(onCheck);
  useEffect(() => { check.current = onCheck; }, [onCheck]);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) check.current();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [enabled, intervalMs]);
}
