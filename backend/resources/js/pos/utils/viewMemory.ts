import { useLayoutEffect, useState } from 'react';

/**
 * Memoria de las pantallas: pestaña, filtros, página y precios a medio editar quedan como se
 * dejaron al ir a otra sección y volver. Vive solo en la página abierta: recargar o cerrar sesión
 * la vacía. Los datos (precios, stock, ventas) no se guardan aquí, se consultan de nuevo.
 * No usar para contraseñas ni claves.
 */
const views = new Map<string, unknown>();
let ownerId: number | null = null;

/** Lo que depende de la sucursal activa: al cambiarla deja de valer. */
const BRANCH_KEYS = ['products.page', 'reports.page', 'reports.register', 'reports.cashier', 'qr.page', 'qrShift.'];

export function peekView<T>(key: string): T | undefined {
  return views.get(key) as T | undefined;
}

export function rememberView(key: string, value: unknown): void {
  views.set(key, value);
}

/** Olvida todo lo que empiece con esos prefijos; sin prefijos, olvida todo. */
export function forgetViews(...prefixes: string[]): void {
  if (prefixes.length === 0) {
    views.clear();
    return;
  }
  for (const key of [...views.keys()]) {
    if (prefixes.some((prefix) => key.startsWith(prefix))) views.delete(key);
  }
}

export function forgetBranchViews(): void {
  forgetViews(...BRANCH_KEYS);
}

/** Si la sesión venció y vuelve la misma persona, conserva lo suyo; si entra otra, empieza de cero. */
export function claimViews(userId: number): void {
  if (ownerId !== null && ownerId !== userId) views.clear();
  ownerId = userId;
}

/** Como `useState`, pero recuerda el valor al salir de la pantalla y volver. */
export function useRemembered<T>(key: string, initial: T | (() => T), options: { ignoreSaved?: boolean } = {}) {
  const state = useState<T>(() => {
    if (!options.ignoreSaved && views.has(key)) return views.get(key) as T;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  const value = state[0];
  useLayoutEffect(() => {
    views.set(key, value);
  }, [key, value]);
  return state;
}

/** Productos con precios cambiados en «Edición masiva» que todavía no se guardaron. */
export const PENDING_PRICES_KEY = 'bulk.pendingCount';

export function pendingPriceCount(): number {
  return peekView<number>(PENDING_PRICES_KEY) ?? 0;
}
