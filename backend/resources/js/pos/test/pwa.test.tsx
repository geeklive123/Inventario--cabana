import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppNotices } from '../components/AppNotices';
import { useAlertOpener } from '../hooks/useAlertOpener';
import type { AdminBranchScope } from '../hooks/adminBranch';
import { useWakeLock } from '../hooks/useWakeLock';
import { barcodeCandidates } from '../utils/barcodeReader';
import { setNavigationGuard } from '../utils/navigationGuard';
import { setSaleInProgress } from '../utils/saleInProgress';
import { leavePush } from '../utils/push';
import { findScannedAdminProductId, findScannedBranchProduct } from '../utils/scanLookup';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setSaleInProgress(false);
  document.head.querySelector('meta[name="app-version"]')?.remove();
});

describe('Avisos de conexión y versión', () => {
  beforeEach(() => {
    const meta = document.createElement('meta');
    meta.name = 'app-version';
    meta.content = 'v1';
    document.head.append(meta);
  });

  it('avisa el corte, reintenta solo y se quita al volver', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('sin red'));
    vi.stubGlobal('fetch', fetchMock);
    render(<AppNotices />);
    expect(screen.queryByText(/sin conexión|sin internet/i)).toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event('offline'));
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(screen.getByText('Sin conexión con el sistema.')).toBeInTheDocument();
    fetchMock.mockImplementation(async () => json({ version: 'v1' }));
    await act(() => vi.advanceTimersByTimeAsync(4_100));
    expect(screen.queryByText('Sin conexión con el sistema.')).toBeNull();
    expect(screen.getByText('Conexión recuperada')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(3_100));
    expect(screen.queryByText('Conexión recuperada')).toBeNull();
  });

  it('no se alarma si el navegador se cree sin red pero el sistema responde', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ version: 'v1' })));
    render(<AppNotices />);
    await act(async () => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.queryByText(/espera a que vuelva/i)).toBeNull();
  });

  it('ofrece la versión nueva, pero nunca con una venta a medias', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ version: 'v2' })));
    setSaleInProgress(true);
    render(<AppNotices />);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByText(/versión nueva/i)).toBeNull();
    act(() => setSaleInProgress(false));
    expect(await screen.findByText('Hay una versión nueva del sistema.')).toBeInTheDocument();

    // Con algo sin guardar pregunta antes; al decir que no, todo sigue igual.
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    setNavigationGuard('prueba', 'Tienes cambios sin guardar');
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(confirm).toHaveBeenCalledOnce();
    setNavigationGuard('prueba', null);
    confirm.mockRestore();

    fireEvent.click(screen.getByRole('button', { name: 'Más tarde' }));
    expect(screen.queryByText(/versión nueva/i)).toBeNull();
  });
});

describe('Pantalla encendida durante el pago QR', () => {
  it('la pide al empezar, otra vez al volver a la app y la suelta al terminar', async () => {
    const locks: Array<{ released: boolean; release: () => Promise<void> }> = [];
    const request = vi.fn(async () => {
      const lock = {
        released: false,
        release: async () => {
          lock.released = true;
        },
      };
      locks.push(lock);
      return lock;
    });
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
    const { rerender } = renderHook(({ active }) => useWakeLock(active), { initialProps: { active: true } });
    await waitFor(() => expect(locks).toHaveLength(1));
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(request).toHaveBeenCalledTimes(1);
    locks[0].released = true;
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(locks).toHaveLength(2);
    rerender({ active: false });
    await waitFor(() => expect(locks[1].released).toBe(true));
    Reflect.deleteProperty(navigator, 'wakeLock');
  });
});

describe('Código escaneado', () => {
  it('prueba con y sin el cero inicial', () => {
    expect(barcodeCandidates(' 0123456789012 ')).toEqual(['0123456789012', '123456789012']);
    expect(barcodeCandidates('123456789012')).toEqual(['123456789012', '0123456789012']);
    expect(barcodeCandidates('AB-0012')).toEqual(['AB-0012']);
    expect(barcodeCandidates('  ')).toEqual([]);
  });

  it('en caja busca el SKU y luego el código de fábrica, solo si es exacto y único', async () => {
    const pages: Record<string, unknown[]> = {
      F100: [
        { id: 1, sku: 'A1', factory_code: 'F100' },
        { id: 2, sku: 'A2', factory_code: 'F1001' },
      ],
      F200: [
        { id: 3, sku: 'A3', factory_code: 'F200' },
        { id: 4, sku: 'A4', factory_code: 'F200' },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const params = new URL(url, 'http://x').searchParams;
        if (url.startsWith('/api/products?'))
          return params.get('sku') === '123456789012' ? json({ id: 9, sku: '123456789012' }) : json({ message: 'No' }, 404);
        return json({ data: pages[params.get('q') ?? ''] ?? [] });
      }),
    );
    expect((await findScannedBranchProduct(1, '0123456789012'))?.id).toBe(9);
    expect((await findScannedBranchProduct(1, 'F100'))?.id).toBe(1);
    expect(await findScannedBranchProduct(1, 'F200')).toBeNull();
    expect(await findScannedAdminProductId(1, 'F100')).toBe(1);
    expect(await findScannedAdminProductId(1, 'F10')).toBeNull();
  });
});

describe('Abrir un aviso del celular', () => {
  const scope = (over: Partial<AdminBranchScope> = {}): AdminBranchScope => ({
    branches: [
      { id: 1, name: 'Central' },
      { id: 2, name: 'Norte' },
    ] as AdminBranchScope['branches'],
    branchId: 1,
    branch: null,
    loading: false,
    setBranchId: vi.fn(),
    ...over,
  });

  it('cambia a la sucursal del aviso y limpia la dirección', () => {
    window.history.replaceState(null, '', '/?aviso=cobros-qr&sucursal=2');
    const current = scope();
    const onOpen = vi.fn();
    renderHook(() => useAlertOpener(current, onOpen));
    expect(current.setBranchId).toHaveBeenCalledWith(2);
    expect(onOpen).toHaveBeenCalledWith('cobros-qr', 2);
    expect(window.location.search).toBe('');
  });

  it('no usa una sucursal que no tiene asignada, ni cambia la pantalla de una cajera', () => {
    window.history.replaceState(null, '', '/?aviso=reportes&sucursal=99');
    const current = scope();
    const onOpen = vi.fn();
    const { unmount } = renderHook(() => useAlertOpener(current, onOpen));
    expect(current.setBranchId).not.toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledWith('reportes', 1);
    unmount();
    window.history.replaceState(null, '', '/?aviso=reportes&sucursal=1');
    onOpen.mockClear();
    renderHook(() => useAlertOpener(null, onOpen));
    expect(onOpen).not.toHaveBeenCalled();
    expect(window.location.search).toBe('');
  });
});

describe('Cerrar sesión con avisos activos', () => {
  it('da de baja el equipo en el servidor aunque el navegador no entregue la suscripción', async () => {
    localStorage.setItem('cabana:push-endpoint', 'https://fcm.googleapis.com/fcm/send/x');
    const calls: Array<[string, unknown]> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push([url, init?.body]);
        return url === '/api/csrf' ? json({ csrf_token: 't' }) : new Response(null, { status: 204 });
      }),
    );
    await leavePush();
    expect(calls).toContainEqual(['/api/admin/push/remove', JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/x' })]);
    expect(localStorage.getItem('cabana:push-endpoint')).toBeNull();
  });
});
