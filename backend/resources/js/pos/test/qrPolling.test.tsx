import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useQrPolling } from '../utils/useQrPolling';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('consulta periódicamente solo mientras esté habilitado y detiene el temporizador', () => {
  vi.useFakeTimers();
  const check = vi.fn();
  const { rerender, unmount } = renderHook(({ enabled }) => useQrPolling(enabled, check), { initialProps: { enabled: true } });
  act(() => vi.advanceTimersByTime(14999));
  expect(check).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(15001));
  expect(check).toHaveBeenCalledTimes(2);
  rerender({ enabled: false });
  act(() => vi.advanceTimersByTime(60000));
  expect(check).toHaveBeenCalledTimes(2);
  unmount();
});

it('no consulta si el documento está oculto', () => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const check = vi.fn();
  renderHook(() => useQrPolling(true, check));
  act(() => vi.advanceTimersByTime(30000));
  expect(check).not.toHaveBeenCalled();
});
