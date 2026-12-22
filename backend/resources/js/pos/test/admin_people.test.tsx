import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminBranchesScreen } from '../screens/AdminBranchesScreen';
import { AdminRegistersScreen } from '../screens/AdminRegistersScreen';
import { AdminUsersScreen, normalizeEmailInput, validateNewPassword } from '../screens/AdminUsersScreen';

const json = (value: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const me = { id: 1, name: 'Admin', email: 'admin@example.test', role: 'admin' as const };
const cashier = { id: 2, name: 'Cajera Uno', email: 'cajera1@example.test', role: 'cashier' as const, active: true, branch_ids: [1] };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Usuarios — validaciones', () => {
  it('normaliza el correo y rechaza contraseñas de solo espacios', () => {
    expect(normalizeEmailInput('  Ana.Flores@Cabana.BO ')).toBe('ana.flores@cabana.bo');
    expect(validateNewPassword('            ')).toMatch(/solo espacios/);
    expect(validateNewPassword('corta')).toMatch(/12 caracteres/);
    expect(validateNewPassword('una-clave-segura-2026')).toBeNull();
  });

  it('conserva la contraseña si el servidor rechaza la cuenta y muestra el error junto al campo', async () => {
    let postBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/csrf') return json({ csrf_token: 't' });
        if (url === '/api/admin/users' && (init?.method ?? 'GET') === 'POST') {
          postBody = JSON.parse(String(init?.body));
          return json({ message: 'x', errors: { email: ['The email has already been taken.'] } }, 422);
        }
        if (url === '/api/admin/users') return json([cashier]);
        if (url === '/api/admin/branches') return json([{ id: 1, name: 'Central' }]);
        return json({}, 404);
      }),
    );
    render(<AdminUsersScreen currentUser={me} onAssignBranchesForUser={vi.fn()} />);
    await screen.findByText('Cajera Uno');
    expect(screen.getByText('Cajera', { selector: '.mj-badge' })).toHaveClass('mj-badge-neutral');

    fireEvent.click(screen.getByRole('button', { name: /Nuevo usuario/ }));
    fireEvent.change(screen.getByLabelText('Nombre completo'), { target: { value: '  Ana  Flores ' } });
    fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: ' ANA@Cabana.bo' } });
    fireEvent.change(screen.getByLabelText('Contraseña inicial'), { target: { value: 'una-clave-segura-2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }));

    expect(await screen.findByText('Este correo electrónico ya está registrado en otra cuenta.')).toBeInTheDocument();
    expect(postBody).toMatchObject({ name: 'Ana Flores', email: 'ana@cabana.bo' });
    expect(screen.getByLabelText('Contraseña inicial')).toHaveValue('una-clave-segura-2026');
  });

  it('restablece la contraseña con PUT y pide repetirla', async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/csrf') return json({ csrf_token: 't' });
        if (method === 'PUT') {
          calls.push({ url, method, body: JSON.parse(String(init?.body)) });
          return json(null, 204);
        }
        if (url === '/api/admin/users') return json([cashier]);
        if (url === '/api/admin/branches') return json([]);
        return json({}, 404);
      }),
    );
    render(<AdminUsersScreen currentUser={me} onAssignBranchesForUser={vi.fn()} />);
    await screen.findByText('Cajera Uno');
    fireEvent.click(screen.getByRole('button', { name: /Restablecer contraseña/ }));
    fireEvent.change(screen.getByLabelText('Nueva contraseña'), { target: { value: 'otra-clave-segura-1' } });
    fireEvent.change(screen.getByLabelText('Repite la contraseña'), { target: { value: 'otra-clave-segura-2' } });
    fireEvent.click(screen.getByRole('button', { name: /Cambiar contraseña/ }));
    expect(await screen.findByText('Las dos contraseñas no coinciden.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Repite la contraseña'), { target: { value: 'otra-clave-segura-1' } });
    fireEvent.click(screen.getByRole('button', { name: /Cambiar contraseña/ }));
    expect(await screen.findByText(/Contraseña de Cajera Uno cambiada/)).toBeInTheDocument();
    expect(calls[0]).toEqual({ url: '/api/admin/users/2/password', method: 'PUT', body: { password: 'otra-clave-segura-1' } });
  });

  it('pide confirmación antes de desactivar una cuenta', async () => {
    const put = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/csrf') return json({ csrf_token: 't' });
        if (init?.method === 'PUT') {
          put();
          return json({ ...cashier, active: false });
        }
        if (url === '/api/admin/users') return json([cashier]);
        if (url === '/api/admin/branches') return json([]);
        return json({}, 404);
      }),
    );
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<AdminUsersScreen currentUser={me} onAssignBranchesForUser={vi.fn()} />);
    await screen.findByText('Cajera Uno');
    fireEvent.click(screen.getByRole('button', { name: /Editar/ }));
    fireEvent.change(screen.getByLabelText('Acceso'), { target: { value: 'false' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/Desactivar la cuenta de Cajera Uno/));
    expect(put).not.toHaveBeenCalled();
  });
});

