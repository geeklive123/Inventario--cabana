import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import {
  clearCsrfToken,
  getCachedCsrfToken,
  loginWithCredentials,
  logoutSession,
} from '../api/client';
import { buildApiError } from '../api/errors';
import { formatCentsToBolivianos, getUtf8ByteLength, parseBolivianosToCents } from '../utils/money';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Sprint 01 — Utilidades monetarias y validaciones UTF-8', () => {
  it('convierte bolivianos a centavos enteros exactos sin error de punto flotante', () => {
    expect(parseBolivianosToCents('0')).toBe(0);
    expect(parseBolivianosToCents('0.00')).toBe(0);
    expect(parseBolivianosToCents('19.90')).toBe(1990);
    expect(parseBolivianosToCents('19,95')).toBe(1995);
    expect(parseBolivianosToCents('125.5')).toBe(12550);
    expect(parseBolivianosToCents('-5')).toBeNull();
    expect(parseBolivianosToCents('12.345')).toBeNull();
    expect(parseBolivianosToCents('abc')).toBeNull();
    expect(formatCentsToBolivianos(1990)).toContain('19.90');
  });

  it('calcula longitud exacta en bytes UTF-8 para límite de 72 bytes de bcrypt', () => {
    expect(getUtf8ByteLength('123456789012')).toBe(12);
    expect(getUtf8ByteLength('ñ'.repeat(37))).toBe(74); // > 72 bytes aunque sean 37 caracteres
  });
});

describe('Sprint 01 — Traducción y manejo de errores HTTP (401, 403, 404, 422)', () => {
  it('genera mensajes comprensibles en español para 401, 403, 404 y 422', () => {
    const err401Inactive = buildApiError(401, { message: 'Cuenta inactiva.' });
    expect(err401Inactive.status).toBe(401);
    expect(err401Inactive.message).toBe('Cuenta inactiva.');

    const err403 = buildApiError(403, { message: 'Forbidden' });
    expect(err403.status).toBe(403);
    expect(err403.message).toContain('No tienes permiso');

    const err404 = buildApiError(404, { message: 'Not Found' });
    expect(err404.status).toBe(404);
    expect(err404.message).toContain('No encontramos');

    const err422Rule = buildApiError(422, {
      errors: { branch_ids: ['No se puede retirar una sucursal con caja abierta.'] },
    });
    expect(err422Rule.status).toBe(422);
    expect(err422Rule.message).toBe('No se puede retirar una sucursal con caja abierta.');

    const err422English = buildApiError(422, {
      errors: { email: ['The email has already been taken.'] },
    });
    expect(err422English.fieldErrors.email[0]).toBe(
      'Este correo electrónico ya está registrado en otra cuenta.',
    );
  });
});

describe('Sprint 01 — Contrato de sesión y renovación CSRF en memoria', () => {
  beforeEach(() => {
    clearCsrfToken();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('obtiene CSRF antes de login, regenera CSRF tras login y nunca lo persiste en storage', async () => {
    const calls: Array<{ url: string; method: string; csrfHeader: string | null }> = [];
    let csrfCounter = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const headers = (init?.headers ?? {}) as Record<string, string>;
        calls.push({ url, method, csrfHeader: headers['X-CSRF-TOKEN'] ?? null });

        if (url === '/api/csrf') {
          csrfCounter += 1;
          return jsonResponse({ csrf_token: `token-${csrfCounter}` });
        }
        if (url === '/api/login' && method === 'POST') {
          return jsonResponse({ user: { id: 1, name: 'Admin Demo', role: 'admin' } });
        }
        if (url === '/api/me') {
          return jsonResponse({
            id: 1,
            name: 'Admin Demo',
            email: 'admin.demo@example.test',
            role: 'admin',
          });
        }
        if (url === '/api/logout' && method === 'POST') {
          return new Response(null, { status: 204 });
        }
        return jsonResponse({}, 404);
      }),
    );

    const user = await loginWithCredentials('admin.demo@example.test', 'clave-segura-1234');
    expect(user.role).toBe('admin');

    // 1) GET /api/csrf -> token-1, 2) POST /api/login con token-1, 3) GET /api/csrf -> token-2, 4) GET /api/me
    expect(calls[0].url).toBe('/api/csrf');
    expect(calls[1]).toEqual({ url: '/api/login', method: 'POST', csrfHeader: 'token-1' });
    expect(calls[2].url).toBe('/api/csrf');
    expect(getCachedCsrfToken()).toBe('token-2');

    // Verificar que no exista nada en localStorage ni sessionStorage
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);

    await logoutSession();
    expect(calls[4]).toEqual({ url: '/api/logout', method: 'POST', csrfHeader: 'token-2' });
    expect(getCachedCsrfToken()).toBeNull();
  });
});

