import { useSyncExternalStore } from 'react';

/** Hay una venta a medias en Punto de venta: no es momento de ofrecer una actualización. */
let inProgress = false;
const listeners = new Set<() => void>();

export function setSaleInProgress(value: boolean): void {
  if (inProgress === value) return;
  inProgress = value;
  listeners.forEach((listener) => listener());
}

export function useSaleInProgress(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => inProgress,
  );
}
