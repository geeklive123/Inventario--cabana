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

    // La cajera con caja abierta entra directo a Vender (cobro)
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^(Elige tu caja|Nueva venta)$/ })).toBeInTheDocument();
      expect(screen.getByText(/Caja 1 · Sesión #88/i)).toBeInTheDocument();
    });
    // El encabezado ya no repite el nombre de la cajera (está en el menú lateral)
    expect(document.querySelector('.mj-pos-cashier-chip')).toBeNull();

    // QR debe estar deshabilitado e identificado como no disponible
    expect(screen.getByRole('button', { name: /Pago QR.*Aún no disponible/i })).toBeDisabled();

    // Agregar 2 unidades de DEMO-001 -> cotización servidor a Precio Público (Bs. 20.00)
    fireEvent.change(screen.getByLabelText('Escanea o busca por nombre'), {
      target: { value: 'DEMO-001' },
    });
    fireEvent.change(screen.getByLabelText('Cantidad'), {
      target: { value: '2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar al carrito' }));

    await waitFor(() => {
      expect(screen.getByText('Público')).toBeInTheDocument();
    });

    // Quitar una línea vacía el carrito; se puede volver a escanear el SKU.
    fireEvent.click(screen.getByRole('button', { name: 'Quitar' }));
    expect(screen.getByText('El carrito está vacío')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Escanea o busca por nombre'), {
      target: { value: 'DEMO-001' },
    });
    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar al carrito' }));
    await waitFor(() => expect(screen.getByText('Público')).toBeInTheDocument());

    // Subir a 3 unidades -> servidor cambia a Mayorista (3 * 800 = 2400 centavos = Bs. 24.00)
    fireEvent.click(screen.getByLabelText('Aumentar cantidad de Osito Peluche Suave'));

    await waitFor(() => {
      expect(screen.getByText('Mayorista')).toBeInTheDocument();
    });

    // Ingresar Bs. 50.00 recibidos y confirmar cobro (primer envío sufre caída de conexión)
    // El botón guía a la cajera: primero pide el efectivo, luego cuánto falta y por último el cobro
    expect(screen.getByRole('button', { name: 'Ingresa el efectivo recibido' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Efectivo recibido'), { target: { value: '20' } });
    expect(screen.getByRole('button', { name: 'Faltan Bs. 4.00' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Efectivo recibido'), { target: { value: 'abc' } });
    expect(screen.getByLabelText('Efectivo recibido')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(/Usa solo números/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Efectivo recibido'), {
      target: { value: '50.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar Bs. 24.00' }));

    await waitFor(() => {
      expect(
        screen.getByText('Resultado incierto por interrupción de conexión'),
      ).toBeInTheDocument();
    });

    // El carrito sigue protegido y bloqueado; reintentar usando el botón seguro
    fireEvent.click(
      screen.getByRole('button', { name: /Reintentar cobro seguro/i }),
    );

    const receipt = await screen.findByLabelText('Comprobante de última venta');
    expect(within(receipt).getByText('Venta #501 · Cambio Bs. 26.00')).toBeInTheDocument();
    expect(within(receipt).getByText(/Total Bs\. 24\.00 · Recibido Bs\. 50\.00/)).toBeInTheDocument();
    fireEvent.click(within(receipt).getByRole('button', { name: /Siguiente cliente/i }));
    expect(screen.queryByLabelText('Comprobante de última venta')).not.toBeInTheDocument();

    // Ambos intentos enviaron exactamente la misma Idempotency-Key válida y el mismo cuerpo con received_cents: 5000
    expect(saleRequests).toHaveLength(2);
    expect(isValidIdempotencyKey(saleRequests[0].idemKey)).toBe(true);
    expect(saleRequests[1].idemKey).toBe(saleRequests[0].idemKey);
    expect(saleRequests[0].body).toEqual({
      session_id: 88,
      payment_method: 'cash',
      received_cents: 5000,
      expected_total_cents: 2400,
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
      expect(screen.getByRole('heading', { name: /^(Elige tu caja|Nueva venta)$/ })).toBeInTheDocument();
      expect(screen.getByLabelText('Escanea o busca por nombre')).not.toBeDisabled();
    });

    // Escribir MD-1 en el campo principal -> sin error 404, despliega automáticamente las coincidencias con sus fotos
    fireEvent.change(screen.getByLabelText('Escanea o busca por nombre'), {
      target: { value: 'MD-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar al carrito' }));

    await waitFor(() => {
      expect(screen.getByText(/Se encontraron 2 coincidencias para «MD-1»/i)).toBeInTheDocument();
      expect(screen.getByText('HEROE SALTARIN')).toBeInTheDocument();
      expect(screen.getByText('Spiderman Rebotable')).toBeInTheDocument();
    });

    const option = screen.getByRole('option', { name: /HEROE SALTARIN/ });
    expect(option.querySelector('img')).toHaveAttribute('src', 'https://example.test/img/heroe-saltarin.jpg');

    // Elegir HEROE SALTARIN cierra las coincidencias y deja su miniatura en el carrito
    fireEvent.click(option);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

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

    // 1) Sin caja abierta, Vender muestra las cajas para abrir una
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^(Elige tu caja|Nueva venta)$/ })).toBeInTheDocument();
      expect(screen.getByText('Caja 2')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Abrir caja' }));
    const openDialog = await screen.findByRole('dialog');
    fireEvent.change(within(openDialog).getByLabelText(/Monto inicial en efectivo/i), {
      target: { value: '100.00' },
    });
    fireEvent.click(within(openDialog).getByRole('button', { name: 'Abrir caja' }));

    await waitFor(() => {
      expect(screen.getAllByText(/Sesión #95/i).length).toBeGreaterThan(0);
    });

    // 2) Ir a Mi turno -> registrar un ingreso de Bs. 35.00 y cerrar con Bs. 158.00
    fireEvent.click(screen.getByRole('button', { name: /^Mi turno$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Mi turno' })).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(screen.getByText('Efectivo de tu turno')).toBeInTheDocument();
    });

    // Validación en línea: monto con letras y motivo vacío no se envían
    fireEvent.change(screen.getByLabelText('Monto'), { target: { value: '35abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registrar ingreso' }));
    expect(await screen.findByText(/Usa solo números/)).toBeInTheDocument();
    expect(screen.getByText(/Escribe el motivo/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Monto'), {
      target: { value: '35.00' },
    });
    fireEvent.change(screen.getByLabelText('Motivo'), {
      target: { value: 'Sencillo adicional' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Registrar ingreso' }));

    await waitFor(() => {
      expect(screen.getByText(/Ingreso #701/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar caja' }));
    const closeDialog = await screen.findByRole('dialog');
    const countedInput = within(closeDialog).getByLabelText('Efectivo contado');
    // Empieza vacío y no deja cerrar hasta escribir lo contado
    expect(countedInput).toHaveValue('');
    expect(within(closeDialog).getByRole('button', { name: 'Cerrar caja' })).toBeDisabled();
    await waitFor(() => expect(within(closeDialog).getByText('Bs. 159.00')).toBeInTheDocument());
    fireEvent.change(countedInput, { target: { value: '158.00' } });
    // Falta Bs. 1.00: exige explicar la diferencia antes de cerrar
    expect(within(closeDialog).getByText('−Bs. 1.00')).toBeInTheDocument();
    expect(within(closeDialog).getByRole('button', { name: 'Cerrar caja' })).toBeDisabled();
    fireEvent.change(within(closeDialog).getByLabelText('Motivo de la diferencia'), {
      target: { value: 'Faltó una moneda' },
    });
    fireEvent.click(within(closeDialog).getByRole('button', { name: 'Cerrar caja' }));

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
    expect(idempotentCalls[2].body).toEqual({
      counted_cents: 15800,
      difference_note: 'Faltó una moneda',
    });
  });
});
