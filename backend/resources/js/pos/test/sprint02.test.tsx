import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Sprint 02 — Catálogo de productos por sucursal y visibilidad para cajera', () => {
  it('muestra disponibilidad controlada, Ilimitado y Sin configurar, preserva SKU exacto y oculta el costo a la cajera', async () => {
    const requestedUrls: string[] = [];

    const demoProducts = [
      {
        id: 101,
        sku: '001A',
        factory_code: 'FAB-778',
        name: 'Pista Acrobática Turbo',
        description: 'Incluye 2 autos metálicos y lanzador doble.',
        category: 'Vehículos',
        brand: 'HotTracks',
        image_urls: ['https://example.test/pista-1.jpg', 'https://example.test/pista-2.jpg'],
        retail_cents: 4500,
        wholesale_cents: 3800,
        sell_unit: true,
        sell_dozen: true,
        sell_box: true,
        units_per_box: 6,
        stock_mode: 'controlled',
        stock_units: 14,
        stock_label: '14',
        stock_configured: true,
      },
      {
        id: 102,
        sku: 'DEMO-002',
        factory_code: null,
        name: 'Pelota Saltarina Galaxia',
        description: null,
        category: 'Exterior',
        brand: 'Bouncy',
        image_urls: [],
        retail_cents: 1500,
        wholesale_cents: 1200,
        sell_unit: true,
        sell_dozen: false,
        sell_box: false,
        units_per_box: null,
        stock_mode: 'unlimited',
        stock_units: null,
        stock_label: 'Ilimitado',
        stock_configured: true,
      },
      {
        id: 103,
        sku: '0099-NUEVO',
        factory_code: 'REF-NEW',
        name: 'Muñeca Articulada Estrella',
        description: 'Recién dada de alta sin stock inicial.',
        category: 'Muñecas',
        brand: 'StarDoll',
        image_urls: [],
        retail_cents: 8900,
        wholesale_cents: 7500,
        sell_unit: true,
        sell_dozen: false,
        sell_box: false,
        units_per_box: null,
        stock_mode: 'controlled',
        stock_units: 0,
        stock_label: '0',
        stock_configured: false,
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);

        if (url === '/api/me') {
          return jsonResponse({
            id: 2,
            name: 'Cajera Catálogo',
            email: 'cajera2.demo@example.test',
            role: 'cashier',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-s2-cashier' });
        }
        if (url === '/api/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        }
        if (url.startsWith('/api/registers?branch_id=1')) {
          return jsonResponse([]);
        }
        if (url.startsWith('/api/catalog/products?')) {
          return jsonResponse({
            data: demoProducts,
            current_page: 1,
            per_page: 25,
            total: 3,
            last_page: 1,
          });
        }
        if (url.startsWith('/api/products?')) {
          if (url.includes('sku=001A%2BB')) {
            return jsonResponse({
              ...demoProducts[0],
              sku: ' 001A+B ',
              name: 'Juguete Código Exacto',
            });
          }
          return jsonResponse({ message: 'Not Found' }, 404);
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^(Elige tu caja|Nueva venta)$/ })).toBeInTheDocument();
    });

    // La cajera consulta el catálogo por sucursal desde "Productos" (sin "Precios y stock" ni menús de admin)
    expect(screen.getByRole('button', { name: /^Productos$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Precios y stock$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Migración de catálogo$/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Productos$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Productos' })).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(screen.getByText('Pista Acrobática Turbo')).toBeInTheDocument();
      expect(screen.getByText('Pelota Saltarina Galaxia')).toBeInTheDocument();
      expect(screen.getByText('Muñeca Articulada Estrella')).toBeInTheDocument();
    });

    // Verificar los 3 estados de disponibilidad según CONTRATO_API.md
    expect(screen.getByText('14 unidades')).toBeInTheDocument();
    expect(screen.getByText('Ilimitado')).toBeInTheDocument();
    expect(screen.getByText('Sin configurar')).toBeInTheDocument();

    // No debe existir ninguna referencia a Costo para la cajera
    expect(screen.queryByText(/Costo/i)).not.toBeInTheDocument();

    // Abrir ficha completa del primer producto
    const detailBtns = screen.getAllByRole('button', { name: 'Ver ficha' });
    fireEvent.click(detailBtns[0]);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('001A')).toBeInTheDocument();
    expect(within(dialog).getByText('FAB-778')).toBeInTheDocument();
    expect(within(dialog).getByText('Vehículos')).toBeInTheDocument();
    expect(within(dialog).getByText('HotTracks')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Incluye 2 autos metálicos y lanzador doble.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Caja de 6')).toBeInTheDocument();
    expect(within(dialog).getByText('Foto 2')).toBeInTheDocument();
    expect(within(dialog).queryByText(/Costo/i)).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cerrar' }));

    // Escanear un código en el buscador abre su ficha directamente, sin perder ceros ni símbolos
    const exactInput = screen.getByLabelText('Buscar productos en la sucursal');
    fireEvent.change(exactInput, { target: { value: ' 001A+B ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }));

    await waitFor(() => {
      expect(screen.getByText('Juguete Código Exacto')).toBeInTheDocument();
    });
    expect(
      requestedUrls.some((u) => u === '/api/products?branch_id=1&sku=001A%2BB'),
    ).toBe(true);
  });
});

describe('Sprint 02 — Alta, edición completa PUT y visualización de costo para administrador', () => {
  it('muestra el costo al admin, envía centavos enteros en POST y el objeto completo en PUT', async () => {
    let lastPostPayload: Record<string, unknown> | null = null;
    let lastPutPayload: Record<string, unknown> | null = null;

    const adminProducts = [
      {
        id: 50,
        sku: '0050X',
        factory_code: 'REF-50',
        name: 'Rompecabezas Mapa Bolivia',
        description: '500 piezas de cartón prensado.',
        category: 'Juegos de mesa',
        brand: 'EducaBO',
        cost_cents: 2250,
        retail_cents: 4000,
        wholesale_cents: 3400,
        image_urls: ['https://example.test/mapa.png'],
        sell_unit: true,
        sell_dozen: false,
        sell_box: true,
        units_per_box: 12,
        active: true,
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/me') {
          return jsonResponse({
            id: 1,
            name: 'Admin Productos',
            email: 'admin.demo@example.test',
            role: 'admin',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-s2-admin' });
        }
        if (url === '/api/branches') {
          return jsonResponse([]);
        }
        if (url === '/api/admin/users') {
          return jsonResponse([]);
        }
        if (url === '/api/admin/branches') {
          return jsonResponse([]);
        }
        if (url.startsWith('/api/admin/products?') && method === 'GET') {
          return jsonResponse({
            data: adminProducts,
            current_page: 1,
            per_page: 25,
            total: adminProducts.length,
            last_page: 1,
          });
        }
        if (url === '/api/admin/products/50' && method === 'GET') {
          return jsonResponse(adminProducts[0]);
        }
        if (url === '/api/admin/products' && method === 'POST') {
          lastPostPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          const created = {
            id: 51,
            cost_cents: 10980,
            retail_cents: 12300,
            wholesale_cents: 11200,
            ...lastPostPayload,
          };
          adminProducts.push(created as (typeof adminProducts)[number]);
          return jsonResponse(created, 201);
        }
        if (url === '/api/admin/products/50' && method === 'PUT') {
          lastPutPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          adminProducts[0] = {
            ...adminProducts[0],
            id: 50,
            cost_cents: null,
            retail_cents: 6800,
            wholesale_cents: 6200,
            ...lastPutPayload,
          } as unknown as (typeof adminProducts)[number];
          return jsonResponse(adminProducts[0], 200);
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Panel' })).toBeInTheDocument();
    });

    // Ir a Administración -> Productos
    fireEvent.click(screen.getByRole('button', { name: /^Productos$/i }));

    await waitFor(() => {
      expect(screen.getByText('Rompecabezas Mapa Bolivia')).toBeInTheDocument();
    });

    // El administrador SÍ ve el costo de Bs. 22.50
    expect(screen.getByText(/22\.50/)).toBeInTheDocument();

    // 1) Alta de nuevo producto en USD con centavos enteros exactos y vista previa en Bs
    fireEvent.click(screen.getByRole('button', { name: /Nuevo producto/i }));

    const createDialog = await screen.findByRole('dialog');
    fireEvent.change(within(createDialog).getByLabelText(/SKU/i), {
      target: { value: '0077-A' },
    });
    fireEvent.change(within(createDialog).getByLabelText(/^Nombre/i), {
      target: { value: 'Dinosaurio Sonido Real' },
    });
    fireEvent.change(within(createDialog).getByLabelText(/Precio público USD/i), {
      target: { value: '9.00' },
    });
    fireEvent.change(within(createDialog).getByLabelText(/Precio mayorista USD/i), {
      target: { value: '9.00' },
    });
    fireEvent.change(within(createDialog).getByLabelText(/Costo de compra USD/i), {
      target: { value: '9.00' },
    });
    fireEvent.change(within(createDialog).getByLabelText('Enlace de una foto'), {
      target: { value: 'https://example.test/dino.jpg' },
    });
    fireEvent.click(within(createDialog).getByRole('button', { name: 'Agregar' }));

    fireEvent.click(within(createDialog).getByRole('button', { name: 'Crear producto' }));

    await waitFor(() => {
      expect(screen.getByText('Dinosaurio Sonido Real')).toBeInTheDocument();
    });

    expect(lastPostPayload).toEqual({
      sku: '0077-A',
      factory_code: null,
      name: 'Dinosaurio Sonido Real',
      description: null,
      category: null,
      brand: null,
      pricing_mode: 'usd',
      cost_usd_cents: 900,
      retail_usd_cents: 900,
      wholesale_usd_cents: 900,
      wholesale_min_units: 3,
      image_urls: ['https://example.test/dino.jpg'],
      sell_unit: true,
      sell_dozen: false,
      sell_box: false,
      units_per_box: null,
      active: true,
    });

    // 2) Edición PUT del producto #50 vinculándolo a USD (dejando costo USD vacío -> null)
    const editButtons = screen.getAllByRole('button', { name: /^Editar / });
    fireEvent.click(editButtons[0]);

    const editDialog = await screen.findByRole('dialog');
    fireEvent.change(within(editDialog).getByLabelText(/Precio público USD/i), {
      target: { value: '5.00' },
    });
    fireEvent.change(within(editDialog).getByLabelText(/Precio mayorista USD/i), {
      target: { value: '5.00' },
    });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(lastPutPayload).not.toBeNull();
    });

    expect(lastPutPayload).toEqual({
      sku: '0050X',
      factory_code: 'REF-50',
      name: 'Rompecabezas Mapa Bolivia',
      description: '500 piezas de cartón prensado.',
      category: 'Juegos de mesa',
      brand: 'EducaBO',
      pricing_mode: 'usd',
      pricing_version: 1,
      cost_usd_cents: null,
      retail_usd_cents: 500,
      wholesale_usd_cents: 500,
      wholesale_min_units: 3,
      image_urls: ['https://example.test/mapa.png'],
      sell_unit: true,
      sell_dozen: false,
      sell_box: true,
      units_per_box: 12,
      active: true,
    });
  });
});
