import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DateField, parseTypedDate } from '../components/DateField';

function Field({ spy, ...props }: { spy: (v: string) => void; min?: string; max?: string; clearable?: boolean }) {
  const [value, setValue] = useState('2026-01-31');
  return <DateField aria-label="Desde" value={value} onChange={(v) => { spy(v); setValue(v); }} {...props} />;
}

describe('Campo de fecha', () => {
  it('entiende las formas habituales de escribir una fecha', () => {
    for (const t of ['21/12/2026', '21-12-2026', '21122026', '21/12/26', '2026-12-21']) expect(parseTypedDate(t)).toBe('2026-12-21');
    for (const t of ['31/02/2026', '12/2026', 'hoy', '']) expect(parseTypedDate(t)).toBeNull();
  });

  it('elige un día con el mouse y no deja salir de los límites', () => {
    const spy = vi.fn();
    render(<Field spy={spy} max="2026-02-10" />);
    fireEvent.click(screen.getByLabelText('Desde'));
    fireEvent.click(screen.getByRole('button', { name: 'Mes siguiente' }));
    expect(screen.getByRole('button', { name: '11 de febrero de 2026' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Mes siguiente' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '9 de febrero de 2026' }));
    expect(spy).toHaveBeenLastCalledWith('2026-02-09');
    expect(screen.getByLabelText('Desde')).toHaveValue('09/02/2026');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('se maneja con el teclado y Escape cierra sin cambiar', () => {
    const spy = vi.fn();
    render(<Field spy={spy} />);
    fireEvent.keyDown(screen.getByLabelText('Desde'), { key: 'ArrowDown' });
    expect(screen.getByRole('button', { name: '31 de enero de 2026' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as Element, { key: 'PageDown' });
    expect(screen.getByRole('button', { name: '28 de febrero de 2026' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Desde')).toHaveFocus();
    expect(spy).not.toHaveBeenCalled();
  });

  it('una fecha escrita mal vuelve a la anterior y solo se borra si se permite', () => {
    const spy = vi.fn();
    const { unmount } = render(<Field spy={spy} />);
    const input = screen.getByLabelText('Desde');
    for (const t of ['45/99/2026', '']) {
      fireEvent.change(input, { target: { value: t } });
      fireEvent.blur(input);
      expect(input).toHaveValue('31/01/2026');
    }
    expect(spy).not.toHaveBeenCalled();
    unmount();
    render(<Field spy={spy} clearable />);
    fireEvent.click(screen.getByLabelText('Desde'));
    fireEvent.click(screen.getByRole('button', { name: 'Quitar fecha' }));
    expect(spy).toHaveBeenLastCalledWith('');
  });
});
