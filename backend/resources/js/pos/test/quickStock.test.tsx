import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import * as client from '../api/client';
import { QuickStockDialog } from '../components/QuickStockDialog';
import type { ProductBranchStock } from '../types/api';

const stock = (over: Partial<ProductBranchStock> = {}): ProductBranchStock => ({
  branch_id: 1, product_id: 7, configured: true, mode: 'controlled', units: 8, label: '8', ...over,
});

function open(current: ProductBranchStock) {
  vi.spyOn(client, 'getProductBranchStock').mockResolvedValue(current);
  const onSaved = vi.fn();
  render(
    <QuickStockDialog product={{ id: 7, name: 'Pelota', sku: 'P-7' }} branchId={1} branchName="Central" onClose={vi.fn()} onSaved={onSaved} onOpenProduct={vi.fn()} />,
  );
  return onSaved;
}

beforeEach(() => vi.restoreAllMocks());

it('suma lo que llegó como entrada', async () => {
  const move = vi.spyOn(client, 'createProductInventoryMovementIdempotent').mockResolvedValue(stock({ units: 20, label: '20' }));
  const onSaved = open(stock());
  fireEvent.change(await screen.findByLabelText('Unidades que llegaron'), { target: { value: '12' } });
  expect(screen.getByText('quedará en 20 unidades')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Guardar stock' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ units: 20 }), 'Stock de «Pelota»: 20 unidades.'));
  expect(move).toHaveBeenCalledWith(1, 7, { type: 'entry', quantity: 12, reason: 'Ingreso de mercadería' }, expect.any(String));
});

it('corrige el total enviando la diferencia y no acepta el mismo número', async () => {
  const move = vi.spyOn(client, 'createProductInventoryMovementIdempotent').mockResolvedValue(stock({ units: 5, label: '5' }));
  const onSaved = open(stock());
  fireEvent.click(await screen.findByLabelText('Corregir el total'));
  const input = screen.getByLabelText('Unidades que hay ahora');
  fireEvent.change(input, { target: { value: '8' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar stock' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('El stock ya es 8 unidades.');
  expect(move).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar stock' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(move).toHaveBeenCalledWith(1, 7, { type: 'adjustment', quantity: -3, reason: 'Corrección de stock' }, expect.any(String));
});

it('sin configurar guarda el stock inicial', async () => {
  const configure = vi.spyOn(client, 'configureProductBranchStock').mockResolvedValue(stock({ units: 4 }));
  const onSaved = open(stock({ configured: false, mode: null, units: null, label: 'Sin configurar' }));
  fireEvent.change(await screen.findByLabelText('Unidades que hay ahora'), { target: { value: '4' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar stock' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(configure).toHaveBeenCalledWith(1, 7, { mode: 'controlled', physical_units: 4, reason: 'Stock inicial' });
});

it('con stock ilimitado avisa y empieza a llevar unidades', async () => {
  const change = vi.spyOn(client, 'changeProductBranchStockMode').mockResolvedValue(undefined);
  const onSaved = open(stock({ mode: 'unlimited', units: null, label: 'Ilimitado' }));
  expect(await screen.findByText(/se vende sin límite/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Unidades que hay ahora'), { target: { value: '30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar stock' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ mode: 'controlled', units: 30 }), expect.any(String)));
  expect(change).toHaveBeenCalledWith(1, 7, { mode: 'controlled', physical_units: 30, reason: 'Se empieza a llevar unidades' });
});