describe('Sucursales y cajas', () => {
  it('bloquea nombres de sucursal repetidos sin distinguir mayúsculas ni espacios', async () => {
    const post = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'POST') post();
        if (url === '/api/admin/branches') return json([{ id: 1, name: 'Sucursal Central' }]);
        if (url === '/api/admin/users') return json([cashier]);
        return json({}, 404);
      }),
    );
    render(<AdminBranchesScreen onManageBranchRegisters={vi.fn()} />);
    await screen.findByText('Sucursal Central');
    expect(screen.getByText('1 sucursal')).toBeInTheDocument();
    expect(screen.getByText('1 persona')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Nombre de la nueva sucursal'), { target: { value: '  sucursal   CENTRAL ' } });
    fireEvent.click(screen.getByRole('button', { name: /Crear sucursal/ }));
    expect(await screen.findByText(/Ya existe la sucursal «Sucursal Central»/)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('muestra quién tiene la caja abierta y fuerza el cierre con la misma Idempotency-Key al reintentar', async () => {
    const forceCalls: Array<{ key: string | null; body: unknown }> = [];
    let attempt = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/csrf') return json({ csrf_token: 't' });
        if (url === '/api/admin/branches') return json([{ id: 5, name: 'Norte' }]);
        if (url === '/api/branches') return json([]);
        if (url === '/api/admin/branches/5/registers') {
          return json([
            {
              id: 9,
              branch_id: 5,
              name: 'Caja Norte',
              is_open: true,
              open_session_id: 77,
              open_session_user_name: 'Cajera Uno',
              open_session_opened_at: '2026-12-21 13:05:00',
            },
          ]);
        }
        if (url === '/api/admin/register-sessions/77/force-close') {
          const headers = new Headers(init?.headers);
          forceCalls.push({ key: headers.get('Idempotency-Key'), body: JSON.parse(String(init?.body)) });
          attempt += 1;
          if (attempt === 1) throw new TypeError('network');
          return json({
            cash_sales_cents: 0,
            qr_sales_cents: 0,
            cash_in_cents: 0,
            cash_out_cents: 0,
            expected_cash_cents: 10000,
            counted_cents: 10050,
            difference_cents: 50,
          });
        }
        return json({}, 404);
      }),
    );
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<AdminRegistersScreen initialBranchId={5} />);
    expect(await screen.findByText('Cajera Uno')).toBeInTheDocument();
    // 13:05 UTC → 09:05 en Bolivia.
    expect(screen.getByText(/Desde 21\/12\/2026, 09:05/)).toBeInTheDocument();
    expect(screen.getByText('Abierta')).toHaveClass('mj-badge-success');

    fireEvent.click(screen.getByRole('button', { name: /Forzar cierre/ }));
    fireEvent.change(screen.getByLabelText('Efectivo contado'), { target: { value: '100,5o' } });
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Se fue sin cerrar' } });
    fireEvent.click(screen.getByRole('button', { name: /Cerrar caja/ }));
    expect(await screen.findByText(/Usa solo números/)).toBeInTheDocument();
    expect(forceCalls).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Efectivo contado'), { target: { value: '100,50' } });
    fireEvent.click(screen.getByRole('button', { name: /Cerrar caja/ }));
    expect(await screen.findByText(/no sabemos si la caja se cerró/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Cerrar caja/ }));
    expect(await screen.findByText(/Caja Norte cerrada/)).toBeInTheDocument();

    expect(forceCalls).toHaveLength(2);
    expect(forceCalls[0].key).toBeTruthy();
    expect(forceCalls[1].key).toBe(forceCalls[0].key);
    expect(forceCalls[0].body).toEqual({ counted_cents: 10050, reason: 'Se fue sin cerrar' });
  });
});
