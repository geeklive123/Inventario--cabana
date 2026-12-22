import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApiError } from '../api/errors';
import { AdminProductsScreen } from '../screens/AdminProductsScreen';
import { precheckImageFile, resolveImageUrl } from '../utils/imageUrl';
import { confirmNavigation, hasNavigationGuards } from '../utils/navigationGuard';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderScreen(posts: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/csrf') return jsonResponse({ csrf_token: 'tok' });
      if (url.startsWith('/api/admin/exchange-rates')) {
        return jsonResponse({
          rates: {
            purchase: {
              rate_type: 'purchase',
              label: 'Compra',
              rate_scaled: 122000,
              rate_decimal: '12.20',
              updated_at: null,
              updated_by_user_id: null,
              updated_by_user_name: null,
              linked_products_count: 0,
            },
            retail: {
              rate_type: 'retail',
              label: 'Público',
              rate_scaled: 136000,
              rate_decimal: '13.60',
              updated_at: null,
              updated_by_user_id: null,
              updated_by_user_name: null,
              linked_products_count: 0,
            },
            wholesale: {
              rate_type: 'wholesale',
              label: 'Mayorista',
              rate_scaled: 124000,
              rate_decimal: '12.40',
              updated_at: null,
              updated_by_user_id: null,
              updated_by_user_name: null,
              linked_products_count: 0,
            },
          },
          catalog_summary: { total_products: 0, usd_linked_products: 0, legacy_or_unpriced_products: 0 },
          history: { data: [], current_page: 1, per_page: 1, total: 0, last_page: 1 },
        });
      }
      if (url.startsWith('/api/admin/products?')) {
        return jsonResponse({ data: [], current_page: 1, per_page: 25, total: 0, last_page: 1 });
      }
      if (url === '/api/admin/products' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        posts.push(body);
        return jsonResponse(
          {
            id: 9,
            ...body,
            cost_cents: body.cost_usd_cents ? Math.round((body.cost_usd_cents * 12.2)) : null,
            retail_cents: body.retail_usd_cents ? Math.ceil((body.retail_usd_cents * 13.6) / 100) * 100 : null,
            wholesale_cents: body.wholesale_usd_cents ? Math.ceil((body.wholesale_usd_cents * 12.4) / 100) * 100 : null,
          },
          201,
        );
      }
      return jsonResponse({}, 404);
    }),
  );
  render(
    <AdminProductsScreen initialEditProductId={null} onConsumeInitialEdit={() => {}} onNavigate={() => {}} />,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Productos — validaciones del formulario USD y precios pendientes', () => {
  it('bloquea precio público USD 0, mayorista Bs mayor que público Bs y muestra cálculo Bs en solo lectura', async () => {
    const posts: unknown[] = [];
    renderScreen(posts);
    await screen.findByText('No se encontraron productos');

    fireEvent.click(screen.getByRole('button', { name: /Nuevo producto/i }));
    const dialog = await screen.findByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText(/^SKU/i), { target: { value: '  QA-1  ' } });
    fireEvent.change(within(dialog).getByLabelText(/^Nombre/i), { target: { value: 'Pelota' } });
    fireEvent.change(within(dialog).getByLabelText(/Precio público USD/i), { target: { value: '0' } });
    fireEvent.change(within(dialog).getByLabelText(/Precio mayorista USD/i), { target: { value: '10,50' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear producto' }));

    expect(
      await within(dialog).findByText(/Debe ser mayor a USD 0\.00/i),
    ).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement?.id).toBe('prod-retail-usd'));

    // 8.00 USD * 13.60 = Bs 109 < 10.50 USD * 12.40 = Bs 131
    fireEvent.change(within(dialog).getByLabelText(/Precio público USD/i), { target: { value: '8' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear producto' }));
    expect(
      await within(dialog).findByText(
        'El Precio mayorista calculado en Bs no puede ser mayor que el Precio público en Bs.',
      ),
    ).toBeInTheDocument();
    expect(posts).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText(/Precio público USD/i), { target: { value: 'abc' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear producto' }));
    expect(await within(dialog).findByText(/Usa un monto válido en USD/)).toBeInTheDocument();
  });

  it('permite crear producto sin precios (null pendientes, nunca 0) y calcula vista previa exacta al escribir USD', async () => {
    const posts: Array<Record<string, unknown>> = [];
    renderScreen(posts);
    await screen.findByText('No se encontraron productos');
    fireEvent.click(screen.getByRole('button', { name: /Nuevo producto/i }));
    const dialog = await screen.findByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText(/^SKU/i), { target: { value: 'SIN-PRECIO-1' } });
    fireEvent.change(within(dialog).getByLabelText(/^Nombre/i), { target: { value: 'Juguete Pendiente' } });

    expect(within(dialog).getByLabelText(/Precio público Bs \(calculado\)/i)).toHaveValue('Sin configurar');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear producto' }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      sku: 'SIN-PRECIO-1',
      pricing_mode: 'usd',
      cost_usd_cents: null,
      retail_usd_cents: null,
      wholesale_usd_cents: null,
    });
  });

  it('recorta el SKU, calcula 9.00 USD -> Bs 123 / Bs 112 / Bs 109.80 y pide confirmar si el costo supera el precio', async () => {
    const posts: Array<Record<string, unknown>> = [];
    renderScreen(posts);
    await screen.findByText('No se encontraron productos');
    fireEvent.click(screen.getByRole('button', { name: /Nuevo producto/i }));
    const dialog = await screen.findByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText(/^SKU/i), { target: { value: '  QA 1 ' } });
    expect(within(dialog).getByText(/espacios en medio/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Nombre/i), { target: { value: 'Pelota' } });
    fireEvent.change(within(dialog).getByLabelText(/Precio público USD/i), { target: { value: '9.00' } });
    fireEvent.change(within(dialog).getByLabelText(/Precio mayorista USD/i), { target: { value: '9.00' } });
    fireEvent.change(within(dialog).getByLabelText(/Costo de compra USD/i), { target: { value: '9.00' } });

    expect(within(dialog).getByLabelText(/Precio público Bs \(calculado\)/i)).toHaveValue('Bs. 123.00');
    expect(within(dialog).getByLabelText(/Precio mayorista Bs \(calculado\)/i)).toHaveValue('Bs. 112.00');
    expect(within(dialog).getByLabelText(/Costo de compra Bs \(calculado\)/i)).toHaveValue('Bs. 109.80');

    // Con USD 1.00 en costo y mayorista (Costo Bs 12.20, TC mayorista 12.40 -> Bs 13), el margen mínimo de Bs 1.00 eleva Mayorista a Bs 14.00
    fireEvent.change(within(dialog).getByLabelText(/Costo de compra USD/i), { target: { value: '1.00' } });
    fireEvent.change(within(dialog).getByLabelText(/Precio mayorista USD/i), { target: { value: '1.00' } });
    expect(within(dialog).getByLabelText(/Costo de compra Bs \(calculado\)/i)).toHaveValue('Bs. 12.20');
    expect(within(dialog).getByLabelText(/Precio mayorista Bs \(calculado\)/i)).toHaveValue('Bs. 14.00');

    // Si el costo supera al precio público configurado (con mayorista aún pendiente), pide confirmación de pérdida
    fireEvent.change(within(dialog).getByLabelText(/Precio mayorista USD/i), { target: { value: '' } });
    fireEvent.change(within(dialog).getByLabelText(/Costo de compra USD/i), { target: { value: '12.00' } });
    expect(within(dialog).getByLabelText(/Costo de compra Bs \(calculado\)/i)).toHaveValue('Bs. 146.40');

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear producto' }));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(posts).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear producto' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      sku: 'QA 1',
      pricing_mode: 'usd',
      retail_usd_cents: 900,
      wholesale_usd_cents: null,
      cost_usd_cents: 1200,
    });
  });

  it('pide confirmar antes de salir con cambios sin guardar y registra el aviso de navegación', async () => {
    renderScreen([]);
    await screen.findByText('No se encontraron productos');
    fireEvent.click(screen.getByRole('button', { name: /Nuevo producto/i }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Nombre/i), { target: { value: 'Algo' } });

    expect(hasNavigationGuards()).toBe(true);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(confirmNavigation()).toBe(false);
  });
});

