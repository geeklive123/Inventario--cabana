import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { isValidIdempotencyKey } from '../utils/idempotency';
import { setDevModeOverrideForTests } from '../utils/env';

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

describe('Auditoría pre-Sprint 06 — Restricción estricta de datos simulados a entorno de desarrollo', () => {
  it('en compilación de producción NO ofrece acceso sin sesión a la vista simulada ni activa datos ficticios automáticamente', async () => {
    setDevModeOverrideForTests(false);

    // 1) Sin sesión activa (/api/me sin conexión) en modo producción
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );

    const firstRender = render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Ingresar/i })).toBeInTheDocument();
    });

    // El botón sin sesión para abrir la simulación del Sprint 05 NO debe existir en producción
    expect(
      screen.queryByRole('button', {
        name: /Abrir vista previa simulada — Sprint 05/i,
      }),
    ).not.toBeInTheDocument();

    firstRender.unmount();

    // 2) Con sesión de administrador en producción: si /api/admin/catalog-imports falla, muestra error real y NO carga simulación
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/me') {
          return jsonResponse({
            id: 1,
            name: 'Admin Producción',
            email: 'admin@mundo-juguete.test',
            role: 'admin',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-prod-1' });
        }
        if (url === '/api/branches' || url === '/api/admin/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        }
        if (url.startsWith('/api/registers')) {
          return jsonResponse([]);
        }
        if (url === '/api/admin/users') {
          return jsonResponse([
            {
              id: 1,
              name: 'Admin Producción',
              email: 'admin@mundo-juguete.test',
              role: 'admin',
              active: true,
              branch_ids: [1],
            },
          ]);
        }
        if (url === '/api/admin/catalog-imports') {
          return jsonResponse({ message: 'Servicio de revisión no disponible.' }, 503);
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('¡Hola, Admin Producción!')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Migración 814 productos/i }));

    await waitFor(() => {
      expect(screen.getByText(/Servicio de revisión no disponible/i)).toBeInTheDocument();
    });

    expect(
      screen.queryByText(/MODO DE DATOS SIMULADOS CLARAMENTE IDENTIFICADO/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Ver lote simulado/i }),
    ).not.toBeInTheDocument();

    // Y la confirmación de los 814 productos sigue deshabilitada
    expect(
      screen.getByRole('button', {
        name: /Confirmar importación de 814 productos \(Deshabilitado\)/i,
      }),
    ).toBeDisabled();
  });
});

