import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { SIMULATED_BATCH, SIMULATED_PREVIEW_ROWS } from '../data/mockCatalogImport';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Sprint 05 — Vista previa administrativa, propuestas de stock por sucursal y bloqueo de confirmación', () => {
  it('muestra nuevos, coincidencias, conflictos, precios, presentaciones e incidencias de stock, permite proponer null/entero y mantiene la confirmación deshabilitada', async () => {
    let lastProposalPut: { url: string; body: unknown } | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/me') {
          return jsonResponse({
            id: 1,
            name: 'Admin Migración',
            email: 'admin.demo@example.test',
            role: 'admin',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-s5-admin' });
        }
        if (url === '/api/branches') {
          return jsonResponse([]);
        }
        if (url === '/api/admin/users') {
          return jsonResponse([]);
        }
        if (url === '/api/admin/branches') {
          return jsonResponse([
            { id: 1, name: 'Sucursal Central' },
            { id: 2, name: 'Sucursal Norte' },
          ]);
        }
        if (url === '/api/admin/catalog-imports' && method === 'GET') {
          return jsonResponse([
            {
              ...SIMULATED_BATCH,
              source_name: 'Diccionario_Maestro_MUNDO_JUGUETE_2026-12-19.xlsx',
            },
          ]);
        }
        if (url.startsWith('/api/admin/catalog-imports/1/preview?')) {
          return jsonResponse({
            batch: {
              ...SIMULATED_BATCH,
              source_name: 'Diccionario_Maestro_MUNDO_JUGUETE_2026-12-19.xlsx',
            },
            collation: { name: 'utf8mb4_unicode_ci', verified: true },
            catalog_sha256: 'cat_sha256_real_1234567890',
            result_sha256: 'res_sha256_real_0987654321',
            summary: {
              rows: 814,
              new: 810,
              exact_match: 2,
              conflict: 2,
              code_review: 33,
              price_review: 814,
              presentation_review: 813,
              image_review: 814,
              stock_pending: 814,
            },
            generated_at: '2026-12-19T23:50:00Z',
            data: SIMULATED_PREVIEW_ROWS.slice(0, 4),
            current_page: 1,
            per_page: 25,
            total_filtered: 4,
            last_page: 1,
          });
        }
        if (url === '/api/admin/catalog-imports/1/rows/1004' && method === 'GET') {
          return jsonResponse({
            batch: SIMULATED_BATCH,
            collation: { name: 'utf8mb4_unicode_ci', verified: true },
            row: {
              ...SIMULATED_PREVIEW_ROWS[3],
              proposals: lastProposalPut
                ? [
                    {
                      id: 91,
                      branch_id: 2,
                      user_id: 1,
                      quantity_units: null,
                      note: 'Discrepancia 12 vs 18; requiere conteo físico en Norte',
                      created_at: '2026-12-19T23:58:00Z',
                    },
                  ]
                : [],
            },
          });
        }
        if (
          url === '/api/admin/catalog-imports/1/rows/1004/stock-proposals/2' &&
          method === 'PUT'
        ) {
          lastProposalPut = {
            url,
            body: JSON.parse(String(init?.body ?? '{}')),
          };
          return jsonResponse({ id: 91, reused: false, status: 'pending_review' }, 201);
        }
        if (url.startsWith('/api/admin/catalog-imports/1/reports?')) {
          return jsonResponse(
            { message: 'La migración de reportes aún no está aplicada.' },
            503,
          );
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('¡Hola, Admin Migración!')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Migración 814 productos/i }));

    await waitFor(() => {
      expect(
        screen.getByText('Vista previa y conciliación de migración'),
      ).toBeInTheDocument();
    });

    // El botón de confirmación de los 814 productos debe estar deshabilitado permanentemente
    const confirmBtn = screen.getByRole('button', {
      name: /Confirmar importación de 814 productos \(Deshabilitado\)/i,
    });
    expect(confirmBtn).toBeDisabled();

    // Se muestran las clasificaciones (Nuevo, Coincidencia exacta, Conflicto), precios, presentaciones y stock
    expect(screen.getAllByText('● Nuevo').length).toBeGreaterThan(0);
    expect(screen.getByText('✓ Coincidencia exacta')).toBeInTheDocument();
    expect(screen.getByText('▲ Conflicto')).toBeInTheDocument();
    expect(screen.getByText(/Sucursal Central: 36 u\./i)).toBeInTheDocument();
    expect(
      screen.getByText(/Cantidad del desglose no coincide con stock total/i),
    ).toBeInTheDocument();

    // Maneja con claridad el 503 de reportes pendientes de migración
    fireEvent.click(screen.getByRole('button', { name: 'Reportes de huellas' }));
    await waitFor(() => {
      expect(
        screen.getByText(/La migración de reportes aún no está aplicada/i),
      ).toBeInTheDocument();
    });

    // Abrir detalle de la fila en conflicto (#1004, DEMO-002) y registrar propuesta con cantidad null (Desconocida)
    const reviewButtons = screen.getAllByRole('button', { name: 'Revisar fila' });
    fireEvent.click(reviewButtons[3]);

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/Coincidencias detectadas en catálogo local/i),
    ).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/Sucursal existente/i), {
      target: { value: '2' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Tipo de cantidad propuesta/i), {
      target: { value: 'unknown' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Nota obligatoria de conciliación/i), {
      target: { value: 'Discrepancia 12 vs 18; requiere conteo físico en Norte' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: /Registrar propuesta \(pendiente de revisión\)/i,
      }),
    );

    await waitFor(() => {
      expect(within(dialog).getByText('Desconocida (null)')).toBeInTheDocument();
    });

    expect(lastProposalPut).toEqual({
      url: '/api/admin/catalog-imports/1/rows/1004/stock-proposals/2',
      body: {
        quantity_units: null,
        note: 'Discrepancia 12 vs 18; requiere conteo físico en Norte',
      },
    });
  });

  it('funciona con datos simulados claramente identificados cuando el servidor temporal / MariaDB no está conectado', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', {
          name: /Abrir vista previa simulada — Sprint 05 \(Sin conexión\)/i,
        }),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', {
        name: /Abrir vista previa simulada — Sprint 05 \(Sin conexión\)/i,
      }),
    );

    await waitFor(() => {
      expect(
        screen.getByText(/MODO DE DATOS SIMULADOS CLARAMENTE IDENTIFICADO/i),
      ).toBeInTheDocument();
    });

    // Confirmación sigue estrictamente deshabilitada también en modo simulado
    expect(
      screen.getByRole('button', {
        name: /Confirmar importación de 814 productos \(Deshabilitado\)/i,
      }),
    ).toBeDisabled();

    // Filtrar solo conflictos en el lote simulado
    fireEvent.change(screen.getByLabelText('Filtrar por clasificación'), {
      target: { value: 'conflict' },
    });

    await waitFor(() => {
      expect(
        screen.getByText(/Colisión de colación con SKU del catálogo/i),
      ).toBeInTheDocument();
    });
  });
});
