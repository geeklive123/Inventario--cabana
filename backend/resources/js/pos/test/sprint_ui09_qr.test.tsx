import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AdminQrIncidentsScreen } from '../screens/AdminQrIncidentsScreen';
import { PosScreen } from '../screens/PosScreen';
import type { MeResponse } from '../types/api';
import { setDevModeOverrideForTests } from '../utils/env';
import { isValidIdempotencyKey } from '../utils/idempotency';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const CASHIER_USER: MeResponse = {
  id: 2,
  name: 'Cajera QR',
  email: 'cajera1.demo@example.test',
  role: 'cashier',
};

const ADMIN_USER: MeResponse = {
  id: 1,
  name: 'Admin QR',
  email: 'admin.demo@example.test',
  role: 'admin',
};

afterEach(() => {
  setDevModeOverrideForTests(null);
});

describe('Fase UI-09 — Bloqueo estricto del cobro QR en aplicación normal y producción', () => {
  it('mantiene deshabilitado el botón QR en el POS normal y no expone el laboratorio simulado en producción', async () => {
    setDevModeOverrideForTests(false);
    // La cajera cobra; administración solo supervisa (no tiene Vender en su menú).
    let me: MeResponse = CASHIER_USER;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/me') return jsonResponse(me);
        if (url === '/api/csrf') return jsonResponse({ csrf_token: 'csrf-qr-prod' });
        if (url === '/api/branches' || url === '/api/admin/branches') {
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
            user_id: me.id,
            opening_cents: 10000,
            opened_at: '2026-12-20T14:00:00Z',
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
        if (url === '/api/admin/users') return jsonResponse([]);
        // Panel: cajas y ventas de hoy de la sucursal
        if (url === '/api/admin/branches/1/registers') {
          return jsonResponse([{ id: 10, branch_id: 1, name: 'Caja 1', is_open: true }]);
        }
        if (url.startsWith('/api/branches/1/reports/sales?')) {
          return jsonResponse({
            branch_id: 1, from: '2026-12-20', to: '2026-12-20', timezone: 'America/La_Paz',
            summary: { sales_count: 0, total_cents: 0 },
            details: { data: [], current_page: 1, per_page: 1, total: 0, last_page: 1 },
          });
        }
        if (url.startsWith('/api/branches/1/reports/products?')) {
          return jsonResponse({
            branch_id: 1, from: '2026-12-20', to: '2026-12-20', timezone: 'America/La_Paz',
            summary: { units: 0, total_cents: 0 },
            details: { data: [], current_page: 1, per_page: 5, total: 0, last_page: 1 },
          });
        }
        if (url.startsWith('/api/admin/branches/1/qr-incidents')) {
          return jsonResponse({ message: 'Not Found' }, 404);
        }
        return jsonResponse({}, 404);
      }),
    );

    const cashierView = render(<App />);

    // 1) En el POS normal (cajera con caja abierta) el cobro QR sigue estrictamente deshabilitado
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^(Elige tu caja|Nueva venta)$/ })).toBeInTheDocument();
    });
    expect(await screen.findByRole('button', { name: /Pago QR.*Aún no disponible/i })).toBeDisabled();
    cashierView.unmount();
    window.sessionStorage.clear();

    // 2) Administración entra al Panel, sin Vender ni Mi turno en su menú
    me = ADMIN_USER;
    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Panel' })).toBeInTheDocument();
    });
    const mainNav = screen.getByRole('complementary', { name: 'Navegación principal' });
    expect(within(mainNav).queryByRole('button', { name: /^Caja$/i })).not.toBeInTheDocument();
    expect(within(mainNav).queryByRole('button', { name: /^Mi turno$/i })).not.toBeInTheDocument();

    // 3) En Cobros QR bajo modo producción no aparece el laboratorio simulado
    fireEvent.click(within(mainNav).getByRole('button', { name: /^QR Económico$/i }));
    fireEvent.click(within(mainNav).getByRole('button', { name: /^Incidencias$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Incidencias QR' })).toBeInTheDocument();
    });
    expect(
      screen.queryByText(/ENTORNO DE PRUEBA VISUAL UI-09/i),
    ).not.toBeInTheDocument();
  });
});

