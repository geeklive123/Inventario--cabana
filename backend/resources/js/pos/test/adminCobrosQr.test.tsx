import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { navOwner } from '../utils/screens';

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
let asked: string[];

beforeEach(() => {
  asked = [];
  localStorage.setItem('cabana:admin-branch:1', '88');
  window.history.replaceState(null, '', '/#/pagos-qr-caja');
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    asked.push(url);
    if (url === '/api/csrf') return json({ csrf_token: 't' });
    if (url === '/api/me') return json({ id: 1, name: 'Admin ficticio', email: 'admin@example.test', role: 'admin', can_manage_bank_settings: true });
    if (url === '/api/pos-capabilities') return json({});
    if (url === '/api/branches') return json([{ id: 37, name: 'Primera' }, { id: 88, name: 'Segunda' }]);
    if (/register-sessions\?/.test(url)) return json({ data: [], current_page: 1, per_page: 20, total: 0, last_page: 1 });
    if (url.startsWith('/api/register-sessions/current')) return json(null);
    return json({}, 404);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('Cobros QR de administración', () => {
  it('no repite los pagos QR en el menú; el enlace anterior abre su pestaña en la sucursal del menú', async () => {
    render(<App />);
    expect(await screen.findByRole('tab', { name: 'Cobros autorizados por turno' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('button', { name: 'Pagos QR de caja' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Punto de venta' })).not.toBeInTheDocument();
    expect(navOwner('qr-payments', true)).toBe('admin-qr-incidents');
    expect(navOwner('qr-payments', false)).toBe('qr-payments');
    await waitFor(() => expect(asked.some((u) => u.startsWith('/api/branches/88/register-sessions'))).toBe(true));
    expect(screen.queryByRole('tablist', { name: 'Sucursales asignadas' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Por revisar' }));
    expect(screen.getByRole('tab', { name: 'Por revisar' })).toHaveAttribute('aria-selected', 'true');
  });
});
