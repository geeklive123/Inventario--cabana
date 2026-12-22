import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const page = (data: unknown[]) => ({ data, current_page: 1, last_page: 1, per_page: 25, total: data.length });

const product = {
  id: 9,
  sku: '0045',
  factory_code: null,
  name: 'Camión de prueba',
  description: null,
  category: 'Vehículos',
  brand: null,
  cost_cents: null,
  retail_cents: 1000,
  wholesale_cents: 900,
  wholesale_min_units: 3,
  image_urls: [],
  sell_unit: true,
  sell_dozen: false,
  sell_box: false,
  units_per_box: null,
  active: true,
  stock: { configured: true, mode: 'controlled', units: 12, label: '12 u.' },
};

let posts: Array<{ url: string; key: string; body: Record<string, unknown> }>;
let countConflicts: number;

beforeEach(() => {
  posts = [];
  countConflicts = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if ((init?.method ?? 'GET') === 'POST' && url.startsWith('/api/admin/branches/')) {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        posts.push({ url, key: headers['Idempotency-Key'], body: JSON.parse(String(init?.body)) });
        if (url.endsWith('/stock-count')) {
          if (countConflicts > 0) {
            countConflicts -= 1;
            return json({ message: 'El stock cambió mientras contabas.' }, 409);
          }
          return json({ units: 10 }, 201);
        }
        return json(
          {
            id: 3,
            from_branch_name: 'Central',
            to_branch_name: 'Norte',
            total_units: 2,
            line_count: 1,
            user_name: 'Admin',
            note: null,
            created_at: '2026-12-21 14:00:00',
            lines: [],
          },
          201,
        );
      }
      if (url === '/api/me') return json({ id: 1, name: 'Admin', email: 'a@example.test', role: 'admin' });
      if (url === '/api/csrf') return json({ csrf_token: 't' });
      if (url === '/api/branches') return json([{ id: 1, name: 'Central' }, { id: 2, name: 'Norte' }]);
      if (url.includes('/product-categories')) return json([{ name: 'Vehículos', products: 1 }]);
      if (url.includes('/stock-count'))
        return json({ since: '2026-12-21', total: 5, counted: 2, recent: [], pending: page([]) });
      if (url.includes('/transfers')) return json(page([]));
      if (url.includes('/stocks/9/')) return json(page([]));
      if (url.includes('/stocks/9')) return json({ branch_id: 1, product_id: 9, configured: true, mode: 'controlled', units: 11, label: '11 u.' });
      if (url.startsWith('/api/admin/products?')) return json(page([product]));
      if (url === '/api/admin/products/9') return json(product);
      return json({}, 404);
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

async function back() {
  await act(async () => {
    window.history.back();
    await new Promise((resolve) => window.setTimeout(resolve, 50));
  });
}

async function openAt(hash: string, heading: string) {
  window.history.replaceState(null, '', `/${hash}`);
  render(<App />);
  expect(await screen.findByRole('heading', { name: heading, level: 1 })).toBeInTheDocument();
}

describe('Direcciones y botón Atrás', () => {
  it('un enlace viejo a Traslados o Conteo lleva a Productos', async () => {
    await openAt('#/traslados', 'Productos');
    expect(screen.queryByRole('button', { name: 'Traslados' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Conteo físico' })).not.toBeInTheDocument();
  });

  it('Atrás cierra la ficha del producto y vuelve a la lista', async () => {
    await openAt('#/productos', 'Productos');
    fireEvent.click(await screen.findByRole('button', { name: 'Abrir Camión de prueba' }));
    await waitFor(() => expect(window.location.hash).toBe('#/productos/9'));
    await back();
    expect(await screen.findByRole('heading', { name: 'Productos', level: 1 })).toBeInTheDocument();
  });
});
