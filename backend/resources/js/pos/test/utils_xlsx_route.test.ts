import { describe, expect, it } from 'vitest';
import { hashToRoute, routeToHash } from '../utils/route';
import { buildXlsx } from '../utils/xlsx';

describe('Direcciones de pantalla', () => {
  it('ida y vuelta de pantallas y ficha de producto', () => {
    expect(routeToHash({ screen: 'admin-products', productId: 42 })).toBe('#/productos/42');
    expect(hashToRoute('#/productos/42', 'admin')).toEqual({ screen: 'admin-products', productId: 42 });
    expect(hashToRoute('#/productos/42', 'cashier')).toEqual({ screen: 'catalog-products', productId: null });
    expect(hashToRoute('#/traslados', 'admin')).toEqual({ screen: 'admin-transfers', productId: null });
  });

  it('ignora direcciones que no existen', () => {
    for (const hash of ['', '#', '#/no-existe', '#/reportes/5', '#/productos/abc', '#/constructor']) {
      expect(hashToRoute(hash, 'admin')).toBeNull();
    }
  });
});

describe('Exportación a Excel', () => {
  it('escribe números, dinero en Bs y textos sin fórmulas ni ceros perdidos', () => {
    const bytes = buildXlsx(
      'Ventas',
      [
        { title: 'SKU', width: 10, value: (r: { sku: string; n: number; c: number }) => r.sku },
        { title: 'Unidades', width: 10, kind: 'integer', value: (r) => r.n },
        { title: 'Total', width: 10, kind: 'money', value: (r) => r.c },
      ],
      [
        { sku: '0045', n: 3, c: 1050 },
        { sku: '=1+1 <&>', n: 0, c: 0 },
      ],
    );
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 3, 4]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('<c r="A2" t="inlineStr" s="0"><is><t xml:space="preserve">0045</t></is></c>');
    expect(text).toContain('<c r="C2" s="2"><v>10.5</v></c>');
    expect(text).toContain('=1+1 &lt;&amp;&gt;');
    expect(text).toContain('<c r="B3" s="3"><v>0</v></c>');
    expect(text).not.toContain('<f>');
  });
});
