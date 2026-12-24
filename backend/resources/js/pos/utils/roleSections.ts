import { createContext, useContext } from 'react';
import type { AppScreen, MeResponse, UserRole } from '../types/api';

/** Vistas de cada rol si el servidor no las envía (mismos valores iniciales que RoleSections.php). */
const DEFAULT_SECTIONS: Record<UserRole, readonly string[]> = {
  admin: [
    'catalog', 'edit-prices', 'users', 'dashboard', 'pos-quick-price', 'returns', 'bulk-prices', 'product-labels', 'reports',
    'exchange-rates', 'qr-review', 'branches', 'audit-log', 'print',
  ],
  warehouse: ['catalog', 'product-labels'],
  cashier: ['pos', 'shift', 'qr-payments', 'catalog'],
};

export function sectionsOf(user: Pick<MeResponse, 'role' | 'sections'>): readonly string[] {
  return user.sections ?? DEFAULT_SECTIONS[user.role];
}

const SCREEN_SECTION: Partial<Record<AppScreen, string>> = {
  dashboard: 'dashboard',
  pos: 'pos',
  sales: 'returns',
  'admin-bulk-prices': 'bulk-prices',
  'admin-product-labels': 'product-labels',
  'admin-reports': 'reports',
  'admin-exchange-rates': 'exchange-rates',
  'admin-qr-incidents': 'qr-review',
  'admin-bank-settings': 'qr-review',
  'admin-users': 'users',
  'admin-assignments': 'users',
  'admin-branches': 'branches',
  'admin-registers': 'branches',
  'admin-audit-log': 'audit-log',
  'admin-print': 'print',
};

/** Vista que habilita una pantalla para ese rol, o null si no depende de la tabla de roles. */
export function sectionForScreen(screen: AppScreen, role: UserRole): string | null {
  if (screen === 'qr-payments') return role === 'admin' ? 'qr-review' : 'qr-payments';
  if (role === 'cashier' && (screen === 'catalog-products' || screen === 'inventory')) return 'catalog';
  return SCREEN_SECTION[screen] ?? null;
}

/** Vistas de quien usa la aplicación; null fuera de ella (pruebas aisladas): no se oculta nada. */
export const SectionsContext = createContext<readonly string[] | null>(null);

export function useHasSection(): (section: string) => boolean {
  const sections = useContext(SectionsContext);
  return (section) => sections === null || sections.includes(section);
}
