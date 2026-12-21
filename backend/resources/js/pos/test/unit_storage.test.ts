import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PosCartRow } from '../screens/PosScreen';
import { clearCartDraft, readCartDraft, saveCartDraft } from '../utils/cartDraft';
import { clearLastScreen, readLastScreen, saveLastScreen } from '../utils/lastScreen';

const ROW: PosCartRow = {
  rowId: 'r1',
  productId: 1,
  sku: '001A',
  name: 'Pelota inflable 40 cm',
  presentation: 'unit',
  quantity: 3,
  retailCents: 1000,
  wholesaleCents: 800,
  sellUnit: true,
  sellDozen: false,
  sellBox: false,
  unitsPerBox: null,
};

const HOURS_13 = 13 * 60 * 60 * 1000;

afterEach(() => {
  vi.useRealTimers();
});

describe('cartDraft — el carrito sobrevive a cambiar de pantalla o recargar', () => {
  it('guarda y recupera el carrito de la misma cajera y sucursal', () => {
    saveCartDraft(7, 1, 88, [ROW], '50');
    const draft = readCartDraft(7, 1);
    expect(draft?.rows).toEqual([ROW]);
    expect(draft?.receivedBs).toBe('50');
    expect(draft?.sessionId).toBe(88);
  });

  it('no mezcla carritos entre cajeras', () => {
    saveCartDraft(7, 1, 88, [ROW], '');
    expect(readCartDraft(8, 1)).toBeNull();
  });

  it('en otra sucursal no se muestra, pero se conserva para su sucursal', () => {
    saveCartDraft(7, 1, 88, [ROW], '');
    expect(readCartDraft(7, 2)).toBeNull();
    expect(readCartDraft(7, 1)?.rows).toHaveLength(1);
  });

  it('un carrito vacío borra el borrador', () => {
    saveCartDraft(7, 1, 88, [ROW], '');
    saveCartDraft(7, 1, 88, [], '');
    expect(readCartDraft(7, 1)).toBeNull();
  });

  it('descarta borradores de más de 12 horas', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T08:00:00Z'));
    saveCartDraft(7, 1, 88, [ROW], '');
    vi.setSystemTime(new Date(Date.now() + HOURS_13));
    expect(readCartDraft(7, 1)).toBeNull();
    expect(window.sessionStorage.getItem('cabana.cart-draft.v1.7')).toBeNull();
  });

  it('rechaza y borra datos alterados o corruptos', () => {
    window.sessionStorage.setItem('cabana.cart-draft.v1.7', '{no es json');
    expect(readCartDraft(7, 1)).toBeNull();

    saveCartDraft(7, 1, 88, [{ ...ROW, quantity: 0 }], '');
    expect(readCartDraft(7, 1)).toBeNull();

    saveCartDraft(7, 1, 88, [{ ...ROW, presentation: 'pallet' as PosCartRow['presentation'] }], '');
    expect(readCartDraft(7, 1)).toBeNull();
  });

  it('recorta el efectivo recibido a 32 caracteres', () => {
    saveCartDraft(7, 1, null, [ROW], '9'.repeat(100));
    expect(readCartDraft(7, 1)?.receivedBs).toHaveLength(32);
  });

  it('clearCartDraft lo borra', () => {
    saveCartDraft(7, 1, 88, [ROW], '');
    clearCartDraft(7);
    expect(readCartDraft(7, 1)).toBeNull();
  });
});

describe('lastScreen — recargar vuelve a la misma pantalla', () => {
  const WS = {
    branchId: 1,
    branchName: 'Sucursal Central',
    registerId: 3,
    registerName: 'Caja 3',
    sessionId: 1,
    isOpen: true,
  };

  it('guarda pantalla y caja por persona', () => {
    saveLastScreen(4, 'cash-sessions', WS);
    expect(readLastScreen(4)).toMatchObject({ screen: 'cash-sessions', workstation: WS });
    expect(readLastScreen(5)).toBeNull();
  });

  it('caduca a las 12 horas', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T08:00:00Z'));
    saveLastScreen(4, 'pos', WS);
    vi.setSystemTime(new Date(Date.now() + HOURS_13));
    expect(readLastScreen(4)).toBeNull();
  });

  it('ignora datos corruptos y se puede borrar', () => {
    window.sessionStorage.setItem('cabana:last-screen:4', 'x{');
    expect(readLastScreen(4)).toBeNull();
    saveLastScreen(4, 'pos', null);
    clearLastScreen(4);
    expect(readLastScreen(4)).toBeNull();
  });
});
