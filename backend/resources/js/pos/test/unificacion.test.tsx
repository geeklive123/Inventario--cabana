import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WorkstationScreen } from '../screens/WorkstationScreen';

const user = { id: 2, name: 'Cajera ficticia', email: 'cajera@example.test', role: 'cashier' as const };
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });

describe('Sucursal y caja en Laravel integrado', () => {
  it('selecciona la única sucursal asignada y conserva la caja disponible', async () => {
    const select = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/branches') return json([{ id: 37, name: 'Única' }]);
      if (url.startsWith('/api/registers?branch_id=37')) return json([{ id: 7, name: 'Caja ficticia', is_open: false, my_session_id: null }]);
      return new Response('{}', { status: 404 });
    }));
    render(<WorkstationScreen user={user} workstation={null} onSelectWorkstation={select} onNavigate={vi.fn()} />);
    expect(await screen.findByText('Caja ficticia')).toBeInTheDocument();
    expect(screen.queryByRole('tablist', { name: 'Sucursales asignadas' })).not.toBeInTheDocument();
  });

  it('no selecciona automáticamente entre varias sucursales y permite elegir una', async () => {
    const select = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/branches') return json([{ id: 37, name: 'Primera' }, { id: 88, name: 'Segunda' }]);
      if (url.startsWith('/api/registers?branch_id=37')) return json([{ id: 7, name: 'Caja Primera', is_open: false, my_session_id: null }]);
      if (url.startsWith('/api/registers?branch_id=88')) return json([{ id: 8, name: 'Caja Segunda', is_open: false, my_session_id: null }]);
      return new Response('{}', { status: 404 });
    }));
    render(<WorkstationScreen user={user} workstation={null} onSelectWorkstation={select} onNavigate={vi.fn()} />);
    expect(await screen.findByText('Elige tu sucursal')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('Caja Primera')).not.toBeInTheDocument();
    expect(select).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: /Segunda/ }));
    await waitFor(() => expect(screen.getByText('Caja Segunda')).toBeInTheDocument());
  });

  it('sin asignaciones solicita intervención del administrador', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json([])));
    render(<WorkstationScreen user={user} workstation={null} onSelectWorkstation={vi.fn()} onNavigate={vi.fn()} />);
    expect(await screen.findByText('No tienes una sucursal asignada')).toBeInTheDocument();
  });
});
