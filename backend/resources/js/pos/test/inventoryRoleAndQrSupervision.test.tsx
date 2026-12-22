import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../components/AppShell';
import { CashierQrPaymentsScreen } from '../screens/CashierQrPaymentsScreen';
import { normalizeScreen } from '../utils/screens';
import { hashToRoute } from '../utils/route';
import * as apiClient from '../api/client';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof import('../api/client')>('../api/client');
  return {
    ...actual,
    listAssignedBranches: vi.fn().mockResolvedValue([{ id: 1, name: 'Sucursal Central' }]),
    listAdminQrIncidents: vi.fn().mockResolvedValue({
      data: [],
      current_page: 1,
      per_page: 25,
      total: 0,
      last_page: 1,
    }),
    getCurrentRegisterSession: vi.fn().mockResolvedValue(null),
    listBranchRegisterSessions: vi.fn().mockResolvedValue({
      data: [
        {
          id: 15,
          register_id: 3,
          register_name: 'Caja 3',
          user_id: 9,
          user_name: 'Cajera Carla',
          opened_at: '2026-12-21 12:00:00',
          closed_at: null,
        },
      ],
      current_page: 1,
      per_page: 20,
      total: 1,
      last_page: 1,
    }),
    listSessionQrAttempts: vi.fn().mockResolvedValue({
      data: [
        {
          public_id: 'qr-auth-001',
          branch_id: 1,
          register_id: 3,
          register_session_id: 15,
          user_id: 9,
          commercial_reference: '2612211200001234',
          status: 'completed',
          total_cents: 12300,
          currency: 'BOB',
          issue_code: null,
          cart_snapshot: { lines: [{ sku: '001A', name: 'Bloques Cabana', units: 1, unit_price_cents: 12300, subtotal_cents: 12300 }] },
          expires_at: null,
          created_at: '2026-12-21T16:00:00Z',
          bank_payment_confirmed: true,
          bank_reported_paid: true,
          payer_info: {
            sender_name: 'MARIA LOPEZ',
            sender_bank_code: '1014',
            sender_bank_name: 'Banco Unión',
            sender_account_masked: '***4321',
            payment_date: '2026-12-21',
            payment_time: '12:05:00',
            transaction_id: 'TX-99881',
          },
          sale: { id: 44 },
        },
      ],
      current_page: 1,
      per_page: 25,
      total: 1,
      last_page: 1,
    }),
  };
});

describe('Rol Encargada de inventario y supervisión administrativa de Cobros QR', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('limita la navegación de encargada de inventario a catálogo, precios USD y mercadería sin banco ni usuarios', () => {
    expect(normalizeScreen('admin-users', 'inventory')).toBe('admin-products');
    expect(normalizeScreen('admin-bank-settings', 'inventory')).toBe('admin-products');
    expect(normalizeScreen('admin-print', 'inventory')).toBe('admin-products');
    expect(normalizeScreen('pos', 'inventory')).toBe('admin-products');
    expect(normalizeScreen('admin-bulk-prices', 'inventory')).toBe('admin-bulk-prices');
    expect(hashToRoute('#/productos/42', 'inventory')).toEqual({
      screen: 'admin-products',
      productId: 42,
    });

    render(
      <AppShell
        user={{
          id: 7,
          name: 'Lucía Inventario',
          email: 'lucia@cabana.bo',
          role: 'inventory',
          can_manage_bank_settings: false,
        }}
        activeScreen="admin-bulk-prices"
        onNavigate={() => {}}
        onLogout={async () => {}}
        workstation={null}
      >
        <div>Contenido Precios</div>
      </AppShell>,
    );

    expect(screen.getByText('Productos')).toBeInTheDocument();
    expect(screen.getByText('Edición masiva de precios')).toBeInTheDocument();
    expect(screen.queryByText('Recepciones')).not.toBeInTheDocument();
    expect(screen.queryByText('Conteo físico')).not.toBeInTheDocument();
    expect(screen.queryByText('Traslados')).not.toBeInTheDocument();

    expect(screen.queryByText('Usuarios')).not.toBeInTheDocument();
    expect(screen.queryByText('Cobros QR')).not.toBeInTheDocument();
    expect(screen.queryByText('Cabana Print')).not.toBeInTheDocument();
    expect(screen.queryByText('Tipos de cambio')).not.toBeInTheDocument();
    expect(screen.queryByText('Sucursales y cajas')).not.toBeInTheDocument();
  });

  it('permite al administrador supervisar cobros QR autorizados por turno sin exponer configuración bancaria si no tiene el permiso', async () => {
    const admin = {
      id: 2,
      name: 'Admin Tienda',
      email: 'admin.tienda@cabana.bo',
      role: 'admin' as const,
      can_manage_bank_settings: false,
    };
    const menu = render(
      <AppShell user={admin} activeScreen="dashboard" onNavigate={() => {}} onLogout={async () => {}} workstation={null}>
        <div />
      </AppShell>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^QR Económico$/i }));
    expect(screen.getByRole('button', { name: 'Cobros por turno' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Incidencias' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Configuración' })).not.toBeInTheDocument();
    menu.unmount();

    render(<CashierQrPaymentsScreen user={admin} workstation={null} onNavigate={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Ir a vender' })).not.toBeInTheDocument();

    expect(await screen.findByText('MARIA LOPEZ')).toBeInTheDocument();
    expect(screen.getByText('Banco Unión')).toBeInTheDocument();
    expect(screen.getByText('Tx #TX-99881')).toBeInTheDocument();
    expect(apiClient.listBranchRegisterSessions).toHaveBeenCalled();
  });
});