describe('Auditoría Sprint 04 — Persistencia de Idempotency-Key y cuerpo ante cobro incierto al navegar', () => {
  it('conserva clave y cuerpo exactos tras navegar a Movimientos y cierres y volver al POS, y exige vaciar carrito para salir sin reintentar', async () => {
    const saleRequests: Array<{ idemKey: string; body: Record<string, unknown> }> = [];
    let failSaleNetwork = true;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const headers = (init?.headers ?? {}) as Record<string, string>;

        if (url === '/api/me') {
          return jsonResponse({
            id: 2,
            name: 'Cajera Resiliente',
            email: 'cajera.resiliente@example.test',
            role: 'cashier',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-resilient-pos' });
        }
        if (url === '/api/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        }
        if (url.startsWith('/api/registers?branch_id=1')) {
          return jsonResponse([{ id: 10, name: 'Caja 1', is_open: true, my_session_id: 77 }]);
        }
        if (url.startsWith('/api/register-sessions/current?branch_id=1') || url === '/api/register-sessions/77') {
          return jsonResponse({
            id: 77,
            branch_id: 1,
            register_id: 10,
            register_name: 'Caja 1',
            user_id: 2,
            opening_cents: 10000,
            opened_at: '2026-12-20T12:00:00Z',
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
        if (url.startsWith('/api/register-sessions?branch_id=1')) {
          return jsonResponse({
            data: [
              {
                id: 77,
                branch_id: 1,
                register_id: 10,
                register_name: 'Caja 1',
                user_id: 2,
                opening_cents: 10000,
                opened_at: '2026-12-20T12:00:00Z',
                closed_at: null,
                counted_cents: null,
                expected_cents: null,
                difference_cents: null,
              },
            ],
            current_page: 1,
            per_page: 25,
            total: 1,
            last_page: 1,
          });
        }
        if (url.startsWith('/api/register-sessions/77/movements')) {
          return jsonResponse({
            data: [],
            current_page: 1,
            per_page: 25,
            total: 0,
            last_page: 1,
          });
        }
        if (url.startsWith('/api/register-sessions/77/sales')) {
          return jsonResponse({
            data: [
              {
                id: 901,
                total_cents: 1500,
                received_cents: 2000,
                change_cents: 500,
                payment_method: 'cash',
                created_at: '2026-12-20T12:05:00Z',
              },
            ],
            current_page: 1,
            per_page: 10,
            total: 1,
            last_page: 1,
          });
        }
        if (url.startsWith('/api/register-closures')) {
          return jsonResponse({
            data: [],
            current_page: 1,
            per_page: 25,
            total: 0,
            last_page: 1,
          });
        }
        if (url === '/api/products?branch_id=1&sku=SKU-LOCK') {
          return jsonResponse({
            id: 5,
            sku: 'SKU-LOCK',
            factory_code: null,
            name: 'Tren de Madera',
            description: null,
            category: 'Madera',
            brand: 'MJ',
            image_urls: [],
            retail_cents: 1500,
            wholesale_cents: 1200,
            sell_unit: true,
            sell_dozen: false,
            sell_box: false,
            units_per_box: null,
            stock_mode: 'controlled',
            stock_units: 10,
            stock_label: '10',
            stock_configured: true,
          });
        }
        if (url === '/api/quotes' && method === 'POST') {
          return jsonResponse({
            lines: [
              {
                product_id: 5,
                sku: 'SKU-LOCK',
                name: 'Tren de Madera',
                units: 1,
                unit_price_cents: 1500,
                subtotal_cents: 1500,
                stock_mode: 'controlled',
                stock_units: 10,
                stock_label: '10',
              },
            ],
            total_cents: 1500,
          });
        }
        if (url === '/api/sales' && method === 'POST') {
          saleRequests.push({
            idemKey: headers['Idempotency-Key'] ?? '',
            body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
          });
          if (failSaleNetwork) {
            throw new TypeError('Network lost mid-flight');
          }
          return jsonResponse(
            {
              sale_id: 901,
              total_cents: 1500,
              received_cents: 2000,
              change_cents: 500,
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
      expect(screen.getByText('¡Hola, Cajera Resiliente!')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Punto de venta$/i }));

    await waitFor(() => {
      expect(screen.getByText('Punto de Venta (POS)')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Código SKU exacto'), {
      target: { value: 'SKU-LOCK' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar al carrito' }));

    await waitFor(() => {
      expect(screen.getAllByText('Tren de Madera').length).toBeGreaterThan(0);
    });

    fireEvent.change(screen.getByLabelText(/Efectivo recibido del cliente/i), {
      target: { value: '20.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirmar venta en efectivo/i }));

    await waitFor(() => {
      expect(
        screen.getByText('Resultado incierto por interrupción de conexión'),
      ).toBeInTheDocument();
    });

    // Aparece aviso global en la barra lateral
    expect(
      screen.getByRole('button', { name: /Cobro POS pendiente de verificar/i }),
    ).toBeInTheDocument();

    // La cajera navega a Movimientos y cierres para inspeccionar la sesión y luego regresa al POS
    fireEvent.click(screen.getByRole('button', { name: /^Movimientos y cierres$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Sesión activa, movimientos y cierres/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Cobro POS pendiente de verificar/i }));

    // Al volver al POS, la operación incierta, el carrito y el monto recibido siguen intactos y bloqueados
    await waitFor(() => {
      expect(
        screen.getByText('Resultado incierto por interrupción de conexión'),
      ).toBeInTheDocument();
      expect(screen.getAllByText('Tren de Madera').length).toBeGreaterThan(0);
    });
    expect(screen.getByLabelText(/Efectivo recibido del cliente/i)).toHaveValue('20.00');
    expect(screen.getByLabelText(/Efectivo recibido del cliente/i)).toBeDisabled();

    // Antes de consultar las ventas del servidor, no se ofrece salir de la recuperación
    expect(
      screen.queryByRole('button', {
        name: /Finalizar recuperación y vaciar carrito para nuevo cliente/i,
      }),
    ).not.toBeInTheDocument();

    // Consultar las últimas ventas registradas en la sesión desde el panel de recuperación
    fireEvent.click(
      screen.getByRole('button', { name: /Consultar últimas ventas de la sesión/i }),
    );
    await waitFor(() => {
      expect(screen.getByText(/Venta #901/i)).toBeInTheDocument();
    });

    // Si abre la opción de finalizar recuperación puede conservarla bloqueada sin vaciar ni perder la clave
    fireEvent.click(
      screen.getByRole('button', {
        name: /Finalizar recuperación y vaciar carrito para nuevo cliente/i,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Conservar bloqueado/i }));

    // Ahora restablecemos la red y usamos Reintentar cobro seguro -> debe enviar EXACTAMENTE la misma Idempotency-Key y cuerpo
    failSaleNetwork = false;
    fireEvent.click(
      screen.getByRole('button', { name: /Reintentar cobro seguro \(misma Idempotency-Key\)/i }),
    );

    await waitFor(() => {
      expect(screen.getByText('¡Venta #901 registrada en efectivo!')).toBeInTheDocument();
    });

    expect(saleRequests).toHaveLength(2);
    expect(isValidIdempotencyKey(saleRequests[0].idemKey)).toBe(true);
    expect(saleRequests[1].idemKey).toBe(saleRequests[0].idemKey);
    expect(saleRequests[1].body).toEqual(saleRequests[0].body);
    expect(saleRequests[1].body).toEqual({
      session_id: 77,
      payment_method: 'cash',
      received_cents: 2000,
      items: [{ sku: 'SKU-LOCK', presentation: 'unit', quantity: 1 }],
    });

    // Segundo escenario: si vuelve a cortarse la red y tras consultar ventas decide finalizar recuperación, se vacía el carrito para impedir reenviar con nueva clave
    failSaleNetwork = true;
    fireEvent.change(screen.getByLabelText('Código SKU exacto'), {
      target: { value: 'SKU-LOCK' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar al carrito' }));
    await waitFor(() => {
      expect(screen.getAllByText('Tren de Madera').length).toBeGreaterThan(0);
    });
    fireEvent.change(screen.getByLabelText(/Efectivo recibido del cliente/i), {
      target: { value: '20.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirmar venta en efectivo/i }));
    await waitFor(() => {
      expect(
        screen.getByText('Resultado incierto por interrupción de conexión'),
      ).toBeInTheDocument();
    });

    // La nueva operación generó una clave distinta a la de la venta anterior ya concluida
    expect(saleRequests).toHaveLength(3);
    expect(saleRequests[2].idemKey).not.toBe(saleRequests[0].idemKey);

    fireEvent.click(
      screen.getByRole('button', { name: /Consultar últimas ventas de la sesión/i }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole('button', {
          name: /Finalizar recuperación y vaciar carrito para nuevo cliente/i,
        }),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', {
        name: /Finalizar recuperación y vaciar carrito para nuevo cliente/i,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Confirmar y vaciar carrito/i }));

    await waitFor(() => {
      expect(screen.queryAllByText('Tren de Madera')).toHaveLength(0);
      expect(
        screen.queryByRole('button', { name: /Cobro POS pendiente de verificar/i }),
      ).not.toBeInTheDocument();
    });
  });
  it('recupera la misma operación después de recargar con una respuesta incierta', async () => {
    localStorage.clear();
    sessionStorage.clear();
    const attempts: Array<{ key: string | null; body: string | null }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/me') {
          return jsonResponse({
            id: 2,
            name: 'Cajera Recarga',
            email: 'cajera.recarga@example.test',
            role: 'cashier',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-reload-pos' });
        }
        if (url === '/api/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        }
        if (url.startsWith('/api/registers?branch_id=1')) {
          return jsonResponse([{ id: 10, name: 'Caja 1', is_open: true, my_session_id: 77 }]);
        }
        if (url.startsWith('/api/register-sessions/current?branch_id=1')) {
          return jsonResponse({
            id: 77,
            branch_id: 1,
            register_id: 10,
            register_name: 'Caja 1',
            user_id: 2,
            opening_cents: 10000,
            opened_at: '2026-12-20T12:00:00Z',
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
        if (url === '/api/products?branch_id=1&sku=SKU-RELOAD') {
          return jsonResponse({
            id: 9,
            sku: 'SKU-RELOAD',
            factory_code: null,
            name: 'Muñeca Articulada',
            description: null,
            category: 'Muñecas',
            brand: 'MJ',
            image_urls: [],
            retail_cents: 2500,
            wholesale_cents: 2000,
            sell_unit: true,
            sell_dozen: false,
            sell_box: false,
            units_per_box: null,
            stock_mode: 'controlled',
            stock_units: 8,
            stock_label: '8',
            stock_configured: true,
          });
        }
        if (url === '/api/quotes' && method === 'POST') {
          return jsonResponse({
            lines: [
              {
                product_id: 9,
                sku: 'SKU-RELOAD',
                name: 'Muñeca Articulada',
                units: 1,
                unit_price_cents: 2500,
                subtotal_cents: 2500,
                stock_mode: 'controlled',
                stock_units: 8,
                stock_label: '8',
              },
            ],
            total_cents: 2500,
          });
        }
        if (url === '/api/sales' && method === 'POST') {
          attempts.push({ key: new Headers(init?.headers).get('Idempotency-Key'), body: String(init?.body ?? '') });
          expect(localStorage.length).toBe(1);
          throw new TypeError('Connection reset during checkout');
        }
        return jsonResponse({}, 404);
      }),
    );

    const firstSessionTab = render(<App />);

    await waitFor(() => {
      expect(screen.getByText('¡Hola, Cajera Recarga!')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Punto de venta$/i }));
    await waitFor(() => {
      expect(screen.getByText('Punto de Venta (POS)')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Código SKU exacto'), {
      target: { value: 'SKU-RELOAD' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar al carrito' }));
    await waitFor(() => {
      expect(screen.getAllByText('Muñeca Articulada').length).toBeGreaterThan(0);
    });

    fireEvent.change(screen.getByLabelText(/Efectivo recibido del cliente/i), {
      target: { value: '30.00' },
    });
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Confirmar venta en efectivo/i }),
      ).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirmar venta en efectivo/i }));

    await waitFor(() => {
      expect(
        screen.getByText('Resultado incierto por interrupción de conexión'),
      ).toBeInTheDocument();
      expect(screen.getByText(/se guardaron en este navegador antes de enviar/i)).toBeInTheDocument();
    });

    // 1) Verifica que beforeunload intercepta el intento accidental de recarga/cierre mientras la pestaña está viva
    const unloadWhileUncertain = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadWhileUncertain);
    expect(unloadWhileUncertain.defaultPrevented).toBe(true);

    // 2) Se conserva la operación en localStorage, sin depender de la pestaña.
    expect(localStorage.length).toBe(1);
    expect(sessionStorage.length).toBe(0);

    // 3) Simular recarga completa (F5) o cierre y reapertura del navegador
    firstSessionTab.unmount();

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('¡Hola, Cajera Recarga!')).toBeInTheDocument();
    });

    // Tras recargar se recupera el cobro pendiente de la misma cuenta.
    expect(
      screen.queryByRole('button', { name: /Cobro POS pendiente de verificar/i }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Punto de venta$/i }));
    await waitFor(() => {
      expect(screen.getByText('Punto de Venta (POS)')).toBeInTheDocument();
    });

    expect(
      screen.queryByText('Resultado incierto por interrupción de conexión'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Muñeca Articulada').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Reintentar cobro seguro/i }));
    await waitFor(() => expect(attempts).toHaveLength(2));
    expect(attempts[1]).toEqual(attempts[0]);

    const unloadAfterReload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadAfterReload);
    expect(unloadAfterReload.defaultPrevented).toBe(true);
  });
});
