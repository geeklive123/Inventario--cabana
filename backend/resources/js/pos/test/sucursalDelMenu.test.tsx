import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BulkProductSheet } from '../components/BulkProductSheet';
import { AdminBranchProvider, useAdminBranch } from '../hooks/adminBranch';
import { PosScreen } from '../screens/PosScreen';
import { WorkstationScreen } from '../screens/WorkstationScreen';

const admin = { id: 1, name: 'Admin ficticio', email: 'admin@example.test', role: 'admin' as const };
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
let mySession: number | null;

function MenuProbe() {
  const scope = useAdminBranch();
  return (
    <>
      <output aria-label="Sucursal del menú">{scope?.branch?.name}</output>
      <button type="button" onClick={() => scope?.setBranchId(37)}>Menú: Primera</button>
    </>
  );
}

beforeEach(() => {
  mySession = null;
  localStorage.setItem('cabana:admin-branch:1', '88');
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/branches') return json([{ id: 37, name: 'Primera' }, { id: 88, name: 'Segunda' }]);
    if (url.startsWith('/api/registers?branch_id=37')) return json([{ id: 7, name: 'Caja Primera', is_open: mySession !== null, my_session_id: mySession }]);
    if (url.startsWith('/api/registers?branch_id=88')) return json([{ id: 8, name: 'Caja Segunda', is_open: false, my_session_id: null }]);
    if (url.startsWith('/api/admin/products?')) return json({ data: [], current_page: 1, per_page: 100, total: 0, last_page: 1 });
    return new Response('{}', { status: 404 });
  }));
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('Sucursal del menú de administración', () => {
  it('el punto de venta parte de ella y no repite el selector', async () => {
    const select = vi.fn();
    render(
      <AdminBranchProvider userId={1}>
        <MenuProbe />
        <WorkstationScreen user={admin} workstation={null} onSelectWorkstation={select} onNavigate={vi.fn()} />
      </AdminBranchProvider>,
    );
    expect(await screen.findByText('Caja Segunda')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // Ver las cajas no abre ni elige ninguna.
    expect(select).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Menú: Primera' }));
    expect(await screen.findByText('Caja Primera')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.getByText('Elige tu sucursal')).not.toBeVisible();
  });

  it('una caja propia ya abierta manda sobre la sucursal del menú', async () => {
    mySession = 55;
    const select = vi.fn();
    render(
      <AdminBranchProvider userId={1}>
        <WorkstationScreen user={admin} workstation={null} onSelectWorkstation={select} onNavigate={vi.fn()} />
      </AdminBranchProvider>,
    );
    await waitFor(() => expect(select).toHaveBeenCalledWith(expect.objectContaining({ branchId: 37, sessionId: 55 })));
  });

  it('con la caja abierta el cobro no vuelve a preguntar la sucursal', async () => {
    const ws = { branchId: 88, branchName: 'Segunda', registerId: 8, registerName: 'Caja Segunda', sessionId: 9, isOpen: true };
    render(
      <PosScreen user={admin} workstation={ws} onSelectWorkstation={vi.fn()} onNavigate={vi.fn()} uncertainSale={null} onChangeUncertainSale={vi.fn()} />,
    );
    expect((await screen.findByRole('button', { name: 'Segunda' })).className).toContain('is-active');
    expect(screen.queryByText('Elige tu sucursal')).not.toBeInTheDocument();
    expect(screen.queryByText(/varias sucursales/)).not.toBeInTheDocument();
  });

  it('cambiar el menú no mueve la caja abierta: solo avisa de qué sucursal es', async () => {
    const ws = { branchId: 88, branchName: 'Segunda', registerId: 8, registerName: 'Caja Segunda', sessionId: 9, isOpen: true };
    const base = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).startsWith('/api/register-sessions/current')
        ? json({ id: 9, register_id: 8, register_name: 'Caja Segunda', opening_cents: 0, opened_at: '2026-12-22T09:00:00Z', closed_at: null })
        : base(input, init)));
    render(
      <AdminBranchProvider userId={1}>
        <MenuProbe />
        <PosScreen user={admin} workstation={ws} onSelectWorkstation={vi.fn()} onNavigate={vi.fn()} uncertainSale={null} onChangeUncertainSale={vi.fn()} />
      </AdminBranchProvider>,
    );
    expect(await screen.findByText(/Caja Segunda · Sesión #9/)).toBeInTheDocument();
    expect(screen.queryByText(/Tu caja abierta es de/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Menú: Primera' }));
    expect(await screen.findByText(/Tu caja abierta es de/)).toHaveTextContent('Segunda');
    expect(screen.getByText(/Caja Segunda · Sesión #9/)).toBeInTheDocument();
  });

  it('«Agregar varios» carga el stock en ella y la sigue', async () => {
    function Sheet() {
      return useAdminBranch()?.loading ? null : <BulkProductSheet onBackToCatalog={() => {}} />;
    }
    render(<AdminBranchProvider userId={1}><MenuProbe /><Sheet /></AdminBranchProvider>);
    expect(await screen.findByRole('switch', { name: 'Cargar stock en Segunda' })).toBeChecked();
    expect(screen.queryByLabelText('Sucursal')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Menú: Primera' }));
    expect(await screen.findByRole('switch', { name: 'Cargar stock en Primera' })).toBeChecked();
  });
});
