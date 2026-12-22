import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Sprint 03 — Consulta de inventario, Kárdex sin duplicar modalidad y permisos de cajera', () => {
  it('distingue Sin configurar, Controlado e Ilimitado sin cantidades inventadas, muestra Venta #ID y separa mode-changes de movements', async () => {
    const inventoryList = [
      {
        branch_id: 1,
        product_id: 201,
        sku: 'DEMO-001',
        name: 'Bloques Magnéticos 64 pzs',
        active: true,
        configured: true,
        mode: 'controlled',
        units: 9,
        label: '9',
      },
      {
        branch_id: 1,
        product_id: 202,
        sku: 'DEMO-002',
        name: 'Burbujero Espacial',
        active: true,
        configured: true,
        mode: 'unlimited',
        units: null,
        label: 'Ilimitado',
      },
      {
        branch_id: 1,
        product_id: 203,
        sku: 'NUEVO-03',
        name: 'Tren Eléctrico Clásico',
        active: true,
        configured: false,
        mode: null,
        units: null,
        label: 'Sin configurar',
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/me') {
          return jsonResponse({
            id: 2,
            name: 'Cajera Inventario',
            email: 'cajera1.demo@example.test',
            role: 'cashier',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-s3-cashier' });
        }
        if (url === '/api/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        }
        if (url.startsWith('/api/registers?branch_id=1')) {
          return jsonResponse([{ id: 5, name: 'Caja 1', is_open: false, my_session_id: null }]);
        }
        if (url.startsWith('/api/catalog/products?')) {
          return jsonResponse({
            data: inventoryList.map((item) => ({
              id: item.product_id,
              sku: item.sku,
              factory_code: null,
              name: item.name,
              description: null,
              category: null,
              brand: null,
              image_urls: [],
              retail_cents: 1200,
              wholesale_cents: 1000,
              sell_unit: true,
              sell_dozen: false,
              sell_box: false,
              units_per_box: null,
              active: item.active,
              stock_mode: item.mode ?? 'controlled',
              stock_units: item.units ?? 0,
              stock_label: item.label,
              stock_configured: item.configured,
            })),
            current_page: 1,
            per_page: 25,
            total: 3,
            last_page: 1,
          });
        }
        if (url.startsWith('/api/branches/1/inventory?')) {
          return jsonResponse({
            data: inventoryList,
            current_page: 1,
            per_page: 25,
            total: 3,
            last_page: 1,
          });
        }
        if (url === '/api/branches/1/stocks/202') {
          return jsonResponse({
            branch_id: 1,
            product_id: 202,
            configured: true,
            mode: 'unlimited',
            units: null,
            label: 'Ilimitado',
          });
        }
        if (url.startsWith('/api/branches/1/stocks/202/movements?')) {
          return jsonResponse({
            data: [
              {
                id: 902,
                branch_id: 1,
                product_id: 202,
                user_id: 2,
                sale_id: 404,
                type: 'sale',
                reason: 'Venta en efectivo',
                mode_before: 'unlimited',
                mode_after: 'unlimited',
                units_before: null,
                units_after: null,
                delta_units: null,
                quantity_units: 3,
                created_at: '2026-12-19T19:40:00Z',
              },
              {
                id: 901,
                branch_id: 1,
                product_id: 202,
                user_id: 1,
                sale_id: null,
                type: 'mode_change',
                reason: 'Campaña navideña',
                mode_before: 'controlled',
                mode_after: 'unlimited',
                units_before: 12,
                units_after: null,
                delta_units: null,
                quantity_units: null,
                created_at: '2026-12-19T18:00:00Z',
              },
            ],
            current_page: 1,
            per_page: 15,
            total: 2,
            last_page: 1,
          });
        }
        if (url.startsWith('/api/branches/1/stocks/202/sales?')) {
          return jsonResponse({
            data: [
              {
                sale_line_id: 71,
                sale_id: 404,
                register_session_id: 18,
                user_id: 2,
                register_id: 5,
                sku: 'DEMO-002',
                name: 'Burbujero Espacial',
                units: 3,
                unit_price_cents: 1200,
                subtotal_cents: 3600,
                payment_method: 'cash',
                created_at: '2026-12-19T19:40:00Z',
              },
            ],
            current_page: 1,
            per_page: 15,
            total: 1,
            last_page: 1,
          });
        }
        if (url.startsWith('/api/branches/1/stocks/202/mode-changes?')) {
          return jsonResponse({
            data: [
              {
                id: 31,
                branch_id: 1,
                product_id: 202,
                user_id: 1,
                previous_mode: 'controlled',
                new_mode: 'unlimited',
                physical_units: null,
                created_at: '2026-12-19T18:00:00Z',
              },
              {
                id: 12,
                branch_id: 1,
                product_id: 202,
                user_id: 1,
                previous_mode: 'unlimited',
                new_mode: 'controlled',
                physical_units: 12,
                created_at: '2026-12-10T10:00:00Z',
              },
            ],
            current_page: 1,
            per_page: 15,
            total: 2,
            last_page: 1,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^(Elige tu caja|Nueva venta)$/ })).toBeInTheDocument();
    });

    // La cajera no tiene entrada «Inventario» en el menú: consulta el stock desde Productos
    expect(screen.queryByRole('button', { name: /^Inventario$/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Productos$/i }));

    await waitFor(() => {
      expect(screen.getByText('Bloques Magnéticos 64 pzs')).toBeInTheDocument();
      expect(screen.getByText('Burbujero Espacial')).toBeInTheDocument();
      expect(screen.getByText('Tren Eléctrico Clásico')).toBeInTheDocument();
    });

    // Verificar los 3 estados diferenciados en la tabla
    expect(screen.getByText('9 unidades')).toBeInTheDocument();
    expect(screen.getAllByText('Ilimitado').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Sin configurar').length).toBeGreaterThan(0);

    // Abrir stock e historial del producto ilimitado (DEMO-002)
    const stockButtons = screen.getAllByRole('button', { name: /^Ver stock$/ });
    fireEvent.click(stockButtons[1]);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Stock e historial' })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Volver a Productos/ })).toBeInTheDocument();

    const detailPanel = await screen.findByLabelText('Inventario de Burbujero Espacial');

    // Modo consulta para cajera: no aparecen botones de escritura administrativa
    expect(within(detailPanel).getByText(/Solo consulta/i)).toBeInTheDocument();
    expect(
      within(detailPanel).queryByRole('button', { name: /Guardar movimiento/i }),
    ).not.toBeInTheDocument();
    expect(
      within(detailPanel).queryByRole('button', { name: /Cambiar a Stock controlado/i }),
    ).not.toBeInTheDocument();

    // Venta en modo ilimitado muestra unidades vendidas, Venta #404 e Ilimitado -> Ilimitado (sin inventar 0 u.)
    expect(within(detailPanel).getByText('3 u. vendidas')).toBeInTheDocument();
    expect(within(detailPanel).getByText('Ilimitado → Ilimitado')).toBeInTheDocument();
    expect(within(detailPanel).getByRole('button', { name: 'Venta #404' })).toBeInTheDocument();

    // Al pulsar "Venta #404" salta a la pestaña de Ventas históricas mostrando Caja 1 (#5)
    fireEvent.click(within(detailPanel).getByRole('button', { name: 'Venta #404' }));
    await waitFor(() => {
      expect(within(detailPanel).getByText('Caja 1')).toBeInTheDocument();
    });

    // En Bitácora de modalidad, identifica el evento compartido con Kárdex sin sumarlo al contador de Kárdex (2 y 2 separados)
    const modeTab = within(detailPanel).getByRole('tab', { name: /Cambios de control/i });
    fireEvent.click(modeTab);
    await waitFor(() => {
      expect(
        within(detailPanel).getByText('También en Movimientos'),
      ).toBeInTheDocument();
      expect(within(detailPanel).getByText('Registro anterior')).toBeInTheDocument();
    });
  });
});

describe('Sprint 03 — Configuración inicial, entradas, ajustes, conteos y cambio de modalidad por Admin asignado', () => {
  it('envía enteros exactos con motivo en configure, movements y mode, y omite cantidad al pasar a ilimitado', async () => {
    const sentRequests: Array<{ method: string; url: string; body: unknown }> = [];
    const movementKeys: string[] = [];

    let currentStock: {
      branch_id: number;
      product_id: number;
      configured: boolean;
      mode: 'controlled' | 'unlimited' | null;
      units: number | null;
      label: string;
    } = {
      branch_id: 1,
      product_id: 301,
      configured: false,
      mode: null,
      units: null,
      label: 'Sin configurar',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
        if (method !== 'GET') {
          sentRequests.push({ method, url, body: parsedBody });
          if (url.endsWith('/movements')) {
            const headers = (init?.headers ?? {}) as Record<string, string>;
            movementKeys.push(headers['Idempotency-Key'] ?? '');
          }
        }

        if (url === '/api/me') {
          return jsonResponse({
            id: 1,
            name: 'Admin Inventario',
            email: 'admin.demo@example.test',
            role: 'admin',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-s3-admin' });
        }
        if (url === '/api/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Norte' }]);
        }
        if (url === '/api/admin/users') {
          return jsonResponse([
            {
              id: 1,
              name: 'Admin Inventario',
              email: 'admin.demo@example.test',
              role: 'admin',
              active: true,
              branch_ids: [1],
            },
          ]);
        }
        if (url === '/api/admin/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Norte' }]);
        }
        if (url.startsWith('/api/registers?branch_id=1')) {
          return jsonResponse([]);
        }
        if (url.startsWith('/api/admin/products')) {
          const product = {
            id: 301,
            sku: '0301-JUG',
            factory_code: null,
            name: 'Robot Transformable Titan',
            description: null,
            category: null,
            brand: null,
            image_urls: [],
            retail_cents: 12000,
            wholesale_cents: 10000,
            wholesale_min_units: 3,
            sell_unit: true,
            sell_dozen: false,
            sell_box: false,
            units_per_box: null,
            active: true,
            cost_cents: null,
            stock: { ...currentStock, branch_id: 1 },
          };
          if (url.startsWith('/api/admin/products/301')) return jsonResponse(product);
          return jsonResponse({ data: [product], current_page: 1, per_page: 25, total: 1, last_page: 1 });
        }
        if (url.startsWith('/api/branches/1/inventory?')) {
          return jsonResponse({
            data: [
              {
                branch_id: 1,
                product_id: 301,
                sku: '0301-JUG',
                name: 'Robot Transformable Titan',
                active: true,
                configured: currentStock.configured,
                mode: currentStock.mode,
                units: currentStock.units,
                label: currentStock.label,
              },
            ],
            current_page: 1,
            per_page: 25,
            total: 1,
            last_page: 1,
          });
        }
        if (url === '/api/branches/1/stocks/301' && method === 'GET') {
          return jsonResponse(currentStock);
        }
        if (url === '/api/branches/1/stocks/301/configure' && method === 'PUT') {
          const b = parsedBody as { mode: 'controlled' | 'unlimited'; physical_units?: number };
          currentStock = {
            branch_id: 1,
            product_id: 301,
            configured: true,
            mode: b.mode,
            units: b.mode === 'controlled' ? (b.physical_units ?? 0) : null,
            label: b.mode === 'controlled' ? String(b.physical_units ?? 0) : 'Ilimitado',
          };
          return jsonResponse(currentStock, 201);
        }
        if (url === '/api/branches/1/stocks/301/movements' && method === 'POST') {
          const b = parsedBody as { type: string; quantity: number };
          const base = currentStock.units ?? 0;
          const nextUnits = b.type === 'count' ? b.quantity : base + b.quantity;
          currentStock = {
            ...currentStock,
            units: nextUnits,
            label: String(nextUnits),
          };
          return jsonResponse(currentStock, 201);
        }
        if (url === '/api/branches/1/stocks/301/mode' && method === 'PUT') {
          const b = parsedBody as { mode: 'controlled' | 'unlimited'; physical_units?: number };
          currentStock = {
            ...currentStock,
            mode: b.mode,
            units: b.mode === 'controlled' ? (b.physical_units ?? 0) : null,
            label: b.mode === 'controlled' ? String(b.physical_units ?? 0) : 'Ilimitado',
          };
          return new Response(null, { status: 204 });
        }
        if (
          url.includes('/stocks/301/movements?') ||
          url.includes('/stocks/301/sales?') ||
          url.includes('/stocks/301/mode-changes?')
        ) {
          return jsonResponse({
            data: [],
            current_page: 1,
            per_page: 15,
            total: 0,
            last_page: 1,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Panel' })).toBeInTheDocument();
    });

    // Inventario vive dentro de Productos: se abre la ficha del producto.
    fireEvent.click(screen.getAllByRole('button', { name: /^Productos$/i })[0]);

    await waitFor(() => {
      expect(screen.getByText('Robot Transformable Titan')).toBeInTheDocument();
    });

    // 1) Configurar inventario inicial como controlado con 10 unidades
    fireEvent.click(screen.getByRole('button', { name: /Abrir Robot/i }));

    const panel = await screen.findByLabelText('Inventario de Robot Transformable Titan');
    fireEvent.change(within(panel).getByLabelText(/Unidades en tienda/i), {
      target: { value: '10' },
    });
    fireEvent.change(within(panel).getByLabelText(/^Motivo$/i), {
      target: { value: 'Conteo inicial apertura Norte' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: /Guardar stock inicial/i }));

    await waitFor(() => {
      expect(screen.getAllByText('10 unidades').length).toBeGreaterThan(0);
    });

    // 2) Registrar entrada (+5)
    // En la ficha, el formulario se abre al elegir qué registrar.
    fireEvent.click(within(panel).getByRole('radio', { name: /^Entrada$/i }));
    fireEvent.change(within(panel).getByLabelText(/Unidades que entran/i), {
      target: { value: '5' },
    });
    fireEvent.change(within(panel).getByLabelText(/Motivo del movimiento/i), {
      target: { value: 'Recepción lote importación' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: /Guardar movimiento/i }));

    await waitFor(() => {
      expect(screen.getAllByText('15 unidades').length).toBeGreaterThan(0);
    });

    // 3) Registrar ajuste negativo (-3)
    fireEvent.click(within(panel).getByRole('radio', { name: /^Ajuste$/i }));
    fireEvent.click(within(panel).getByRole('radio', { name: /Restar/i }));
    fireEvent.change(within(panel).getByLabelText(/Unidades a restar/i), {
      target: { value: '3' },
    });
    fireEvent.change(within(panel).getByLabelText(/Motivo del movimiento/i), {
      target: { value: 'Merma por empaque roto' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: /Guardar movimiento/i }));

    await waitFor(() => {
      expect(screen.getAllByText('12 unidades').length).toBeGreaterThan(0);
    });

    // 4) Cambiar modalidad a Ilimitado (no debe enviar physical_units)
    fireEvent.click(within(panel).getByRole('button', { name: /Cambiar a ilimitado…/i }));
    fireEvent.change(within(panel).getByLabelText(/Motivo del cambio/i), {
      target: { value: 'Venta libre fin de semana' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: /Cambiar a Ilimitado/i }));

    await waitFor(() => {
      expect(screen.getAllByText('Ilimitado').length).toBeGreaterThan(0);
    });

    expect(sentRequests).toEqual([
      {
        method: 'PUT',
        url: '/api/branches/1/stocks/301/configure',
        body: {
          mode: 'controlled',
          physical_units: 10,
          reason: 'Conteo inicial apertura Norte',
        },
      },
      {
        method: 'POST',
        url: '/api/branches/1/stocks/301/movements',
        body: {
          type: 'entry',
          quantity: 5,
          reason: 'Recepción lote importación',
        },
      },
      {
        method: 'POST',
        url: '/api/branches/1/stocks/301/movements',
        body: {
          type: 'adjustment',
          quantity: -3,
          reason: 'Merma por empaque roto',
        },
      },
      {
        method: 'PUT',
        url: '/api/branches/1/stocks/301/mode',
        body: {
          mode: 'unlimited',
          reason: 'Venta libre fin de semana',
        },
      },
    ]);

    // Cada movimiento viaja con su propia Idempotency-Key válida.
    expect(movementKeys).toHaveLength(2);
    expect(movementKeys[0]).toMatch(/^[a-z0-9][a-z0-9._:-]{15,127}$/);
    expect(movementKeys[1]).toMatch(/^[a-z0-9][a-z0-9._:-]{15,127}$/);
    expect(movementKeys[0]).not.toBe(movementKeys[1]);
  });
});
