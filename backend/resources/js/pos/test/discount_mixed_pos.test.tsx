import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PosScreen } from '../screens/PosScreen';

const json = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });

describe('Descuento individual 10%, Pagos Mixtos y Conciliación con nuevos QR deshabilitados', () => {
  it('aplica y quita el descuento del 10%, lo desactiva al pasar a mayorista (3+ u.) y cobra en efectivo con apply_discount', async () => {
    const quotePayloads: Array<{ items: Array<Record<string, unknown>> }> = [];
    const salePayloads: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/csrf') return json({ csrf_token: 'csrf-sim' });
        if (url === '/api/branches') return json([{ id: 1, name: 'Central Simulada' }]);
        if (url.startsWith('/api/register-sessions/current')) {
          return json({
            id: 10,
            branch_id: 1,
            register_id: 1,
            register_name: 'Caja 1',
            user_id: 5,
            opening_cents: 10000,
            opened_at: '2026-12-21T12:00:00Z',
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
        if (url === '/api/products?branch_id=1&sku=JUG-20') {
          return json({
            id: 77,
            sku: 'JUG-20',
            name: 'Dinosaurio Articulado',
            retail_cents: 2000,
            wholesale_cents: 1600,
            sell_unit: true,
            sell_dozen: false,
            sell_box: false,
            units_per_box: null,
            image_urls: [],
            stock_mode: 'controlled',
            stock_units: 15,
            stock_label: '15',
            stock_configured: true,
          });
        }
        if (url === '/api/quotes' && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            items: Array<{ sku: string; quantity: number; apply_discount?: boolean }>;
          };
          quotePayloads.push(body);
          const item = body.items[0];
          const units = item.quantity;
          const isWholesale = units >= 3;
          const basePrice = isWholesale ? 1600 : 2000;
          const baseSub = units * basePrice;
          const applyDisc = Boolean(item.apply_discount) && !isWholesale;
          const disc = applyDisc ? Math.floor((baseSub * 10 + 50) / 100) : 0;
          const sub = baseSub - disc;
          return json({
            lines: [
              {
                product_id: 77,
                sku: 'JUG-20',
                name: 'Dinosaurio Articulado',
                units,
                base_unit_price_cents: basePrice,
                discount_percent: applyDisc ? 10 : 0,
                discount_cents: disc,
                unit_price_cents: Math.floor(sub / units),
                subtotal_cents: sub,
                stock_mode: 'controlled',
                stock_units: 15,
                stock_label: '15',
              },
            ],
            subtotal_before_discount_cents: baseSub,
            discount_cents: disc,
            total_cents: sub,
          });
        }
        if (url === '/api/sales' && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          salePayloads.push(body);
          return json(
            {
              sale_id: 501,
              total_cents: 1800,
              discount_cents: 200,
              received_cents: 2000,
              change_cents: 200,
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

    const skuInput = await screen.findByLabelText('Código SKU exacto');
    fireEvent.change(skuInput, { target: { value: 'JUG-20' } });
    fireEvent.click(screen.getByRole('button', { name: /Agregar al carrito/i }));

    await screen.findByText('Dinosaurio Articulado');
    await waitFor(() => expect(screen.getAllByText('Bs. 20.00').length).toBeGreaterThan(0));

    // Aplicar descuento del 10%: pasa de Bs. 20.00 a Bs. 18.00 (-Bs. 2.00)
    fireEvent.click(
      screen.getByRole('button', { name: 'Aplicar descuento 10% a Dinosaurio Articulado' }),
    );
    await screen.findByText(/Descuento 10%: −Bs\. 2\.00/i);

    // Si sube a 3 unidades (Mayorista), el descuento individual se desactiva automáticamente y no se acumula
    const qtyInput = screen.getByLabelText('Cantidad de Dinosaurio Articulado');
    fireEvent.change(qtyInput, { target: { value: '3' } });
    fireEvent.blur(qtyInput);

    await screen.findByText(/no acumulable con el 10% individual/i);
    await waitFor(() =>
      expect(
        screen.getByRole('button', {
          name: 'Descuento 10% no acumulable con mayorista en Dinosaurio Articulado',
        }),
      ).toBeDisabled(),
    );

    // Bajar de vuelta a 1 unidad y volver a aplicar -10% para cobrar en efectivo
    fireEvent.change(qtyInput, { target: { value: '1' } });
    fireEvent.blur(qtyInput);

    const applyBtn = await screen.findByRole('button', {
      name: 'Aplicar descuento 10% a Dinosaurio Articulado',
    });
    await waitFor(() => expect(applyBtn).toBeEnabled());
    fireEvent.click(applyBtn);
    await screen.findByText(/Descuento 10%: −Bs\. 2\.00/i);

    fireEvent.change(screen.getByLabelText(/Efectivo recibido/i), { target: { value: '20' } });
    const chargeBtn = await screen.findByRole('button', { name: 'Cobrar Bs. 18.00' });
    fireEvent.click(chargeBtn);

    await screen.findByText(/Venta #501/i);
    expect(salePayloads).toHaveLength(1);
    expect(salePayloads[0].items).toEqual([
      { sku: 'JUG-20', presentation: 'unit', quantity: 1, apply_discount: true },
    ]);
  });

  it('calcula el saldo QR en pago mixto (Efectivo + QR), genera el QR solo por el saldo y confirma una sola venta', async () => {
    const qrAttemptPayloads: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/csrf') return json({ csrf_token: 'csrf-sim' });
        if (url === '/api/branches') return json([{ id: 1, name: 'Central Simulada' }]);
        if (url.startsWith('/api/register-sessions/current')) {
          return json({
            id: 11,
            branch_id: 1,
            register_id: 1,
            register_name: 'Caja 1',
            user_id: 5,
            opening_cents: 5000,
            opened_at: '2026-12-21T12:00:00Z',
            closed_at: null,
            cash_sales_cents: 0,
            qr_sales_cents: 0,
            cash_in_cents: 0,
            cash_out_cents: 0,
            expected_cash_cents: 5000,
            counted_cents: null,
            difference_cents: null,
          });
        }
        if (url.startsWith('/api/register-sessions/11/qr-attempts')) {
          return json({ data: [], current_page: 1, per_page: 10, total: 0, last_page: 1 });
        }
        if (url === '/api/products?branch_id=1&sku=JUG-50') {
          return json({
            id: 88,
            sku: 'JUG-50',
            name: 'Castillo Armable',
            retail_cents: 5000,
            wholesale_cents: 4200,
            sell_unit: true,
            sell_dozen: false,
            sell_box: false,
            units_per_box: null,
            image_urls: [],
            stock_mode: 'unlimited',
            stock_units: null,
            stock_label: 'Ilimitado',
            stock_configured: true,
          });
        }
        if (url === '/api/quotes' && method === 'POST') {
          return json({
            lines: [
              {
                product_id: 88,
                sku: 'JUG-50',
                name: 'Castillo Armable',
                units: 1,
                base_unit_price_cents: 5000,
                discount_percent: 0,
                discount_cents: 0,
                unit_price_cents: 5000,
                subtotal_cents: 5000,
                stock_mode: 'unlimited',
                stock_units: null,
                stock_label: 'Ilimitado',
              },
            ],
            subtotal_before_discount_cents: 5000,
            discount_cents: 0,
            total_cents: 5000,
          });
        }
        if (url === '/api/qr-attempts' && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          qrAttemptPayloads.push(body);
          return json(
            {
              id: 'mix-uuid-01',
              status: 'prepared',
              payment_mode: 'mixed',
              sale_total_cents: 5000,
              cash_amount_cents: 2000,
              total_cents: 3000,
              currency: 'BOB',
            },
            201,
          );
        }
        if (url === '/api/qr-attempts/mix-uuid-01/generate' && method === 'POST') {
          return json({
            id: 'mix-uuid-01',
            status: 'pending',
            issue_code: null,
            image_available: false,
            expires_at: '2026-12-22T23:59:59Z',
          });
        }
        if (url === '/api/qr-attempts/mix-uuid-01/check' && method === 'POST') {
          return json({
            id: 'mix-uuid-01',
            status: 'completed',
            issue_code: null,
            bank_payment_confirmed: true,
            bank_reported_paid: true,
            sale_id: 777,
          });
        }
        if (url === '/api/qr-attempts/mix-uuid-01') {
          return json({
            public_id: 'mix-uuid-01',
            branch_id: 1,
            register_session_id: 11,
            user_id: 5,
            status: 'completed',
            payment_mode: 'mixed',
            sale_total_cents: 5000,
            cash_amount_cents: 2000,
            total_cents: 3000,
            currency: 'BOB',
            issue_code: null,
            cart_snapshot: null,
            expires_at: null,
            created_at: '2026-12-21T12:05:00Z',
            payer_info: null,
          });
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
        qrCheckoutEnabled={true}
        qrSimulated={true}
      />,
    );

    const skuInput = await screen.findByLabelText('Código SKU exacto');
    fireEvent.change(skuInput, { target: { value: 'JUG-50' } });
    fireEvent.click(screen.getByRole('button', { name: /Agregar al carrito/i }));
    await screen.findByText('Castillo Armable');

    // Cambiar al método Efectivo + QR
    const mixedTab = await screen.findByRole('button', { name: /Efectivo \+ QR/i });
    await waitFor(() => expect(mixedTab).toBeEnabled());
    fireEvent.click(mixedTab);

    const mixedInput = await screen.findByLabelText('Efectivo asignado al pago mixto');
    // Si el efectivo cubre todo el total (Bs. 50.00), indica usar cobro en efectivo
    fireEvent.change(mixedInput, { target: { value: '50' } });
    expect(await screen.findByText(/cubre todo el total/i)).toBeInTheDocument();

    // Asignar Bs. 20.00 en efectivo -> saldo QR = Bs. 30.00
    fireEvent.change(mixedInput, { target: { value: '20' } });
    const emitBtn = await screen.findByRole('button', {
      name: 'Generar QR por saldo Bs. 30.00',
    });
    expect(emitBtn).toBeEnabled();
    expect(screen.getByText(/Custodia del efectivo/i)).toBeInTheDocument();

    fireEvent.click(emitBtn);

    // El modal muestra el saldo QR bloqueado de Bs. 30.00 y la nota de custodia de Bs. 20.00
    expect(await screen.findByText('Saldo a cobrar por QR')).toBeInTheDocument();
    expect(screen.getByText(/Custodia de efectivo \(Bs\. 20\.00\)/i)).toBeInTheDocument();
    expect(qrAttemptPayloads).toHaveLength(1);
    expect(qrAttemptPayloads[0].cash_amount_cents).toBe(2000);

    // Verificar pago en servidor -> registra Venta #777 mixta
    fireEvent.click(screen.getByRole('button', { name: /Verificar estado en servidor/i }));
    expect(
      await screen.findByText(/¡Pago mixto confirmado! Venta #777 registrada/i),
    ).toBeInTheDocument();
  });

  it('cuando nuevos QR están deshabilitados pero hay conciliación activa, bloquea nuevos QR y recupera pagos pendientes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/csrf') return json({ csrf_token: 'csrf-sim' });
        if (url === '/api/branches') return json([{ id: 1, name: 'Central Simulada' }]);
        if (url.startsWith('/api/register-sessions/current')) {
          return json({
            id: 12,
            branch_id: 1,
            register_id: 1,
            register_name: 'Caja 1',
            user_id: 5,
            opening_cents: 0,
            opened_at: '2026-12-21T12:00:00Z',
            closed_at: null,
            cash_sales_cents: 0,
            qr_sales_cents: 0,
            cash_in_cents: 0,
            cash_out_cents: 0,
            expected_cash_cents: 0,
            counted_cents: null,
            difference_cents: null,
          });
        }
        if (url.startsWith('/api/register-sessions/12/qr-attempts')) {
          return json({
            data: [
              {
                public_id: 'pend-prev-01',
                branch_id: 1,
                register_session_id: 12,
                user_id: 5,
                status: 'pending',
                payment_mode: 'mixed',
                sale_total_cents: 4000,
                cash_amount_cents: 1500,
                total_cents: 2500,
                currency: 'BOB',
                issue_code: null,
                cart_snapshot: {
                  lines: [
                    {
                      sku: 'JUG-40',
                      name: 'Muñeca Bebé',
                      units: 1,
                      unit_price_cents: 4000,
                      subtotal_cents: 4000,
                    },
                  ],
                },
                expires_at: '2026-12-22T23:59:59Z',
                created_at: '2026-12-21T12:01:00Z',
              },
            ],
            current_page: 1,
            per_page: 10,
            total: 1,
            last_page: 1,
          });
        }
        if (url === '/api/qr-attempts/pend-prev-01/check' && method === 'POST') {
          return json({
            id: 'pend-prev-01',
            status: 'completed',
            issue_code: null,
            bank_payment_confirmed: true,
            bank_reported_paid: true,
            sale_id: 888,
          });
        }
        if (url === '/api/qr-attempts/pend-prev-01') {
          return json({
            public_id: 'pend-prev-01',
            branch_id: 1,
            register_session_id: 12,
            user_id: 5,
            status: 'completed',
            payment_mode: 'mixed',
            sale_total_cents: 4000,
            cash_amount_cents: 1500,
            total_cents: 2500,
            currency: 'BOB',
            issue_code: null,
            cart_snapshot: null,
            expires_at: null,
            created_at: '2026-12-21T12:01:00Z',
          });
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
        qrCheckoutEnabled={false}
        qrReconciliationEnabled={true}
        qrSimulated={true}
      />,
    );

    // Recupera el intento pendiente emitido antes de deshabilitar nuevos QR
    expect(
      await screen.findByText(/Intento QR pendiente recuperado \(pend-prev-01\)/i),
    ).toBeInTheDocument();

    // Permite verificar y completar la venta pendiente
    fireEvent.click(screen.getByRole('button', { name: /Verificar estado en servidor/i }));
    expect(
      await screen.findByText(/¡Pago mixto confirmado! Venta #888 registrada/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Finalizar y atender siguiente cliente/i }));

    // Tras resolver el pendiente, los botones para iniciar NUEVOS cobros QR permanecen deshabilitados
    expect(screen.getByRole('button', { name: /Pago QR/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Efectivo \+ QR/i })).toBeDisabled();
  });
});
