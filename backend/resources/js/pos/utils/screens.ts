import type { AppScreen, MeResponse } from '../types/api';
import { sectionForScreen, sectionsOf } from './roleSections';

/**
 * Pantallas que se fusionaron con otra o que un rol no usa. Se siguen aceptando (enlaces
 * internos, pantalla guardada tras recargar) pero llevan a la pantalla que cumple esa función.
 * - «Mi caja» vive dentro de «Vender»: sin caja abierta, Vender muestra las cajas para abrir una.
 * - La cajera no tiene panel ni reportes propios: empieza en Vender y consulta stock en Productos.
 * - Para administración, «Inventario» vive dentro de «Productos»: cada producto muestra su
 *   stock y su kárdex en la misma ficha.
 * - La administración supervisa las cajas pero no vende, salvo que se active «Punto de venta» en
 *   «Usuarios y roles». Sin eso solo llega a Vender para terminar un cobro pendiente o cerrar su caja.
 * - Cada rol ve solo las vistas que tenga activas (ver roleSections.ts).
 */
const CATALOG_ROLE_SCREENS: ReadonlySet<AppScreen> = new Set([
  'admin-products',
  'admin-bulk-prices',
  'admin-product-labels',
  'admin-reports',
  'admin-exchange-rates',
  'admin-audit-log',
]);

/** `mustFinishSale`: tiene un cobro pendiente o su caja abierta; puede volver a Vender para terminarlo. */
export function normalizeScreen(
  requested: AppScreen,
  role: MeResponse['role'],
  mustFinishSale = false,
  sections: readonly string[] = sectionsOf({ role }),
): AppScreen {
  const screen = mergedScreen(requested, role);
  const section = sectionForScreen(screen, role);
  if (section === null || sections.includes(section) || (screen === 'pos' && mustFinishSale)) return screen;
  if (role === 'cashier') return 'pos';
  return role === 'admin' && sections.includes('dashboard') ? 'dashboard' : 'admin-products';
}

function mergedScreen(screen: AppScreen, role: MeResponse['role']): AppScreen {
  if (screen === 'workstation') screen = 'pos';
  // Recepciones, Conteo físico y Traslados se quitaron: el stock se corrige en la ficha del producto.
  if (screen === 'admin-receipts' || screen === 'admin-stock-count' || screen === 'admin-transfers') {
    screen = role === 'cashier' ? 'pos' : 'admin-products';
  }
  if (role === 'admin') {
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
  // Almacén trabaja en Productos y en las vistas que tengan activas.
  if (role === 'warehouse') return CATALOG_ROLE_SCREENS.has(screen) ? screen : 'admin-products';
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
    case 'qr-payments':
      return isAdmin ? 'admin-qr-incidents' : screen;
    case 'inventory':
      return isAdmin ? 'admin-products' : 'catalog-products';
    case 'catalog-products':
      return isAdmin ? 'admin-products' : 'catalog-products';
    default:
      return screen;
  }
}