describe('Fase UI-09 — Flujo completo de cobro QR simulado en pruebas (espera, bloqueo, error de red y confirmación del servidor)', () => {
  it('bloquea el importe del QR, impide confirmación manual, conserva el intento ante fallo de red y solo confirma venta con sale_id del backend', async () => {
    const qrAttemptRequests: Array<{ key: string; body: unknown }> = [];
    const checkBodies: Array<string | null> = [];
    let checkCallCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const headers = new Headers(init?.headers);

        if (url === '/api/csrf') return jsonResponse({ csrf_token: 'csrf-qr-sim' });
        if (url === '/api/branches') return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        if (url.startsWith('/api/register-sessions/current?branch_id=1')) {
          return jsonResponse({
            id: 55,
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
        if (url.startsWith('/api/register-sessions/55/qr-attempts')) {
          return jsonResponse({
            data: [],
            current_page: 1,
            per_page: 10,
            total: 0,
            last_page: 1,
          });
        }
        if (url === '/api/products?branch_id=1&sku=DEMO-001') {
          return jsonResponse({
            id: 1,
            sku: 'DEMO-001',
            factory_code: 'REF-1',
            name: 'Bloques Cabana',
            description: null,
            category: 'Didáctico',
            brand: 'Cabana',
            image_urls: [],
            retail_cents: 2000,
            wholesale_cents: 1900,
            sell_unit: true,
            sell_dozen: false,
            sell_box: false,
            units_per_box: null,
            active: true,
            stock_mode: 'unlimited',
            stock_units: null,
            stock_label: 'Ilimitado',
            stock_configured: true,
          });
        }
        if (url === '/api/quotes' && method === 'POST') {
          return jsonResponse({
            lines: [
              {
                product_id: 1,
                sku: 'DEMO-001',
                name: 'Bloques Cabana',
                units: 3,
                unit_price_cents: 1900,
                subtotal_cents: 5700,
                stock_mode: 'unlimited',
                stock_units: null,
                stock_label: 'Ilimitado',
              },
            ],
            total_cents: 5700,
          });
        }
        if (url === '/api/qr-attempts' && method === 'POST') {
          qrAttemptRequests.push({
            key: headers.get('Idempotency-Key') ?? '',
            body: JSON.parse(String(init?.body ?? '{}')),
          });
          return jsonResponse(
            {
              id: 'qri_test_5700',
              status: 'prepared',
              total_cents: 5700,
              currency: 'BOB',
            },
            201,
          );
        }
        if (url === '/api/qr-attempts/qri_test_5700/generate' && method === 'POST') {
          return jsonResponse({
            id: 'qri_test_5700',
            status: 'pending',
            issue_code: null,
            image_available: true,
          });
        }
        if (url === '/api/qr-attempts/qri_test_5700/check' && method === 'POST') {
          checkCallCount += 1;
          checkBodies.push(init?.body ? String(init.body) : null);
          if (checkCallCount === 1) {
            throw new TypeError('Network timeout while polling bank');
          }
          return jsonResponse({
            id: 'qri_test_5700',
            status: 'completed',
            issue_code: null,
            bank_payment_confirmed: true,
            bank_reported_paid: true,
            sale_id: 910,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(
      <PosScreen
        user={CASHIER_USER}
        workstation={null}
        onSelectWorkstation={vi.fn()}
        onNavigate={vi.fn()}
        uncertainSale={null}
        onChangeUncertainSale={vi.fn()}
        qrCheckoutEnabled={true}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^(Elige tu caja|Nueva venta)$/ })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Escanea o busca por nombre'), {
      target: { value: 'DEMO-001' },
    });
    fireEvent.change(screen.getByLabelText('Cantidad'), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar al carrito' }));

    await waitFor(() => {
      expect(screen.getByText('Mayorista')).toBeInTheDocument();
    });

    // Iniciar cobro con QR
    fireEvent.click(screen.getByRole('button', { name: /Cobro con QR/i }));

    const dialog = await screen.findByRole('dialog', { name: 'Ventana de cobro con QR' });
    await waitFor(() => {
      expect(within(dialog).getByText('Esperando pago del cliente')).toBeInTheDocument();
      expect(
        within(dialog).getByAltText('Código QR bancario del intento qri_test_5700'),
      ).toHaveAttribute('src', '/api/qr-attempts/qri_test_5700/image');
    });

    // Reglas críticas: Idempotency-Key válida, sin total enviado desde cliente, sin botón de confirmación manual
    expect(qrAttemptRequests).toHaveLength(1);
    expect(isValidIdempotencyKey(qrAttemptRequests[0].key)).toBe(true);
    expect(qrAttemptRequests[0].body).toEqual({
      session_id: 55,
      items: [{ sku: 'DEMO-001', presentation: 'unit', quantity: 3 }],
    });
    expect(
      within(dialog).queryByRole('button', { name: /confirmar pago manual/i }),
    ).not.toBeInTheDocument();

    // Si minimiza la ventana, NO se abandona silenciosamente y el carrito/importe siguen bloqueados
    fireEvent.click(within(dialog).getByRole('button', { name: /Minimizar/i }));
    expect(
      screen.getByText(/Intento de cobro QR pendiente \(qri_test_5700\)/i),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Aumentar cantidad de Bloques Cabana')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Quitar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^(Cobrar Bs\.|Ingresa el efectivo)/ })).toBeDisabled();

    // Reabrir la misma ventana QR
    fireEvent.click(screen.getByRole('button', { name: /Abrir ventana de cobro QR/i }));
    const reopened = await screen.findByRole('dialog', { name: 'Ventana de cobro con QR' });

    // Primer /check sufre caída de comunicación -> conserva el intento y muestra aviso claro
    fireEvent.click(
      within(reopened).getByRole('button', { name: /Verificar pago/i }),
    );
    await waitFor(() => {
      expect(
        within(reopened).getByText('Error de comunicación al consultar el servidor'),
      ).toBeInTheDocument();
    });

    // Segundo /check recibe confirmación definitiva del servidor con sale_id: 910
    fireEvent.click(
      within(reopened).getByRole('button', { name: /Reintentar verificación/i }),
    );
    await waitFor(() => {
      expect(
        within(reopened).getByText('¡Pago QR confirmado! Venta #910 registrada'),
      ).toBeInTheDocument();
    });

    // Ninguna consulta /check envió paid:true ni importes desde el frontend
    expect(checkBodies).toEqual([null, null]);

    // Al finalizar se limpia el carrito para el siguiente cliente
    fireEvent.click(
      within(reopened).getByRole('button', { name: /Finalizar y atender siguiente cliente/i }),
    );
    await waitFor(() => {
      expect(screen.getByText('El carrito está vacío')).toBeInTheDocument();
    });
  });

  it('recupera intento pendiente expirado de la sesión y muestra alerta crítica cuando el pago queda en review con incidencia', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/csrf') return jsonResponse({ csrf_token: 'csrf-qr-rec' });
        if (url === '/api/branches') return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        if (url.startsWith('/api/register-sessions/current?branch_id=1')) {
          return jsonResponse({
            id: 60,
            branch_id: 1,
            register_id: 10,
            register_name: 'Caja 1',
            user_id: 2,
            opening_cents: 10000,
            opened_at: '2026-12-20T14:00:00Z',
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
        if (url.startsWith('/api/register-sessions/60/qr-attempts')) {
          return jsonResponse({
            data: [
              {
                id: 71,
                public_id: 'qri_rec_expired_01',
                branch_id: 1,
                register_session_id: 60,
                user_id: 2,
                status: 'pending',
                total_cents: 4500,
                currency: 'BOB',
                issue_code: null,
                cart_snapshot: [
                  {
                    sku: 'JUG-77',
                    name: 'Pista Eléctrica',
                    units: 1,
                    unit_price_cents: 4500,
                    subtotal_cents: 4500,
                  },
                ],
                expires_at: '2020-01-01T00:00:00Z',
                created_at: '2020-01-01T00:00:00Z',
                bank_payment_confirmed: false,
                bank_reported_paid: false,
                sale: null,
              },
            ],
            current_page: 1,
            per_page: 10,
            total: 1,
            last_page: 1,
          });
        }
        if (url === '/api/qr-attempts/qri_rec_expired_01/check' && method === 'POST') {
          return jsonResponse({
            id: 'qri_rec_expired_01',
            status: 'review',
            issue_code: 'sale_finalize_failed',
            bank_payment_confirmed: true,
            bank_reported_paid: true,
            sale_id: null,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(
      <PosScreen
        user={CASHIER_USER}
        workstation={null}
        onSelectWorkstation={vi.fn()}
        onNavigate={vi.fn()}
        uncertainSale={null}
        onChangeUncertainSale={vi.fn()}
        qrCheckoutEnabled={true}
      />,
    );

    const dialog = await screen.findByRole('dialog', { name: 'Ventana de cobro con QR' });

    // Muestra banner de recuperación + aviso de QR expirado localmente
    expect(
      within(dialog).getByText(/Intento QR pendiente recuperado \(qri_rec_expired_01\)/i),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Tiempo de espera del QR cumplido \(QR expirado\)/i),
    ).toBeInTheDocument();

    // Al verificar con el servidor, el banco sí cobró pero falló la finalización por stock -> pasa a review
    fireEvent.click(
      within(dialog).getByRole('button', { name: /Verificar pago/i }),
    );

    await waitFor(() => {
      expect(
        within(dialog).getByText(/Pago bancario detectado con incidencia — NO volver a cobrar/i),
      ).toBeInTheDocument();
      expect(within(dialog).getByText(/no es una venta finalizada/i)).toBeInTheDocument();
    });
  });
});

describe('Fase UI-09 — Vista administrativa de incidencias QR y reintento auditado con motivo', () => {
  it('lista intentos review/unknown, muestra evidencia bancaria y eventos, y envía retry con motivo obligatorio', async () => {
    let retryRequestBody: unknown = null;
    let resolved = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/csrf') return jsonResponse({ csrf_token: 'csrf-admin-qr' });
        if (url === '/api/branches') return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        if (url.startsWith('/api/admin/branches/1/qr-incidents')) {
          return jsonResponse({
            data: resolved
              ? []
              : [
                  {
                    id: 81,
                    public_id: 'qri_inc_81',
                    branch_id: 1,
                    register_session_id: 12,
                    user_id: 2,
                    status: 'review',
                    total_cents: 5700,
                    currency: 'BOB',
                    issue_code: 'sale_finalize_failed',
                    cart_snapshot: [],
                    expires_at: null,
                    created_at: '2026-12-20T18:00:00Z',
                    bank_payment_confirmed: true,
                    bank_reported_paid: true,
                    sale: null,
                  },
                ],
            current_page: 1,
            per_page: 25,
            total: resolved ? 0 : 1,
            last_page: 1,
          });
        }
        if (url === '/api/admin/qr-incidents/qri_inc_81' && method === 'GET') {
          return jsonResponse({
            attempt: {
              id: 81,
              public_id: 'qri_inc_81',
              branch_id: 1,
              register_session_id: 12,
              user_id: 2,
              status: resolved ? 'completed' : 'review',
              total_cents: 5700,
              currency: 'BOB',
              issue_code: resolved ? null : 'sale_finalize_failed',
              cart_snapshot: [],
              expires_at: null,
              created_at: '2026-12-20T18:00:00Z',
            },
            sale_id: resolved ? 990 : null,
            bank_reported_paid: true,
            bank_payment_confirmed: true,
            reference_verified: true,
            events: {
              data: [
                {
                  id: 1,
                  user_id: 2,
                  event: 'payment_observed',
                  from_status: 'pending',
                  to_status: 'review',
                  reason: 'Stock insuficiente al finalizar',
                  created_at: '2026-12-20T18:01:00Z',
                },
              ],
              current_page: 1,
              per_page: 25,
              total: 1,
              last_page: 1,
            },
          });
        }
        if (url === '/api/admin/qr-incidents/qri_inc_81/retry' && method === 'POST') {
          retryRequestBody = JSON.parse(String(init?.body ?? '{}'));
          resolved = true;
          return jsonResponse({
            id: 'qri_inc_81',
            status: 'completed',
            issue_code: null,
            sale_id: 990,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<AdminQrIncidentsScreen user={ADMIN_USER} />);

    await waitFor(() => {
      expect(screen.getByText('qri_inc_81')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }));

    await waitFor(() => {
      expect(screen.getByText('Referencia comercial')).toBeInTheDocument();
      expect(screen.getByText('Stock insuficiente al finalizar')).toBeInTheDocument();
    });

    fireEvent.change(
      screen.getByLabelText(/Motivo obligatorio para reintento de finalización/i),
      { target: { value: 'Stock controlado ajustado tras conteo físico' } },
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: /Reintentar finalización con evidencia verificada/i,
      }),
    );

    await waitFor(() => {
      expect(screen.getByText(/Venta #990 finalizada/i)).toBeInTheDocument();
    });

    expect(retryRequestBody).toEqual({
      reason: 'Stock controlado ajustado tras conteo físico',
    });
  });
});
