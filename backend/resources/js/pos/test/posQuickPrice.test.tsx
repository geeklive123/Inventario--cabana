import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoleAccessTable } from '../components/RoleAccessTable';
import { PosScreen } from '../screens/PosScreen';
import type { BranchCatalogProduct, MeResponse, SelectedWorkstation } from '../types/api';

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const workstation: SelectedWorkstation = {
  branchId: 1,
  branchName: 'Sucursal Central',
  registerId: 2,
  registerName: 'Caja 2',
  sessionId: 15,
  isOpen: true,
};

function buildUnpricedProduct(overrides: Partial<BranchCatalogProduct> = {}): BranchCatalogProduct {
  return {
    id: 927,
    sku: '00927',
    factory_code: 'FAB-927',
    name: 'Pista Eléctrica Cabana',
    description: null,
    category: 'Vehículos',
    brand: 'Genérico',
    image_urls: ['https://cdn.cabana.example/pista-00927.jpg'],
    retail_cents: null,
    wholesale_cents: null,
    wholesale_min_units: 3,
    price_status: 'unpriced',
    sell_unit: true,
    sell_dozen: false,
    sell_box: false,
    units_per_box: null,
    stock_mode: 'unlimited',
    stock_units: null,
    stock_label: 'Ilimitado',
    stock_configured: true,
    ...overrides,
  };
}

