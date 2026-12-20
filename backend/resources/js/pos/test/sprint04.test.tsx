import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { clearCsrfToken, createCashSale } from '../api/client';
import { buildApiError } from '../api/errors';
import {
  generateIdempotencyKey,
  isValidIdempotencyKey,
  resolveIdempotentSlot,
} from '../utils/idempotency';

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });
}

describe('Sprint 04 — Claves de idempotencia, conflicto 409 y renovación CSRF 419', () => {
  beforeEach(() => {
    clearCsrfToken();
  });

  it('genera claves válidas, conserva la clave si el cuerpo es idéntico y la rota cuando cambia el contenido', () => {
    const key = generateIdempotencyKey('sale');
    expect(isValidIdempotencyKey(key)).toBe(true);

    const payloadA = {
      session_id: 10,
      payment_method: 'cash' as const,
      received_cents: 5000,
      items: [{ sku: '001A', presentation: 'unit' as const, quantity: 2 }],
    };

    const slot1 = resolveIdempotentSlot(null, 'pos-sale', payloadA, 'sale');
    const slot2 = resolveIdempotentSlot(slot1, 'pos-sale', { ...payloadA }, 'sale');
    expect(slot2.key).toBe(slot1.key);

    const payloadModified = { ...payloadA, received_cents: 10000 };
    const slot3 = resolveIdempotentSlot(slot2, 'pos-sale', payloadModified, 'sale');
    expect(slot3.key).not.toBe(slot1.key);
    expect(isValidIdempotencyKey(slot3.key)).toBe(true);

    const err409 = buildApiError(409, {
      message: 'La clave ya fue usada con otra operación o contenido.',
    });
    expect(err409.status).toBe(409);
    expect(err409.message).toContain('La clave ya fue usada con otra operación o contenido.');
  });

  it('conserva exactamente la misma Idempotency-Key y cuerpo cuando un 419 renueva el token CSRF', async () => {
    const saleHeaders: Array<{ csrf: string | null; idem: string | null; body: string }> = [];
    let csrfCalls = 0;
    let saleAttempts = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers ?? {}) as Record<string, string>;

        if (url === '/api/csrf') {
          csrfCalls += 1;
          return jsonResponse({ csrf_token: `csrf-tok-${csrfCalls}` });
        }
        if (url === '/api/sales') {
          saleAttempts += 1;
          saleHeaders.push({
            csrf: headers['X-CSRF-TOKEN'] ?? null,
            idem: headers['Idempotency-Key'] ?? null,
            body: String(init?.body ?? ''),
          });
          if (saleAttempts === 1) {
            return jsonResponse({ message: 'CSRF token mismatch.' }, 419);
          }
          return jsonResponse(
            { sale_id: 99, total_cents: 2400, received_cents: 3000, change_cents: 600 },
            201,
            { 'Idempotent-Replay': 'false' },
          );
        }
        return jsonResponse({}, 404);
      }),
    );

    const fixedKey = generateIdempotencyKey('sale');
    const result = await createCashSale(
      {
        session_id: 5,
        payment_method: 'cash',
        received_cents: 3000,
        items: [{ sku: 'DEMO-001', presentation: 'unit', quantity: 3 }],
      },
      fixedKey,
    );

    expect(result.data.sale_id).toBe(99);
    expect(saleHeaders).toHaveLength(2);
    expect(saleHeaders[0].csrf).toBe('csrf-tok-1');
    expect(saleHeaders[1].csrf).toBe('csrf-tok-2');
    // La Idempotency-Key y el cuerpo JSON deben ser idénticos en ambos envíos
    expect(saleHeaders[0].idem).toBe(fixedKey);
    expect(saleHeaders[1].idem).toBe(fixedKey);
    expect(saleHeaders[0].body).toBe(saleHeaders[1].body);
  });
});

