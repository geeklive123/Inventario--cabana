import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { formatCentsToBolivianos } from '../utils/money';
import {
  formatLaPazTimestamp,
  validateUtcReportPeriod,
} from '../utils/reportDates';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Sprint 06 — Conversión de horarios UTC vs. referencia Bolivia (UTC−04:00) y límite de 366 días', () => {
  it('calcula la ventana exacta [from 00:00:00 UTC, < (to+1d) 00:00:00 UTC), su referencia UTC−04:00 y valida el máximo de 366 días', () => {
    expect(formatLaPazTimestamp('2026-12-20 03:59:59')).toBe('2026-12-19 23:59:59 America/La_Paz');
    expect(formatLaPazTimestamp('2026-12-20T04:00:00Z')).toBe('2026-12-20 00:00:00 America/La_Paz');

    // Año bisiesto completo = 366 días inclusivos -> válido
    expect(validateUtcReportPeriod('2024-01-01', '2024-12-31')).toEqual({
      valid: true,
      inclusiveDays: 366,
      error: null,
    });

    // 367 días inclusivos -> rechazado
    const tooLong = validateUtcReportPeriod('2024-01-01', '2025-01-01');
    expect(tooLong.valid).toBe(false);
    expect(tooLong.inclusiveDays).toBe(367);
    expect(tooLong.error).toContain('366 días');

    // Fecha final anterior a la inicial -> rechazado
    const inverted = validateUtcReportPeriod('2026-12-20', '2026-12-19');
    expect(inverted.valid).toBe(false);


  });
});

