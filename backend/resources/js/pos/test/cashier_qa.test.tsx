import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { clearCsrfToken } from '../api/client';
import { describePresentation } from '../components/SaleDetailModal';
import { parseQuantityText, suggestCashAmounts } from '../screens/PosScreen';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SESSION = {
  id: 88,
  branch_id: 1,
  register_id: 10,
  register_name: 'Caja 2',
  user_id: 2,
  opening_cents: 10000,
  opened_at: '2026-12-19 14:00:00',
  closed_at: null,
  cash_sales_cents: 0,
  qr_sales_cents: 0,
  cash_in_cents: 0,
  cash_out_cents: 0,
  expected_cash_cents: 10000,
  counted_cents: null,
  difference_cents: null,
};

const PRODUCT = {
  id: 1,
  sku: 'JG-1003',
  factory_code: null,
  name: 'Pelota Saltarina',
  description: null,
  category: 'Pelotas',
  brand: 'Cabana',
  image_urls: [],
  retail_cents: 1000,
  wholesale_cents: 800,
  sell_unit: true,
  sell_dozen: false,
  sell_box: false,
  units_per_box: null,
  stock_mode: 'controlled',
  stock_units: 50,
  stock_label: '50',
  stock_configured: true,
};

interface MockOptions {
  /** Desplaza el precio del servidor (simula cambio de precios entre cotizar y cobrar). */
  priceBump?: () => number;
  saleHandler?: (body: Record<string, unknown>, key: string) => Response;
  loggedIn?: boolean;
}

function installPosMock(opts: MockOptions = {}) {
  const sales: Array<{ key: string; body: Record<string, unknown> }> = [];
  let loggedIn = opts.loggedIn ?? true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url === '/api/me') {
        return loggedIn
          ? jsonResponse({ id: 2, name: 'Cajera QA', email: 'cajera.qa@example.test', role: 'cashier' })
          : jsonResponse({ message: 'Unauthenticated.' }, 401);
      }
      if (url === '/api/csrf') return jsonResponse({ csrf_token: 'csrf-qa' });
      if (url === '/api/login' && method === 'POST') {
        loggedIn = true;
        return jsonResponse({ user: { id: 2, name: 'Cajera QA', role: 'cashier' } });
      }
      if (url === '/api/branches') return jsonResponse([{ id: 1, name: 'Central' }]);
      if (url.startsWith('/api/registers?branch_id=1')) {
        return jsonResponse([{ id: 10, name: 'Caja 2', is_open: true, my_session_id: 88 }]);
      }
      if (url.startsWith('/api/register-sessions/current?branch_id=1')) return jsonResponse(SESSION);
      if (url.startsWith('/api/products?branch_id=1&sku=')) {
        const sku = decodeURIComponent(url.split('sku=')[1] ?? '');
        return sku === 'JG-1003' ? jsonResponse(PRODUCT) : jsonResponse({ message: 'Not Found' }, 404);
      }
      if (url.startsWith('/api/catalog/products?')) {
        return jsonResponse({ data: [], current_page: 1, per_page: 12, total: 0, last_page: 1 });
      }
      if (url === '/api/quotes' && method === 'POST') {
        const b = JSON.parse(String(init?.body ?? '{}')) as { items: Array<{ quantity: number }> };
        const units = b.items.reduce((acc, it) => acc + it.quantity, 0);
        const price = (units >= 3 ? 800 : 1000) + (opts.priceBump?.() ?? 0);
        return jsonResponse({
          lines: [
            {
              product_id: 1,
              sku: 'JG-1003',
              name: 'Pelota Saltarina',
              units,
              unit_price_cents: price,
              subtotal_cents: units * price,
              stock_mode: 'controlled',
              stock_units: 50,
              stock_label: '50',
            },
          ],
          total_cents: units * price,
        });
      }
      if (url === '/api/sales' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        const key = headers['Idempotency-Key'] ?? '';
        sales.push({ key, body });
        if (opts.saleHandler) return opts.saleHandler(body, key);
        const total = Number(body.expected_total_cents);
        return jsonResponse(
          {
            sale_id: 700 + sales.length,
            total_cents: total,
            received_cents: body.received_cents,
            change_cents: Number(body.received_cents) - total,
          },
          201,
        );
      }
      return jsonResponse({}, 404);
    }),
  );
  return { sales };
}

