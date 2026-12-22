import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloseRegisterModal } from '../components/CloseRegisterModal';
import { SaleDetailModal } from '../components/SaleDetailModal';
import { PosScreen } from '../screens/PosScreen';
import { readPendingSale } from '../utils/pendingSale';
import { printSale } from '../utils/printSale';

const json = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });

describe('Método de pago TARJETA en POS, arqueo, cierre y comprobante', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('muestra únicamente el monto en Bs. sin campos sensibles, valida importe exacto y confirma manualmente con Idempotency-Key', async () => {
    const saleRequests: Array<{ body: Record<string, unknown>; idempotencyKey: string | null }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/csrf') return json({ csrf_token: 'csrf-card' });
        if (url === '/api/branches') return json([{ id: 1, name: 'Sucursal Central' }]);
        if (url.startsWith('/api/register-sessions/current')) {
          return json({
            id: 12,
            branch_id: 1,
            register_id: 1,
            register_name: 'Caja 1',
            user_id: 5,
            opening_cents: 10000,
            opened_at: '2026-12-22T12:00:00Z',
            closed_at: null,
            cash_sales_cents: 0,
            card_sales_cents: 0,
            qr_sales_cents: 0,
            cash_in_cents: 0,
            cash_out_cents: 0,
            expected_cash_cents: 10000,
            counted_cents: null,
            difference_cents: null,
          });
        }
        if (url === '/api/products?branch_id=1&sku=CARD-20') {
          return json({
            id: 88,
            sku: 'CARD-20',
            name: 'Robot Transformable',
            retail_cents: 2000,
            wholesale_cents: 1700,
            sell_unit: true,
            sell_dozen: false,
            sell_box: false,
            units_per_box: null,
            image_urls: [],
            stock_mode: 'controlled',
            stock_units: 10,
            stock_label: '10',
            stock_configured: true,
          });
        }
        if (url === '/api/quotes' && method === 'POST') {
          return json({
            lines: [
              {
                product_id: 88,
                sku: 'CARD-20',
                name: 'Robot Transformable',
                units: 1,
                base_unit_price_cents: 2000,
                discount_percent: 0,
                discount_cents: 0,
                unit_price_cents: 2000,
                subtotal_cents: 2000,
                stock_mode: 'controlled',
                stock_units: 10,
                stock_label: '10',
              },
            ],
            subtotal_before_discount_cents: 2000,
            discount_cents: 0,
            total_cents: 2000,
          });
        }
        if (url === '/api/sales' && method === 'POST') {
          const headers = new Headers(init?.headers);
          saleRequests.push({
            body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
            idempotencyKey: headers.get('Idempotency-Key'),
          });
          return json(
            {
              sale_id: 701,
              payment_method: 'card',
              total_cents: 2000,
              discount_cents: 0,
              card_amount_cents: 2000,
              received_cents: 2000,
              change_cents: 0,
            },
            201,
            { 'Idempotent-Replay': 'false' },
          );
        }
        return json({}, 404);
      }),
    );

    render(
      <PosScreen
        user={{ id: 5, name: 'Cajera Ana', email: 'ana@cabana.test', role: 'cashier' }}
        workstation={null}
        onSelectWorkstation={vi.fn()}
        onNavigate={vi.fn()}
        uncertainSale={null}
        onChangeUncertainSale={vi.fn()}
      />,
    );

    const skuInput = await screen.findByLabelText('Escanea o busca por nombre');
    fireEvent.change(skuInput, { target: { value: 'CARD-20' } });
    fireEvent.click(screen.getByRole('button', { name: /Agregar al carrito/i }));

    await screen.findByText('Robot Transformable');
    await waitFor(() => expect(screen.getAllByText('Bs. 20.00').length).toBeGreaterThan(0));

    // Seleccionar método Tarjeta
    fireEvent.click(screen.getByRole('button', { name: /Tarjeta\s*Terminal físico en Bs\./i }));

    const cardInput = await screen.findByLabelText('Monto cobrado en terminal (Bs.)');
    expect(cardInput).toBeInTheDocument();

    // Verificar que NO exista ningún campo sensible de tarjeta en el DOM
    expect(screen.queryByLabelText(/número de tarjeta|cvv|cvc|titular|vencimiento|pin|voucher/i)).toBeNull();

    // 1) Monto menor bloquea confirmación
    fireEvent.change(cardInput, { target: { value: '15.00' } });
    const submitUnder = screen.getByRole('button', { name: /Faltan Bs\. 5\.00/i });
    expect(submitUnder).toBeDisabled();

    // 2) Monto mayor al total muestra error y bloquea confirmación
    fireEvent.change(cardInput, { target: { value: '25.00' } });
    expect(
      await screen.findByText(/no puede superar el total a cobrar/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Ingresa el monto cobrado en terminal/i }),
    ).toBeDisabled();

    // 3) Chip Monto exacto habilita confirmación manual
    fireEvent.click(screen.getByRole('button', { name: /Monto exacto \(Bs\. 20\.00\)/i }));
    const confirmBtn = await screen.findByRole('button', {
      name: /Confirmar pago con tarjeta Bs\. 20\.00/i,
    });
    expect(confirmBtn).toBeEnabled();

    fireEvent.click(confirmBtn);

    await screen.findByText(/Venta #701 · Pago con tarjeta confirmado/i);
    expect(screen.getByText(/Cobrado en terminal físico/i)).toBeInTheDocument();

    expect(saleRequests).toHaveLength(1);
    expect(saleRequests[0].body).toMatchObject({
      session_id: 12,
      payment_method: 'card',
      received_cents: 2000,
      expected_total_cents: 2000,
    });
    expect(saleRequests[0].idempotencyKey).toBeTruthy();
  });

  it('persiste y recupera un cobro con tarjeta ante corte de red incierto conservando la misma Idempotency-Key', async () => {
    const saleCalls: Array<{ key: string | null; body: Record<string, unknown> }> = [];
    let failFirstNetwork = true;
    let latestUncertain: Parameters<React.ComponentProps<typeof PosScreen>['onChangeUncertainSale']>[0] = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/csrf') return json({ csrf_token: 'csrf-card' });
        if (url === '/api/branches') return json([{ id: 1, name: 'Sucursal Central' }]);
        if (url.startsWith('/api/register-sessions/current')) {
          return json({
            id: 12,
            branch_id: 1,
            register_id: 1,
            register_name: 'Caja 1',
            user_id: 5,
            opening_cents: 10000,
            opened_at: '2026-12-22T12:00:00Z',
            closed_at: null,
            cash_sales_cents: 0,
            card_sales_cents: 0,
            qr_sales_cents: 0,
            cash_in_cents: 0,
            cash_out_cents: 0,
            expected_cash_cents: 10000,
            counted_cents: null,
            difference_cents: null,
          });
        }
        if (url === '/api/products?branch_id=1&sku=CARD-20') {
          return json({
            id: 88,
            sku: 'CARD-20',
            name: 'Robot Transformable',
            retail_cents: 2000,
            wholesale_cents: 1700,
            sell_unit: true,
            sell_dozen: false,
            sell_box: false,
            units_per_box: null,
            image_urls: [],
            stock_mode: 'controlled',
            stock_units: 10,
            stock_label: '10',
            stock_configured: true,
          });
        }
        if (url === '/api/quotes' && method === 'POST') {
          return json({
            lines: [
              {
                product_id: 88,
                sku: 'CARD-20',
                name: 'Robot Transformable',
                units: 1,
                base_unit_price_cents: 2000,
                discount_percent: 0,
                discount_cents: 0,
                unit_price_cents: 2000,
                subtotal_cents: 2000,
                stock_mode: 'controlled',
                stock_units: 10,
                stock_label: '10',
              },
            ],
            subtotal_before_discount_cents: 2000,
            discount_cents: 0,
            total_cents: 2000,
          });
        }
        if (url === '/api/sales' && method === 'POST') {
          const headers = new Headers(init?.headers);
          saleCalls.push({
            key: headers.get('Idempotency-Key'),
            body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
          });
          if (failFirstNetwork) {
            failFirstNetwork = false;
            throw new TypeError('Failed to fetch');
          }
          return json(
            {
              sale_id: 702,
              payment_method: 'card',
              total_cents: 2000,
              discount_cents: 0,
              card_amount_cents: 2000,
              received_cents: 2000,
              change_cents: 0,
            },
            201,
            { 'Idempotent-Replay': 'true' },
          );
        }
        return json({}, 404);
      }),
    );

    const { rerender } = render(
      <PosScreen
        user={{ id: 5, name: 'Cajera Ana', email: 'ana@cabana.test', role: 'cashier' }}
        workstation={null}
        onSelectWorkstation={vi.fn()}
        onNavigate={vi.fn()}
        uncertainSale={latestUncertain}
        onChangeUncertainSale={(next) => {
          latestUncertain = next;
        }}
      />,
    );

    const skuInput = await screen.findByLabelText('Escanea o busca por nombre');
    fireEvent.change(skuInput, { target: { value: 'CARD-20' } });
    fireEvent.click(screen.getByRole('button', { name: /Agregar al carrito/i }));
    await screen.findByText('Robot Transformable');

    fireEvent.click(screen.getByRole('button', { name: /Tarjeta\s*Terminal físico en Bs\./i }));
    fireEvent.click(await screen.findByRole('button', { name: /Monto exacto \(Bs\. 20\.00\)/i }));
    fireEvent.click(
      await screen.findByRole('button', { name: /Confirmar pago con tarjeta Bs\. 20\.00/i }),
    );

    await waitFor(() => expect(saleCalls).toHaveLength(1));

    // Verificar que el respaldo persistido en navegador conserva payment_method === 'card'
    const stored = readPendingSale(5);
    expect(stored?.slot.payload.payment_method).toBe('card');
    expect(stored?.slot.key).toBe(saleCalls[0].key);

    rerender(
      <PosScreen
        user={{ id: 5, name: 'Cajera Ana', email: 'ana@cabana.test', role: 'cashier' }}
        workstation={null}
        onSelectWorkstation={vi.fn()}
        onNavigate={vi.fn()}
        uncertainSale={latestUncertain}
        onChangeUncertainSale={(next) => {
          latestUncertain = next;
        }}
      />,
    );

    const retryBtn = await screen.findByRole('button', { name: /Reintentar cobro seguro/i });
    fireEvent.click(retryBtn);

    await screen.findByText(/Venta #702 · Pago con tarjeta confirmado/i);
    expect(saleCalls).toHaveLength(2);
    expect(saleCalls[1].key).toBe(saleCalls[0].key);
    expect(saleCalls[1].body).toEqual(saleCalls[0].body);
    expect(readPendingSale(5)).toBeNull();
  });

  it('separa los ingresos con tarjeta en el cierre de caja, detalle de venta y ticket impreso sin alterar el efectivo esperado', async () => {
    const sessionDetail = {
      id: 44,
      branch_id: 1,
      register_id: 1,
      register_name: 'Caja 1',
      user_id: 5,
      user_name: 'Cajera Ana',
      opening_cents: 10000,
      opened_at: '2026-12-22T10:00:00Z',
      closed_at: null,
      cash_sales_cents: 5000,
      card_sales_cents: 12000,
      qr_sales_cents: 3000,
      cash_in_cents: 0,
      cash_out_cents: 0,
      expected_cash_cents: 15000,
      counted_cents: null,
      difference_cents: null,
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/register-sessions/44') return json(sessionDetail);
        return json({}, 404);
      }),
    );

    render(
      <CloseRegisterModal
        sessionId={44}
        registerName="Caja 1"
        initialDetail={sessionDetail}
        onCancel={vi.fn()}
        onClosed={vi.fn()}
      />,
    );

    expect(await screen.findByText('Ventas con tarjeta (terminal)')).toBeInTheDocument();
    expect(screen.getByText('Bs. 120.00')).toBeInTheDocument();
    // Debe haber en caja = Apertura (100) + Efectivo (50) = Bs. 150.00 (no incluye Bs. 120 de tarjeta ni Bs. 30 de QR)
    expect(screen.getByText('Bs. 150.00')).toBeInTheDocument();

    const cardSale = {
      id: 888,
      register_session_id: 44,
      payment_method: 'card',
      subtotal_before_discount_cents: 12000,
      discount_cents: 0,
      total_cents: 12000,
      cash_amount_cents: 0,
      qr_amount_cents: 0,
      card_amount_cents: 12000,
      received_cents: 12000,
      change_cents: 0,
      created_at: '2026-12-22T14:00:00Z',
      lines: [
        {
          id: 1,
          product_id: 88,
          sku: 'CARD-20',
          name: 'Robot Transformable',
          units: 6,
          unit_price_cents: 2000,
          subtotal_cents: 12000,
        },
      ],
    };

    render(<SaleDetailModal sale={cardSale} onClose={vi.fn()} />);
    expect(screen.getByText('Tarjeta')).toBeInTheDocument();
    expect(screen.getByText('Cobrado con tarjeta')).toBeInTheDocument();
    expect(screen.getByText(/Terminal físico externo · Sin cambio en efectivo/i)).toBeInTheDocument();

    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    printSale(cardSale);
    const printRoot = document.getElementById('cabana-print');
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(printRoot?.textContent).toContain('PagoTarjeta');
    expect(printRoot?.textContent).toContain('Cobrado tarjetaBs. 120.00');
    printSpy.mockRestore();
  });
});