describe('Sprint 06 — Reportes conectados por sucursal para Administrador (ventas, SKU, caja con null, inventario y movimientos)', () => {
  it('consulta los 5 reportes reales por sucursal con paginación y filtros, muestra históricos null como No disponible y respeta Ilimitado / Sin configurar', async () => {
    const reportCalls: string[] = [];
    let adminUsersCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/reports/') || url.includes('/inventory?')) {
          reportCalls.push(url);
        }

        if (url === '/api/me') {
          return jsonResponse({
            id: 1,
            name: 'Admin Reportes',
            email: 'admin.demo@example.test',
            role: 'admin',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-s6-admin' });
        }
        if (url === '/api/branches' || url === '/api/admin/branches') {
          return jsonResponse([
            { id: 1, name: 'Sucursal Central' },
            { id: 2, name: 'Sucursal Norte' },
          ]);
        }
        if (url.startsWith('/api/registers?branch_id=1')) {
          return jsonResponse([
            { id: 10, name: 'Caja Principal', is_open: false, my_session_id: null },
            { id: 11, name: 'Caja Rápida', is_open: false, my_session_id: null },
          ]);
        }
        if (url.startsWith('/api/registers?branch_id=2')) {
          return jsonResponse([
            { id: 20, name: 'Caja Norte 1', is_open: false, my_session_id: null },
          ]);
        }
        if (url === '/api/admin/users') {
          adminUsersCalls += 1;
          return jsonResponse([
            {
              id: 1,
              name: 'Admin Reportes',
              email: 'admin.demo@example.test',
              role: 'admin',
              active: true,
              branch_ids: [1, 2],
            },
            {
              id: 2,
              name: 'Cajera Ana',
              email: 'cajera1.demo@example.test',
              role: 'cashier',
              active: true,
              branch_ids: [1],
            },
          ]);
        }

        // Panel: cajas por sucursal y ventas de hoy de la Sucursal Norte (sin movimientos)
        if (url === '/api/admin/branches/1/registers' || url === '/api/admin/branches/2/registers') {
          return jsonResponse([]);
        }
        if (url.startsWith('/api/branches/2/reports/sales?')) {
          return jsonResponse({
            branch_id: 2, from: '2026-12-20', to: '2026-12-20', timezone: 'America/La_Paz',
            summary: { sales_count: 0, total_cents: 0 },
            details: { data: [], current_page: 1, per_page: 1, total: 0, last_page: 1 },
          });
        }
        if (url.startsWith('/api/branches/2/reports/products?')) {
          return jsonResponse({
            branch_id: 2, from: '2026-12-20', to: '2026-12-20', timezone: 'America/La_Paz',
            summary: { units: 0, total_cents: 0 },
            details: { data: [], current_page: 1, per_page: 5, total: 0, last_page: 1 },
          });
        }

        // 1) Reporte de ventas con paginación (página 1 y página 2)
        if (url.startsWith('/api/branches/1/reports/sales?')) {
          const isPage2 = /[?&]page=2(&|$)/.test(url);
          return jsonResponse({
            branch_id: 1,
            from: '2026-12-01',
            to: '2026-12-20',
            timezone: 'America/La_Paz',
            summary: {
              sales_count: 15,
              total_cents: 185000,
            },
            details: {
              data: isPage2
                ? [
                    {
                      sale_date: '2026-12-20',
                      register_id: 11,
                      register_name: 'Caja Rápida',
                      cashier_id: 2,
                      cashier_name: 'Cajera Ana',
                      sales_count: 5,
                      total_cents: 60000,
                    },
                  ]
                : [
                    {
                      sale_date: '2026-12-19',
                      register_id: 10,
                      register_name: 'Caja Principal',
                      cashier_id: 2,
                      cashier_name: 'Cajera Ana',
                      sales_count: 10,
                      total_cents: 125000,
                    },
                  ],
              current_page: isPage2 ? 2 : 1,
              per_page: 25,
              total: 2,
              last_page: 2,
            },
          });
        }

        // 2) Reporte de productos vendidos por SKU histórico
        if (url.startsWith('/api/branches/1/reports/products?')) {
          return jsonResponse({
            branch_id: 1,
            from: '2026-12-01',
            to: '2026-12-20',
            timezone: 'America/La_Paz',
            summary: {
              units: 34,
              total_cents: 94200,
            },
            details: {
              data: [
                {
                  sku: 'DEMO-001',
                  product_count: 1,
                  units: 14,
                  total_cents: 42000,
                },
                {
                  sku: 'SKU-HIST-99',
                  product_count: 2,
                  units: 20,
                  total_cents: 52200,
                },
              ],
              current_page: 1,
              per_page: 25,
              total: 2,
              last_page: 1,
            },
          });
        }

        // 3) Reporte de caja con cierres históricos null y sumas conocidas parciales
        if (url.startsWith('/api/branches/1/reports/cash?')) {
          return jsonResponse({
            branch_id: 1,
            from: '2026-12-01',
            to: '2026-12-20',
            timezone: 'America/La_Paz',
            summary: {
              opening: { count: 2, known_amount_cents: 20000, unknown_amount_count: 0 },
              cash_sale: { count: 15, known_amount_cents: 185000, unknown_amount_count: 0 },
              in: { count: 1, known_amount_cents: 5000, unknown_amount_count: 0 },
              out: { count: 1, known_amount_cents: 2000, unknown_amount_count: 0 },
              closing: {
                count: 2,
                known_amount_cents: 95000,
                unknown_amount_count: 1,
                known_difference_cents: -150,
                unknown_difference_count: 1,
                unknown_expected_count: 1,
              },
            },
            events: {
              data: [
                {
                  event_id: 81,
                  event_type: 'closing',
                  occurred_at: '2026-12-20 01:30:00',
                  session_id: 81,
                  register_id: 10,
                  register_name: 'Caja Principal',
                  cashier_id: 2,
                  cashier_name: 'Cajera Ana',
                  actor_id: 2,
                  actor_name: 'Cajera Ana',
                  amount_cents: 95000,
                  expected_cents: 95150,
                  difference_cents: -150,
                  reason: null,
                },
                {
                  event_id: 12,
                  event_type: 'closing',
                  occurred_at: '2026-12-05 22:10:00',
                  session_id: 12,
                  register_id: 10,
                  register_name: 'Caja Principal',
                  cashier_id: 2,
                  cashier_name: 'Cajera Ana',
                  actor_id: 2,
                  actor_name: 'Cajera Ana',
                  amount_cents: null,
                  expected_cents: null,
                  difference_cents: null,
                  reason: null,
                },
              ],
              current_page: 1,
              per_page: 25,
              total: 2,
              last_page: 1,
            },
          });
        }

        // 4) Inventario actual (Controlado en 0, Ilimitado y Sin configurar)
        if (url.startsWith('/api/branches/1/inventory?')) {
          return jsonResponse({
            data: [
              {
                branch_id: 1,
                product_id: 101,
                sku: 'CTRL-ZERO',
                name: 'Rompecabezas Agotado',
                active: true,
                configured: true,
                mode: 'controlled',
                units: 0,
                label: '0',
              },
              {
                branch_id: 1,
                product_id: 102,
                sku: 'UNLIM-01',
                name: 'Globo Metálico Estrella',
                active: true,
                configured: true,
                mode: 'unlimited',
                units: null,
                label: 'Ilimitado',
              },
              {
                branch_id: 1,
                product_id: 103,
                sku: 'UNCONF-01',
                name: 'Pista Eléctrica Nueva',
                active: false,
                configured: false,
                mode: null,
                units: null,
                label: 'Sin configurar',
              },
            ],
            current_page: 1,
            per_page: 25,
            total: 3,
            last_page: 1,
          });
        }

        // 5) Movimientos de inventario (incluyendo venta sobre stock ilimitado con units_before/after null)
        if (url.startsWith('/api/branches/1/reports/inventory-movements?')) {
          return jsonResponse({
            branch_id: 1,
            from: '2026-12-01',
            to: '2026-12-20',
            timezone: 'America/La_Paz',
            movements: {
              data: [
                {
                  id: 701,
                  branch_id: 1,
                  product_id: 102,
                  sku: 'UNLIM-01',
                  product_name: 'Globo Metálico Estrella',
                  user_id: 2,
                  user_name: 'Cajera Ana',
                  sale_id: 555,
                  type: 'sale',
                  reason: 'Venta en efectivo',
                  mode_before: 'unlimited',
                  mode_after: 'unlimited',
                  delta_units: null,
                  quantity_units: 4,
                  units_before: null,
                  units_after: null,
                  created_at: '2026-12-20 02:05:00',
                },
              ],
              current_page: 1,
              per_page: 25,
              total: 1,
              last_page: 1,
            },
          });
        }

        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Panel' })).toBeInTheDocument();
    });
    // El Panel consulta el resumen de hoy; esperar a que termine y contar solo las llamadas de Reportes
    await waitFor(() => expect(adminUsersCalls).toBeGreaterThan(0));
    reportCalls.length = 0;

    fireEvent.click(
      within(screen.getByRole('complementary', { name: 'Navegación principal' })).getByRole('button', {
        name: /^Reportes$/i,
      }),
    );

    // Administración usa la sucursal activa del menú: con varias asignaciones toma la primera
    // y Reportes ya no muestra su propio selector.
    const shellSwitcher = within(
      screen.getByRole('complementary', { name: 'Navegación principal' }),
    ).getByRole('button', { name: /^Sucursal Sucursal Central$/ });
    expect(shellSwitcher).toHaveAttribute('aria-haspopup', 'listbox');
    // La lista propia muestra ambas sucursales con la activa marcada
    fireEvent.click(shellSwitcher);
    const options = within(screen.getByRole('listbox', { name: 'Sucursal' })).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Sucursal Central', 'Sucursal Norte']);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    const localSelector = await screen.findByLabelText('Sucursal autorizada');
    expect(localSelector.closest('.mj-field')).toHaveStyle({ display: 'none' });

    // 1) Ventas por fecha, caja y cajera + nota explícita de horario UTC vs Bolivia
    await waitFor(() => {
      expect(screen.getAllByText('Caja Principal').length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText(formatCentsToBolivianos(185000))).toBeInTheDocument();
    });

    // Paginar a página 2 de ventas
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => {
      expect(screen.getAllByText('Caja Rápida').length).toBeGreaterThanOrEqual(2);
    });
    expect(
      reportCalls.some(
        (u) => u.includes('/api/branches/1/reports/sales?') && /[?&]page=2(&|$)/.test(u),
      ),
    ).toBe(true);

    // 2) Productos vendidos por SKU histórico
    fireEvent.click(screen.getByRole('tab', { name: /^Productos vendidos$/i }));
    await waitFor(() => {
      expect(screen.getByText('SKU-HIST-99')).toBeInTheDocument();
      expect(screen.getByText('34 u.')).toBeInTheDocument();
    });

    // 3) Movimientos y cierres de caja: sumas parciales y «No disponible» en históricos null
    fireEvent.click(screen.getByRole('tab', { name: /^Caja$/i }));
    await waitFor(() => {
      expect(screen.getAllByText(/\(parcial\)/i).length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText('19/12/2026, 21:30')).toBeInTheDocument();
    });
    // El cierre #12 tiene amount_cents, expected_cents y difference_cents en null -> 3 celdas «No disponible»
    expect(screen.getAllByText('No disponible').length).toBeGreaterThanOrEqual(3);

    // Filtrar eventos por tipo closing
    fireEvent.change(screen.getByLabelText(/Tipo de evento/i), {
      target: { value: 'closing' },
    });
    await waitFor(() => {
      expect(
        reportCalls.some(
          (u) => u.includes('/api/branches/1/reports/cash?') && u.includes('type=closing'),
        ),
      ).toBe(true);
    });

    // 4) Inventario actual: Controlado en 0 permanece «0 unidades», Ilimitado y Sin configurar sin números inventados
    fireEvent.click(screen.getByRole('tab', { name: /^Inventario actual$/i }));
    await waitFor(() => {
      expect(screen.getByText('0 unidades')).toBeInTheDocument();
      expect(screen.getAllByText('Ilimitado').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Sin configurar').length).toBeGreaterThanOrEqual(2);
    });

    // 5) Movimientos de inventario: venta en stock Ilimitado muestra unidades vendidas sin saldo ficticio
    fireEvent.click(screen.getByRole('tab', { name: /Movimientos de inventario/i }));
    await waitFor(() => {
      expect(screen.getByText('Venta #555')).toBeInTheDocument();
      expect(screen.getByText('4 u. vendidas (ilimitado)')).toBeInTheDocument();
      expect(screen.getByText('19/12/2026, 22:05')).toBeInTheDocument();
    });
  });
});

