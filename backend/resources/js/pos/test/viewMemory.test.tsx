import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  claimViews,
  forgetBranchViews,
  forgetViews,
  peekView,
  rememberView,
  useRemembered,
} from '../utils/viewMemory';

function Search({ ignoreSaved = false }: { ignoreSaved?: boolean }) {
  const [value, setValue] = useRemembered('demo.search', 'inicio', { ignoreSaved });
  return <input aria-label="buscar" value={value} onChange={(e) => setValue(e.target.value)} />;
}

const typed = () => (screen.getByLabelText('buscar') as HTMLInputElement).value;

describe('memoria de las pantallas', () => {
  it('conserva el valor al salir de la pantalla y volver', () => {
    const first = render(<Search />);
    fireEvent.change(screen.getByLabelText('buscar'), { target: { value: 'pelota' } });
    first.unmount();
    render(<Search />);
    expect(typed()).toBe('pelota');
  });

  it('vuelve al inicio cuando se olvida, y un enlace directo manda sobre lo recordado', () => {
    rememberView('demo.search', 'pelota');
    render(<Search ignoreSaved />).unmount();
    expect(peekView('demo.search')).toBe('inicio');
    rememberView('demo.search', 'pelota');
    forgetViews('demo.');
    render(<Search />);
    expect(typed()).toBe('inicio');
  });

  it('al cambiar de sucursal olvida solo lo que depende de ella', () => {
    rememberView('reports.register', '4');
    rememberView('reports.tab', 'cash');
    forgetBranchViews();
    expect(peekView('reports.register')).toBeUndefined();
    expect(peekView('reports.tab')).toBe('cash');
  });

  it('la misma persona conserva lo suyo al volver a entrar; otra empieza de cero', () => {
    claimViews(1);
    rememberView('demo.search', 'pelota');
    claimViews(1);
    expect(peekView('demo.search')).toBe('pelota');
    claimViews(2);
    expect(peekView('demo.search')).toBeUndefined();
  });
});
