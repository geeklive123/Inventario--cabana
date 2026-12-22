import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProductLabelsScreen } from '../screens/ProductLabelsScreen';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

it('avisa que une al renombrar con un nombre existente y pide destino al eliminar una en uso', async () => {
  const sent: Array<{ url: string; body: unknown }> = [];
  const brands = [
    { name: 'Genérico', products: 0, is_default: true },
    { name: 'Matel', products: 2, is_default: false },
    { name: 'Mattel', products: 5, is_default: false },
  ];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/csrf') return json({ csrf_token: 't' });
    if ((init?.method ?? 'GET') === 'GET') return json(url.endsWith('/brand') ? brands : []);
    sent.push({ url, body: JSON.parse(String(init?.body)) });
    return json({ moved: 2, labels: brands });
  }));
  render(<ProductLabelsScreen onNavigate={() => {}} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Renombrar Matel' }));
  expect(screen.queryByRole('button', { name: 'Renombrar Genérico' })).not.toBeInTheDocument();
  let dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Nuevo nombre'), { target: { value: 'mattel' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Unir con «Mattel»' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  fireEvent.click(screen.getByRole('button', { name: 'Eliminar Matel' }));
  dialog = screen.getByRole('dialog');
  expect(within(dialog).getByLabelText('Pasar 2 productos a')).toHaveValue('Genérico');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar marca' }));
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent.map((s) => s.body)).toEqual([
    { name: 'Matel', new_name: 'mattel', merge: true },
    { name: 'Matel', move_to: 'Genérico' },
  ]);
});
