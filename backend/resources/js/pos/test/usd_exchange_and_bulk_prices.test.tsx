import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminBulkPricesScreen } from '../screens/AdminBulkPricesScreen';
import { AdminExchangeRatesScreen } from '../screens/AdminExchangeRatesScreen';
import type { ExchangeRatesMap } from '../types/api';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const INITIAL_RATES: ExchangeRatesMap = {
  purchase: {
    rate_type: 'purchase',
    label: 'Compra',
    rate_scaled: 122000,
    rate_decimal: '12.20',
    updated_at: '2026-12-21 15:00:00',
    updated_by_user_id: 1,
    updated_by_user_name: 'Admin Cabana',
    linked_products_count: 2,
  },
  retail: {
    rate_type: 'retail',
    label: 'Público',
    rate_scaled: 136000,
    rate_decimal: '13.60',
    updated_at: '2026-12-21 15:00:00',
    updated_by_user_id: 1,
    updated_by_user_name: 'Admin Cabana',
    linked_products_count: 2,
  },
  wholesale: {
    rate_type: 'wholesale',
    label: 'Mayorista',
    rate_scaled: 124000,
    rate_decimal: '12.40',
    updated_at: '2026-12-21 15:00:00',
    updated_by_user_id: 1,
    updated_by_user_name: 'Admin Cabana',
    linked_products_count: 2,
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Tipos de cambio — Vista previa de impacto y confirmación global', () => {
  it('muestra los 3 tipos independientes, previsualiza el impacto y confirma la actualización', async () => {
    let putBody: Record<string, unknown> | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/csrf') return jsonResponse({ csrf_token: 'tok-fx' });
        if (url.startsWith('/api/admin/exchange-rates?') && method === 'GET') {
          return jsonResponse({
            rates: INITIAL_RATES,
            catalog_summary: {
              total_products: 5,
              usd_linked_products: 2,
              legacy_or_unpriced_products: 3,
            },
            history: { data: [], current_page: 1, per_page: 15, total: 0, last_page: 1 },
          });
        }
        if (url === '/api/admin/exchange-rates/preview' && method === 'POST') {
          return jsonResponse({
            has_changes: true,
            changed_types: ['retail'],
            total_distinct_affected_products: 2,
            expected_previous_scaled: { purchase: 122000, retail: 136000, wholesale: 124000 },
            rates: {
              purchase: {
                rate_type: 'purchase',
                label: 'Compra',
                changed: false,
                previous_rate_scaled: 122000,
                previous_rate_decimal: '12.20',
                new_rate_scaled: 122000,
                new_rate_decimal: '12.20',
                affected_products_count: 0,
                samples: [],
              },
              retail: {
                rate_type: 'retail',
                label: 'Público',
                changed: true,
                previous_rate_scaled: 136000,
                previous_rate_decimal: '13.60',
                new_rate_scaled: 140000,
                new_rate_decimal: '14.00',
                affected_products_count: 2,
                samples: [
                  {
                    product_id: 10,
                    sku: '001A',
                    name: 'Set Bloques 384 PCS',
                    usd_cents: 900,
                    previous_bs_cents: 12300,
                    new_bs_cents: 12600,
                  },
                ],
              },
              wholesale: {
                rate_type: 'wholesale',
                label: 'Mayorista',
                changed: false,
                previous_rate_scaled: 124000,
                previous_rate_decimal: '12.40',
                new_rate_scaled: 124000,
                new_rate_decimal: '12.40',
                affected_products_count: 0,
                samples: [],
              },
            },
          });
        }
        if (url === '/api/admin/exchange-rates' && method === 'PUT') {
          putBody = JSON.parse(String(init?.body ?? '{}'));
          return jsonResponse({
            batch_id: 'fx-batch-1',
            updated_types: ['retail'],
            affected_by_type: { purchase: 0, retail: 2, wholesale: 0 },
            total_distinct_updated_products: 2,
            rates: {
              ...INITIAL_RATES,
              retail: { ...INITIAL_RATES.retail, rate_scaled: 140000, rate_decimal: '14.00' },
            },
            catalog_summary: {
              total_products: 5,
              usd_linked_products: 2,
              legacy_or_unpriced_products: 3,
            },
            history: {
              data: [
                {
                  id: 1,
                  batch_id: 'fx-batch-1',
                  rate_type: 'retail',
                  rate_label: 'Público',
                  previous_rate_scaled: 136000,
                  previous_rate_decimal: '13.60',
                  new_rate_scaled: 140000,
                  new_rate_decimal: '14.00',
                  affected_products_count: 2,
                  user_id: 1,
                  user_name: 'Admin Cabana',
                  note: 'Ajuste semanal',
                  created_at: '2026-12-21 16:30:00',
                },
              ],
              current_page: 1,
              per_page: 15,
              total: 1,
              last_page: 1,
            },
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<AdminExchangeRatesScreen onNavigate={() => {}} />);

    expect(await screen.findByText('13.60')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Tipo de cambio Público/i), {
      target: { value: '14.00' },
    });
    fireEvent.change(screen.getByLabelText(/Motivo u observación/i), {
      target: { value: 'Ajuste semanal' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Vista previa del impacto/i }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Set Bloques 384 PCS')).toBeInTheDocument();
    expect(within(dialog).getByText('Bs. 123.00')).toBeInTheDocument();
    expect(within(dialog).getByText('Bs. 126.00')).toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole('button', { name: /Confirmar y actualizar precios/i }),
    );

    await waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody).toMatchObject({
      purchase_rate: '12.20',
      retail_rate: '14.00',
      wholesale_rate: '12.40',
      note: 'Ajuste semanal',
    });
    expect(await screen.findByText(/Productos recalculados: 2/i)).toBeInTheDocument();
  });
});

describe('Edición masiva de precios — Grilla tipo Excel, pegado, paginación y guardado masivo', () => {
  it('conserva ediciones al paginar, soporta pegado desde Excel, aplica % a seleccionados e importa .xlsx con eliminación explícita', async () => {
    const savedBulkPayloads: Array<{ items?: unknown }> = [];
    const confirmedExcelPayloads: Array<{ items?: unknown }> = [];

    const page1Products = [
      {
        id: 101,
        sku: '001A',
        factory_code: 'FC-01',
        name: 'Bloques Dinosaurio',
        description: null,
        category: 'Bloques',
        brand: 'Cabana',
        image_urls: [],
        active: true,
        cost_usd_cents: null,
        retail_usd_cents: null,
        wholesale_usd_cents: null,
        cost_cents: null,
        retail_cents: null,
        wholesale_cents: null,
        pricing_version: 1,
        usd_linked: false,
        price_status: 'unpriced',
      },
      {
        id: 102,
        sku: '002B',
        factory_code: 'FC-02',
        name: 'Pista Acrobática',
        description: null,
        category: 'Vehículos',
        brand: 'Cabana',
        image_urls: [],
        active: true,
        cost_usd_cents: 1000,
        retail_usd_cents: 1000,
        wholesale_usd_cents: 1000,
        cost_cents: 12200,
        retail_cents: 13600,
        wholesale_cents: 12400,
        pricing_version: 3,
        usd_linked: true,
        price_status: 'configured',
      },
    ];

    const page2Products = [
      {
        id: 201,
        sku: '003C',
        factory_code: 'FC-03',
        name: 'Muñeca Estrella',
        description: null,
        category: 'Muñecas',
        brand: 'Cabana',
        image_urls: [],
        active: true,
        cost_usd_cents: null,
        retail_usd_cents: null,
        wholesale_usd_cents: null,
        cost_cents: null,
        retail_cents: null,
        wholesale_cents: null,
        pricing_version: 1,
        usd_linked: false,
        price_status: 'unpriced',
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/csrf') return jsonResponse({ csrf_token: 'tok-bulk' });
        if (url.startsWith('/api/admin/product-prices?')) {
          const isPage2 = url.includes('page=2');
          return jsonResponse({
            products: {
              data: isPage2 ? page2Products : page1Products,
              current_page: isPage2 ? 2 : 1,
              per_page: 20,
              total: 3,
              last_page: 2,
            },
            categories: ['Bloques', 'Vehículos', 'Muñecas'],
            rates: INITIAL_RATES,
            status_counts: { all: 3, unpriced: 2, incomplete: 0, configured: 1 },
          });
        }
        if (url === '/api/admin/product-prices/bulk' && method === 'PUT') {
          savedBulkPayloads.push(JSON.parse(String(init?.body ?? '{}')));
          return jsonResponse({
            batch_id: 'bulk-1',
            updated_count: 2,
            products: [],
          });
        }
        if (url === '/api/admin/product-prices/import/preview' && method === 'POST') {
          return jsonResponse({
            summary: {
              total_rows: 1,
              ready_to_update: 1,
              unchanged: 0,
              errors: 0,
              duplicate_rows: 0,
              missing_products: 0,
            },
            can_confirm: true,
            rates: INITIAL_RATES,
            rows: [
              {
                excel_row: 2,
                sku: '002B',
                product_id: 102,
                product_name: 'Pista Acrobática',
                expected_pricing_version: 3,
                status: 'ready',
                errors: [],
                cost_action: 'keep',
                retail_action: 'set',
                wholesale_action: 'keep',
                current: {
                  cost_usd_cents: 1000,
                  retail_usd_cents: 1000,
                  wholesale_usd_cents: 1000,
                  cost_cents: 12200,
                  retail_cents: 13600,
                  wholesale_cents: 12400,
                },
                proposed: {
                  cost_usd_cents: 1000,
                  retail_usd_cents: 1500,
                  wholesale_usd_cents: 1000,
                  cost_cents: 12200,
                  retail_cents: 20400,
                  wholesale_cents: 12400,
                },
              },
            ],
          });
        }
        if (url === '/api/admin/product-prices/import/confirm' && method === 'POST') {
          confirmedExcelPayloads.push(JSON.parse(String(init?.body ?? '{}')));
          return jsonResponse({ batch_id: 'xlsx-1', updated_count: 1 });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<AdminBulkPricesScreen onNavigate={() => {}} />);

    expect(await screen.findByText('Bloques Dinosaurio')).toBeInTheDocument();

    // 1) Pegar SKU + precio unitario (9.00 -> compra 109.80, mayorista 112, unidad 123) y fijar a mano el de unidad
    fireEvent.paste(screen.getByLabelText('Precio unitario USD 001A'), {
      clipboardData: { getData: (t: string) => (t === 'text/plain' ? '001A\t9.00' : '') },
    });
    expect(screen.getByLabelText('Precio unitario USD 001A')).toHaveValue('9.00');
    expect(screen.getByLabelText('Compra Bs 001A')).toHaveValue('109.80');
    expect(screen.getByLabelText('Mayorista Bs 001A')).toHaveValue('112.00');
    expect(screen.getByLabelText('Unidad Bs 001A')).toHaveValue('123.00');
    fireEvent.change(screen.getByLabelText('Unidad Bs 001A'), { target: { value: '130' } });

    // 2) Seleccionar 002B y aplicar +10% sobre todos sus precios USD (10.00 -> 11.00)
    fireEvent.click(screen.getByLabelText('Seleccionar 002B'));
    fireEvent.change(screen.getByLabelText('Porcentaje USD a aplicar'), {
      target: { value: '10' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar %' }));
    expect(screen.getByLabelText('Precio unitario USD 002B')).toHaveValue('11.00');

    // 3) Cambiar a página 2 y volver a página 1: los 2 cambios pendientes se conservan en memoria
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(await screen.findByText('Muñeca Estrella')).toBeInTheDocument();
    expect(screen.getByText(/2 productos modificados/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
    expect(await screen.findByText('Bloques Dinosaurio')).toBeInTheDocument();
    expect(screen.getByLabelText('Precio unitario USD 001A')).toHaveValue('9.00');

    // 4) Abrir vista previa y confirmar guardado masivo
    fireEvent.click(screen.getByRole('button', { name: /Vista previa y guardar \(2\)/i }));
    const previewDialog = await screen.findByRole('dialog');
    fireEvent.click(
      within(previewDialog).getByRole('button', { name: /Confirmar guardado masivo/i }),
    );

    await waitFor(() => expect(savedBulkPayloads).toHaveLength(1));
    expect(savedBulkPayloads[0].items).toEqual([
      {
        product_id: 101,
        expected_pricing_version: 1,
        cost_usd_cents: 900,
        retail_usd_cents: null,
        wholesale_usd_cents: 900,
        retail_fixed_cents: 13000,
      },
      {
        product_id: 102,
        expected_pricing_version: 3,
        cost_usd_cents: 1100,
        retail_usd_cents: 1100,
        wholesale_usd_cents: 1100,
      },
    ]);

    // 5) Probar importación Excel con vista previa y acción explícita «Eliminar precio» sobre COSTO_COMPRA_USD
    fireEvent.click(screen.getByRole('button', { name: /Importar precios Excel/i }));
    const excelDialog = await screen.findByRole('dialog');
    const fileInput = within(excelDialog).getByLabelText('Seleccionar archivo Excel de precios USD');
    fireEvent.change(fileInput, {
      target: {
        files: [
          new File(['xlsx-bytes'], 'precios_cabana.xlsx', {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          }),
        ],
      },
    });

    expect(await within(excelDialog).findByText('Lista para guardar')).toBeInTheDocument();
    const deleteCheckboxes = within(excelDialog).getAllByRole('checkbox', {
      name: /Eliminar precio/i,
    });
    fireEvent.click(deleteCheckboxes[0]); // Eliminar explícitamente COSTO_COMPRA_USD

    fireEvent.click(
      within(excelDialog).getByRole('button', { name: /Confirmar importación \(1\)/i }),
    );
    await waitFor(() => expect(confirmedExcelPayloads).toHaveLength(1));
    expect(confirmedExcelPayloads[0].items).toEqual([
      {
        product_id: 102,
        sku: '002B',
        expected_pricing_version: 3,
        cost_action: 'clear',
        retail_action: 'set',
        wholesale_action: 'keep',
        cost_usd_cents: null,
        retail_usd_cents: 1500,
        wholesale_usd_cents: null,
      },
    ]);
  });
});
