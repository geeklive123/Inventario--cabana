import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminProductsScreen } from '../screens/AdminProductsScreen';

const product = (id: number, name: string) => ({
  id, name, sku: `SKU-${id}`, factory_code: null, description: null, category: null, brand: null,
  image_urls: [], sell_unit: true, sell_dozen: false, sell_box: false, units_per_box: null,
  retail_cents: 1000, wholesale_cents: 900, cost_cents: 500, active: true,
});
const page = (rows: unknown[]) =>
  new Response(JSON.stringify({ data: rows, current_page: 1, last_page: 1, per_page: 25, total: rows.length }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

let queries: string[];
let slow: ((r: Response) => void) | null;

beforeEach(() => {
  vi.useFakeTimers();
  queries = [];
  slow = null;
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://x');
    if (url.pathname !== '/api/admin/products') return Promise.resolve(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const q = url.searchParams.get('q') ?? '';
    queries.push(q);
    if (q === 'lenta') return new Promise<Response>((resolve) => { slow = resolve; });
    return Promise.resolve(page(q === 'robot' ? [product(2, 'Robot')] : [product(1, 'Pista'), product(2, 'Robot')]));
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it('busca al dejar de escribir, sin Enter, y una respuesta lenta no pisa a la más nueva', async () => {
  render(<AdminProductsScreen initialEditProductId={null} onConsumeInitialEdit={() => {}} onNavigate={() => {}} />);
  await wait(50);
  expect(screen.getByText('Pista')).toBeInTheDocument();
  const start = queries.length;
  const input = screen.getByLabelText('Buscar productos');

  // Varias teclas seguidas: una sola consulta, y la lista no desaparece mientras tanto.
  fireEvent.change(input, { target: { value: 'le' } });
  await wait(100);
  fireEvent.change(input, { target: { value: 'lenta' } });
  await wait(300);
  expect(queries.slice(start)).toEqual(['lenta']);
  expect(screen.getByText('Pista')).toBeInTheDocument();

  fireEvent.change(input, { target: { value: 'robot' } });
  await wait(300);
  expect(screen.queryByText('Pista')).not.toBeInTheDocument();
  expect(screen.getByText('Robot')).toBeInTheDocument();

  slow?.(page([product(1, 'Pista')]));
  await wait(50);
  expect(screen.queryByText('Pista')).not.toBeInTheDocument();
  expect(queries.slice(start)).toEqual(['lenta', 'robot']);
});
