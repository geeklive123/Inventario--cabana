import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminProductsScreen } from '../screens/AdminProductsScreen';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Fase UI-04 — Registro rápido tipo Excel (Tabla Simplificada, Fotos, Stock 1-clic y Guardado parcial)', () => {
  it('permite cambiar 10/20/50 filas, mostrar Costo y Cód. fábrica, pegar desde Excel, subir fotos, alternar stock ilimitado/cantidad y guardar parcialmente sin duplicar', async () => {
    const createdProducts: unknown[] = [];
    const configuredStocks: Array<{ branchId: number; productId: number; body: unknown }> = [];
    let uploadedImagesCount = 0;
    let nextId = 900;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-ui04' });
        }
        if (url === '/api/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        }
        if (url.startsWith('/api/admin/products?')) {
          return jsonResponse({
            data: [
              {
                id: 10,
                sku: 'CAT-EXISTE',
                factory_code: null,
                name: 'Pelota existente',
                description: null,
                category: 'Deportes',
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
              },
            ],
            current_page: 1,
            per_page: 100,
            total: 1,
            last_page: 1,
          });
        }
        if (url === '/api/admin/product-images' && method === 'POST') {
          uploadedImagesCount += 1;
          return jsonResponse(
            {
              url: `http://127.0.0.1:8086/media/products/foto-${uploadedImagesCount}.png`,
              filename: `foto-${uploadedImagesCount}.png`,
            },
            201,
          );
        }
        if (url === '/api/admin/products' && method === 'POST') {
          const parsed = JSON.parse(String(init?.body ?? '{}'));
          createdProducts.push(parsed);
          const assignedId = ++nextId;
          return jsonResponse({ id: assignedId, ...parsed }, 201);
        }
        const stockMatch = url.match(/^\/api\/branches\/(\d+)\/stocks\/(\d+)\/configure$/);
        if (stockMatch && method === 'PUT') {
          configuredStocks.push({
            branchId: Number(stockMatch[1]),
            productId: Number(stockMatch[2]),
            body: JSON.parse(String(init?.body ?? '{}')),
          });
          return jsonResponse(
            {
              branch_id: Number(stockMatch[1]),
              product_id: Number(stockMatch[2]),
              configured: true,
              mode: 'unlimited',
              units: null,
              label: 'Ilimitado',
            },
            201,
          );
        }
        return jsonResponse({}, 404);
      }),
    );

    render(
      <AdminProductsScreen
        initialEditProductId={null}
        onConsumeInitialEdit={() => {}}
        onNavigate={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Productos' })).toBeInTheDocument();
    });

    // 1) Abrir vista de registro rápido tipo Excel
    fireEvent.click(screen.getByRole('button', { name: /^Agregar varios$/i }));

    await waitFor(() => {
      expect(screen.getByText('Agregar varios productos')).toBeInTheDocument();
    });

    // Inicia con 10 filas y vista simplificada (sin código de fábrica visible)
    expect(screen.getAllByPlaceholderText('Ej: 589-210A')).toHaveLength(10);
    expect(screen.queryByText('Código de fábrica')).not.toBeInTheDocument();

    // 2) Probar cambio a 20 y 50 filas y de regreso a 10
    fireEvent.click(screen.getByRole('button', { name: '20' }));
    expect(screen.getAllByPlaceholderText('Ej: 589-210A')).toHaveLength(20);
    fireEvent.click(screen.getByRole('button', { name: '50' }));
    expect(screen.getAllByPlaceholderText('Ej: 589-210A')).toHaveLength(50);
    fireEvent.click(screen.getByRole('button', { name: '10' }));
    expect(screen.getAllByPlaceholderText('Ej: 589-210A')).toHaveLength(10);

    // 3) Pegar 4 filas desde Excel directamente en la celda SKU de la fila 1 (incluyendo SKU con cero inicial y un duplicado)
    const skuRow1 = screen.getByLabelText('Código SKU fila 1');
    const excelTsv = [
      '589-210A\tSet Dinosaurio 240 pzs\tBloques\t4.00',
      '00489120\tAuto RC 4x4\tVehículos\t8.50\t24',
      '589-210A\tSet Espacial repetido\tBloques\t3.50',
      'CAT-EXISTE\tPelota repetida catálogo\tDeportes\t1.00',
    ].join('\n');

    fireEvent.paste(skuRow1, {
      clipboardData: {
        files: [],
        getData: (type: string) => (type === 'text/plain' ? excelTsv : ''),
      },
    });

    // Verifica preservación exacta de ceros iniciales y detección de ambos tipos de SKU duplicado
    expect(screen.getByLabelText('Código SKU fila 2')).toHaveValue('00489120');
    expect(screen.getByText('Este código ya lo usaste en la fila 1')).toBeInTheDocument();
    expect(screen.getByText('Este código ya existe en el catálogo')).toBeInTheDocument();

    // La fila 2 recibió stock controlado "24" desde Excel; la fila 1 conserva Stock Ilimitado por defecto
    expect(screen.getByLabelText('Cantidad de stock fila 2')).toHaveValue('24');

    // 4) Activar interruptor "Mostrar código de fábrica" y completar costo en fila 1
    fireEvent.click(screen.getByRole('switch', { name: /Mostrar código de fábrica/i }));
    expect(screen.getByText('Código de fábrica')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Compra Bs fila 1'), { target: { value: '42.00' } });
    fireEvent.change(screen.getByLabelText('Código de fábrica fila 1'), {
      target: { value: '24CBA-10' },
    });

    // 5) Activar presentación Caja en fila 2 y validar que exige Unidades por caja
    fireEvent.click(screen.getByRole('button', { name: 'Caja fila 2' }));
    expect(screen.getByLabelText('Unidades por caja fila 2')).toHaveValue('1');
    fireEvent.change(screen.getByLabelText('Unidades por caja fila 2'), { target: { value: '' } });
    expect(screen.getByText('Indica unidades por caja')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Unidades por caja fila 2'), {
      target: { value: '12' },
    });
    expect(screen.queryByText('Indica unidades por caja')).not.toBeInTheDocument();

    // 6) Subir foto para la fila 1
    fireEvent.click(screen.getByLabelText('Subir foto en fila 1'));
    const hiddenSingleInput = screen.getByLabelText('Seleccionar foto para la fila');
    const fakePhoto = new File(['png-bytes'], 'dino.png', { type: 'image/png' });
    fireEvent.change(hiddenSingleInput, { target: { files: [fakePhoto] } });

    await waitFor(() => {
      expect(screen.getByAltText('Foto fila 1')).toBeInTheDocument();
    });

    // Hay 2 filas válidas listas (fila 1 y fila 2) y 2 con error (fila 3 y fila 4)
    const saveBtn = screen.getByRole('button', { name: /Guardar 2 productos listos/i });
    expect(saveBtn).not.toBeDisabled();

    // 7) Ejecutar Guardado parcial seguro
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(createdProducts).toHaveLength(2);
      expect(configuredStocks).toHaveLength(2);
    });

    expect(createdProducts[0]).toEqual({
      sku: '589-210A',
      factory_code: '24CBA-10',
      name: 'Set Dinosaurio 240 pzs',
      description: null,
      category: 'Bloques',
      brand: 'Genérico',
      pricing_mode: 'usd',
      cost_usd_cents: null,
      cost_fixed_cents: 4200,
      retail_usd_cents: 400,
      wholesale_usd_cents: 400,
      image_urls: ['http://127.0.0.1:8086/media/products/foto-1.png'],
      sell_unit: true,
      sell_dozen: false,
      sell_box: false,
      units_per_box: null,
      active: true,
    });

    expect(createdProducts[1]).toEqual({
      sku: '00489120',
      factory_code: null,
      name: 'Auto RC 4x4',
      description: null,
      category: 'Vehículos',
      brand: 'Genérico',
      pricing_mode: 'usd',
      cost_usd_cents: 850,
      retail_usd_cents: 850,
      wholesale_usd_cents: 850,
      image_urls: [],
      sell_unit: true,
      sell_dozen: false,
      sell_box: true,
      units_per_box: 12,
      active: true,
    });

    // Stock fila 1: Ilimitado (sin cantidad ficticia); Stock fila 2: Controlado 24 u.
    expect(configuredStocks[0]).toEqual({
      branchId: 1,
      productId: 901,
      body: { mode: 'unlimited', reason: 'Registro rápido de productos' },
    });
    expect(configuredStocks[1]).toEqual({
      branchId: 1,
      productId: 902,
      body: { mode: 'controlled', physical_units: 24, reason: 'Registro rápido de productos' },
    });

    // 8) Corregir únicamente la fila 3 (cambiar SKU repetido por uno nuevo) y guardar: NO debe reenviar las filas 1 y 2
    fireEvent.change(screen.getByLabelText('Código SKU fila 3'), {
      target: { value: '589-210B' },
    });

    const saveRemainingBtn = await screen.findByRole('button', {
      name: /Guardar 1 producto listo/i,
    });
    fireEvent.click(saveRemainingBtn);

    await waitFor(() => {
      expect(createdProducts).toHaveLength(3);
    });
    expect((createdProducts[2] as { sku: string }).sku).toBe('589-210B');
  }, 30000);
});
