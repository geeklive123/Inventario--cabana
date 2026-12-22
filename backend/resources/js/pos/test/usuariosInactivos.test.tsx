import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AdminUsersScreen } from '../screens/AdminUsersScreen';

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const ana = { id: 2, name: 'Ana Activa', email: 'ana@example.test', role: 'cashier', active: true, branch_ids: [1] };
const eva = { id: 3, name: 'Eva Exempleada', email: 'eva@example.test', role: 'warehouse', active: false, branch_ids: [1] };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('muestra solo las cuentas activas, encuentra las inactivas al buscar y quita de la lista a quien se da de baja', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/csrf') return json({ csrf_token: 't' });
    if (init?.method === 'PUT') return json({ ...ana, active: false });
    if (url === '/api/admin/users') return json([ana, eva]);
    return json([{ id: 1, name: 'Central' }]);
  }));
  render(<AdminUsersScreen currentUser={{ id: 1, name: 'Admin', email: 'a@example.test', role: 'admin' }} />);
  expect(await screen.findByText('Ana Activa')).toBeInTheDocument();
  expect(screen.queryByText('Eva Exempleada')).not.toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Inactivos (1)' })).toBeInTheDocument();

  const search = screen.getByLabelText('Buscar usuarios por nombre o correo');
  fireEvent.change(search, { target: { value: 'eva' } });
  fireEvent.click(screen.getByRole('button', { name: 'Mostrarla' }));
  expect(screen.getByText('Eva Exempleada')).toBeInTheDocument();

  fireEvent.change(search, { target: { value: '' } });
  fireEvent.change(screen.getByLabelText('Filtrar por estado'), { target: { value: 'active' } });
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  fireEvent.change(document.getElementById('edit-user-active')!, { target: { value: 'false' } });
  fireEvent.click(screen.getByRole('button', { name: /Guardar/ }));
  expect(await screen.findByText('La cuenta de Ana Activa quedó inactiva.')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText('ana@example.test')).not.toBeInTheDocument());
  expect(screen.getByRole('option', { name: 'Inactivos (2)' })).toBeInTheDocument();
});