describe('Sprint 06 — Permisos de Cajera y manejo de errores 403 / 422 / resultados vacíos', () => {
  it('permite a la cajera asignada consultar Inventario actual y Movimientos de inventario sin llamar a reportes financieros de admin', async () => {
    // La cajera ya no tiene Reportes: consulta el stock y sus movimientos desde Productos → Ver stock.
    // Aunque intente volver a la pantalla de Reportes (p. ej. guardada tras recargar), aterriza en Productos.
    sessionStorage.setItem(
      'cabana:last-screen:2',
      JSON.stringify({ screen: 'admin-reports', workstation: null, savedAt: Date.now() }),
    );
    const calledUrls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);

        if (url === '/api/me') {
          return jsonResponse({
            id: 2,
            name: 'Cajera Consulta',
            email: 'cajera1.demo@example.test',
            role: 'cashier',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-s6-cashier' });
        }
        if (url === '/api/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        }
        if (url.startsWith('/api/registers?branch_id=1')) {
          return jsonResponse([]);
        }
        if (url.startsWith('/api/branches/1/inventory?')) {
          return jsonResponse({
            data: [
              {
                branch_id: 1,
                product_id: 102,
                sku: 'UNLIM-01',
                name: 'Globo Metálico Estrella',
                active: true,
                configured: true,
                mode: 'unlimited',
                units: null,
                label: 'Ilimitado',
              },
            ],
            current_page: 1,
            per_page: 25,
            total: 1,
            last_page: 1,
          });
        }
        if (url.startsWith('/api/catalog/products?')) {
          return jsonResponse({
            data: [
              {
                id: 102,
                sku: 'UNLIM-01',
                factory_code: null,
                name: 'Globo Metálico Estrella',
                description: null,
                category: null,
                brand: null,
                image_urls: [],
                retail_cents: 500,
                wholesale_cents: 400,
                sell_unit: true,
                sell_dozen: false,
                sell_box: false,
                units_per_box: null,
                active: true,
                stock_mode: 'unlimited',
                stock_units: null,
                stock_label: 'Ilimitado',
                stock_configured: true,
              },
            ],
            current_page: 1,
            per_page: 25,
            total: 1,
            last_page: 1,
          });
        }
        if (url === '/api/branches/1/stocks/102') {
          return jsonResponse({
            branch_id: 1,
            product_id: 102,
            configured: true,
            mode: 'unlimited',
            units: null,
            label: 'Ilimitado',
          });
        }
        if (
          url.startsWith('/api/branches/1/stocks/102/movements?') ||
          url.startsWith('/api/branches/1/stocks/102/sales?') ||
          url.startsWith('/api/branches/1/stocks/102/mode-changes?')
        ) {
          return jsonResponse({ data: [], current_page: 1, per_page: 15, total: 0, last_page: 1 });
        }
        if (url.startsWith('/api/branches/1/reports/inventory-movements?')) {
          return jsonResponse({
            branch_id: 1,
            from: '2026-12-01',
            to: '2026-12-20',
            timezone: 'America/La_Paz',
            movements: {
              data: [],
              current_page: 1,
              per_page: 25,
              total: 0,
              last_page: 1,
            },
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Productos' })).toBeInTheDocument();
    });
    // Sin entrada de Reportes ni pestañas financieras para la cajera
    expect(screen.queryByRole('button', { name: /^Reportes$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /^Ventas$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /^Productos vendidos$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /^Caja$/i })).not.toBeInTheDocument();

    // Inventario actual de su sucursal: Ilimitado sin cantidades inventadas
    await waitFor(() => {
      expect(screen.getByText('Globo Metálico Estrella')).toBeInTheDocument();
    });
    expect(screen.getAllByText('Ilimitado').length).toBeGreaterThan(0);

    // Puede consultar los movimientos de inventario del producto y ver estado vacío limpio
    fireEvent.click(screen.getByRole('button', { name: /^Ver stock$/ }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Stock e historial' })).toBeInTheDocument();
    });
    const detail = await screen.findByLabelText('Inventario de Globo Metálico Estrella');
    expect(within(detail).getByText(/Solo consulta/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(within(detail).getByText('Todavía no hay movimientos.')).toBeInTheDocument();
    });

    // Cero llamadas a reportes financieros exclusivos de administrador
    expect(calledUrls.some((u) => u.includes('/reports/sales'))).toBe(false);
    expect(calledUrls.some((u) => u.includes('/reports/products'))).toBe(false);
    expect(calledUrls.some((u) => u.includes('/reports/cash'))).toBe(false);
  });

  it('muestra errores 422 (límite de rango o entero seguro JSON) y 403 del servidor con mensajes claros', async () => {
    let return403 = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);

        if (url === '/api/me') {
          return jsonResponse({
            id: 1,
            name: 'Admin Validación',
            email: 'admin.val@example.test',
            role: 'admin',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-s6-err' });
        }
        if (url === '/api/branches' || url === '/api/admin/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        }
        if (url.startsWith('/api/registers') || url === '/api/admin/users') {
          return jsonResponse([]);
        }
        if (url.startsWith('/api/branches/1/reports/sales?')) {
          if (return403) {
            return jsonResponse(
              { message: 'No tienes asignación activa para consultar esta sucursal.' },
              403,
            );
          }
          return jsonResponse(
            {
              errors: {
                report: ['El total supera el rango entero seguro del reporte.'],
              },
            },
            422,
          );
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Panel' })).toBeInTheDocument();
    });

    fireEvent.click(
      within(screen.getByRole('complementary', { name: 'Navegación principal' })).getByRole('button', {
        name: /^Reportes$/i,
      }),
    );

    // Muestra el error 422 devuelto por el backend
    await waitFor(() => {
      expect(
        screen.getByText(/El total supera el rango entero seguro del reporte/i),
      ).toBeInTheDocument();
    });

    // Si el usuario selecciona más de 366 días, valida y explica el límite
    fireEvent.change(screen.getByLabelText(/^Desde$/i), {
      target: { value: '2024-01-01' },
    });
    fireEvent.change(screen.getByLabelText(/^Hasta$/i), {
      target: { value: '2025-06-01' },
    });
    await waitFor(() => {
      expect(
        screen.getByText(/Elige un período de hasta un año/i),
      ).toBeInTheDocument();
    });

    // Restaurar período válido y verificar manejo de 403 del servidor
    return403 = true;
    fireEvent.change(screen.getByLabelText(/^Desde$/i), {
      target: { value: '2026-12-01' },
    });
    fireEvent.change(screen.getByLabelText(/^Hasta$/i), {
      target: { value: '2026-12-20' },
    });
    await waitFor(() => {
      expect(
        screen.getByText(
          /No tienes permiso para hacer esto/i,
        ),
      ).toBeInTheDocument();
    });
  });
});
