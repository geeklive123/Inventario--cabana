/**
 * Guardián de navegación: las pantallas con trabajo sin guardar (hoja masiva, formularios
 * abiertos) se registran aquí y el menú pide confirmación antes de salir.
 *
 * Uso en una pantalla:
 *   useEffect(() => {
 *     setNavigationGuard('admin-products', dirty ? 'Tienes un producto sin guardar. ¿Salir y descartarlo?' : null);
 *     return () => setNavigationGuard('admin-products', null);
 *   }, [dirty]);
 *
 * El carrito del POS NO se registra: se conserva solo (ver utils/cartDraft.ts).
 */
const guards = new Map<string, string>();

export function setNavigationGuard(key: string, message: string | null): void {
  if (message) guards.set(key, message);
  else guards.delete(key);
}

/** Devuelve true si se puede navegar (no hay cambios pendientes o la persona confirmó). */
export function confirmNavigation(): boolean {
  if (guards.size === 0) return true;
  const message = Array.from(guards.values())[0];
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
  const ok = window.confirm(message);
  if (ok) guards.clear();
  return ok;
}

export function hasNavigationGuards(): boolean {
  return guards.size > 0;
}