async function openPos() {
  render(<App />);
  // La cajera entra directo a Vender: con su caja ya abierta, pasa al cobro sin pasos intermedios.
  await waitFor(() => expect(screen.getByRole('heading', { name: /^(Elige tu caja|Nueva venta)$/ })).toBeInTheDocument());
  await waitFor(() => expect(screen.getByLabelText('Escanea o busca por nombre')).not.toBeDisabled());
}

async function scan(sku: string, qty = '1') {
  fireEvent.change(screen.getByLabelText('Escanea o busca por nombre'), { target: { value: sku } });
  fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: qty } });
  fireEvent.click(screen.getByRole('button', { name: 'Agregar al carrito' }));
}

describe('Caja QA — utilidades', () => {
  it('sugiere billetes redondos por encima del total', () => {
    expect(suggestCashAmounts(2400)).toEqual([3000, 4000, 5000, 10000]);
    expect(suggestCashAmounts(10000)).toEqual([15000, 20000]);
    expect(suggestCashAmounts(19500)).toEqual([20000, 25000, 30000]);
    expect(suggestCashAmounts(0)).toEqual([]);
  });

  it('valida cantidades enteras sin aceptar notación científica ni decimales', () => {
    expect(parseQuantityText('3')).toEqual({ value: 3, error: null });
    expect(parseQuantityText('1e3').value).toBeNull();
    expect(parseQuantityText('2.5').value).toBeNull();
    expect(parseQuantityText('0').error).toMatch(/mínima/);
    expect(parseQuantityText('100001').error).toMatch(/máxima/);
    expect(parseQuantityText('').error).toMatch(/Escribe/);
  });

  it('describe la presentación vendida por línea', () => {
    const base = { product_id: 1, sku: 'A', name: 'A', unit_price_cents: 1, subtotal_cents: 1 };
    expect(describePresentation({ ...base, units: 48, presentation: 'box', presentation_quantity: 2 })).toBe('2 cajas de 24');
    expect(describePresentation({ ...base, units: 12, presentation: 'dozen', presentation_quantity: 1 })).toBe('1 docena');
    expect(describePresentation({ ...base, units: 5, presentation: 'unit', presentation_quantity: 5 })).toBe('5 unidades');
    expect(describePresentation({ ...base, units: 5, presentation: null, presentation_quantity: null })).toBeNull();
  });
});