describe('Fotos y errores', () => {
  it('revisa tipo y tamaño antes de subir y acepta URL relativas', () => {
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'a.jpg', { type: 'image/jpeg' });
    expect(precheckImageFile(big)).toMatch(/máximo es 2 MB/);
    const pdf = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    expect(precheckImageFile(pdf)).toMatch(/JPG, PNG o WEBP/);
    const ok = new File(['x'], 'a.webp', { type: 'image/webp' });
    expect(precheckImageFile(ok)).toBeNull();
    expect(resolveImageUrl('/media/products/a.jpg')).toBe('/media/products/a.jpg');
    expect(resolveImageUrl('media/products/a.jpg')).toBe('/media/products/a.jpg');
    expect(resolveImageUrl('https://x.test/a.jpg')).toBe('https://x.test/a.jpg');
  });

  it('traduce 413 y mensajes de validación en inglés', () => {
    expect(buildApiError(413, null).message).toBe('La imagen supera el tamaño máximo permitido (2 MB).');
    const img = buildApiError(422, { errors: { image: ['The image field must be an image.'] } });
    expect(img.message).toBe('El archivo debe ser una imagen JPG, PNG o WEBP.');
    const kb = buildApiError(422, { errors: { image: ['The image field must not be greater than 5120 kilobytes.'] } });
    expect(kb.message).toMatch(/5 MB/);
    expect(buildApiError(500, null).message).not.toMatch(/código|500/);
  });
});
