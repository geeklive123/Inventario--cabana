import { describe, expect, it } from 'vitest';
import type { AppScreen } from '../types/api';
import { navOwner, normalizeScreen } from '../utils/screens';

describe('normalizeScreen — qué pantalla ve cada rol', () => {
  it('«Mi caja» ya no existe: siempre lleva a Vender (o al Panel para administración)', () => {
    expect(normalizeScreen('workstation', 'cashier')).toBe('pos');
    expect(normalizeScreen('workstation', 'admin')).toBe('dashboard');
  });

  it('la cajera empieza en Vender y no tiene Panel ni Reportes', () => {
    expect(normalizeScreen('dashboard', 'cashier')).toBe('pos');
    expect(normalizeScreen('admin-reports', 'cashier')).toBe('catalog-products');
  });

  it('la cajera conserva sus pantallas de trabajo', () => {
    const own: AppScreen[] = ['pos', 'cash-sessions', 'catalog-products', 'inventory'];
    for (const screen of own) expect(normalizeScreen(screen, 'cashier')).toBe(screen);
  });

  it('administración no vende ni tiene turno de caja', () => {
    expect(normalizeScreen('pos', 'admin')).toBe('dashboard');
    expect(normalizeScreen('cash-sessions', 'admin')).toBe('admin-reports');
  });

  it('administración puede llegar a Vender solo para resolver un cobro pendiente', () => {
    expect(normalizeScreen('pos', 'admin', true)).toBe('pos');
    expect(normalizeScreen('workstation', 'admin', true)).toBe('pos');
  });

  it('administración conserva sus pantallas propias', () => {
    const own: AppScreen[] = [
      'dashboard',
      'admin-reports',
      'admin-products',
      'admin-users',
      'admin-branches',
      'admin-registers',
    ];
    for (const screen of own) expect(normalizeScreen(screen, 'admin')).toBe(screen);
  });

  it('para administración Inventario vive dentro de Productos', () => {
    expect(normalizeScreen('inventory', 'admin')).toBe('admin-products');
    expect(normalizeScreen('inventory', 'cashier')).toBe('inventory');
  });

  it('las sucursales de cada persona se eligen en Usuarios', () => {
    expect(normalizeScreen('admin-assignments', 'admin')).toBe('admin-users');
  });

  it('para administración «Precios y stock por sucursal» quedó dentro de Productos', () => {
    expect(normalizeScreen('catalog-products', 'admin')).toBe('admin-products');
    expect(normalizeScreen('catalog-products', 'cashier')).toBe('catalog-products');
  });
});

describe('navOwner — qué entrada del menú se marca', () => {
  it('las pantallas que se abren desde otra marcan la de origen', () => {
    expect(navOwner('admin-registers', true)).toBe('admin-branches');
    expect(navOwner('admin-assignments', true)).toBe('admin-users');
    expect(navOwner('workstation', false)).toBe('pos');
  });

  it('el stock de un producto pertenece a Productos para los dos roles', () => {
    expect(navOwner('inventory', false)).toBe('catalog-products');
    expect(navOwner('inventory', true)).toBe('admin-products');
  });

  it('«Precios y stock por sucursal» se abre desde Productos en administración', () => {
    expect(navOwner('catalog-products', true)).toBe('admin-products');
    expect(navOwner('catalog-products', false)).toBe('catalog-products');
  });

  it('el resto de pantallas se marcan a sí mismas', () => {
    expect(navOwner('dashboard', true)).toBe('dashboard');
    expect(navOwner('cash-sessions', false)).toBe('cash-sessions');
  });
});
