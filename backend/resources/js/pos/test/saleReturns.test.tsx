import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as client from '../api/client';
import { ApiError } from '../api/errors';
import { SaleDetailModal } from '../components/SaleDetailModal';
import { SalesScreen } from '../screens/SalesScreen';
import type { MeResponse, RegisterSessionListItem, SaleDetailResponse } from '../types/api';
import { SectionsContext, sectionsOf } from '../utils/roleSections';
import { returnAmount } from '../utils/saleReturns';
import { normalizeScreen } from '../utils/screens';

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof client>()),
  createSaleReturn: vi.fn(),
  getSaleDetail: vi.fn(),
  listAssignedBranches: vi.fn(),
  listBranchRegisterSessions: vi.fn(),
  listBranchCatalogProducts: vi.fn(),
  listBranchSales: vi.fn(),
  quoteExchange: vi.fn(),
}));

const sale: SaleDetailResponse = {
  id: 12, register_session_id: 3, branch_id: 1, total_cents: 4000, received_cents: 4000, change_cents: 0,
  payment_method: 'cash', created_at: '2026-12-23 15:00:00', return_status: null, returned_cents: 0, returns: [],
  lines: [
    { id: 31, product_id: 1, sku: 'OSO', name: 'Oso', units: 3, unit_price_cents: 1000, subtotal_cents: 3000, returned_units: 0 },
    { id: 32, product_id: 2, sku: 'CARRO', name: 'Carro', units: 1, unit_price_cents: 1000, subtotal_cents: 1000, returned_units: 0 },
  ],
};
const till = (id: number, name: string): RegisterSessionListItem => ({
  id, register_id: id, register_name: name, user_id: 5, user_name: 'Ana', opened_at: '2026-12-23 12:00:00', closed_at: null,
});
const page = <T,>(data: T[]) => ({ data, current_page: 1, last_page: 1, per_page: 25, total: data.length }) as never;
const ok = (kind: 'void' | 'return', total: number, method: 'cash' | 'external' = 'cash') =>
  ({ data: { return_id: 1, sale_id: 12, kind, refund_method: method, total_cents: total }, replayed: false }) as never;

function openReturn(overrides: Partial<SaleDetailResponse> = {}, sections = ['returns']) {
  const onChanged = vi.fn();
  render(
    <SectionsContext.Provider value={sections}>
      <SaleDetailModal sale={{ ...sale, ...overrides }} onClose={vi.fn()} onChanged={onChanged} />
    </SectionsContext.Provider>,
  );
  const button = screen.queryByRole('button', { name: 'Anular, devolver o cambiar' });
  if (button) fireEvent.click(button);
  return { onChanged, opened: button !== null };
}
const reason = (text = 'Producto con falla') => fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: text } });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(client.listBranchRegisterSessions).mockResolvedValue(page([till(7, 'Caja 1')]));
  vi.mocked(client.getSaleDetail).mockResolvedValue({ ...sale, return_status: 'voided', returned_cents: 4000 });
});
afterEach(cleanup);

it('anula la venta completa desde la única caja abierta', async () => {
  vi.mocked(client.createSaleReturn).mockResolvedValue(ok('void', 4000));
  const { onChanged } = openReturn();
  await screen.findByRole('option', { name: 'Caja 1 · Ana' });
  reason();
  fireEvent.click(screen.getByRole('button', { name: 'Anular venta' }));
  expect(await screen.findByText(/Venta #12 anulada\. Entrega .*40.* en efectivo/)).toBeInTheDocument();
  expect(client.createSaleReturn).toHaveBeenCalledWith(
    12, { kind: 'void', refund_method: 'cash', register_session_id: 7, reason: 'Producto con falla' }, expect.any(String));
  expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ return_status: 'voided' }));
  // Ya no se ofrece repetirlo.
  expect(screen.queryByRole('button', { name: 'Anular, devolver o cambiar' })).toBeNull();
});

