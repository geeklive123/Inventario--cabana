import type { AppScreen, MeResponse } from '../types/api';

/**
 * Pantallas que se fusionaron con otra o que un rol no usa. Se siguen aceptando (enlaces
 * internos, pantalla guardada tras recargar) pero llevan a la pantalla que cumple esa función.
 * - «Mi caja» vive dentro de «Vender»: sin caja abierta, Vender muestra las cajas para abrir una.
 * - La cajera no tiene panel ni reportes propios: empieza en Vender y consulta stock en Productos.
 * - Para administración, «Inventario» vive dentro de «Productos»: cada producto muestra su
 *   stock y su kárdex en la misma ficha.
 * - La administración supervisa las cajas pero no vende: si alguien de administración atiende
 *   una caja, entra con una cuenta de cajera. Solo se le deja llegar a Vender para resolver un
 *   cobro pendiente de verificar en este navegador.
 */
export const INVENTORY_ALLOWED_SCREENS: ReadonlySet<AppScreen> = new Set([
  'admin-products',
  'admin-bulk-prices',
  'admin-product-labels',
]);

export function normalizeScreen(
  screen: AppScreen,
  role: MeResponse['role'],
  hasPendingSale = false,
): AppScreen {
  if (screen === 'workstation') screen = 'pos';
  // Recepciones, Conteo físico y Traslados se quitaron: el stock se corrige en la ficha del producto.
  if (screen === 'admin-receipts' || screen === 'admin-stock-count' || screen === 'admin-transfers') {
    screen = role === 'cashier' ? 'pos' : 'admin-products';
  }
  if (role === 'admin') {
    if (screen === 'pos' && !hasPendingSale) return 'dashboard';
    if (screen === 'cash-sessions') return 'admin-reports';
    // Productos e Inventario son una sola vista para administración.
    if (screen === 'inventory') return 'admin-products';
    // Las sucursales de cada persona se eligen en su propio formulario de Usuarios.
    if (screen === 'admin-assignments') return 'admin-users';
    // «Precios y stock por sucursal» quedó dentro de Productos (columna de stock y ficha).
    if (screen === 'catalog-products') return 'admin-products';
    // «Migración de catálogo» se eliminó: el catálogo ya está cargado; los productos se crean en Productos.
    if (screen === 'admin-catalog-imports') return 'admin-products';
    return screen;
  }
  // Almacén solo crea y edita productos.
  if (role === 'warehouse') return 'admin-products';
  if (role === 'inventory') {
    if (screen === 'inventory' || screen === 'catalog-products') return 'admin-products';
    return INVENTORY_ALLOWED_SCREENS.has(screen) ? screen : 'admin-products';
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
    case 'admin-bulk-prices':
    case 'admin-product-labels':
      return 'admin-products';
    case 'admin-bank-settings':
      return 'admin-qr-incidents';
    case 'inventory':
      return isAdmin ? 'admin-products' : 'catalog-products';
    case 'catalog-products':
      return isAdmin ? 'admin-products' : 'catalog-products';
    default:
      return screen;
  }
}
