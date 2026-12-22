import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BulkProductSheet } from '../components/BulkProductSheet';
import { hasNavigationGuards, setNavigationGuard } from '../utils/navigationGuard';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stubApi() {
  const created: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/csrf') return jsonResponse({ csrf_token: 't' });
      if (url === '/api/branches') return jsonResponse([{ id: 1, name: 'Sucursal Central' }]);
      if (url.startsWith('/api/admin/products?')) {
        return jsonResponse({ data: [], current_page: 1, per_page: 100, total: 0, last_page: 1 });
      }
      if (url === '/api/admin/products' && method === 'POST') {
        created.push(JSON.parse(String(init?.body ?? '{}')));
        return jsonResponse({ id: 77, sku: 'X' }, 201);
      }
      return jsonResponse({}, 404);
    }),
  );
  return created;
}

function paste(target: HTMLElement, text: string) {
  fireEvent.paste(target, {
    clipboardData: { files: [], getData: (t: string) => (t === 'text/plain' ? text : '') },
  });
}

afterEach(() => {
  setNavigationGuard('bulk-products', null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('QA — hoja de varios productos', () => {
  it('omite la fila de títulos pegada y marca stock inválido en vez de dejarlo ilimitado', async () => {
    stubApi();
    render(<BulkProductSheet onBackToCatalog={() => {}} />);
    await screen.findByRole('switch', { name: 'Cargar stock inicial' });

    paste(
      screen.getByLabelText('Código SKU fila 1'),
      [
        'SKU\tNombre\tCategoría\tPrecio unitario USD\tStock',
        'QA-1\tPelota\tDeportes\t10,50\t-5',
        'QA-2\tMuñeca\tMuñecas\t20\tabc',
        'QA-3\tAuto\tVehículos\t1.234\t5 u',
      ].join('\n'),
    );

    expect(screen.getByLabelText('Código SKU fila 1')).toHaveValue('QA-1');
    expect(screen.getByText('Se omitió la fila de títulos que venía en lo pegado.')).toBeInTheDocument();
    expect(screen.getByText('La cantidad no puede ser negativa')).toBeInTheDocument();
    expect(screen.getAllByText('Usa solo números enteros, por ejemplo 24')).toHaveLength(2);
    // Motivo real del precio, no un genérico "Precio requerido".
    expect(
      screen.getByText('Usa un monto válido en USD con hasta 2 decimales (por ejemplo 9.00).'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Precio requerido')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Guardar productos/i })).toBeDisabled();
  });

  it('con una sola sucursal no muestra desplegable y permite registrar sin stock', async () => {
    stubApi();
    render(<BulkProductSheet onBackToCatalog={() => {}} />);
    const stock = await screen.findByRole('switch', { name: 'Cargar stock inicial' });
    expect(screen.queryByLabelText('Sucursal')).not.toBeInTheDocument();
    expect(stock).toBeChecked();
    fireEvent.click(stock);
    expect(stock).not.toBeChecked();
    expect(screen.queryByRole('switch', { name: 'Stock ilimitado por defecto' })).not.toBeInTheDocument();
  });

  it('no muestra errores al primer tecleo, sí al salir de la fila', async () => {
    stubApi();
    render(<BulkProductSheet onBackToCatalog={() => {}} />);
    const sku = screen.getByLabelText('Código SKU fila 1');
    fireEvent.change(sku, { target: { value: 'QA-9' } });
    expect(screen.queryByText('Escribe el nombre del juguete')).not.toBeInTheDocument();
    fireEvent.blur(sku, { relatedTarget: screen.getByLabelText('Código SKU fila 2') });
    expect(screen.getByText('Escribe el nombre del juguete')).toBeInTheDocument();
    expect(screen.getByText('Escribe el precio unitario')).toBeInTheDocument();
  });

  it('no pega un Excel del formato anterior, con precios en Bs', () => {
    stubApi();
    render(<BulkProductSheet onBackToCatalog={() => {}} />);
    paste(screen.getByLabelText('Código SKU fila 1'), 'SKU\tNombre\tCategoría\tPrecio público\tPrecio mayorista\nQA-1\tPelota\tDeportes\t55\t48');
    expect(screen.getByText(/Ese Excel trae precios en Bs/)).toBeInTheDocument();
    expect(screen.getByLabelText('Código SKU fila 1')).toHaveValue('');
  });

  it('bloquea un mayorista fijado por encima del de unidad y precio unitario 0', async () => {
    stubApi();
    render(<BulkProductSheet onBackToCatalog={() => {}} />);
    paste(screen.getByLabelText('Código SKU fila 1'), 'QA-5\tTren\tJuguetes\t0\nQA-6\tTren 2\tJuguetes\t10');
    fireEvent.change(screen.getByLabelText('Mayorista Bs fila 2'), { target: { value: '150' } });
    expect(screen.getByText(/Debe ser mayor a USD 0\.00/)).toBeInTheDocument();
    expect(screen.getByText('El precio mayorista no puede ser mayor que el de unidad.')).toBeInTheDocument();
  });

  it('pide confirmar antes de volver con filas sin guardar y registra el aviso de navegación', async () => {
    stubApi();
    const onBack = vi.fn();
    render(<BulkProductSheet onBackToCatalog={onBack} />);
    fireEvent.change(screen.getByLabelText('Nombre del juguete fila 1'), { target: { value: 'Algo' } });
    expect(hasNavigationGuards()).toBe(true);

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: /Volver/ }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();

    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: /Volver/ }));
    expect(onBack).toHaveBeenCalledWith(false);
  });

  it('rechaza fotos de tipo o tamaño no permitido antes de subirlas', async () => {
    stubApi();
    render(<BulkProductSheet onBackToCatalog={() => {}} />);
    fireEvent.click(screen.getByLabelText('Subir foto en fila 1'));
    const input = screen.getByLabelText('Seleccionar foto para la fila');
    fireEvent.change(input, { target: { files: [new File(['x'], 'doc.pdf', { type: 'application/pdf' })] } });
    expect(await screen.findByText('Usa una foto JPG, PNG o WEBP.')).toBeInTheDocument();

    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'grande.jpg', { type: 'image/jpeg' });
    fireEvent.click(screen.getByLabelText('Subir foto en fila 1'));
    fireEvent.change(input, { target: { files: [big] } });
    expect(await screen.findByText('La foto pesa más de 2 MB. Usa una más liviana.')).toBeInTheDocument();
  });
});
