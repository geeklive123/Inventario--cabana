import { render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DashboardScreen } from '../screens/DashboardScreen';
import type { MeResponse } from '../types/api';

const ADMIN: MeResponse = { id: 1, name: 'Administración', email: 'admin@example.test', role: 'admin' };

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

const paged = (data: unknown[], perPage: number) => ({
  data,
  current_page: 1,
  per_page: perPage,
  total: data.length,
  last_page: 1,
});

interface MockOptions {
  failSalesForBranch?: number;
}

function mockApi({ failSalesForBranch }: MockOptions = {}) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === '/api/branches')
        return json([
          { id: 1, name: 'Sucursal Central' },
          { id: 2, name: 'Sucursal Norte' },
        ]);
      if (url === '/api/admin/branches/1/registers')
        return json([
          {
            id: 10,
            branch_id: 1,
            name: 'Caja 1',
            is_open: true,
            open_session_id: 5,
            open_session_user_name: 'Cajera Ana',
            open_session_opened_at: '2026-12-21 12:15:00',
          },
          { id: 11, branch_id: 1, name: 'Caja 2', is_open: false },
        ]);
      if (url === '/api/admin/branches/2/registers')
        return json([{ id: 20, branch_id: 2, name: 'Caja 1', is_open: false }]);
      if (url.startsWith('/api/registers?branch_id='))
        return json([{ id: 10, name: 'Caja 1', is_open: true, my_session_id: null }]);
      const sales = url.match(/^\/api\/branches\/(\d+)\/reports\/sales\?/);
      if (sales) {
        const branch = Number(sales[1]);
        if (branch === failSalesForBranch) return json({ message: 'Sin permiso.' }, 403);
        const count = branch === 1 ? 3 : 1;
        const total = branch === 1 ? 15000 : 4500;
        return json({
          branch_id: branch,
          from: '2026-12-21',
          to: '2026-12-21',
          timezone: 'America/La_Paz',
          summary: { sales_count: count, total_cents: total },
          details: paged([], 1),
        });
      }
      const products = url.match(/^\/api\/branches\/(\d+)\/reports\/products\?/);
      if (products) {
        const branch = Number(products[1]);
        const rows =
          branch === 1
            ? [
                { sku: 'JG-1001', product_count: 1, units: 6, total_cents: 4800 },
                { sku: 'JG-1002', product_count: 1, units: 2, total_cents: 3000 },
              ]
            : [{ sku: 'JG-1001', product_count: 1, units: 3, total_cents: 2400 }];
        return json({
          branch_id: branch,
          from: '2026-12-21',
          to: '2026-12-21',
          timezone: 'America/La_Paz',
          summary: { units: rows.reduce((n, r) => n + r.units, 0), total_cents: 0 },
          details: paged(rows, 5),
        });
      }
      if (url === '/api/admin/users')
        return json([
          { id: 1, name: 'A', email: 'a@x.test', role: 'admin', active: true, branch_ids: [1] },
          { id: 2, name: 'B', email: 'b@x.test', role: 'cashier', active: true, branch_ids: [1] },
          { id: 3, name: 'C', email: 'c@x.test', role: 'cashier', active: false, branch_ids: [] },
        ]);
      return json({}, 404);
    }),
  );
  return calls;
}

function renderPanel() {
  return render(
    <DashboardScreen
      user={ADMIN}
      workstation={null}
      onSelectWorkstation={() => undefined}
      onNavigate={() => undefined}
    />,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Panel de administración', () => {
  it('suma las ventas de hoy de todas las sucursales asignadas', async () => {
    const calls = mockApi();
    renderPanel();

    expect(await screen.findByText('Bs. 195.00')).toBeInTheDocument();
    expect(screen.getByText('4 ventas')).toBeInTheDocument();
    // 6 + 2 en Central y 3 en Norte
    expect(screen.getByText('11')).toBeInTheDocument();

    // Pide los reportes del día en hora de Bolivia (from = to)
    const salesCall = calls.find((u) => u.startsWith('/api/branches/1/reports/sales?'));
    expect(salesCall).toMatch(/from=(\d{4}-\d{2}-\d{2})&to=\1/);
  });

  it('muestra quién atiende cada caja abierta y cuántas hay', async () => {
    mockApi();
    renderPanel();

    const cajas = await screen.findByRole('region', { name: 'Cajas' });
    await waitFor(() => expect(within(cajas).getByText('Cajera Ana')).toBeInTheDocument());
    // 12:15 UTC = 08:15 en Bolivia
    expect(within(cajas).getByText('desde 08:15')).toBeInTheDocument();
    // Con varias sucursales, cada caja dice de cuál es
    expect(within(cajas).getByText('Sucursal Norte · Caja 1')).toBeInTheDocument();
    expect(screen.getByLabelText('1 de 3')).toBeInTheDocument();
  });

  it('ordena lo más vendido sumando el mismo SKU entre sucursales', async () => {
    mockApi();
    renderPanel();

    const top = await screen.findByRole('region', { name: 'Más vendido hoy' });
    await waitFor(() => expect(within(top).getAllByRole('listitem')).toHaveLength(2));
    const [first, second] = within(top).getAllByRole('listitem');
    expect(first).toHaveTextContent('JG-1001');
    expect(first).toHaveTextContent('9 u.');
    expect(second).toHaveTextContent('JG-1002');
  });

  it('cuenta el personal activo y las cuentas inactivas', async () => {
    mockApi();
    renderPanel();
    expect(await screen.findByText('1 cuenta inactiva')).toBeInTheDocument();
  });

  it('si falla una consulta, muestra el resto del panel con un aviso', async () => {
    mockApi({ failSalesForBranch: 2 });
    renderPanel();

    expect(await screen.findByText(/Parte del panel no se pudo cargar/)).toBeInTheDocument();
    // Las ventas de la sucursal que sí respondió y las cajas siguen visibles
    expect(screen.getByText('Bs. 150.00')).toBeInTheDocument();
    expect(screen.getByText('Cajera Ana')).toBeInTheDocument();
  });

  it('no ofrece abrir caja ni ir a vender: administración supervisa', async () => {
    mockApi();
    renderPanel();
    await screen.findByText('Bs. 195.00');
    expect(screen.queryByRole('button', { name: /Abrir una caja|Ir a vender/ })).not.toBeInTheDocument();
  });
});
