import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AdminUsersScreen } from '../screens/AdminUsersScreen';
import { hashToRoute } from '../utils/route';
import { normalizeScreen } from '../utils/screens';

const PRODUCT = {
  id: 42,
  sku: '00451',
  factory_code: null,
  name: 'Camión de madera',
  description: null,
  category: 'Vehículos',
  brand: null,
  cost_cents: 500,
  retail_cents: 1000,
  wholesale_cents: 800,
  image_urls: [],
  sell_unit: true,
  sell_dozen: false,
  sell_box: false,
  units_per_box: null,
  active: true,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('Rol Almacén', () => {
  let forbidden: string[];

  beforeEach(() => {
    forbidden = [];
    window.history.replaceState(null, '', '/#/productos/42');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/csrf') return json({ csrf_token: 't' });
        if (url === '/api/me')
          return json({ id: 7, name: 'Alma Cen', email: 'almacen@example.test', role: 'warehouse' });
        if (url === '/api/pos-capabilities') return json({});
        if (url === '/api/admin/product-categories') return json([]);
        if (url.startsWith('/api/admin/exchange-rates')) return json({ rates: null }, 500);
        if (url === '/api/admin/products/42') return json(PRODUCT);
        if (url.startsWith('/api/admin/products?'))
          return json({ data: [PRODUCT], current_page: 1, per_page: 25, total: 1, last_page: 1 });
        // Igual que el servidor: todo lo demás está prohibido para este rol.
        forbidden.push(url);
        return json({ message: 'Forbidden' }, 403);
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
    sessionStorage.clear();
  });

  it('lleva cualquier pantalla a Productos', () => {
    for (const target of ['dashboard', 'pos', 'inventory', 'admin-bulk-prices', 'admin-receipts', 'admin-users'] as const) {
      expect(normalizeScreen(target, 'warehouse')).toBe('admin-products');
    }
    expect(hashToRoute('#/productos/42', 'warehouse')).toEqual({ screen: 'admin-products', productId: null });
  });

  it('solo muestra Productos con crear y editar, sin stock, caja ni pedidos prohibidos', async () => {
    render(<App />);
    expect(await screen.findByText('Camión de madera')).toBeInTheDocument();

    expect(screen.getAllByText('Almacén').length).toBeGreaterThan(0);
    for (const label of ['Punto de venta', 'Mi turno', 'Recepciones', 'Traslados', 'Usuarios', 'Tipos de cambio', 'Edición masiva de precios', 'Sin caja abierta']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
    // Edición masiva es una pestaña de Productos para los demás roles.
    expect(screen.queryByText(/Edición masiva/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Filtrar por stock')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nuevo producto' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Editar Camión de madera' }));
    expect(await screen.findByLabelText('SKU *')).toHaveValue('00451');
    expect(forbidden).toEqual([]);
  });

  it('la cuenta de almacén se crea sin sucursal; la de cajera la sigue exigiendo', async () => {
    const posts: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/csrf') return json({ csrf_token: 't' });
        if (init?.method && init.method !== 'GET') {
          posts.push(`${init.method} ${url} ${String(init.body)}`);
          return json({ id: 9, name: 'Alma Cen', email: 'alma@example.test', role: 'warehouse', active: true, branch_ids: [] }, 201);
        }
        if (url === '/api/admin/branches') return json([{ id: 1, name: 'Central' }, { id: 2, name: 'Norte' }]);
        return json([]);
      }),
    );
    render(<AdminUsersScreen currentUser={{ id: 1, name: 'Admin', email: 'a@example.test', role: 'admin' }} />);
    fireEvent.click((await screen.findAllByRole('button', { name: /Nuevo usuario/ }))[0]);
    fireEvent.change(screen.getByLabelText('Nombre completo'), { target: { value: 'Alma Cen' } });
    fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: 'alma@example.test' } });
    fireEvent.change(document.querySelector('[data-field="password"]')!, { target: { value: 'ClaveSeguraAlmacen2026!' } });
    const form = document.querySelector('form.mj-form-grid')!;

    fireEvent.submit(form);
    expect(await screen.findByText(/Marca al menos una sucursal/)).toBeInTheDocument();
    expect(posts).toEqual([]);

    fireEvent.change(document.getElementById('create-user-role')!, { target: { value: 'warehouse' } });
    expect(document.querySelector('[data-field="branch_ids"]')).toBeNull();
    fireEvent.submit(form);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toContain('"role":"warehouse"');
    expect(await screen.findByText('No necesita sucursal')).toBeInTheDocument();
  });

  it('agrega varios productos solo al catálogo, sin elegir sucursal ni stock', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Agregar varios' }));
    await waitFor(() => expect(screen.getAllByText('Sin stock inicial').length).toBeGreaterThan(0));
    expect(document.getElementById('bulk-branch-select')).toBeNull();
    expect(forbidden).toEqual([]);
  });
});
