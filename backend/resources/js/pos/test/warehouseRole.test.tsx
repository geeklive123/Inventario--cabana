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
  let writes: Array<{ method: string; url: string; body: Record<string, unknown> }>;
  let stocks: Array<Record<string, unknown>>;

  beforeEach(() => {
    forbidden = [];
    writes = [];
    stocks = [
      { branch_id: 1, branch_name: 'Central', configured: false, mode: null, units: null, label: 'Sin configurar' },
      { branch_id: 2, branch_name: 'Norte', configured: true, mode: 'controlled', units: 12, label: '12' },
    ];
    window.history.replaceState(null, '', '/#/productos');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/csrf') return json({ csrf_token: 't' });
        if (url === '/api/me')
          return json({ id: 7, name: 'Alma Cen', email: 'almacen@example.test', role: 'warehouse' });
        if (url === '/api/pos-capabilities') return json({});
        if (url === '/api/admin/product-categories') return json([]);
        if (url === '/api/admin/product-labels/brand') return json([]);
        if (url.startsWith('/api/admin/exchange-rates')) return json({ rates: null }, 500);
        if (init?.method && init.method !== 'GET') {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          writes.push({ method: init.method, url, body });
          if (url === '/api/admin/products') return json({ ...PRODUCT, ...body, id: 43, cost_cents: null, retail_cents: null, wholesale_cents: null }, 201);
          if (url === '/api/admin/products/42') return json({ ...PRODUCT, ...body });
          if (/^\/api\/branches\/1\/stocks\/\d+\/movements$/.test(url)) {
            stocks[0] = { ...stocks[0], units: body.quantity, label: String(body.quantity) };
            return json(stocks[0], 201);
          }
          if (/^\/api\/branches\/1\/stocks\/\d+\/configure$/.test(url)) {
            stocks[0] = { ...stocks[0], configured: true, mode: 'controlled', units: body.physical_units, label: String(body.physical_units) };
            return json(stocks[0], 201);
          }
        }
        if (url === '/api/admin/products/42') return json(PRODUCT);
        if (/^\/api\/branches\/1\/stocks\/\d+$/.test(url)) return json(stocks[0]);
        if (/^\/api\/branches\/1\/stocks\/\d+\/(movements|sales|mode-changes)/.test(url))
          return json({ data: [], current_page: 1, per_page: 25, total: 0, last_page: 1 });
        if (/^\/api\/admin\/products\/\d+\/stocks$/.test(url)) return json(stocks);
        if (/^\/api\/admin\/products\/\d+\/audit-logs/.test(url))
          return json({
            data: [{ id: 1, created_at: '2026-12-22 12:00:00', user_id: 1, user_name: 'Ana Admin', action: 'product.updated', subject_type: 'product', subject_id: 42, subject_label: 'Camión', branch_id: null, branch_name: null, changes: [{ field: 'name', from: 'Camión', to: 'Camión de madera' }], meta: {}, ip: null }],
            current_page: 1, per_page: 5, total: 1, last_page: 1,
          });
        if (url === '/api/branches') return json([{ id: 1, name: 'Central' }]);
        if (url.startsWith('/api/branches/1/inventory?'))
          return json({ data: [], current_page: 1, per_page: 25, total: 0, last_page: 1 });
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
    expect(hashToRoute('#/productos/42', 'warehouse')).toEqual({ screen: 'admin-products', productId: 42 });
  });

  it('muestra Productos con su stock, sin precios masivos, caja ni pedidos prohibidos', async () => {
    render(<App />);
    expect(await screen.findByText('Camión de madera')).toBeInTheDocument();

    expect(screen.getAllByText('Almacén').length).toBeGreaterThan(0);
    for (const label of ['Punto de venta', 'Mi turno', 'Recepciones', 'Traslados', 'Usuarios', 'Tipos de cambio', 'Edición masiva de precios', 'Sin caja abierta']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
    // Edición masiva es una pestaña de Productos que este rol tiene apagada; Categorías y marcas la tiene.
    expect(screen.getByRole('button', { name: 'Categorías y marcas' })).toBeInTheDocument();
    expect(screen.queryByText(/Edición masiva/)).not.toBeInTheDocument();
    expect(await screen.findByLabelText('Filtrar por stock')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nuevo producto' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Editar Camión de madera' }));
    expect(await screen.findByLabelText('SKU *')).toHaveValue('00451');
    expect(forbidden).toEqual([]);
  });

  it('muestra costo y precios sin campos para cambiarlos y no los envía al guardar', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Editar Camión de madera' }));
    expect(await screen.findByLabelText('SKU *')).toHaveValue('00451');
    const prices = screen.getByRole('region', { name: 'Costo y precios' });
    expect(prices).toHaveTextContent('Bs. 5.00');
    expect(prices).toHaveTextContent('Bs. 10.00');
    expect(prices).toHaveTextContent('Bs. 8.00');
    expect(prices.querySelector('input')).toBeNull();
    for (const id of ['prod-unit-usd', 'prod-cost-bs', 'prod-retail-bs', 'prod-wholesale-bs', 'prod-wholesale-min']) {
      expect(document.getElementById(id)).toBeNull();
    }

    fireEvent.change(document.getElementById('prod-name')!, { target: { value: 'Camión azul' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body.name).toBe('Camión azul');
    expect(Object.keys(writes[0].body).filter((key) => /cents|pricing|wholesale/.test(key))).toEqual([]);
  });

  it('corrige el stock de un producto ya configurado desde su ficha', async () => {
    stocks[0] = { ...stocks[0], configured: true, mode: 'controlled', units: 24, label: '24' };
    window.history.replaceState(null, '', '/#/productos/42');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Camión de madera' })).toBeInTheDocument();
    expect(await screen.findByText(/Ana Admin/)).toBeInTheDocument();
    expect(screen.queryByText(/Solo consulta/)).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('radio', { name: 'Conteo' }));
    fireEvent.change(document.getElementById('mv-quantity')!, { target: { value: '20' } });
    fireEvent.change(document.getElementById('mv-reason')!, { target: { value: 'Conteo de estante' } });
    fireEvent.submit(document.getElementById('mv-quantity')!.closest('form')!);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      url: '/api/branches/1/stocks/42/movements',
      body: { type: 'count', quantity: 20, reason: 'Conteo de estante' },
    });
    expect(forbidden).toEqual([]);
  });

  it('la cuenta de almacén también exige sucursal, porque carga stock en ella', async () => {
    const posts: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/csrf') return json({ csrf_token: 't' });
        if (init?.method && init.method !== 'GET') {
          posts.push(`${init.method} ${url} ${String(init.body)}`);
          const branch_ids = url.endsWith('/branches') ? [1] : [];
          return json({ id: 9, name: 'Alma Cen', email: 'alma@example.test', role: 'warehouse', active: true, branch_ids }, 201);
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
    fireEvent.change(document.getElementById('create-user-role')!, { target: { value: 'warehouse' } });
    const form = document.querySelector('form.mj-form-grid')!;

    fireEvent.submit(form);
    expect(await screen.findByText(/Marca al menos una sucursal/)).toBeInTheDocument();
    expect(posts).toEqual([]);

    fireEvent.click(screen.getByRole('checkbox', { name: /Central/ }));
    fireEvent.submit(form);
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[0]).toContain('"role":"warehouse"');
    expect(posts[1]).toContain('/api/admin/users/9/branches');
  });

  it('con una sola sucursal la asigna sin mostrar casillas al crear la cuenta', async () => {
    const posts: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/csrf') return json({ csrf_token: 't' });
        if (init?.method && init.method !== 'GET') {
          posts.push(`${init.method} ${url} ${String(init.body)}`);
          return json({ id: 9, name: 'Ana', email: 'ana@example.test', role: 'cashier', active: true, branch_ids: [4] }, 201);
        }
        if (url === '/api/admin/branches') return json([{ id: 4, name: 'Central' }]);
        return json([]);
      }),
    );
    render(<AdminUsersScreen currentUser={{ id: 1, name: 'Admin', email: 'a@example.test', role: 'admin' }} />);
    fireEvent.click((await screen.findAllByRole('button', { name: /Nuevo usuario/ }))[0]);
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Sucursales' })).not.toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Nombre completo'), { target: { value: 'Ana' } });
    fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: 'ana@example.test' } });
    fireEvent.change(document.querySelector('[data-field="password"]')!, { target: { value: 'ClaveSeguraCajera2026!' } });
    fireEvent.submit(document.querySelector('form.mj-form-grid')!);
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]).toContain('/api/admin/users/9/branches');
    expect(posts[1]).toContain('[4]');
  });

  it('agrega varios productos sin precios y con su cantidad de stock', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Agregar varios' }));
    const quantity = await screen.findByLabelText('Cantidad de stock fila 1');
    expect(screen.queryByLabelText(/^Precio unitario USD fila 1/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Mayorista.* fila 1/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ilimitado/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/ilimitado/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Mostrar código de fábrica' }));
    expect(screen.queryByLabelText(/(Costo|Compra).* fila 1/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Código SKU fila 1'), { target: { value: '00999' } });
    fireEvent.change(screen.getByLabelText('Nombre del juguete fila 1'), { target: { value: 'Tren' } });
    // Sin cantidad la fila no se guarda: la carga es una sola vez.
    expect(screen.getByRole('button', { name: 'Guardar productos' })).toBeDisabled();
    fireEvent.change(quantity, { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar 1 producto listo' }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(Object.keys(writes[0].body).filter((key) => /cents|pricing|wholesale/.test(key))).toEqual([]);
    expect(writes[1].body).toMatchObject({ mode: 'controlled', physical_units: 30 });
    expect(forbidden).toEqual([]);
  });

  it('no confunde precios pegados desde Excel con cantidades de stock', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Agregar varios' }));
    const sku = await screen.findByLabelText('Código SKU fila 1');
    const paste = (text: string) => fireEvent.paste(sku, { clipboardData: { files: [], getData: () => text } });

    paste('00999\tTren\tVehículos\t55\t48\t24');
    expect(await screen.findByText(/más columnas/)).toBeInTheDocument();
    expect(sku).toHaveValue('');

    paste('Código\tNombre\tCategoría\tPrecio público\n00999\tTren\tVehículos\t55');
    expect(await screen.findByText(/trae columnas de costo o precio/)).toBeInTheDocument();
    expect(sku).toHaveValue('');

    paste('00999\tTren\tVehículos\t24\n00998\tBarco\tVehículos\t');
    await waitFor(() => expect(sku).toHaveValue('00999'));
    expect(screen.getByLabelText('Cantidad de stock fila 1')).toHaveValue('24');
    expect(screen.getByLabelText('Cantidad de stock fila 2')).toHaveValue('');
  });
});