it('devuelve unidades sueltas y marca lo dañado para que no vuelva al stock', async () => {
  vi.mocked(client.createSaleReturn).mockResolvedValue(ok('return', 2000, 'external'));
  openReturn({ payment_method: 'qr' });
  fireEvent.click(screen.getByRole('radio', { name: /Devolver productos/ }));
  reason();
  fireEvent.click(screen.getByRole('button', { name: 'Registrar devolución' }));
  expect(screen.getByText('Elige cuántas unidades devuelve el cliente.')).toBeInTheDocument();
  expect(screen.getByText('Elige cómo se devuelve el dinero.')).toBeInTheDocument();
  expect(client.createSaleReturn).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('Unidades a devolver de Oso'), { target: { value: '9' } });
  expect(screen.getByLabelText('Unidades a devolver de Oso')).toHaveValue('3');
  fireEvent.click(screen.getByRole('button', { name: 'Quitar una unidad de Oso' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /dañado/ }));
  fireEvent.click(screen.getByRole('radio', { name: /Por fuera de la caja/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar devolución' }));
  await waitFor(() => expect(client.createSaleReturn).toHaveBeenCalledWith(
    12,
    { kind: 'return', refund_method: 'external', register_session_id: null, reason: 'Producto con falla',
      items: [{ sale_line_id: 31, units: 2, restock: false }] },
    expect.any(String)));
});

it('con varias cajas abiertas obliga a elegir de cuál sale el efectivo', async () => {
  vi.mocked(client.listBranchRegisterSessions).mockResolvedValue(page([till(7, 'Caja 1'), till(8, 'Caja 2')]));
  openReturn();
  await screen.findByRole('option', { name: 'Caja 2 · Ana' });
  reason();
  fireEvent.click(screen.getByRole('button', { name: 'Anular venta' }));
  expect(screen.getByText('Elige la caja de donde sale el efectivo.')).toBeInTheDocument();
  expect(client.createSaleReturn).not.toHaveBeenCalled();
});

it('si se corta la conexión reintenta con la misma clave y sin dejar editar', async () => {
  const cut = new ApiError(0, 'Sin conexión');
  vi.mocked(client.createSaleReturn).mockRejectedValueOnce(cut).mockResolvedValueOnce(ok('void', 4000));
  openReturn();
  await screen.findByRole('option', { name: 'Caja 1 · Ana' });
  reason();
  fireEvent.click(screen.getByRole('button', { name: 'Anular venta' }));
  expect(await screen.findByText('No sabemos si quedó registrado')).toBeInTheDocument();
  expect(screen.getByLabelText('Motivo')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  await screen.findByText(/Venta #12 anulada/);
  const [first, second] = vi.mocked(client.createSaleReturn).mock.calls;
  expect(second).toEqual(first);
});

it('no ofrece devolver sin permiso ni sobre una venta ya anulada, y muestra el historial', () => {
  expect(openReturn({}, []).opened).toBe(false);
  cleanup();
  const returns = [{ id: 1, kind: 'void' as const, refund_method: 'cash' as const, total_cents: 4000, reason: 'Se arrepintió',
    user_name: 'Luz', register_session_id: 7, created_at: '2026-12-23 16:00:00',
    lines: [{ sale_line_id: 31, name: 'Oso', units: 3, amount_cents: 3000, restocked: true }] }];
  expect(openReturn({ return_status: 'voided', returned_cents: 4000, returns }).opened).toBe(false);
  expect(within(screen.getByLabelText('Devoluciones de esta venta')).getByText('Motivo: Se arrepintió')).toBeInTheDocument();
});

it('una venta con devolución parcial ya no se anula y solo ofrece lo que falta', async () => {
  openReturn({ return_status: 'partial', returned_cents: 1000, lines: [{ ...sale.lines[0], returned_units: 1 }, sale.lines[1]] });
  expect(screen.getByRole('radio', { name: /Anular la venta completa/ })).toBeDisabled();
  expect(screen.getByText(/2 u\. por devolver/)).toBeInTheDocument();
  await screen.findByRole('option', { name: 'Caja 1 · Ana' });
});

it('el importe parcial siempre suma lo cobrado', () => {
  for (const [subtotal, units] of [[1000, 3], [2701, 7], [5, 9]]) {
    const parts = Array.from({ length: units }, (_, i) => returnAmount(subtotal, units, i, 1));
    expect(parts.reduce((a, b) => a + b, 0)).toBe(subtotal);
  }
});

it('la cajera busca una venta por número y la pantalla depende del permiso', async () => {
  vi.mocked(client.listAssignedBranches).mockResolvedValue([{ id: 1, name: 'Central' }] as never);
  vi.mocked(client.listBranchSales).mockResolvedValue(page([{ id: 12, total_cents: 4000, payment_method: 'cash',
    created_at: '2026-12-23 15:00:00', register_name: 'Caja 1', cashier_name: 'Ana', return_status: 'partial', returned_cents: 1000 }]));
  render(<SalesScreen user={{ id: 5, name: 'Ana', role: 'cashier' } as MeResponse} workstation={null} />);
  expect(await screen.findByText('Devolución parcial')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Número de venta'), { target: { value: '#0012' } });
  await waitFor(() => expect(client.listBranchSales).toHaveBeenLastCalledWith(1, { number: '12', page: 1 }));

  expect(normalizeScreen('sales', 'cashier')).toBe('pos');
  expect(normalizeScreen('sales', 'cashier', false, ['pos', 'returns'])).toBe('sales');
  expect(normalizeScreen('sales', 'admin')).toBe('sales');
  expect(normalizeScreen('sales', 'warehouse')).toBe('admin-products');
  expect(sectionsOf({ role: 'cashier' })).not.toContain('returns');
});

const train = {
  id: 9, sku: 'TREN', name: 'Tren', retail_cents: 2500, wholesale_cents: null, image_urls: [], sell_unit: true, sell_dozen: false,
  sell_box: false, units_per_box: null, stock_mode: 'controlled', stock_units: 4, stock_label: '4', stock_configured: true,
} as never;
const quoteOf = (total: number) =>
  ({ total_cents: total, lines: [{ product_id: 9, sku: 'TREN', name: 'Tren', units: 1, unit_price_cents: total, subtotal_cents: total,
    stock_mode: 'controlled', stock_units: 4, stock_label: '4' }] }) as never;

/** Devuelve un oso (Bs 10) y se lleva un tren escaneado. */
async function startExchange(total: number) {
  vi.mocked(client.listBranchCatalogProducts).mockResolvedValue(page([train]));
  vi.mocked(client.quoteExchange).mockResolvedValue(quoteOf(total));
  openReturn();
  fireEvent.click(screen.getByRole('radio', { name: /Cambiar por otros productos/ }));
  await screen.findByRole('option', { name: 'Caja 1 · Ana' });
  fireEvent.click(screen.getByRole('button', { name: 'Agregar una unidad de Oso' }));
  const search = screen.getByLabelText('Qué se lleva el cliente');
  fireEvent.change(search, { target: { value: 'TREN' } });
  fireEvent.keyDown(search, { key: 'Enter' });
  await screen.findByLabelText('Cantidad que se lleva de Tren');
  reason('Prefiere otro');
  await waitFor(() => expect(client.quoteExchange).toHaveBeenCalled());
}
const exchanged = (extra: object) =>
  ({ data: { return_id: 1, sale_id: 12, kind: 'exchange', refund_method: 'none', total_cents: 1000, refund_cents: 0, new_sale_id: 13,
    charged_cents: 0, change_cents: 0, ...extra }, replayed: false }) as never;
const base = {
  kind: 'exchange', register_session_id: 7, reason: 'Prefiere otro', items: [{ sale_line_id: 31, units: 1, restock: true }],
  new_items: [{ sku: 'TREN', presentation: 'unit', quantity: 1 }],
};

it('un cambio más caro cobra solo la diferencia', async () => {
  vi.mocked(client.createSaleReturn).mockResolvedValue(exchanged({ charged_cents: 1500, change_cents: 500 }));
  await startExchange(2500);
  await screen.findByText('El cliente paga');
  expect(screen.queryByText('Cómo se devuelve la diferencia')).toBeNull();
  const received = screen.getByLabelText('Efectivo recibido (Bs)');
  fireEvent.change(received, { target: { value: '14,99' } });
  fireEvent.click(screen.getByRole('button', { name: 'Registrar cambio' }));
  expect(screen.getByText('El monto recibido no cubre la diferencia.')).toBeInTheDocument();
  expect(client.createSaleReturn).not.toHaveBeenCalled();
  fireEvent.change(received, { target: { value: '20' } });
  fireEvent.click(screen.getByRole('button', { name: 'Registrar cambio' }));
  expect(await screen.findByText(/venta #13\. Diferencia cobrada: .*15.* Entrega .*5.* de cambio/)).toBeInTheDocument();
  expect(client.createSaleReturn).toHaveBeenCalledWith(12,
    { ...base, refund_method: null, expected_total_cents: 2500, payment_method: 'cash', received_cents: 2000 }, expect.any(String));
});

it('un cambio más barato devuelve la diferencia y uno igual no mueve dinero', async () => {
  vi.mocked(client.createSaleReturn).mockResolvedValue(exchanged({ refund_method: 'cash', refund_cents: 600 }));
  await startExchange(400);
  await screen.findByText('Se le devuelve');
  fireEvent.click(screen.getByRole('button', { name: 'Registrar cambio' }));
  expect(await screen.findByText(/Entrega .*6.* en efectivo al cliente/)).toBeInTheDocument();
  expect(client.createSaleReturn).toHaveBeenLastCalledWith(12,
    { ...base, refund_method: 'cash', expected_total_cents: 400, payment_method: null, received_cents: null }, expect.any(String));
  cleanup();

  vi.mocked(client.createSaleReturn).mockResolvedValue(exchanged({}));
  await startExchange(1000);
  await waitFor(() => expect(screen.queryByText('—')).toBeNull());
  expect(screen.queryByText('Cómo se devuelve la diferencia')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Registrar cambio' }));
  expect(await screen.findByText(/No hay diferencia de dinero/)).toBeInTheDocument();
  expect(client.createSaleReturn).toHaveBeenLastCalledWith(12,
    { ...base, refund_method: null, expected_total_cents: 1000, payment_method: null, received_cents: null }, expect.any(String));
});

it('si el precio cambió, vuelve a cotizar antes de cobrar', async () => {
  const stale = new ApiError(409, 'Los precios cambiaron. Revisa el nuevo total antes de cobrar.');
  stale.code = 'PRICE_CHANGED';
  vi.mocked(client.createSaleReturn).mockRejectedValueOnce(stale);
  await startExchange(1000);
  await screen.findByText('Diferencia');
  await waitFor(() => expect(screen.queryByText('—')).toBeNull());
  vi.mocked(client.quoteExchange).mockResolvedValue(quoteOf(1800));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar cambio' }));
  expect(await screen.findByText(/Los precios cambiaron/)).toBeInTheDocument();
  expect(await screen.findByText('El cliente paga')).toBeInTheDocument();
});

it('cotiza junto con lo que se devuelve y avisa cuando respeta lo ya pagado', async () => {
  await startExchange(1000);
  await waitFor(() =>
    expect(client.quoteExchange).toHaveBeenLastCalledWith(12, [{ sale_line_id: 31, units: 1 }], base.new_items));
  vi.mocked(client.quoteExchange).mockResolvedValue({ total_cents: 2500, lines: [
    { sku: 'TREN', units: 1, subtotal_cents: 1000, paid_price: true }, { sku: 'TREN', units: 1, subtotal_cents: 1500 }] } as never);
  fireEvent.click(screen.getByRole('button', { name: 'Agregar una unidad de Oso' }));
  // Cambió lo que devuelve: el importe anterior deja de mostrarse hasta recibir el nuevo.
  expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  expect(await screen.findByText('1 u. al precio que ya pagó y 1 u. a precio actual.')).toBeInTheDocument();
  expect(client.quoteExchange).toHaveBeenLastCalledWith(12, [{ sale_line_id: 31, units: 2 }], base.new_items);
});
