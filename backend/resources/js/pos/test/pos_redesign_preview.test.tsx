import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { PosDesignPreviewScreen } from '../screens/PosDesignPreviewScreen';
import { setDevModeOverrideForTests } from '../utils/env';

afterEach(() => {
  setDevModeOverrideForTests(null);
  window.history.replaceState({}, '', '/');
});

describe('Previsualización independiente de Rediseño POS — Mundo Juguete', () => {
  it('alterna entre Diseño A, Diseño B y Diseño C conservando reglas de mayorista (3+ u.), stock ilimitado, stock insuficiente, QR deshabilitado y cambio automático sin llamadas HTTP', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    render(<PosDesignPreviewScreen />);

    // 1) Diseño A activo por defecto con Mayorista 3+ u., Ilimitado, QR deshabilitado y cálculo de cambio
    expect(screen.getByRole('tab', { name: 'Diseño A — Profesional' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByText('★ Mayorista (3+ u.)')).toBeInTheDocument();
    expect(screen.getAllByText('∞ Ilimitado').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Bs. 278.00').length).toBeGreaterThan(0);
    expect(screen.getByText('Bs. 22.00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pago QR/i })).toBeDisabled();

    // 2) Probar estado de Carrito vacío
    fireEvent.click(screen.getByRole('button', { name: 'Carrito vacío' }));
    expect(screen.getByText('Carrito listo para nueva venta')).toBeInTheDocument();

    // 3) Probar estado de Stock insuficiente (bloquea confirmación de venta)
    fireEvent.click(screen.getByRole('button', { name: 'Stock insuficiente' }));
    expect(screen.getByText(/Stock insuficiente en «Auto Todo Terreno/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Confirmar venta/i })).toBeDisabled();

    // 4) Cambiar a Diseño B — Visual Supermercado y filtrar por categoría
    fireEvent.click(screen.getByRole('button', { name: 'Carrito mayorista + cambio' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Diseño B — Visual' }));
    expect(screen.getByRole('tab', { name: 'Diseño B — Visual' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Muñecas' }));
    expect(screen.getByText('Muñeca Articulada Estudio de Moda')).toBeInTheDocument();

    // 5) Cambiar a Diseño C — Híbrido Premium, probar conmutador Tabla/Cuadrícula, numpad virtual y Ticket Virtual
    fireEvent.click(screen.getByRole('tab', { name: 'Diseño C — Híbrido Premium' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tabla' }));
    expect(screen.getByText('Mayorista (3+)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Exacto' }));
    fireEvent.click(screen.getByRole('button', { name: /Confirmar venta/i }));

    await waitFor(() => {
      expect(screen.getByText(/Ticket Virtual #SIM-/i)).toBeInTheDocument();
    });

    // Cero llamadas HTTP reales al backend
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('no habilita ?pos_preview=1 cuando el entorno es producción', async () => {
    setDevModeOverrideForTests(false);
    window.history.replaceState({}, '', '/?pos_preview=1');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ message: 'Unauthenticated' }), { status: 401 })),
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Ingresar' })).toBeInTheDocument();
    });
    expect(screen.queryByText(/Previsualización POS · Datos ficticios/i)).not.toBeInTheDocument();
  });
});
