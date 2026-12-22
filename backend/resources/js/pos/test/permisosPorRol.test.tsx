import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { normalizeScreen } from '../utils/screens';

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

let me: Record<string, unknown>;
let states: Record<string, Record<string, boolean>>;
let customName: string | null;
let openRegister: boolean;
let users: Array<Record<string, unknown>>;
let sent: Array<[string, string, unknown]>;

const cell = (enabled: boolean, locked = false) => ({ enabled, locked, note: locked ? 'No disponible para este rol.' : null });

function matrix() {
  const column = (key: string, id: number | null, name: string, base: string, base_name: string) => ({
    key, id, name, base, base_name,
    users_count: users.filter((u) => (id === null ? u.role === base && !u.custom_role_id : u.custom_role_id === id)).length,
    changed: id === null && states[key].pos === true && base === 'admin',
    cells: { pos: base === 'admin' ? cell(states[key].pos) : cell(true, true), 'audit-log': cell(states[key]['audit-log']) },
  });
  return {
    views: [
      { key: 'pos', label: 'Punto de venta', description: 'Abrir una caja y cobrar.' },
      { key: 'audit-log', label: 'Bitácora', description: 'Ver quién cambió qué y cuándo.' },
    ],
    roles: [
      column('admin', null, 'Administrador', 'admin', 'Administrador'),
      column('cashier', null, 'Cajera', 'cashier', 'Cajera'),
      ...(customName ? [column('custom-7', 7, customName, 'cashier', 'Cajera')] : []),
    ],
  };
}