describe('Sprint 01 — Pantallas y visibilidad por rol', () => {
  it('oculta las opciones de administración a la cajera y muestra su caja abierta existente', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/me') {
          return jsonResponse({
            id: 2,
            name: 'Cajera 1',
            email: 'cajera1.demo@example.test',
            role: 'cashier',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-cajera' });
        }
        if (url === '/api/branches') {
          return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        }
        if (url.startsWith('/api/registers?branch_id=1')) {
          return jsonResponse([
            { id: 10, name: 'Caja 1', is_open: true, my_session_id: 77 },
            { id: 11, name: 'Caja 2', is_open: false, my_session_id: null },
          ]);
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    // La cajera entra directo a Vender (sin Panel)
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^(Elige tu caja|Nueva venta)$/ })).toBeInTheDocument();
    });

    // No debe ver secciones administrativas en el menú lateral: solo Vender, Mi turno y Productos
    const sidebar = screen.getByRole('complementary', { name: 'Navegación principal' });
    expect(
      within(sidebar)
        .getAllByRole('button')
        .filter((b) => b.classList.contains('mj-nav-btn'))
        .map((b) => b.textContent?.trim()),
    ).toEqual(['Punto de venta', 'Pagos QR de caja', 'Mi turno', 'Productos']);
    expect(screen.queryByText('Asignación de sucursales')).not.toBeInTheDocument();
    expect(screen.queryByText('Cajas por sucursal')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Panel$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Usuarios y roles$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Reportes$/i })).not.toBeInTheDocument();

    // Permite plegar y expandir el menú lateral compacto (UI-02) conservando la navegación accesible
    const collapseBtn = screen.getByRole('button', { name: 'Contraer menú' });
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(collapseBtn);
    const expandBtn = screen.getByRole('button', { name: 'Expandir menú' });
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    expect(window.localStorage.getItem('cabana:sidebar-collapsed')).toBe('1');
    // En modo compacto los nombres siguen disponibles para lectores de pantalla.
    expect(screen.getByRole('button', { name: /^Punto de venta$/i })).toBeInTheDocument();
    fireEvent.click(expandBtn);
    expect(screen.getByRole('button', { name: 'Contraer menú' })).toBeInTheDocument();
    expect(window.localStorage.getItem('cabana:sidebar-collapsed')).toBe('0');

    // Detecta sesión abierta #77 sin cerrarla
    await waitFor(() => {
      expect(screen.getAllByText(/Sesión #77/i).length).toBeGreaterThan(0);
    });

    // El puesto actual muestra la caja abierta existente (Caja 1, sesión #77) sin cerrarla
    await waitFor(() => {
      expect(
        screen.getAllByRole('button', { name: /^Puesto actual:/ })[0],
      ).toHaveAccessibleName(
        'Puesto actual: Sucursal Central · Caja 1 · Caja abierta, sesión #77. Ver mi turno',
      );
    });
  });

  it('redirige automáticamente a login con mensaje claro cuando el backend devuelve 401 (ej. cuenta desactivada)', async () => {
    let deactivated = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/me') {
          return jsonResponse({
            id: 3,
            name: 'Cajera Temporal',
            email: 'cajera3.demo@example.test',
            role: 'cashier',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-temp' });
        }
        if (url === '/api/branches') {
          if (deactivated) {
            return jsonResponse({ message: 'Cuenta inactiva.' }, 401);
          }
          return jsonResponse([{ id: 1, name: 'Sucursal Sur' }]);
        }
        if (url.startsWith('/api/registers')) {
          return jsonResponse([]);
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^(Elige tu caja|Nueva venta)$/ })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Sucursal Sur' })).toBeInTheDocument();
    });

    deactivated = true;
    // Volver a consultar las cajas: el backend responde 401 por cuenta desactivada
    fireEvent.click(screen.getByRole('button', { name: /Actualizar/i }));

    await waitFor(() => {
      expect(screen.getByLabelText('Importadora Cabana')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Ingresar' })).toBeInTheDocument();
      expect(screen.getByText('Cuenta inactiva.')).toBeInTheDocument();
    });
  });

  it('muestra el login centrado de Importadora Cabana únicamente con marca, correo, contraseña e Ingresar y permite autenticarse', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/me' && method === 'GET') {
          if (!getCachedCsrfToken()) {
            return jsonResponse({ message: 'Unauthenticated.' }, 401);
          }
          return jsonResponse({
            id: 1,
            name: 'Admin Cabana',
            email: 'admin.demo@example.test',
            role: 'admin',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-login-cabana' });
        }
        if (url === '/api/login' && method === 'POST') {
          return jsonResponse({ user: { id: 1, name: 'Admin Cabana', role: 'admin' } });
        }
        if (url === '/api/branches' || url === '/api/admin/branches' || url === '/api/admin/users') {
          return jsonResponse([]);
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByLabelText('Importadora Cabana')).toBeInTheDocument();
    });

    // Solo marca provisional Importadora Cabana, correo, contraseña y botón Ingresar
    expect(screen.getByLabelText('Correo electrónico')).toBeInTheDocument();
    expect(screen.getByLabelText('Contraseña')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ingresar' })).toBeInTheDocument();

    // Sin textos antiguos de Mundo Juguete, Sprint 01 ni chips de cuentas demo
    expect(screen.queryByText(/Mundo Juguete/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Sprint 01/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cuentas locales de demostración/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Admin Demo/i })).not.toBeInTheDocument();

    // El inicio de sesión real sigue funcionando con sesión y CSRF intactos
    fireEvent.change(screen.getByLabelText('Correo electrónico'), {
      target: { value: 'admin.demo@example.test' },
    });
    fireEvent.change(screen.getByLabelText('Contraseña'), {
      target: { value: 'clave-demo-1234' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ingresar' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Panel' })).toBeInTheDocument();
    });
  });

  it('muestra los módulos administrativos al rol admin y permite editar usuario sin enviar password', async () => {
    let lastPutBody: Record<string, unknown> | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/me') {
          return jsonResponse({
            id: 1,
            name: 'Admin Principal',
            email: 'admin.demo@example.test',
            role: 'admin',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-admin' });
        }
        if (url === '/api/branches') {
          return jsonResponse([]);
        }
        if (url === '/api/admin/users' && method === 'GET') {
          return jsonResponse([
            {
              id: 1,
              name: 'Admin Principal',
              email: 'admin.demo@example.test',
              role: 'admin',
              active: true,
              branch_ids: [],
            },
            {
              id: 2,
              name: 'Cajera Norte',
              email: 'cajera2.demo@example.test',
              role: 'cashier',
              active: true,
              branch_ids: [1],
            },
          ]);
        }
        if (url === '/api/admin/branches' && method === 'GET') {
          return jsonResponse([{ id: 1, name: 'Sucursal Norte' }]);
        }
        if (url === '/api/admin/users/2' && method === 'PUT') {
          lastPutBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          return jsonResponse({
            id: 2,
            name: String(lastPutBody.name),
            email: String(lastPutBody.email),
            role: lastPutBody.role,
            active: lastPutBody.active,
            branch_ids: [1],
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Panel' })).toBeInTheDocument();
    });

    // Opciones administrativas visibles (asignaciones y cajas se abren desde Usuarios y Sucursales y cajas)
    expect(screen.getByRole('button', { name: /^Usuarios y roles$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Sucursales y cajas$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Asignación de sucursales$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Cajas por sucursal$/i })).not.toBeInTheDocument();

    // Ir a Usuarios y editar Cajera Norte
    fireEvent.click(screen.getByRole('button', { name: /^Usuarios y roles$/i }));

    await waitFor(() => {
      expect(screen.getByText('Cajera Norte')).toBeInTheDocument();
    });

    const editButtons = screen.getAllByRole('button', { name: 'Editar' });
    fireEvent.click(editButtons[1]);

    const nameInput = screen.getByLabelText('Nombre completo');
    fireEvent.change(nameInput, { target: { value: 'Cajera Norte Editada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(screen.getByText('Cajera Norte Editada')).toBeInTheDocument();
    });

    expect(lastPutBody).toEqual({
      name: 'Cajera Norte Editada',
      email: 'cajera2.demo@example.test',
      role: 'cashier',
      active: true,
    });
    expect(lastPutBody).not.toHaveProperty('password');
  });

  it('permite administrar sucursales, cajas por sucursal y muestra error 422 al retirar sucursal con caja abierta', async () => {
    const branches = [{ id: 1, name: 'Sucursal Central' }];
    const registersByBranch: Record<number, Array<{ id: number; branch_id: number; name: string; is_open: boolean }>> = {
      1: [{ id: 10, branch_id: 1, name: 'Caja 1', is_open: true }],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/me') {
          return jsonResponse({
            id: 1,
            name: 'Admin Principal',
            email: 'admin.demo@example.test',
            role: 'admin',
          });
        }
        if (url === '/api/csrf') {
          return jsonResponse({ csrf_token: 'csrf-admin-2' });
        }
        if (url === '/api/branches') {
          return jsonResponse([]);
        }
        if (url === '/api/admin/users' && method === 'GET') {
          return jsonResponse([
            {
              id: 2,
              name: 'Cajera 1',
              email: 'cajera1.demo@example.test',
              role: 'cashier',
              active: true,
              branch_ids: [1],
            },
          ]);
        }
        if (url === '/api/admin/branches' && method === 'GET') {
          return jsonResponse(branches);
        }
        if (url === '/api/admin/branches' && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { name: string };
          const created = { id: 2, name: body.name };
          branches.push(created);
          registersByBranch[2] = [];
          return jsonResponse(created, 201);
        }
        if (url === '/api/admin/branches/2/registers' && method === 'GET') {
          return jsonResponse(registersByBranch[2] ?? []);
        }
        if (url === '/api/admin/branches/2/registers' && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { name: string };
          const created = { id: 20, branch_id: 2, name: body.name, is_open: false };
          registersByBranch[2].push(created);
          return jsonResponse(created, 201);
        }
        if (url === '/api/admin/users/2/branches' && method === 'PUT') {
          return jsonResponse(
            { errors: { branch_ids: ['No se puede retirar una sucursal con caja abierta.'] } },
            422,
          );
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Panel' })).toBeInTheDocument();
    });

    // 1. Crear sucursal en Sucursales y cajas
    fireEvent.click(screen.getByRole('button', { name: /^Sucursales y cajas$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Sucursales y cajas' })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Nombre de la nueva sucursal'), {
      target: { value: 'Sucursal Norte' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Crear sucursal/i }));

    await waitFor(() => {
      expect(screen.getByText('Sucursal Norte')).toBeInTheDocument();
    });

    // 2. Ir directamente a administrar cajas de Sucursal Norte y crear Caja Principal
    const manageButtons = screen.getAllByRole('button', { name: /Administrar cajas/i });
    fireEvent.click(manageButtons[1]); // Sucursal Norte

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Cajas de / })).toBeInTheDocument();
      expect(screen.getByText('Agregar caja en Sucursal Norte')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Nombre de la nueva caja'), {
      target: { value: 'Caja Principal' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Crear caja/i }));

    await waitFor(() => {
      expect(screen.getByText('Caja Principal')).toBeInTheDocument();
    });

    // 3. En Usuarios, editar a Cajera 1 y quitarle la sucursal con caja abierta -> 422 claro
    fireEvent.click(screen.getByRole('button', { name: /^Usuarios y roles$/i }));
    await waitFor(() => {
      expect(screen.getByText('Cajera 1')).toBeInTheDocument();
    });
    const cashierRow = screen.getByText('Cajera 1').closest('tr') as HTMLElement;
    fireEvent.click(within(cashierRow).getByRole('button', { name: /Editar/i }));
    const dialog = await screen.findByRole('dialog');
    const central = within(dialog).getByRole('checkbox', { name: 'Sucursal Central' });
    expect(central).toBeChecked();

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(central);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(
        screen.getByText('No se puede retirar una sucursal con caja abierta.'),
      ).toBeInTheDocument();
    });
  });
});