describe('Caja QA — Vender', () => {
  beforeEach(() => {
    clearCsrfToken();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('conserva el carrito al cambiar de pantalla y lo borra al confirmar la venta', async () => {
    installPosMock();
    await openPos();
    await scan('  JG-1003  ', '2');
    await waitFor(() => expect(screen.getAllByText('Pelota Saltarina').length).toBeGreaterThan(0));

    fireEvent.click(screen.getByRole('button', { name: /^Mi turno$/i }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Mi turno' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /^Punto de venta$/i }));

    await waitFor(() => expect(screen.getByLabelText('Cantidad de Pelota Saltarina')).toHaveValue('2'));
    expect(screen.getByText(/Recuperamos el carrito/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Efectivo recibido'), { target: { value: '20' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Cobrar Bs. 20.00' }));
    const receipt = await screen.findByLabelText('Comprobante de última venta');
    expect(within(receipt).getByText('Venta #701 · Cambio Bs. 0.00')).toBeInTheDocument();
    expect(Object.keys(sessionStorage).filter((k) => !k.startsWith('cabana:last-screen:')).length).toBe(0);
  });

  it('permite borrar y reescribir la cantidad del carrito y rechaza cantidades inválidas', async () => {
    installPosMock();
    await openPos();
    await scan('JG-1003', '1e3');
    expect(await screen.findByText(/Usa solo números enteros/)).toBeInTheDocument();
    expect(screen.getByLabelText('Cantidad')).toHaveAttribute('aria-invalid', 'true');

    await scan('JG-1003', '1');
    const qty = await screen.findByLabelText('Cantidad de Pelota Saltarina');
    fireEvent.change(qty, { target: { value: '' } });
    expect(qty).toHaveValue('');
    fireEvent.change(qty, { target: { value: '4' } });
    fireEvent.keyDown(qty, { key: 'Enter' });
    await waitFor(() => expect(screen.getByText('Mayorista')).toBeInTheDocument());
    expect(await screen.findByText('Precio mayorista aplicado')).toBeInTheDocument();

    fireEvent.change(qty, { target: { value: 'abc' } });
    fireEvent.blur(qty);
    expect(await screen.findByText(/Se mantuvo 4/)).toBeInTheDocument();
    expect(qty).toHaveValue('4');
  });

  it('si los precios cambiaron avisa el nuevo total y reintenta con una clave nueva', async () => {
    let bump = 0;
    let rejectOnce = true;
    const { sales } = installPosMock({
      priceBump: () => bump,
      saleHandler: (body) => {
        if (rejectOnce) {
          rejectOnce = false;
          bump = 100;
          return jsonResponse(
            {
              message: 'Los precios cambiaron. Revisa el nuevo total antes de cobrar.',
              code: 'PRICE_CHANGED',
            },
            409,
          );
        }
        return jsonResponse(
          { sale_id: 900, total_cents: 2200, received_cents: body.received_cents, change_cents: 2800 },
          201,
        );
      },
    });
    await openPos();
    await scan('JG-1003', '2');
    fireEvent.change(await screen.findByLabelText('Efectivo recibido'), { target: { value: '50' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Cobrar Bs. 20.00' }));

    expect(await screen.findByText(/Los precios cambiaron y la venta no se registró/)).toBeInTheDocument();
    expect(screen.queryByText('Resultado incierto por interrupción de conexión')).not.toBeInTheDocument();
    expect(localStorage.length).toBe(0);

    fireEvent.click(await screen.findByRole('button', { name: 'Cobrar Bs. 22.00' }));
    await screen.findByLabelText('Comprobante de última venta');
    expect(sales).toHaveLength(2);
    expect(sales[0].body.expected_total_cents).toBe(2000);
    expect(sales[1].body.expected_total_cents).toBe(2200);
    expect(sales[1].key).not.toBe(sales[0].key);
  });

  it('pide confirmar cuando el cambio es muy grande', async () => {
    const { sales } = installPosMock();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await openPos();
    await scan('JG-1003', '1');
    fireEvent.change(await screen.findByLabelText('Efectivo recibido'), { target: { value: '600' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Cobrar Bs. 10.00' }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(sales).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Efectivo recibido'), { target: { value: '2500' } });
    expect(screen.getByText(/El cambio no puede pasar de Bs\. 2,000\.00/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ingresa el efectivo recibido' })).toBeDisabled();
    confirmSpy.mockRestore();
  });
});

describe('Caja QA — llegada después de iniciar sesión', () => {
  beforeEach(() => {
    clearCsrfToken();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('la cajera con caja abierta entra directo a Vender con un menú de solo Vender, Mi turno y Productos', async () => {
    installPosMock({ loggedIn: false });
    render(<App />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ingresar' })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: 'cajera.qa@example.test' } });
    fireEvent.change(screen.getByLabelText('Contraseña', { exact: true }), { target: { value: 'clave-segura-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ingresar' }));

    await waitFor(() => expect(screen.getByRole('heading', { name: /^(Elige tu caja|Nueva venta)$/ })).toBeInTheDocument());
    // Con la caja ya abierta entra al cobro, no al selector de cajas.
    await waitFor(() => expect(screen.getByLabelText('Escanea o busca por nombre')).not.toBeDisabled());
    expect(screen.getByText(/Caja 2 · Sesión #88/)).toBeInTheDocument();
    const nav = screen.getByRole('complementary', { name: 'Navegación principal' });
    const items = within(nav)
      .getAllByRole('button')
      .filter((b) => b.classList.contains('mj-nav-btn'))
      .map((b) => b.textContent?.trim());
    expect(items).toEqual(['Punto de venta', 'Pagos QR de caja', 'Mi turno', 'Productos']);
    expect(within(nav).getByRole('button', { name: /^Punto de venta$/ })).toHaveAttribute('aria-current', 'page');
  });
});
