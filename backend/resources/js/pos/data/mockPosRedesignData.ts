/**
 * Datos exclusivamente ficticios para el entorno aislado de previsualización
 * de rediseño UI/UX del Punto de Venta (Mundo Juguete — Capibara Solution).
 *
 * No realiza peticiones HTTP, no altera inventario ni registra ventas reales.
 */

export type PreviewProductCategory =
  | 'Todos'
  | 'Bloques'
  | 'Vehículos RC'
  | 'Muñecas'
  | 'Didácticos'
  | 'Acción'
  | 'Impulso';

export interface PreviewPosProduct {
  id: number;
  sku: string;
  factoryCode: string;
  name: string;
  category: Exclude<PreviewProductCategory, 'Todos'>;
  retailCents: number;
  wholesaleCents: number;
  stockMode: 'controlled' | 'unlimited';
  stockUnits: number | null;
  sellUnit: boolean;
  sellDozen: boolean;
  sellBox: boolean;
  unitsPerBox: number | null;
  imageSvgDataUri: string;
}

export interface PreviewCartItem {
  productId: number;
  quantity: number;
  presentation: 'unit' | 'dozen' | 'box';
}

function makeWhiteStudioSvg(innerSvg: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><rect width="160" height="160" fill="#FFFFFF"/>${innerSvg}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const PREVIEW_CATEGORIES: PreviewProductCategory[] = [
  'Todos',
  'Bloques',
  'Vehículos RC',
  'Muñecas',
  'Didácticos',
  'Acción',
  'Impulso',
];

export const PREVIEW_POS_PRODUCTS: PreviewPosProduct[] = [
  {
    id: 101,
    sku: 'MJ-589210',
    factoryCode: '24CBA-10',
    name: 'Set Bloques Dinosaurio 240 Piezas',
    category: 'Bloques',
    retailCents: 5500,
    wholesaleCents: 4800,
    stockMode: 'controlled',
    stockUnits: 18,
    sellUnit: true,
    sellDozen: true,
    sellBox: true,
    unitsPerBox: 12,
    imageSvgDataUri: makeWhiteStudioSvg(
      '<rect x="28" y="54" width="104" height="66" rx="10" fill="#2563EB"/><rect x="42" y="40" width="24" height="16" rx="4" fill="#1D4ED8"/><rect x="94" y="40" width="24" height="16" rx="4" fill="#1D4ED8"/><rect x="44" y="72" width="72" height="32" rx="6" fill="#DBEAFE"/><text x="80" y="93" text-anchor="middle" font-family="Inter,Arial" font-size="16" font-weight="800" fill="#1E40AF">240 PZS</text>',
    ),
  },
  {
    id: 102,
    sku: '00489120',
    factoryCode: 'XK-991-RC',
    name: 'Auto Todo Terreno RC 4x4 Recargable',
    category: 'Vehículos RC',
    retailCents: 11000,
    wholesaleCents: 9500,
    stockMode: 'controlled',
    stockUnits: 4,
    sellUnit: true,
    sellDozen: false,
    sellBox: true,
    unitsPerBox: 6,
    imageSvgDataUri: makeWhiteStudioSvg(
      '<path d="M30 96 L46 66 L112 66 L130 96 Z" fill="#0F172A"/><rect x="24" y="90" width="112" height="24" rx="8" fill="#0284C7"/><rect x="52" y="72" width="54" height="16" rx="4" fill="#BAE6FD"/><circle cx="48" cy="116" r="16" fill="#1E293B"/><circle cx="48" cy="116" r="7" fill="#94A3B8"/><circle cx="112" cy="116" r="16" fill="#1E293B"/><circle cx="112" cy="116" r="7" fill="#94A3B8"/>',
    ),
  },
  {
    id: 103,
    sku: 'MD-18',
    factoryCode: 'HERO-01',
    name: 'Pelota Saltarina Héroe Luminosa',
    category: 'Impulso',
    retailCents: 1200,
    wholesaleCents: 950,
    stockMode: 'unlimited',
    stockUnits: null,
    sellUnit: true,
    sellDozen: true,
    sellBox: true,
    unitsPerBox: 36,
    imageSvgDataUri: makeWhiteStudioSvg(
      '<circle cx="80" cy="80" r="46" fill="#10B981"/><path d="M44 62 Q80 92 116 62" stroke="#FFFFFF" stroke-width="6" fill="none"/><path d="M44 98 Q80 68 116 98" stroke="#A7F3D0" stroke-width="5" fill="none"/><circle cx="66" cy="64" r="7" fill="#ECFDF5"/>',
    ),
  },
  {
    id: 104,
    sku: 'MN-8045',
    factoryCode: 'DL-204',
    name: 'Muñeca Articulada Estudio de Moda',
    category: 'Muñecas',
    retailCents: 4500,
    wholesaleCents: 3900,
    stockMode: 'controlled',
    stockUnits: 15,
    sellUnit: true,
    sellDozen: true,
    sellBox: false,
    unitsPerBox: null,
    imageSvgDataUri: makeWhiteStudioSvg(
      '<circle cx="80" cy="52" r="20" fill="#F472B6"/><path d="M54 122 L66 76 L94 76 L106 122 Z" fill="#DB2777"/><circle cx="80" cy="52" r="12" fill="#FCE7F3"/><rect x="64" y="84" width="32" height="10" rx="5" fill="#FBCFE8"/>',
    ),
  },
  {
    id: 105,
    sku: 'WD-1060',
    factoryCode: 'EDU-60M',
    name: 'Rompecabezas Madera Mapa y Letras 60 Pzs',
    category: 'Didácticos',
    retailCents: 2800,
    wholesaleCents: 2350,
    stockMode: 'unlimited',
    stockUnits: null,
    sellUnit: true,
    sellDozen: true,
    sellBox: true,
    unitsPerBox: 24,
    imageSvgDataUri: makeWhiteStudioSvg(
      '<rect x="30" y="42" width="100" height="76" rx="10" fill="#F59E0B"/><rect x="38" y="50" width="40" height="28" rx="5" fill="#FEF3C7"/><rect x="82" y="50" width="40" height="28" rx="5" fill="#FDE68A"/><rect x="38" y="82" width="84" height="28" rx="5" fill="#FFFBEB"/><text x="80" y="101" text-anchor="middle" font-family="Inter,Arial" font-size="14" font-weight="800" fill="#B45309">A B C · 1 2 3</text>',
    ),
  },
  {
    id: 106,
    sku: 'AC-3310',
    factoryCode: 'SY-0310',
    name: 'Lanzador Táctico Dardos de Espuma',
    category: 'Acción',
    retailCents: 3800,
    wholesaleCents: 3300,
    stockMode: 'controlled',
    stockUnits: 9,
    sellUnit: true,
    sellDozen: true,
    sellBox: true,
    unitsPerBox: 18,
    imageSvgDataUri: makeWhiteStudioSvg(
      '<rect x="26" y="62" width="96" height="24" rx="7" fill="#4F46E5"/><rect x="42" y="84" width="22" height="34" rx="6" fill="#312E81"/><rect x="118" y="67" width="16" height="14" rx="4" fill="#EA580C"/><rect x="52" y="68" width="44" height="10" rx="4" fill="#C7D2FE"/>',
    ),
  },
  {
    id: 107,
    sku: 'RB-9090',
    factoryCode: 'TR-500X',
    name: 'Robot Transformable Luz LED y Sonido',
    category: 'Acción',
    retailCents: 6800,
    wholesaleCents: 5900,
    stockMode: 'controlled',
    stockUnits: 7,
    sellUnit: true,
    sellDozen: false,
    sellBox: true,
    unitsPerBox: 12,
    imageSvgDataUri: makeWhiteStudioSvg(
      '<rect x="52" y="34" width="56" height="32" rx="8" fill="#0D9488"/><rect x="42" y="70" width="76" height="52" rx="10" fill="#115E59"/><circle cx="68" cy="50" r="5" fill="#5EEAD4"/><circle cx="92" cy="50" r="5" fill="#5EEAD4"/><rect x="58" y="84" width="44" height="20" rx="5" fill="#CCFBF1"/>',
    ),
  },
  {
    id: 108,
    sku: 'BL-7720',
    factoryCode: 'CB-772',
    name: 'Balde Creativo 120 Bloques Grandes Bebé',
    category: 'Bloques',
    retailCents: 4200,
    wholesaleCents: 3600,
    stockMode: 'unlimited',
    stockUnits: null,
    sellUnit: true,
    sellDozen: true,
    sellBox: false,
    unitsPerBox: null,
    imageSvgDataUri: makeWhiteStudioSvg(
      '<path d="M44 58 L116 58 L108 122 L52 122 Z" fill="#0EA5E9"/><rect x="38" y="48" width="84" height="14" rx="6" fill="#0284C7"/><rect x="60" y="76" width="40" height="26" rx="6" fill="#E0F2FE"/>',
    ),
  },
];

export const INITIAL_DEMO_CART: PreviewCartItem[] = [
  // 3 unidades del mismo SKU -> activa automáticamente precio Mayorista (Bs. 48.00 c/u = Bs. 144.00)
  { productId: 101, quantity: 3, presentation: 'unit' },
  // 1 unidad con inventario controlado (Bs. 110.00)
  { productId: 102, quantity: 1, presentation: 'unit' },
  // 2 unidades con inventario ILIMITADO (Bs. 12.00 c/u = Bs. 24.00) -> Total = Bs. 278.00
  { productId: 103, quantity: 2, presentation: 'unit' },
];

export const SHORTAGE_DEMO_CART: PreviewCartItem[] = [
  // Auto RC solo tiene 4 disp. -> pedir 5 dispara alerta de stock insuficiente
  { productId: 102, quantity: 5, presentation: 'unit' },
  { productId: 103, quantity: 3, presentation: 'unit' },
];

export interface PreviewSessionInfo {
  branchName: string;
  registerName: string;
  cashierName: string;
  sessionNumber: number;
  openingCents: number;
  cashSalesCents: number;
  cashInCents: number;
  cashOutCents: number;
}

export const PREVIEW_SESSION_INFO: PreviewSessionInfo = {
  branchName: 'Sucursal Central — Av. América',
  registerName: 'Caja 02 · Mostrador Principal',
  cashierName: 'Lucía Rojas',
  sessionNumber: 108,
  openingCents: 30000,
  cashSalesCents: 148500,
  cashInCents: 10000,
  cashOutCents: 5000,
};
