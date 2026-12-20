import { describe, expect, it, vi } from 'vitest';
import { clearPendingSale, readPendingSale, savePendingSale } from '../utils/pendingSale';
import { computeOperationFingerprint } from '../utils/idempotency';
import type { UncertainPosSaleState } from '../screens/PosScreen';

const payload = { session_id: 7, payment_method: 'cash' as const, received_cents: 900, items: [{sku:'000A',presentation:'unit' as const,quantity:1}] };
const sale: UncertainPosSaleState = { branchId:2, slot:{key:'sale-1234567890123456',fingerprint:computeOperationFingerprint('pos-sale',payload),payload,uncertainNetwork:true}, cartSnapshot:[{rowId:'a',productId:1,sku:'000A',name:'Ficticio',presentation:'unit',quantity:1,retailCents:100,wholesaleCents:80,sellUnit:true,sellDozen:false,sellBox:false,unitsPerBox:null}],quoteSnapshot:null,receivedBs:'9.00',errorMessage:'Pendiente' };

describe('Persistencia de cobros pendientes', () => {
  it('conserva la operación por usuario y no la mezcla con otra cuenta', () => {
    savePendingSale(3,sale);
    expect(readPendingSale(3)).toEqual(sale);
    expect(readPendingSale(4)).toBeNull();
    expect(() => savePendingSale(3,{...sale,slot:{...sale.slot,key:'sale-otro-1234567890'}})).toThrow();
    expect(readPendingSale(3)?.slot.key).toBe(sale.slot.key);
    clearPendingSale(3,sale.slot.key);
    expect(readPendingSale(3)).toBeNull();
  });
  it('rechaza datos corruptos sin borrarlos ni permitir reemplazarlos', () => {
    localStorage.setItem('mundo-juguete.pending-sale.v1.3','{incorrecto');
    expect(() => readPendingSale(3)).toThrow();
    expect(() => savePendingSale(3,sale)).toThrow();
    expect(localStorage.getItem('mundo-juguete.pending-sale.v1.3')).toBe('{incorrecto');
  });
  it('no considera guardada una operación si el almacenamiento falla', () => {
    const spy=vi.spyOn(Storage.prototype,'setItem').mockImplementation(() => { throw new Error('sin espacio'); });
    expect(() => savePendingSale(3,sale)).toThrow();
    spy.mockRestore();
  });
});
