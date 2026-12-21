import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CashierQrPaymentsScreen } from '../screens/CashierQrPaymentsScreen';
import type { MeResponse } from '../types/api';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const CASHIER: MeResponse = {
  id: 3,
  name: 'Cajera Turno',
  email: 'cajera@cabana.local',
  role: 'cashier',
};

describe('Pagos QR de Caja para Cajera', () => {
  it('muestra QR pagados con nombre del cliente, banco, cuenta enmascarada, monto y permite verificar un QR pendiente', async () => {
    let pendingPaid = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url === '/api/csrf') return jsonResponse({ csrf_token: 'csrf-cajera-qr' });
        if (url === '/api/branches') return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
        if (url.startsWith('/api/register-sessions/current?branch_id=1')) {
          return jsonResponse({
            id: 5,
            branch_id: 1,
            register_id: 4,
            register_name: 'DEMO - Caja 4',
            user_id: 3,
            opening_cents: 0,
            opened_at: '2026-12-21T14:00:00Z',
            closed_at: null,
            cash_sales_cents: 0,
            qr_sales_cents: 100,
            cash_in_cents: 0,
            cash_out_cents: 0,
            expected_cash_cents: 0,
            counted_cents: null,
            difference_cents: null,
          });
        }
        if (url.startsWith('/api/branches/1/register-sessions')) {
          return jsonResponse({
            data: [
              {
                id: 5,
                branch_id: 1,
                register_id: 4,
                register_name: 'DEMO - Caja 4',
                user_id: 3,
                opening_cents: 0,
                opened_at: '2026-12-21T14:00:00Z',
                closed_at: null,
                counted_cents: null,
                expected_cents: null,
                difference_cents: null,
              },
            ],
            current_page: 1,
            per_page: 20,
            total: 1,
            last_page: 1,
          });
        }
        if (url.startsWith('/api/register-sessions/5/qr-attempts')) {
          return jsonResponse({
            data: [
              {
                id: 7,
                public_id: 'qr_paid_01',
                branch_id: 1,
                register_session_id: 5,
                user_id: 3,
                commercial_reference: '2612211157000001',
                status: 'completed',
                total_cents: 100,
                currency: 'BOB',
                issue_code: null,
                cart_snapshot: {
                  lines: [
                    {
                      sku: 'PRUEBA-QR-1BS',
                      name: 'Producto Prueba QR 1 Bs',
                      units: 1,
                      unit_price_cents: 100,
                      subtotal_cents: 100,
                    },
                  ],
                },
                expires_at: '2026-12-22T03:59:59Z',
                created_at: '2026-12-21T15:57:00Z',
                bank_payment_confirmed: true,
                bank_reported_paid: true,
                sale: { id: 7 },
                payer_info: {
                  sender_name: 'MARIA LOPEZ',
                  sender_bank_code: '1014',
                  sender_bank_name: 'Banco Unión',
                  sender_account_masked: '••••8899',
                  payment_date: '2026-12-21',
                  payment_time: '11:57:40',
                  transaction_id: '987654321',
                },
              },
              {
                id: 8,
                public_id: 'qr_pending_02',
                branch_id: 1,
                register_session_id: 5,
                user_id: 3,
                commercial_reference: '2612211205000002',
                status: 'pending',
                total_cents: 2500,
                currency: 'BOB',
                issue_code: null,
                cart_snapshot: {
                  lines: [
                    {
                      sku: 'JUG-25',
                      name: 'Pelota Saltarina',
                      units: 1,
                      unit_price_cents: 2500,
                      subtotal_cents: 2500,
                    },
                  ],
                },
                expires_at: '2026-12-22T03:59:59Z',
                created_at: '2026-12-21T16:05:00Z',
                bank_payment_confirmed: false,
                bank_reported_paid: false,
                sale: null,
                payer_info: null,
              },
            ],
            current_page: 1,
            per_page: 25,
            total: 2,
            last_page: 1,
          });
        }
        if (url === '/api/qr-attempts/qr_pending_02/check' && method === 'POST') {
          pendingPaid = true;
          return jsonResponse({
            id: 'qr_pending_02',
            status: 'completed',
            issue_code: null,
            bank_payment_confirmed: true,
            bank_reported_paid: true,
            sale_id: 8,
          });
        }
        if (url === '/api/qr-attempts/qr_pending_02' && method === 'GET') {
          return jsonResponse({
            id: 8,
            public_id: 'qr_pending_02',
            branch_id: 1,
            register_session_id: 5,
            user_id: 3,
            status: pendingPaid ? 'completed' : 'pending',
            total_cents: 2500,
            currency: 'BOB',
            issue_code: null,
            cart_snapshot: {
              lines: [
                {
                  sku: 'JUG-25',
                  name: 'Pelota Saltarina',
                  units: 1,
                  unit_price_cents: 2500,
                  subtotal_cents: 2500,
                },
              ],
            },
            expires_at: '2026-12-22T03:59:59Z',
            created_at: '2026-12-21T16:05:00Z',
            bank_payment_confirmed: true,
            bank_reported_paid: true,
            sale: { id: 8 },
            payer_info: {
              sender_name: 'CARLOS ROJAS',
              sender_bank_code: '1005',
              sender_bank_name: 'Banco de Crédito BCP',
              sender_account_masked: '••••1122',
              payment_date: '2026-12-21',
              payment_time: '12:06:10',
              transaction_id: '555666777',
            },
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(
      <CashierQrPaymentsScreen
        user={CASHIER}
        workstation={{
          branchId: 1,
          branchName: 'Sucursal Central',
          registerId: 4,
          registerName: 'DEMO - Caja 4',
          sessionId: 5,
          isOpen: true,
        }}
        qrCheckoutEnabled={true}
        onNavigate={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('MARIA LOPEZ')).toBeInTheDocument();
    });
    expect(screen.getByText('Banco Unión')).toBeInTheDocument();
    expect(screen.getByText('Cta. ••••8899')).toBeInTheDocument();
    expect(screen.getByText('Tx #987654321')).toBeInTheDocument();
    expect(screen.getByText(/Pagado · Venta #7/i)).toBeInTheDocument();

    // Permite verificar el QR pendiente y ver de inmediato el pagador acreditado
    fireEvent.click(screen.getByRole('button', { name: 'Verificar si pagó' }));
    await waitFor(() => {
      expect(screen.getByText('CARLOS ROJAS')).toBeInTheDocument();
      expect(screen.getByText('Banco de Crédito BCP')).toBeInTheDocument();
    });
  });
});
