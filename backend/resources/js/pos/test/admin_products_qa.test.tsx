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
      if (url.startsWith('/api/admin/products?')) {
        return jsonResponse({ data: [], current_page: 1, per_page: 25, total: 0, last_page: 1 });
      }
      if (url === '/api/admin/products' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        posts.push(body);
        return jsonResponse({ id: 9, ...body }, 201);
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

describe('Productos — validaciones del formulario', () => {
  it('bloquea precio público 0 y mayorista mayor que público con errores junto al campo y foco', async () => {
    const posts: unknown[] = [];
    renderScreen(posts);
    await screen.findByText('No se encontraron productos');

    fireEvent.click(screen.getByRole('button', { name: /Nuevo producto/i }));
    const dialog = await screen.findByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText(/^SKU/i), { target: { value: '  QA-1  ' } });
    fireEvent.change(within(dialog).getByLabelText(/^Nombre/i), { target: { value: 'Pelota' } });
    fireEvent.change(within(dialog).getByLabelText(/Precio al público/i), { target: { value: '0' } });
    fireEvent.change(within(dialog).getByLabelText(/Precio mayorista/i), { target: { value: '10,50' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear producto' }));

    expect(await within(dialog).findByText('El precio al público debe ser mayor a 0.')).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement?.id).toBe('prod-retail-bs'));

    fireEvent.change(within(dialog).getByLabelText(/Precio al público/i), { target: { value: '8' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear producto' }));
    expect(
      await within(dialog).findByText('El precio mayorista no puede ser mayor que el precio al público.'),
    ).toBeInTheDocument();
    expect(posts).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText(/Precio al público/i), { target: { value: 'abc' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear producto' }));
    expect(await within(dialog).findByText(/Usa solo números/)).toBeInTheDocument();
  });

  it('recorta el SKU, pide confirmar si el costo supera el precio y envía centavos', async () => {
    const posts: Array<Record<string, unknown>> = [];
    renderScreen(posts);
    await screen.findByText('No se encontraron productos');
    fireEvent.click(screen.getByRole('button', { name: /Nuevo producto/i }));
    const dialog = await screen.findByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText(/^SKU/i), { target: { value: '  QA 1 ' } });
    expect(within(dialog).getByText(/espacios en medio/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Nombre/i), { target: { value: 'Pelota' } });
    fireEvent.change(within(dialog).getByLabelText(/Precio al público/i), { target: { value: '10' } });
    fireEvent.change(within(dialog).getByLabelText(/Precio mayorista/i), { target: { value: '9' } });
    fireEvent.change(within(dialog).getByLabelText(/^Costo$/i), { target: { value: '12' } });

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear producto' }));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(posts).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear producto' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ sku: 'QA 1', retail_cents: 1000, wholesale_cents: 900, cost_cents: 1200 });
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
