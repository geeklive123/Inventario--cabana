import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InventoryScreen } from '../screens/InventoryScreen';
import type { MeResponse } from '../types/api';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const admin = {
  id: 1,
  name: 'Admin QA',
  email: 'admin.qa@example.test',
  role: 'admin',
} as unknown as MeResponse;

interface Posted {
  body: { type: string; quantity: number; reason: string };
  key: string;
}

function mockInventoryApi(options: { failFirstPost?: boolean } = {}) {
  const posted: Posted[] = [];
  let failNext = Boolean(options.failFirstPost);
  let stock = { branch_id: 1, product_id: 7, configured: true, mode: 'controlled', units: 10, label: '10' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/csrf') return jsonResponse({ csrf_token: 'csrf' });
      if (url === '/api/branches') return jsonResponse([{ id: 1, name: 'Sucursal QA' }]);
      if (url === '/api/admin/users') return jsonResponse([]);
      if (url.startsWith('/api/registers')) return jsonResponse([]);
      if (url.startsWith('/api/branches/1/inventory?')) {
        return jsonResponse({
          data: [
            {
              branch_id: 1,
              product_id: 7,
              sku: 'QA-ADMIN-SKU-MUY-LARGO-0001',
              name: 'Pelota QA',
              active: true,
              configured: true,
              mode: 'controlled',
              units: stock.units,
              label: String(stock.units),
            },
          ],
          current_page: 1,
          per_page: 25,
          total: 1,
          last_page: 1,
        });
      }
      if (url === '/api/branches/1/stocks/7' && method === 'GET') return jsonResponse(stock);
      if (url === '/api/branches/1/stocks/7/movements' && method === 'POST') {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const body = JSON.parse(String(init?.body));
        posted.push({ body, key: headers['Idempotency-Key'] ?? '' });
        if (failNext) {
          failNext = false;
          throw new TypeError('Failed to fetch');
        }
        const units = body.type === 'count' ? body.quantity : (stock.units ?? 0) + body.quantity;
        stock = { ...stock, units, label: String(units) };
        return jsonResponse(stock, 201);
      }
      if (url.includes('/stocks/7/')) {
        return jsonResponse({ data: [], current_page: 1, per_page: 15, total: 0, last_page: 1 });
      }
      return jsonResponse({}, 404);
    }),
  );
  return posted;
}

async function openPanel() {
  render(
    <InventoryScreen
      user={admin}
      workstation={null}
      initialTarget={{ branchId: 1, productId: 7, sku: 'QA-ADMIN-SKU-MUY-LARGO-0001', name: 'Pelota QA' }}
      onConsumeInitialTarget={() => {}}
      onNavigate={() => {}}
    />,
  );
  const panel = await screen.findByLabelText('Inventario de Pelota QA');
  await within(panel).findByRole('button', { name: /Guardar movimiento/i });
  return panel;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Inventario — robustez de movimientos', () => {
  it('no acepta letras ni signos sueltos en la cantidad y muestra el error junto al campo', async () => {
    const posted = mockInventoryApi();
    const panel = await openPanel();

    fireEvent.click(within(panel).getByRole('radio', { name: /^Ajuste$/i }));
    const qty = within(panel).getByLabelText(/Unidades a restar/i) as HTMLInputElement;

    fireEvent.change(qty, { target: { value: 'abc' } });
    expect(qty.value).toBe('');

    // Un signo escrito se convierte en el sentido del ajuste.
    fireEvent.change(qty, { target: { value: '+5 u' } });
    expect(qty.value).toBe('5');
    expect(within(panel).getByLabelText(/Unidades a sumar/i)).toBe(qty);

    fireEvent.change(qty, { target: { value: '' } });
    fireEvent.change(within(panel).getByLabelText(/Motivo del movimiento/i), {
      target: { value: 'Prueba' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: /Guardar movimiento/i }));
    expect(await within(panel).findByText(/Escribe la cantidad con un número entero/i)).toBeInTheDocument();
    expect(posted).toHaveLength(0);
  });

  it('pide confirmación antes de dejar el stock en 0 con un conteo', async () => {
    const posted = mockInventoryApi();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const panel = await openPanel();

    fireEvent.click(within(panel).getByRole('radio', { name: /^Conteo$/i }));
    fireEvent.change(within(panel).getByLabelText(/Unidades contadas en total/i), {
      target: { value: '0' },
    });
    fireEvent.change(within(panel).getByLabelText(/Motivo del movimiento/i), {
      target: { value: 'Conteo semanal' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: /Guardar movimiento/i }));

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/quedará en 0/));
    expect(posted).toHaveLength(0);
  });

  it('reutiliza la misma Idempotency-Key al reintentar tras un corte de conexión', async () => {
    const posted = mockInventoryApi({ failFirstPost: true });
    const panel = await openPanel();

    fireEvent.change(within(panel).getByLabelText(/Unidades que entran/i), {
      target: { value: '4' },
    });
    fireEvent.change(within(panel).getByLabelText(/Motivo del movimiento/i), {
      target: { value: 'Llegó pedido' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: /Guardar movimiento/i }));
    expect(await within(panel).findByText(/Se perdió la conexión/i)).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole('button', { name: /Guardar movimiento/i }));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[0].key).toMatch(/^inv-/);
    expect(posted[1].key).toBe(posted[0].key);
    expect(await within(panel).findByText(/Entrada de 4 unidades guardada/i)).toBeInTheDocument();
  });
});
