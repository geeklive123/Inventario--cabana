import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  correctPurchaseReceipt,
  getDeviceStatus,
  uploadPurchaseReceiptFile,
  getPurchaseReceipt,
} from '../api/client';
import { ApiError } from '../api/errors';
import { ReceiptDetailDialog } from '../screens/AdminReceiptsScreen';
import { validatePin } from '../screens/AdminUsersScreen';
import { LoginScreen } from '../screens/LoginScreen';
import type { PurchaseReceiptDetail } from '../types/api';

vi.mock('../api/client', () => ({
  getDeviceStatus: vi.fn(),
  correctPurchaseReceipt: vi.fn(),
  uploadPurchaseReceiptFile: vi.fn(),
  deletePurchaseReceiptFile: vi.fn(),
  getPurchaseReceipt: vi.fn(),
  listPurchaseReceipts: vi.fn(),
  createPurchaseReceipt: vi.fn(),
  listAdminProducts: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

const receipt: PurchaseReceiptDetail = {
  id: 7,
  branch_id: 1,
  supplier: 'Proveedor Demo',
  container: '2026-12',
  document: null,
  note: null,
  source: 'manual',
  total_units: 110,
  total_cost_cents: 52000,
  line_count: 2,
  user_name: 'Admin Demo',
  received_at: '2026-12-20T14:00:00Z',
  lines: [
    { product_id: 1, sku: 'A-1', name: 'Pelota', units: 100, unit_cost_cents: 500, image_url: null },
    { product_id: 2, sku: '000457', name: 'Peluche', units: 10, unit_cost_cents: 200, image_url: null },
  ],
  corrections: [],
  files: [],
};

it('rechaza PIN obvios antes de enviarlos', () => {
  expect(validatePin('123')).toMatch(/4 a 6/);
  expect(validatePin('1234')).toMatch(/menos obvio/);
  expect(validatePin('7777')).toMatch(/menos obvio/);
  expect(validatePin('48261')).toBeNull();
});

it('sin equipo autorizado el login sigue siendo con correo', async () => {
  vi.mocked(getDeviceStatus).mockResolvedValue({ authorized: false, name: null });
  render(<LoginScreen onLogin={vi.fn()} onPinLogin={vi.fn()} sessionNotice={null} onClearNotice={vi.fn()} />);
  await waitFor(() => expect(getDeviceStatus).toHaveBeenCalled());
  expect(screen.getByLabelText('Correo electrónico')).toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: 'PIN de cajera' })).toBeNull();
});

it('en un equipo autorizado la cajera entra con el teclado de PIN', async () => {
  vi.mocked(getDeviceStatus).mockResolvedValue({ authorized: true, name: 'Caja 1 Central' });
  const onPinLogin = vi.fn().mockRejectedValueOnce(new ApiError(422, 'El PIN no es correcto.')).mockResolvedValueOnce(undefined);
  render(<LoginScreen onLogin={vi.fn()} onPinLogin={onPinLogin} sessionNotice={null} onClearNotice={vi.fn()} />);
  await screen.findByText('Equipo autorizado: Caja 1 Central');
  const enter = screen.getByRole('button', { name: 'Entrar' });
  for (const d of ['4', '8', '2']) fireEvent.click(screen.getByRole('button', { name: d }));
  expect(enter).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '6' }));
  fireEvent.click(enter);
  await screen.findByText('El PIN no es correcto.');
  expect(onPinLogin).toHaveBeenCalledWith('4826');
  expect(screen.getByLabelText('Tu PIN')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Tu PIN'), { target: { value: '50a71' } });
  expect(screen.getByLabelText('Tu PIN')).toHaveValue('5071');
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await waitFor(() => expect(onPinLogin).toHaveBeenLastCalledWith('5071'));
  fireEvent.click(screen.getByRole('tab', { name: 'Correo y contraseña' }));
  expect(screen.getByLabelText('Correo electrónico')).toBeInTheDocument();
});

it('corrige cantidades con motivo y envía solo las líneas que cambiaron', async () => {
  const onChanged = vi.fn();
  vi.mocked(correctPurchaseReceipt).mockResolvedValue({ ...receipt, total_units: 80 });
  render(<ReceiptDetailDialog receipt={receipt} branchId={1} onClose={vi.fn()} onChanged={onChanged} />);
  fireEvent.click(screen.getByRole('button', { name: 'Corregir cantidades' }));
  const save = screen.getByRole('button', { name: /Guardar corrección/ });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Unidades que llegaron de A-1'), { target: { value: '70' } });
  expect(screen.getByText('−30')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Guardar corrección (−30 u.)' }));
  await waitFor(() =>
    expect(correctPurchaseReceipt).toHaveBeenCalledWith(1, 7, { reason: 'Mal contado', lines: [{ sku: 'A-1', units: 70 }] }),
  );
  expect(onChanged).toHaveBeenCalled();
  expect(await screen.findByText(/Corrección guardada/)).toBeInTheDocument();
});

it('las recepciones migradas no se pueden corregir y los archivos se suben', async () => {
  const file = { id: 3, name: 'factura.pdf', mime: 'application/pdf', size_bytes: 2048, is_image: false, user_name: 'Admin', url: '/x', created_at: '2026-12-20T00:00:00Z' };
  vi.mocked(uploadPurchaseReceiptFile).mockResolvedValue(file);
  vi.mocked(getPurchaseReceipt).mockResolvedValue({ ...receipt, files: [file] });
  const onChanged = vi.fn();
  render(<ReceiptDetailDialog receipt={{ ...receipt, source: 'migrated' }} branchId={1} onClose={vi.fn()} onChanged={onChanged} />);
  expect(screen.queryByRole('button', { name: 'Corregir cantidades' })).toBeNull();
  const pdf = new File(['%PDF-1.4'], 'factura.pdf', { type: 'application/pdf' });
  fireEvent.change(screen.getByLabelText('Adjuntar factura o fotos'), { target: { files: [pdf] } });
  await waitFor(() => expect(uploadPurchaseReceiptFile).toHaveBeenCalledWith(1, 7, pdf));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ files: [file] })));
});