describe('HU — Asignación rápida de precio USD desde POS', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('bloquea la asignación rápida si falta el permiso por rol o si el interruptor global está desactivado por defecto', async () => {
    const cashierWithRoleOnly: MeResponse = {
      id: 4,
      name: 'Cajera Con Rol Pero Global Apagado',
      email: 'cajera@example.test',
      role: 'cashier',
      sections: ['pos', 'pos-quick-price', 'shift', 'qr-payments', 'catalog'],
    };

    const unpriced = buildUnpricedProduct();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/csrf') return json({ csrf_token: 'csrf-test' });
        if (url === '/api/branches') return json([{ id: 1, name: 'Sucursal Central' }]);
        if (url.startsWith('/api/register-sessions/current')) {
          return json({
            id: 15,
            register_id: 2,
            register_name: 'Caja 2',
            branch_id: 1,
            branch_name: 'Sucursal Central',
            user_id: 4,
            opening_cents: 10000,
            opened_at: '2026-12-22 12:00:00',
            closed_at: null,
          });
        }
        if (url.startsWith('/api/products?')) return json(unpriced);
        return json({}, 404);
      }),
    );

    // Por defecto posQuickPriceGlobalEnabled es false: aunque el rol tenga pos-quick-price, NO abre el modal.
    render(
      <PosScreen
        user={cashierWithRoleOnly}
        workstation={workstation}
        onSelectWorkstation={vi.fn()}
        onNavigate={vi.fn()}
        uncertainSale={null}
        onChangeUncertainSale={vi.fn()}
      />,
    );

    const skuInput = await screen.findByLabelText(/Escanea o busca por nombre/i);
    fireEvent.change(skuInput, { target: { value: '00927' } });
    fireEvent.submit(skuInput.closest('form')!);

    expect(
      await screen.findByText(/aún no tiene precios configurados\. Solicita a administración/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /Asignar precio rápido \(USD\)/i })).not.toBeInTheDocument();
  });

  it('permite al administrador activar y desactivar el interruptor global independiente del permiso por rol', async () => {
    let globalEnabled = false;
    const onGlobalChanged = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/csrf') return json({ csrf_token: 'csrf-test' });
        if (url === '/api/admin/role-sections') {
          return json({
            views: [
              {
                key: 'pos-quick-price',
                label: 'Asignar precios pendientes desde POS',
                description: 'Cargar el precio en USD de un producto sin precio al escanearlo o elegirlo en caja.',
              },
            ],
            roles: [
              {
                key: 'cashier',
                id: null,
                name: 'Cajera',
                base: 'cashier',
                base_name: 'Cajera',
                users_count: 6,
                changed: false,
                cells: {
                  'pos-quick-price': { enabled: false, locked: false, note: null },
                },
              },
            ],
          });
        }
        if (url === '/api/admin/pos-quick-price-setting') {
          if (method === 'PUT') {
            const body = JSON.parse(String(init?.body));
            globalEnabled = Boolean(body.enabled);
          }
          return json({
            enabled: globalEnabled,
            updated_at: globalEnabled ? '2026-12-22 13:50:00' : null,
            updated_by_user_id: globalEnabled ? 1 : null,
            updated_by_user_name: globalEnabled ? 'Admin Central' : null,
          });
        }
        return json({}, 404);
      }),
    );

    render(<RoleAccessTable onGlobalSettingChanged={onGlobalChanged} />);

    const globalSwitch = await screen.findByRole('switch', {
      name: /Interruptor global de asignación rápida de precios USD desde POS/i,
    });
    expect(globalSwitch).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('Desactivado por defecto')).toBeInTheDocument();

    fireEvent.click(globalSwitch);
    await waitFor(() => {
      expect(globalSwitch).toHaveAttribute('aria-checked', 'true');
    });
    expect(screen.getByText('Activado globalmente')).toBeInTheDocument();
    expect(onGlobalChanged).toHaveBeenCalledTimes(1);

    fireEvent.click(globalSwitch);
    await waitFor(() => {
      expect(globalSwitch).toHaveAttribute('aria-checked', 'false');
    });
    expect(onGlobalChanged).toHaveBeenCalledTimes(2);
  });

  it('con interruptor global activo y pos-quick-price abre el modal con foto/SKU/nombre, calcula sin exponer costo, guarda con Enter y agrega al carrito', async () => {
    const cashierWithPermission: MeResponse = {
      id: 5,
      name: 'Cajera Autorizada',
      email: 'cajera.precios@example.test',
      role: 'cashier',
      sections: ['pos', 'pos-quick-price', 'shift', 'qr-payments', 'catalog'],
    };

    let productState = buildUnpricedProduct();
    const assignedPayloads: unknown[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/csrf') return json({ csrf_token: 'csrf-test' });
        if (url === '/api/branches') return json([{ id: 1, name: 'Sucursal Central' }]);
        if (url.startsWith('/api/register-sessions/current')) {
          return json({
            id: 15,
            register_id: 2,
            register_name: 'Caja 2',
            branch_id: 1,
            branch_name: 'Sucursal Central',
            user_id: 5,
            opening_cents: 10000,
            opened_at: '2026-12-22 12:00:00',
            closed_at: null,
          });
        }
        if (url.startsWith('/api/products?')) return json(productState);
        if (url.startsWith('/api/pos/quick-price-preview?unit_usd_cents=900')) {
          return json({
            unit_usd_cents: 900,
            unit_usd_decimal: '9.00',
            retail_cents: 12300,
            wholesale_cents: 11200,
            retail_rate_decimal: '13.60',
            wholesale_rate_decimal: '12.40',
          });
        }
        if (url === '/api/pos/products/927/quick-price' && method === 'POST') {
          const body = JSON.parse(String(init?.body));
          assignedPayloads.push(body);
          productState = {
            ...productState,
            retail_cents: 12300,
            wholesale_cents: 11200,
            price_status: 'configured',
          };
          return json({ product: productState });
        }
        if (url === '/api/quotes' && method === 'POST') {
          return json({
            lines: [
              {
                product_id: 927,
                sku: '00927',
                name: 'Pista Eléctrica Cabana',
                units: 1,
                price_tier: 'retail',
                wholesale_min_units: 3,
                retail_cents: 12300,
                wholesale_cents: 11200,
                base_unit_price_cents: 12300,
                discount_percent: 0,
                discount_cents: 0,
                unit_price_cents: 12300,
                subtotal_cents: 12300,
                stock_mode: 'unlimited',
                stock_units: null,
                stock_label: 'Ilimitado',
              },
            ],
            subtotal_before_discount_cents: 12300,
            discount_cents: 0,
            total_cents: 12300,
          });
        }
        return json({}, 404);
      }),
    );

    render(
      <PosScreen
        user={cashierWithPermission}
        workstation={workstation}
        onSelectWorkstation={vi.fn()}
        onNavigate={vi.fn()}
        uncertainSale={null}
        onChangeUncertainSale={vi.fn()}
        posQuickPriceGlobalEnabled
      />,
    );

    const skuInput = await screen.findByLabelText(/Escanea o busca por nombre/i);
    fireEvent.change(skuInput, { target: { value: '00927' } });
    fireEvent.submit(skuInput.closest('form')!);

    const dialog = await screen.findByRole('dialog', { name: /Asignar precio rápido \(USD\)/i });
    expect(within(dialog).getByText('Pista Eléctrica Cabana')).toBeInTheDocument();
    expect(within(dialog).getByText('00927')).toBeInTheDocument();
    expect(within(dialog).getByAltText('Pista Eléctrica Cabana')).toHaveAttribute(
      'src',
      'https://cdn.cabana.example/pista-00927.jpg',
    );

    const usdInput = within(dialog).getByLabelText(/Precio unitario \(USD\)/i);
    fireEvent.change(usdInput, { target: { value: '9.00' } });

    await waitFor(() => {
      expect(within(dialog).getByText('Bs. 123.00')).toBeInTheDocument();
      expect(within(dialog).getByText('Bs. 112.00')).toBeInTheDocument();
    });

    // Jamás se expone el costo de compra a la cajera.
    expect(within(dialog).queryByText(/Costo de compra/i)).not.toBeInTheDocument();

    // Guardar presionando Enter (submit del formulario).
    fireEvent.submit(usdInput.closest('form')!);

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Asignar precio rápido \(USD\)/i })).not.toBeInTheDocument();
    });

    expect(assignedPayloads).toEqual([
      {
        branch_id: 1,
        session_id: 15,
        unit_usd_cents: 900,
      },
    ]);

    expect(await screen.findByText(/Precio guardado para «Pista Eléctrica Cabana»/i)).toBeInTheDocument();
    expect(await screen.findAllByText('Bs. 123.00')).not.toHaveLength(0);
  });

  it('ante conflicto concurrente 409 ALREADY_PRICED no sobrescribe y permite agregar con el precio vigente', async () => {
    const cashierWithPermission: MeResponse = {
      id: 6,
      name: 'Cajera Dos',
      email: 'cajera2@example.test',
      role: 'cashier',
      sections: ['pos', 'pos-quick-price', 'shift', 'qr-payments', 'catalog'],
    };

    const unpriced = buildUnpricedProduct();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/csrf') return json({ csrf_token: 'csrf-test' });
        if (url === '/api/branches') return json([{ id: 1, name: 'Sucursal Central' }]);
        if (url.startsWith('/api/register-sessions/current')) {
          return json({
            id: 15,
            register_id: 2,
            register_name: 'Caja 2',
            branch_id: 1,
            branch_name: 'Sucursal Central',
            user_id: 6,
            opening_cents: 10000,
            opened_at: '2026-12-22 12:00:00',
            closed_at: null,
          });
        }
        if (url.startsWith('/api/products?')) return json(unpriced);
        if (url.startsWith('/api/pos/quick-price-preview?')) {
          return json({
            unit_usd_cents: 1200,
            unit_usd_decimal: '12.00',
            retail_cents: 16400,
            wholesale_cents: 14900,
            retail_rate_decimal: '13.60',
            wholesale_rate_decimal: '12.40',
          });
        }
        if (url === '/api/pos/products/927/quick-price' && method === 'POST') {
          return json(
            {
              code: 'ALREADY_PRICED',
              message: 'Este producto ya recibió precios desde otra caja o administración.',
              product: {
                ...unpriced,
                retail_cents: 12300,
                wholesale_cents: 11200,
                price_status: 'configured',
              },
            },
            409,
          );
        }
        if (url === '/api/quotes' && method === 'POST') {
          return json({
            lines: [
              {
                product_id: 927,
                sku: '00927',
                name: 'Pista Eléctrica Cabana',
                units: 1,
                price_tier: 'retail',
                wholesale_min_units: 3,
                retail_cents: 12300,
                wholesale_cents: 11200,
                base_unit_price_cents: 12300,
                discount_percent: 0,
                discount_cents: 0,
                unit_price_cents: 12300,
                subtotal_cents: 12300,
                stock_mode: 'unlimited',
                stock_units: null,
                stock_label: 'Ilimitado',
              },
            ],
            subtotal_before_discount_cents: 12300,
            discount_cents: 0,
            total_cents: 12300,
          });
        }
        return json({}, 404);
      }),
    );

    render(
      <PosScreen
        user={cashierWithPermission}
        workstation={workstation}
        onSelectWorkstation={vi.fn()}
        onNavigate={vi.fn()}
        uncertainSale={null}
        onChangeUncertainSale={vi.fn()}
        posQuickPriceGlobalEnabled
      />,
    );

    const skuInput = await screen.findByLabelText(/Escanea o busca por nombre/i);
    fireEvent.change(skuInput, { target: { value: '00927' } });
    fireEvent.submit(skuInput.closest('form')!);

    const dialog = await screen.findByRole('dialog', { name: /Asignar precio rápido \(USD\)/i });
    const usdInput = within(dialog).getByLabelText(/Precio unitario \(USD\)/i);
    fireEvent.change(usdInput, { target: { value: '12.00' } });
    fireEvent.submit(usdInput.closest('form')!);

    expect(
      await within(dialog).findByText(/ya recibió precios desde otra caja/i),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Bs. 123.00')).toBeInTheDocument();

    const acceptBtn = within(dialog).getByRole('button', {
      name: /Usar precio vigente y agregar al carrito/i,
    });
    fireEvent.click(acceptBtn);

    expect(
      await screen.findByText(/Se aplicó el precio vigente de «Pista Eléctrica Cabana»/i),
    ).toBeInTheDocument();
  });

  it('selecciona producto sin precio desde el buscador, respeta flujo normal con precio y bloquea configuraciones parciales', async () => {
    const cashierWithPermission: MeResponse = {
      id: 7,
      name: 'Cajera Tres',
      email: 'cajera3@example.test',
      role: 'cashier',
      sections: ['pos', 'pos-quick-price', 'shift', 'qr-payments', 'catalog'],
    };

    const unpriced = buildUnpricedProduct({ id: 928, sku: '00928', name: 'Muñeca Sin Precio' });
    const priced = buildUnpricedProduct({
      id: 929,
      sku: '00929',
      name: 'Auto Con Precio',
      retail_cents: 5000,
      wholesale_cents: 4500,
      price_status: 'configured',
    });
    const partial = buildUnpricedProduct({
      id: 930,
      sku: '00930',
      name: 'Juego Precio Parcial',
      retail_cents: null,
      wholesale_cents: null,
      price_status: 'incomplete',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/csrf') return json({ csrf_token: 'csrf-test' });
        if (url === '/api/branches') return json([{ id: 1, name: 'Sucursal Central' }]);
        if (url.startsWith('/api/register-sessions/current')) {
          return json({
            id: 15,
            register_id: 2,
            register_name: 'Caja 2',
            branch_id: 1,
            branch_name: 'Sucursal Central',
            user_id: 7,
            opening_cents: 10000,
            opened_at: '2026-12-22 12:00:00',
            closed_at: null,
          });
        }
        if (url.includes('sku=00929')) return json(priced);
        if (url.includes('sku=00930')) return json(partial);
        if (url.startsWith('/api/catalog/products?')) {
          return json({
            data: [unpriced],
            current_page: 1,
            per_page: 20,
            total: 1,
            last_page: 1,
          });
        }
        if (url === '/api/quotes' && method === 'POST') {
          return json({
            lines: [
              {
                product_id: 929,
                sku: '00929',
                name: 'Auto Con Precio',
                units: 1,
                price_tier: 'retail',
                wholesale_min_units: 3,
                retail_cents: 5000,
                wholesale_cents: 4500,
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
        return json({}, 404);
      }),
    );

    render(
      <PosScreen
        user={cashierWithPermission}
        workstation={workstation}
        onSelectWorkstation={vi.fn()}
        onNavigate={vi.fn()}
        uncertainSale={null}
        onChangeUncertainSale={vi.fn()}
        posQuickPriceGlobalEnabled
      />,
    );

    const skuInput = await screen.findByLabelText(/Escanea o busca por nombre/i);

    fireEvent.change(skuInput, { target: { value: '00929' } });
    fireEvent.submit(skuInput.closest('form')!);
    expect(await screen.findByText('Auto Con Precio')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /Asignar precio rápido \(USD\)/i })).not.toBeInTheDocument();

    fireEvent.change(skuInput, { target: { value: '00930' } });
    fireEvent.submit(skuInput.closest('form')!);
    expect(
      await screen.findByText(/tiene una configuración parcial de precios/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /Asignar precio rápido \(USD\)/i })).not.toBeInTheDocument();

    fireEvent.change(skuInput, { target: { value: 'Muñeca' } });
    const optionBadge = await screen.findByText('Sin precio · Asignar USD');
    fireEvent.click(optionBadge.closest('[role="option"]')!);

    const dialog = await screen.findByRole('dialog', { name: /Asignar precio rápido \(USD\)/i });
    expect(within(dialog).getByText('Muñeca Sin Precio')).toBeInTheDocument();
    expect(within(dialog).getByText('00928')).toBeInTheDocument();
  });
});