describe('Sprint 04 — Punto de Venta, cotización mayorista y reintento seguro sin duplicar cobro', () => {
  it('recalcula tarifa público/mayorista desde servidor y ante corte de red reintenta con la misma Idempotency-Key sin duplicar cobro', async () => {
    const saleRequests: Array<{ idemKey: string; body: Record<string, unknown> }> = [];
    let shouldDropNetworkOnce = true;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const headers = (init?.headers ?? {}) as Record<string, string>;

        if (url === '/api/me') {
          return jsonResponse({
            id: 2,
            name: 'Cajera POS',
            email: 'cajera2.demo@example.test',
            role: 'cashier',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-pos-1' });
        }
        if (url === '/api/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        }
        if (url.startsWith('/api/registers?branch_id=1')) {
          return jsonResponse([{ id: 10, name: 'Caja 1', is_open: true, my_session_id: 88 }]);
        }
        if (url.startsWith('/api/register-sessions/current?branch_id=1')) {
          return jsonResponse({
            id: 88,
            branch_id: 1,
            register_id: 10,
            register_name: 'Caja 1',
            user_id: 2,
            opening_cents: 10000,
            opened_at: '2026-12-19T14:00:00Z',
            closed_at: null,
            cash_sales_cents: 0,
            qr_sales_cents: 0,
            cash_in_cents: 0,
            cash_out_cents: 0,
            expected_cash_cents: 10000,
            counted_cents: null,
            difference_cents: null,
          });
        }
        if (url === '/api/products?branch_id=1&sku=DEMO-001') {
          return jsonResponse({
            id: 1,
            sku: 'DEMO-001',
            factory_code: 'F-01',
            name: 'Osito Peluche Suave',
            description: null,
            category: 'Peluches',
            brand: 'MundoJuguete',
            image_urls: [],
            retail_cents: 1000,
            wholesale_cents: 800,
            sell_unit: true,
            sell_dozen: true,
            sell_box: false,
            units_per_box: null,
            stock_mode: 'controlled',
            stock_units: 20,
            stock_label: '20',
            stock_configured: true,
          });
        }
        if (url === '/api/quotes' && method === 'POST') {
          const b = JSON.parse(String(init?.body ?? '{}')) as {
            items: Array<{ quantity: number }>;
          };
          const units = b.items.reduce((acc, it) => acc + it.quantity, 0);
          const unitPrice = units >= 3 ? 800 : 1000;
          return jsonResponse({
            lines: [
              {
                product_id: 1,
                sku: 'DEMO-001',
                name: 'Osito Peluche Suave',
                units,
                unit_price_cents: unitPrice,
                subtotal_cents: units * unitPrice,
                stock_mode: 'controlled',
                stock_units: 20,
                stock_label: '20',
              },
            ],
            total_cents: units * unitPrice,
          });
        }
        if (url === '/api/sales' && method === 'POST') {
          const bodyObj = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          saleRequests.push({
            idemKey: headers['Idempotency-Key'] ?? '',
            body: bodyObj,
          });
          if (shouldDropNetworkOnce) {
            shouldDropNetworkOnce = false;
            throw new TypeError('Failed to fetch');
          }
          return jsonResponse(
            {
              sale_id: 501,
              total_cents: 2400,
              received_cents: 5000,
              change_cents: 2600,
            },
            201,
            { 'Idempotent-Replay': 'true' },
          );
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('¡Hola, Cajera POS!')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Punto de venta$/i }));

    await waitFor(() => {
      expect(screen.getByText('Punto de Venta (POS)')).toBeInTheDocument();
      expect(screen.getByText(/Cajera: Cajera POS/i)).toBeInTheDocument();
      expect(screen.getByText(/Caja 1 · Sesión #88/i)).toBeInTheDocument();
    });

    // QR debe estar deshabilitado e identificado como no disponible
    expect(screen.getByRole('button', { name: /QR \(No disponible\)/i })).toBeDisabled();

    // Agregar 2 unidades de DEMO-001 -> cotización servidor a Precio Público (Bs. 20.00)
    fireEvent.change(screen.getByLabelText('Código SKU exacto'), {
      target: { value: 'DEMO-001' },
    });
    fireEvent.change(screen.getByLabelText('Cantidad'), {
      target: { value: '2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar al carrito' }));

    await waitFor(() => {
      expect(screen.getByText('Público (1–2 u.)')).toBeInTheDocument();
    });

    // Quitar una línea vacía el carrito; se puede volver a escanear el SKU.
    fireEvent.click(screen.getByRole('button', { name: 'Quitar' }));
    expect(screen.getByText('El carrito está vacío')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Código SKU exacto'), {
      target: { value: 'DEMO-001' },
    });
    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar al carrito' }));
    await waitFor(() => expect(screen.getByText('Público (1–2 u.)')).toBeInTheDocument());

    // Subir a 3 unidades -> servidor cambia a Mayorista (3 * 800 = 2400 centavos = Bs. 24.00)
    fireEvent.click(screen.getByLabelText('Aumentar cantidad de Osito Peluche Suave'));

    await waitFor(() => {
      expect(screen.getByText('★ Mayorista (3+ u.)')).toBeInTheDocument();
    });

    // Ingresar Bs. 50.00 recibidos y confirmar cobro (primer envío sufre caída de conexión)
    fireEvent.change(screen.getByLabelText(/Efectivo recibido del cliente/i), {
      target: { value: '50.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirmar venta en efectivo/i }));

    await waitFor(() => {
      expect(
        screen.getByText('Resultado incierto por interrupción de conexión'),
      ).toBeInTheDocument();
    });

    // El carrito sigue protegido y bloqueado; reintentar usando el botón seguro
    fireEvent.click(
      screen.getByRole('button', { name: /Reintentar cobro seguro \(misma Idempotency-Key\)/i }),
    );

    const receipt = await screen.findByLabelText('Comprobante de última venta');
    expect(within(receipt).getByText('¡Venta #501 registrada en efectivo!')).toBeInTheDocument();
    expect(within(receipt).getByText(/24\.00/)).toBeInTheDocument();
    expect(within(receipt).getByText(/50\.00/)).toBeInTheDocument();
    expect(within(receipt).getByText(/26\.00/)).toBeInTheDocument();
    expect(within(receipt).getByRole('button', { name: /Imprimir \(deshabilitado\)/i })).toBeDisabled();

    // Ambos intentos enviaron exactamente la misma Idempotency-Key válida y el mismo cuerpo con received_cents: 5000
    expect(saleRequests).toHaveLength(2);
    expect(isValidIdempotencyKey(saleRequests[0].idemKey)).toBe(true);
    expect(saleRequests[1].idemKey).toBe(saleRequests[0].idemKey);
    expect(saleRequests[0].body).toEqual({
      session_id: 88,
      payment_method: 'cash',
      received_cents: 5000,
      items: [{ sku: 'DEMO-001', presentation: 'unit', quantity: 3 }],
    });
    expect(saleRequests[1].body).toEqual(saleRequests[0].body);
  });

  it('al ingresar un código parcial como MD-1 abre automáticamente coincidencias de catálogo con imágenes y las muestra también en el carrito', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/me') {
          return jsonResponse({
            id: 2,
            name: 'Cajera Fotos',
            email: 'cajera1.demo@example.test',
            role: 'cashier',
          });
        }
        if (url === '/api/csrf') return jsonResponse({ csrf_token: 'csrf-pos-img' });
        if (url === '/api/branches') return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        if (url.startsWith('/api/registers?branch_id=1')) {
          return jsonResponse([{ id: 10, name: 'Caja 1', is_open: true, my_session_id: 88 }]);
        }
        if (url.startsWith('/api/register-sessions/current?branch_id=1')) {
          return jsonResponse({
            id: 88,
            branch_id: 1,
            register_id: 10,
            register_name: 'Caja 1',
            user_id: 2,
            opening_cents: 20000,
            opened_at: '2026-12-20T14:00:00Z',
            closed_at: null,
            cash_sales_cents: 0,
            qr_sales_cents: 0,
            cash_in_cents: 0,
            cash_out_cents: 0,
            expected_cash_cents: 20000,
            counted_cents: null,
            difference_cents: null,
          });
        }
        if (url.startsWith('/api/products?branch_id=1&sku=MD-1')) {
          return jsonResponse({ message: 'Not Found' }, 404);
        }
        if (url.startsWith('/api/catalog/products?')) {
          return jsonResponse({
            data: [
              {
                id: 701,
                sku: 'MD-1B',
                factory_code: null,
                name: 'HEROE SALTARIN',
                description: null,
                category: 'Figuras',
                brand: 'Generico',
                image_urls: ['https://example.test/img/heroe-saltarin.jpg'],
                retail_cents: 500,
                wholesale_cents: 450,
                sell_unit: true,
                sell_dozen: true,
                sell_box: false,
                units_per_box: 1,
                active: true,
                stock_mode: 'unlimited',
                stock_units: null,
                stock_label: 'Ilimitado',
                stock_configured: true,
              },
              {
                id: 702,
                sku: 'MD-1B2',
                factory_code: null,
                name: 'Spiderman Rebotable',
                description: null,
                category: 'Figuras',
                brand: 'Generico',
                image_urls: ['https://example.test/img/spiderman.jpg'],
                retail_cents: 500,
                wholesale_cents: 450,
                sell_unit: true,
                sell_dozen: true,
                sell_box: false,
                units_per_box: 1,
                active: true,
                stock_mode: 'unlimited',
                stock_units: null,
                stock_label: 'Ilimitado',
                stock_configured: true,
              },
            ],
            current_page: 1,
            per_page: 12,
            total: 2,
            last_page: 1,
          });
        }
        if (url === '/api/quotes' && method === 'POST') {
          return jsonResponse({
            lines: [
              {
                product_id: 701,
                sku: 'MD-1B',
                name: 'HEROE SALTARIN',
                units: 1,
                unit_price_cents: 500,
                subtotal_cents: 500,
                stock_mode: 'unlimited',
                stock_units: null,
                stock_label: 'Ilimitado',
              },
            ],
            total_cents: 500,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('¡Hola, Cajera Fotos!')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Punto de venta$/i }));

    await waitFor(() => {
      expect(screen.getByText('Punto de Venta (POS)')).toBeInTheDocument();
    });

    // Escribir MD-1 en el campo principal -> sin error 404, despliega automáticamente las coincidencias con sus fotos
    fireEvent.change(screen.getByLabelText('Código SKU exacto'), {
      target: { value: 'MD-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar al carrito' }));

    await waitFor(() => {
      expect(screen.getByText(/Se encontraron 2 coincidencias para «MD-1»/i)).toBeInTheDocument();
      expect(screen.getByText('HEROE SALTARIN')).toBeInTheDocument();
      expect(screen.getByText('Spiderman Rebotable')).toBeInTheDocument();
    });

    expect(screen.getByAltText('HEROE SALTARIN')).toHaveAttribute(
      'src',
      'https://example.test/img/heroe-saltarin.jpg',
    );

    // Agregar HEROE SALTARIN desde las coincidencias y ocultar el buscador -> la miniatura sigue visible en el carrito
    fireEvent.click(screen.getAllByRole('button', { name: '+ Agregar' })[0]);
    fireEvent.click(screen.getByRole('button', { name: /Ocultar catálogo/i }));

    await waitFor(() => {
      expect(screen.getByAltText('HEROE SALTARIN')).toHaveAttribute(
        'src',
        'https://example.test/img/heroe-saltarin.jpg',
      );
    });
  });
});

describe('Sprint 04 — Apertura idempotente, movimientos de caja, cierre y valores históricos null como No disponible', () => {
  it('envía Idempotency-Key en apertura, movimientos y cierre, y muestra No disponible en cierres/ventas históricas con null', async () => {
    const idempotentCalls: Array<{ url: string; key: string; body: unknown }> = [];
    let sessionOpened = false;
    let sessionClosed = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const headers = (init?.headers ?? {}) as Record<string, string>;

        if (method === 'POST' && headers['Idempotency-Key']) {
          idempotentCalls.push({
            url,
            key: headers['Idempotency-Key'],
            body: init?.body ? JSON.parse(String(init.body)) : null,
          });
        }

        if (url === '/api/me') {
          return jsonResponse({
            id: 2,
            name: 'Cajera Turno',
            email: 'cajera3.demo@example.test',
            role: 'cashier',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-s4-cash' });
        }
        if (url === '/api/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        }
        if (url.startsWith('/api/registers?branch_id=1')) {
          return jsonResponse([
            {
              id: 11,
              name: 'Caja 2',
              is_open: sessionOpened && !sessionClosed,
              my_session_id: sessionOpened && !sessionClosed ? 95 : null,
            },
          ]);
        }
        if (url === '/api/register-sessions' && method === 'POST') {
          sessionOpened = true;
          return jsonResponse({ session_id: 95 }, 201);
        }
        if (url.startsWith('/api/register-sessions/current?branch_id=1')) {
          if (!sessionOpened || sessionClosed) return jsonResponse(null);
          return jsonResponse({
            id: 95,
            branch_id: 1,
            register_id: 11,
            register_name: 'Caja 2',
            user_id: 2,
            opening_cents: 10000,
            opened_at: '2026-12-19T15:00:00Z',
            closed_at: null,
            cash_sales_cents: 2400,
            qr_sales_cents: 0,
            cash_in_cents: 3500,
            cash_out_cents: 0,
            expected_cash_cents: 15900,
            counted_cents: null,
            difference_cents: null,
          });
        }
        if (url.startsWith('/api/branches/1/register-sessions?')) {
          return jsonResponse({
            data: [
              ...(sessionOpened
                ? [
                    {
                      id: 95,
                      register_id: 11,
                      register_name: 'Caja 2',
                      user_id: 2,
                      opened_at: '2026-12-19T15:00:00Z',
                      closed_at: sessionClosed ? '2026-12-19T20:00:00Z' : null,
                    },
                  ]
                : []),
              {
                id: 40,
                register_id: 10,
                register_name: 'Caja 1',
                user_id: 2,
                opened_at: '2026-12-10T09:00:00Z',
                closed_at: '2026-12-10T18:00:00Z',
              },
            ],
            current_page: 1,
            per_page: 15,
            total: sessionOpened ? 2 : 1,
            last_page: 1,
          });
        }
        if (url === '/api/register-sessions/95' && method === 'GET') {
          return jsonResponse({
            id: 95,
            branch_id: 1,
            register_id: 11,
            register_name: 'Caja 2',
            user_id: 2,
            opening_cents: 10000,
            opened_at: '2026-12-19T15:00:00Z',
            closed_at: sessionClosed ? '2026-12-19T20:00:00Z' : null,
            cash_sales_cents: 2400,
            qr_sales_cents: 0,
            cash_in_cents: 3500,
            cash_out_cents: 0,
            expected_cash_cents: 15900,
            counted_cents: sessionClosed ? 15800 : null,
            difference_cents: sessionClosed ? -100 : null,
          });
        }
        if (url === '/api/register-sessions/40' && method === 'GET') {
          // Sesión histórica previa al Sprint 04 con expected_cash_cents y difference_cents en null
          return jsonResponse({
            id: 40,
            branch_id: 1,
            register_id: 10,
            register_name: 'Caja 1',
            user_id: 2,
            opening_cents: 5000,
            opened_at: '2026-12-10T09:00:00Z',
            closed_at: '2026-12-10T18:00:00Z',
            cash_sales_cents: 8000,
            qr_sales_cents: 0,
            cash_in_cents: 0,
            cash_out_cents: 0,
            expected_cash_cents: null,
            counted_cents: 13000,
            difference_cents: null,
          });
        }
        if (url.startsWith('/api/register-sessions/40/sales?')) {
          return jsonResponse({
            data: [
              {
                id: 12,
                register_session_id: 40,
                total_cents: 8000,
                received_cents: null,
                change_cents: null,
                payment_method: 'cash',
                created_at: '2026-12-10T12:00:00Z',
              },
            ],
            current_page: 1,
            per_page: 15,
            total: 1,
            last_page: 1,
          });
        }
        if (
          url.startsWith('/api/register-sessions/95/sales?') ||
          url.startsWith('/api/register-sessions/95/movements?') ||
          url.startsWith('/api/register-sessions/40/movements?')
        ) {
          return jsonResponse({
            data: [],
            current_page: 1,
            per_page: 15,
            total: 0,
            last_page: 1,
          });
        }
        if (url === '/api/register-sessions/95/movements' && method === 'POST') {
          return jsonResponse({ movement_id: 701 }, 201);
        }
        if (url === '/api/register-sessions/95/close' && method === 'POST') {
          sessionClosed = true;
          return jsonResponse({
            cash_sales_cents: 2400,
            qr_sales_cents: 0,
            cash_in_cents: 3500,
            cash_out_cents: 0,
            expected_cash_cents: 15900,
            counted_cents: 15800,
            difference_cents: -100,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('¡Hola, Cajera Turno!')).toBeInTheDocument();
    });

    // 1) Abrir caja en la pantalla actualizada del Sprint 01 (Sucursal y caja)
    fireEvent.click(screen.getByRole('button', { name: /^Sucursal y caja$/i }));
    await waitFor(() => {
      expect(screen.getByText('Caja 2')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Abrir turno en esta caja/i }));
    const openDialog = await screen.findByRole('dialog');
    fireEvent.change(within(openDialog).getByLabelText(/Monto inicial en efectivo/i), {
      target: { value: '100.00' },
    });
    fireEvent.click(within(openDialog).getByRole('button', { name: 'Confirmar apertura' }));

    await waitFor(() => {
      expect(screen.getAllByText(/Sesión #95/i).length).toBeGreaterThan(0);
    });

    // 2) Ir a Movimientos y cierres -> registrar un ingreso de Bs. 35.00 y cerrar con Bs. 158.00
    fireEvent.click(screen.getAllByRole('button', { name: /^Movimientos y cierres$/i })[0]);

    await waitFor(() => {
      expect(screen.getByText('Control de efectivo de tu turno actual')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Monto en Bolivianos/i), {
      target: { value: '35.00' },
    });
    fireEvent.change(screen.getByLabelText(/Motivo obligatorio/i), {
      target: { value: 'Sencillo adicional' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Registrar ingreso' }));

    await waitFor(() => {
      expect(screen.getByText(/Ingreso #701/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Cerrar mi caja \(Arqueo\)/i }));
    const closeDialog = await screen.findByRole('dialog');
    fireEvent.change(within(closeDialog).getByLabelText(/Efectivo físico contado/i), {
      target: { value: '158.00' },
    });
    fireEvent.click(within(closeDialog).getByRole('button', { name: 'Confirmar cierre' }));

    await waitFor(() => {
      expect(screen.getByText(/Sesión #95 cerrada/i)).toBeInTheDocument();
    });

    // 3) Seleccionar la sesión histórica #40 y verificar que expected/difference/received/change null se muestran como "No disponible"
    fireEvent.click(screen.getByRole('button', { name: /Sesión #40 · Caja 1/i }));

    await waitFor(() => {
      expect(screen.getByText('Venta #12')).toBeInTheDocument();
    });

    // Esperado null, Diferencia null, Recibido null y Cambio null -> 4 ocurrencias de "No disponible"
    expect(screen.getAllByText('No disponible').length).toBeGreaterThanOrEqual(4);

    // Verificar las 3 llamadas con Idempotency-Key válida (apertura, ingreso y cierre)
    expect(idempotentCalls).toHaveLength(3);
    expect(idempotentCalls[0].url).toBe('/api/register-sessions');
    expect(isValidIdempotencyKey(idempotentCalls[0].key)).toBe(true);
    expect(idempotentCalls[0].body).toEqual({ register_id: 11, opening_cents: 10000 });

    expect(idempotentCalls[1].url).toBe('/api/register-sessions/95/movements');
    expect(isValidIdempotencyKey(idempotentCalls[1].key)).toBe(true);
    expect(idempotentCalls[1].body).toEqual({
      type: 'in',
      amount_cents: 3500,
      reason: 'Sencillo adicional',
    });

    expect(idempotentCalls[2].url).toBe('/api/register-sessions/95/close');
    expect(isValidIdempotencyKey(idempotentCalls[2].key)).toBe(true);
    expect(idempotentCalls[2].body).toEqual({ counted_cents: 15800 });
  });
});
