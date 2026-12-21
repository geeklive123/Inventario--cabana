import type { AppScreen, MeResponse } from '../types/api';

/**
 * Pantallas que se fusionaron con otra o que un rol no usa. Se siguen aceptando (enlaces
 * internos, pantalla guardada tras recargar) pero llevan a la pantalla que cumple esa función.
 * - «Mi caja» vive dentro de «Vender»: sin caja abierta, Vender muestra las cajas para abrir una.
 * - La cajera no tiene panel ni reportes propios: empieza en Vender y consulta stock en Productos.
 * - La administración supervisa las cajas pero no vende: si alguien de administración atiende
 *   una caja, entra con una cuenta de cajera. Solo se le deja llegar a Vender para resolver un
 *   cobro pendiente de verificar en este navegador.
 */
export function normalizeScreen(
  screen: AppScreen,
  role: MeResponse['role'],
  hasPendingSale = false,
): AppScreen {
  if (screen === 'workstation') screen = 'pos';
  if (role === 'admin') {
    if (screen === 'pos' && !hasPendingSale) return 'dashboard';
    if (screen === 'cash-sessions') return 'admin-reports';
    return screen;
  }
  if (screen === 'dashboard') return 'pos';
  if (screen === 'admin-reports') return 'catalog-products';
  return screen;
}

/**
 * Pantallas que se abren desde otra y no tienen entrada propia en el menú:
 * se marca la entrada de la pantalla de origen.
 */
export function navOwner(screen: AppScreen, isAdmin: boolean): AppScreen {
  switch (screen) {
    case 'workstation':
      return 'pos';
    case 'admin-registers':
      return 'admin-branches';
    case 'admin-assignments':
      return 'admin-users';
    case 'inventory':
      return isAdmin ? 'inventory' : 'catalog-products';
    case 'catalog-products':
      return isAdmin ? 'admin-products' : 'catalog-products';
    default:
      return screen;
  }
}
