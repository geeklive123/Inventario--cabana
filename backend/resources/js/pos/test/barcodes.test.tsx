import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { BarcodesField } from '../components/BarcodesField';

function Harness({ onSubmit }: { onSubmit: () => void }) {
  const [state, setState] = useState({ codes: ['111'], draft: '' });
  return (
    <form onSubmit={onSubmit}>
      <BarcodesField {...state} sku="CUAD-1" onChange={(codes, draft) => setState({ codes, draft })} />
      <button type="submit">Guardar</button>
    </form>
  );
}

it('cada lectura agrega un código sin guardar el producto y avisa si se repite', () => {
  const onSubmit = vi.fn((e?: Event) => e?.preventDefault());
  render(<Harness onSubmit={onSubmit} />);
  const input = screen.getByLabelText('Otros códigos de barras', { selector: 'input' });
  const scan = (code: string) => {
    fireEvent.change(input, { target: { value: code } });
    // fireEvent devuelve false si se canceló el Enter: así no se envía el formulario.
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false);
  };

  scan('222');
  scan('0333');
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['111', '222', '0333']);
  expect(input).toHaveValue('');

  scan('222');
  expect(screen.getByRole('alert')).toHaveTextContent('222 ya está en la lista.');
  scan('cuad-1');
  expect(screen.getByRole('alert')).toHaveTextContent('ya es el SKU');

  fireEvent.click(screen.getByRole('button', { name: 'Quitar código 111' }));
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['222', '0333']);
  expect(onSubmit).not.toHaveBeenCalled();
});
