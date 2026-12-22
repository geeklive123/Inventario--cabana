import type { AppScreen, MeResponse } from '../types/api';

/**
 * Dirección de cada pantalla (`#/reportes`, `#/productos/123`). Permite usar el botón Atrás,
 * recargar en el mismo lugar y guardar un enlace.
 */
const PATHS: Partial<Record<AppScreen, string>> = {
  dashboard: 'panel',
  pos: 'vender',
  'qr-payments': 'pagos-qr-caja',
  'cash-sessions': 'mi-turno',
  inventory: 'stock',
  'admin-exchange-rates': 'tipos-de-cambio',
  'admin-bulk-prices': 'precios-masivos',
  'admin-product-labels': 'categorias-marcas',
  'admin-receipts': 'recepciones',
  'admin-stock-count': 'conteo',
  'admin-transfers': 'traslados',
  'admin-reports': 'reportes',
  'admin-qr-incidents': 'cobros-qr',
  'admin-print': 'impresion',
  'admin-bank-settings': 'banco',
  'admin-users': 'usuarios',
  'admin-branches': 'sucursales',
  'admin-registers': 'cajas',
  'admin-audit-log': 'bitacora',
};

export interface AppRoute {
  screen: AppScreen;
  /** Producto abierto en Productos (solo administración). */
  productId: number | null;
}

export function routeToHash({ screen, productId }: AppRoute): string {
  if (screen === 'admin-products' || screen === 'catalog-products') {
    return screen === 'admin-products' && productId !== null ? `#/productos/${productId}` : '#/productos';
  }
  return `#/${PATHS[screen] ?? 'panel'}`;
}

/** null si la dirección no corresponde a ninguna pantalla. */
export function hashToRoute(hash: string, role: MeResponse['role']): AppRoute | null {
  const match = /^#\/([a-z-]+)(?:\/(\d{1,15}))?$/.exec(hash);
  if (!match) return null;
  const [, path, id] = match;
  if (path === 'productos') {
    // Almacén no abre la ficha con stock y kárdex: usa el detalle de la lista.
    if (role === 'warehouse') return { screen: 'admin-products', productId: null };
    return role === 'admin' || role === 'inventory'
      ? { screen: 'admin-products', productId: id ? Number(id) : null }
      : { screen: 'catalog-products', productId: null };
  }
  const entry = Object.entries(PATHS).find(([, value]) => value === path);
  return entry && !id ? { screen: entry[0] as AppScreen, productId: null } : null;
}