beforeEach(() => {
  sent = [];
  customName = null;
  openRegister = false;
  states = { admin: { pos: false, 'audit-log': true }, cashier: { 'audit-log': false } };
  users = [{ id: 2, name: 'Ana Ficticia', email: 'ana@example.test', role: 'cashier', active: true, branch_ids: [1] }];
  me = { id: 1, name: 'Persona ficticia', email: 'p@example.test', role: 'admin', has_open_register: false };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (method !== 'GET') sent.push([method, url, body]);
    if (url === '/api/csrf') return json({ csrf_token: 't' });
    if (url === '/api/me') {
      const own = Object.keys(states.admin).filter((key) => states.admin[key]);
      return json({ sections: ['catalog', 'users', 'dashboard', ...own], ...me });
    }
    if (url === '/api/pos-capabilities') return json({});
    if (url === '/api/admin/role-sections/reset') {
      states.admin = { pos: false, 'audit-log': true };
      return json(matrix());
    }
    if (url === '/api/admin/role-sections') {
      if (method === 'PUT') states[body.role][body.section] = body.enabled;
      return json(matrix());
    }
    if (url === '/api/admin/roles') {
      customName = body.name;
      states['custom-7'] = { ...states[body.base] };
      return json(matrix(), 201);
    }
    if (url === '/api/admin/roles/7') {
      customName = method === 'DELETE' ? null : body.name;
      return json(matrix());
    }
    if (url === '/api/admin/users/2') {
      if (openRegister) return json({ message: 'x', errors: { user: ['No se puede cambiar el rol con una caja abierta.'] } }, 422);
      users[0] = { ...users[0], custom_role_id: 7, role_name: customName };
      return json(users[0]);
    }
    if (url === '/api/admin/users') return json(users);
    if (url === '/api/branches' || url === '/api/admin/branches') return json([{ id: 1, name: 'Central' }]);
    return json({}, 404);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

const open = async (hash: string) => {
  window.history.replaceState(null, '', `/#/${hash}`);
  render(<App />);
  return within((await screen.findAllByRole('navigation'))[0]);
};

describe('Usuarios y roles', () => {
  it('activa una vista, el menú propio cambia sin recargar y restablecer la deshace', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const nav = await open('usuarios');
    expect(nav.getByRole('button', { name: 'Usuarios y roles' })).toBeInTheDocument();
    expect(nav.queryByRole('button', { name: 'Punto de venta' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('tab', { name: 'Roles' }));
    const toggle = await screen.findByRole('switch', { name: 'Punto de venta para Administrador' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    // La cajera siempre cobra: esa celda no es un interruptor.
    expect(screen.queryByRole('switch', { name: 'Punto de venta para Cajera' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restablecer roles base' })).toBeDisabled();

    fireEvent.click(toggle);
    expect(await nav.findByRole('button', { name: 'Punto de venta' })).toBeInTheDocument();
    expect(sent).toEqual([['PUT', '/api/admin/role-sections', { role: 'admin', section: 'pos', enabled: true }]]);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Restablecer roles base' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Restablecer roles base' }));
    await waitFor(() => expect(nav.queryByRole('button', { name: 'Punto de venta' })).not.toBeInTheDocument());
    expect(toggle).toHaveAttribute('aria-checked', 'false');
  });

  it('crea un rol propio, lo ajusta y lo asigna a una cuenta', async () => {
    await open('usuarios');
    fireEvent.click(await screen.findByRole('tab', { name: 'Roles' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Nuevo rol' }));
    fireEvent.change(screen.getByLabelText('Nombre del rol'), { target: { value: 'Supervisora' } });
    fireEvent.change(screen.getByLabelText('Parte de'), { target: { value: 'cashier' } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear rol' }));
    fireEvent.click(await screen.findByRole('switch', { name: 'Bitácora para Supervisora' }));
    await waitFor(() =>
      expect(sent).toContainEqual(['PUT', '/api/admin/role-sections', { role: 'custom-7', section: 'audit-log', enabled: true }]),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Cuentas' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    fireEvent.change(document.getElementById('edit-user-role')!, { target: { value: 'custom-7' } });
    fireEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    expect(await screen.findByText('Supervisora', { selector: '.mj-badge' })).toBeInTheDocument();
    expect(sent.at(-1)).toEqual([
      'PUT', '/api/admin/users/2', { name: 'Ana Ficticia', email: 'ana@example.test', role: 'custom-7', active: true },
    ]);
  });

  it('dice por qué no se puede cambiar el rol de quien tiene la caja abierta', async () => {
    openRegister = true;
    await open('usuarios');
    fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    fireEvent.change(document.getElementById('edit-user-role')!, { target: { value: 'warehouse' } });
    fireEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    expect(await screen.findByText('No se puede cambiar el rol con una caja abierta.')).toBeInTheDocument();
  });

  it('elimina un rol sin cuentas y no deja eliminar uno en uso', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    customName = 'Supervisora';
    states['custom-7'] = { 'audit-log': true };
    users[0].custom_role_id = 7;
    await open('usuarios');
    fireEvent.click(await screen.findByRole('tab', { name: 'Roles' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Editar el rol Supervisora' }));
    expect(screen.getByRole('button', { name: 'Eliminar rol' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    users[0].custom_role_id = null;
    fireEvent.click(screen.getByRole('tab', { name: 'Cuentas' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Roles' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Editar el rol Supervisora' }));
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar rol' }));
    await waitFor(() => expect(screen.queryByText('Supervisora')).not.toBeInTheDocument());
    expect(sent.at(-1)?.slice(0, 2)).toEqual(['DELETE', '/api/admin/roles/7']);
  });

  it('administración con su caja abierta conserva Punto de venta para cerrarla', async () => {
    me.has_open_register = true;
    const nav = await open('usuarios');
    expect(nav.getByRole('button', { name: 'Punto de venta' })).toBeInTheDocument();
  });

  it('el menú muestra solo las vistas activas y el nombre del rol propio', async () => {
    me = { ...me, role: 'warehouse', role_name: 'Jefa de depósito', sections: ['catalog', 'audit-log'] };
    const nav = await open('productos');
    expect(nav.getByRole('button', { name: 'Bitácora' })).toBeInTheDocument();
    expect(nav.queryByRole('button', { name: 'Tipos de cambio' })).not.toBeInTheDocument();
    expect(nav.queryByRole('button', { name: 'Reportes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edición masiva de precios' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Jefa de depósito').length).toBeGreaterThan(0);
  });

  it('un enlace guardado no abre una vista apagada', () => {
    expect(normalizeScreen('pos', 'admin')).toBe('dashboard');
    expect(normalizeScreen('pos', 'admin', true)).toBe('pos');
    expect(normalizeScreen('pos', 'admin', false, ['pos'])).toBe('pos');
    expect(normalizeScreen('admin-print', 'admin', false, ['dashboard'])).toBe('dashboard');
    expect(normalizeScreen('dashboard', 'admin', false, ['catalog'])).toBe('admin-products');
    expect(normalizeScreen('admin-users', 'admin', false, ['catalog', 'dashboard'])).toBe('dashboard');
    expect(normalizeScreen('admin-reports', 'warehouse')).toBe('admin-products');
    expect(normalizeScreen('admin-reports', 'warehouse', false, ['reports'])).toBe('admin-reports');
    expect(normalizeScreen('admin-users', 'warehouse', true, ['users'])).toBe('admin-products');
    expect(normalizeScreen('pos', 'warehouse', true, ['product-labels'])).toBe('admin-products');
    expect(normalizeScreen('admin-product-labels', 'warehouse', false, ['product-labels'])).toBe('admin-product-labels');
    expect(normalizeScreen('qr-payments', 'cashier', false, ['pos'])).toBe('pos');
    expect(normalizeScreen('admin-audit-log', 'cashier')).toBe('pos');
    expect(normalizeScreen('admin-audit-log', 'cashier', false, ['pos', 'audit-log'])).toBe('admin-audit-log');
  });
});
