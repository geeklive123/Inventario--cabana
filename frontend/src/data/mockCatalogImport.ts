import type {
  Branch,
  CatalogImportBatch,
  CatalogImportPreviewResponse,
  CatalogImportPreviewRow,
  CatalogImportReportRecord,
  CatalogImportRowDetailResponse,
  ImportReviewFilter,
  ImportRowClassification,
  ImportStockProposalEvent,
} from '../types/api';

/**
 * DATOS SIMULADOS CLARAMENTE IDENTIFICADOS — SPRINT 05
 *
 * Se utilizan exclusivamente cuando el servidor temporal / MariaDB no está activo
 * o cuando el administrador activa la vista de demostración del contrato.
 * No escriben en ninguna base de datos ni sustituyen la verificación real sobre el lote.
 */

export const SIMULATED_BRANCHES: Branch[] = [
  { id: 1, name: 'Sucursal Central' },
  { id: 2, name: 'Sucursal Norte' },
  { id: 3, name: 'Sucursal Sur' },
];

export const SIMULATED_BATCH: CatalogImportBatch = {
  id: 1,
  source_name: 'Diccionario_Maestro_MUNDO_JUGUETE_2026-12-19.xlsx [SIMULACIÓN IDENTIFICADA]',
  source_sha256: 'sim_e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  staging_sha256: 'sim_8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4',
  status: 'review',
  created_by: null,
  created_at: '2026-12-19T22:15:00Z',
};

export const SIMULATED_PREVIEW_ROWS: CatalogImportPreviewRow[] = [
  {
    id: 1001,
    source_row: 2,
    sku: 'MJ-00142',
    classification: 'new',
    matches: [],
    conflicts: [],
    code_warnings: ['referencia_compartida_en_origen'],
    code_related_source_rows: [18],
    code_related_products: [],
    source_conflict_rows: [],
    source_conflict_count: 0,
    source_issues: [],
    review: {
      prices: {
        issues: ['costo_unidad_y_moneda_por_confirmar', 'precio_sin_destino:PRECIO_VIP_BS'],
        public: '85.00',
        wholesale: '72.50',
        cost: '48.00',
        vip: '69.00',
        offer: '',
      },
      presentations: {
        issues: ['precio_presentacion_por_confirmar'],
        unit: true,
        dozen: true,
        box: true,
        units_per_box: 24,
      },
      images: {
        issues: ['acceso_imagen_no_verificado'],
        raw: 'https://drive.example.test/mj-00142-frente.jpg, https://drive.example.test/mj-00142-caja.jpg',
      },
      stock: {
        issues: ['stock_sucursal_pendiente'],
        raw: 'Sucursal Central: 36 u.',
        total: 36,
        candidates: [{ source_branch: 'Sucursal Central', quantity_text: '36' }],
      },
    },
    raw: {
      SKU: 'MJ-00142',
      'CODIGO_FABRICA (Opcional)': 'YX-990',
      NOMBRE_PRODUCTO: 'Camión Bombero Escala 1:16 con Luz y Sirena (SIMULADO)',
      CATEGORIA: 'Vehículos',
      MARCA: 'ToyForce',
      'DESCRIPCION (Opcional)': 'Camión con escalera extensible y bomba de agua manual.',
      COSTO_COMPRA_BS: '48.00',
      PRECIO_PUBLICO_BS: '85.00',
      PRECIO_MAYORISTA_BS: '72.50',
      PRECIO_VIP_BS: '69.00',
      'PRECIO_OFERTA_BS (Opcional)': '',
      'VENTA_UNIDAD (SI/NO)': 'SI',
      'VENTA_DOCENA (SI/NO)': 'SI',
      'VENTA_CAJA (SI/NO)': 'SI',
      UNIDADES_POR_CAJA: 24,
      STOCK_TOTAL_UNIDADES: 36,
      STOCK_POR_SUCURSAL: 'Sucursal Central: 36 u.',
      'URL_IMAGENES (Comas)':
        'https://drive.example.test/mj-00142-frente.jpg, https://drive.example.test/mj-00142-caja.jpg',
      ESTADO: 'Activo',
    },
  },
  {
    id: 1002,
    source_row: 7,
    sku: '0048-A',
    classification: 'new',
    matches: [],
    conflicts: [],
    code_warnings: [],
    code_related_source_rows: [],
    code_related_products: [],
    source_conflict_rows: [],
    source_conflict_count: 0,
    source_issues: [],
    review: {
      prices: {
        issues: ['costo_unidad_y_moneda_por_confirmar'],
        public: '35.00',
        wholesale: '28.00',
        cost: '16.50',
        vip: '',
        offer: '',
      },
      presentations: {
        issues: [],
        unit: true,
        dozen: false,
        box: false,
        units_per_box: null,
      },
      images: {
        issues: ['sin_imagen'],
        raw: '',
      },
      stock: {
        issues: ['stock_sucursal_pendiente', 'sucursal_sin_identificar'],
        raw: 'Sin stock fisico (0 u.)',
        total: 0,
        candidates: [],
      },
    },
    raw: {
      SKU: '0048-A',
      'CODIGO_FABRICA (Opcional)': 'BL-204',
      NOMBRE_PRODUCTO: 'Set Plastilina Creativa 12 Colores No Tóxica (SIMULADO)',
      CATEGORIA: 'Arte y Manualidades',
      MARCA: 'ColorKids',
      'DESCRIPCION (Opcional)': 'Incluye 4 moldes plásticos.',
      COSTO_COMPRA_BS: '16.50',
      PRECIO_PUBLICO_BS: '35.00',
      PRECIO_MAYORISTA_BS: '28.00',
      'VENTA_UNIDAD (SI/NO)': 'SI',
      'VENTA_DOCENA (SI/NO)': 'NO',
      'VENTA_CAJA (SI/NO)': 'NO',
      UNIDADES_POR_CAJA: null,
      STOCK_TOTAL_UNIDADES: 0,
      STOCK_POR_SUCURSAL: 'Sin stock fisico (0 u.)',
      'URL_IMAGENES (Comas)': '',
      ESTADO: 'Activo',
    },
  },
  {
    id: 1003,
    source_row: 15,
    sku: 'DEMO-001',
    classification: 'exact_match',
    matches: [
      {
        id: 1,
        sku: 'DEMO-001',
        name: 'Producto Demo Controlado (SIMULADO)',
        factory_code: 'FAB-001',
        retail_cents: 1000,
        wholesale_cents: 800,
        relation: 'exact',
      },
    ],
    conflicts: [],
    code_warnings: [],
    code_related_source_rows: [],
    code_related_products: [],
    source_conflict_rows: [],
    source_conflict_count: 0,
    source_issues: [],
    review: {
      prices: {
        issues: [],
        public: '10.00',
        wholesale: '8.00',
        cost: null,
        vip: '',
        offer: '',
      },
      presentations: {
        issues: [],
        unit: true,
        dozen: false,
        box: false,
        units_per_box: null,
      },
      images: {
        issues: ['sin_imagen'],
        raw: '',
      },
      stock: {
        issues: ['stock_sucursal_pendiente'],
        raw: 'Sucursal Central: 20 u.',
        total: 20,
        candidates: [{ source_branch: 'Sucursal Central', quantity_text: '20' }],
      },
    },
    raw: {
      SKU: 'DEMO-001',
      'CODIGO_FABRICA (Opcional)': 'FAB-001',
      NOMBRE_PRODUCTO: 'Producto Demo Controlado (SIMULADO)',
      CATEGORIA: 'Clásicos',
      MARCA: 'DemoBrand',
      PRECIO_PUBLICO_BS: '10.00',
      PRECIO_MAYORISTA_BS: '8.00',
      'VENTA_UNIDAD (SI/NO)': 'SI',
      'VENTA_DOCENA (SI/NO)': 'NO',
      'VENTA_CAJA (SI/NO)': 'NO',
      UNIDADES_POR_CAJA: null,
      STOCK_TOTAL_UNIDADES: 20,
      STOCK_POR_SUCURSAL: 'Sucursal Central: 20 u.',
      ESTADO: 'Activo',
    },
  },
  {
    id: 1004,
    source_row: 29,
    sku: 'DEMO-002',
    classification: 'conflict',
    matches: [
      {
        id: 2,
        sku: 'DEMO-002',
        name: 'Producto Demo Ilimitado Local',
        factory_code: 'FAB-002',
        retail_cents: 1500,
        wholesale_cents: 1200,
        relation: 'exact',
      },
    ],
    conflicts: [
      'nombre_distinto_catalogo',
      'precio_distinto:PRECIO_PUBLICO_BS',
      'presentacion_distinta:VENTA_CAJA (SI/NO)',
      'equivalencia_caja_invalida',
    ],
    code_warnings: ['referencia_compartida_en_catalogo'],
    code_related_source_rows: [],
    code_related_products: [{ id: 9, sku: 'OTRO-009' }],
    source_conflict_rows: [],
    source_conflict_count: 0,
    source_issues: [],
    review: {
      prices: {
        issues: ['precio_distinto:PRECIO_PUBLICO_BS', 'costo_unidad_y_moneda_por_confirmar'],
        public: '18.50',
        wholesale: '12.00',
        cost: '9.00',
        vip: '',
        offer: '16.00',
      },
      presentations: {
        issues: [
          'equivalencia_caja_invalida',
          'precio_presentacion_por_confirmar',
          'presentacion_distinta:VENTA_CAJA (SI/NO)',
        ],
        unit: true,
        dozen: false,
        box: true,
        units_per_box: 0,
      },
      images: {
        issues: ['acceso_imagen_no_verificado'],
        raw: 'https://drive.example.test/demo-002.png',
      },
      stock: {
        issues: ['stock_sucursal_pendiente', 'desglose_distinto_total'],
        raw: 'Sucursal Norte: 12 u.',
        total: 18,
        candidates: [{ source_branch: 'Sucursal Norte', quantity_text: '12' }],
      },
    },
    raw: {
      SKU: 'DEMO-002',
      'CODIGO_FABRICA (Opcional)': 'FAB-002',
      NOMBRE_PRODUCTO: 'Burbujero Galáctico Edición Nueva (SIMULADO)',
      CATEGORIA: 'Exterior',
      MARCA: 'DemoBrand',
      COSTO_COMPRA_BS: '9.00',
      PRECIO_PUBLICO_BS: '18.50',
      PRECIO_MAYORISTA_BS: '12.00',
      'PRECIO_OFERTA_BS (Opcional)': '16.00',
      'VENTA_UNIDAD (SI/NO)': 'SI',
      'VENTA_DOCENA (SI/NO)': 'NO',
      'VENTA_CAJA (SI/NO)': 'SI',
      UNIDADES_POR_CAJA: 0,
      STOCK_TOTAL_UNIDADES: 18,
      STOCK_POR_SUCURSAL: 'Sucursal Norte: 12 u.',
      'URL_IMAGENES (Comas)': 'https://drive.example.test/demo-002.png',
      ESTADO: 'Activo',
    },
  },
  {
    id: 1005,
    source_row: 64,
    sku: 'demo-001 ',
    classification: 'conflict',
    matches: [
      {
        id: 1,
        sku: 'DEMO-001',
        name: 'Producto Demo Controlado (SIMULADO)',
        factory_code: 'FAB-001',
        retail_cents: 1000,
        wholesale_cents: 800,
        relation: 'collation',
      },
    ],
    conflicts: [
      'colision_colacion_catalogo',
      'sku_espacios_revisar',
      'sku_no_texto_o_formula',
      'imagenes_invalidas',
    ],
    code_warnings: [],
    code_related_source_rows: [],
    code_related_products: [],
    source_conflict_rows: [15],
    source_conflict_count: 1,
    source_issues: ['sku_espacios_revisar', 'sku_no_texto_o_formula_revisar_ceros'],
    review: {
      prices: {
        issues: ['precio_cero:PRECIO_MAYORISTA_BS'],
        public: '25.00',
        wholesale: '0',
        cost: null,
        vip: '',
        offer: '',
      },
      presentations: {
        issues: ['sin_presentacion_habilitada'],
        unit: false,
        dozen: false,
        box: false,
        units_per_box: null,
      },
      images: {
        issues: ['acceso_imagen_no_verificado', 'url_imagen_invalida'],
        raw: 'ftp://enlace-invalido/foto.bmp',
      },
      stock: {
        issues: [
          'stock_sucursal_pendiente',
          'sucursal_sin_identificar',
          'stock_total_invalido_o_desconocido',
        ],
        raw: 'Pendiente inventario almacén',
        total: 'N/D',
        candidates: [],
      },
    },
    raw: {
      SKU: 'demo-001 ',
      'CODIGO_FABRICA (Opcional)': '',
      NOMBRE_PRODUCTO: 'Registro con Colisión de Colación y Espacio Final (SIMULADO)',
      CATEGORIA: 'Varios',
      MARCA: '',
      PRECIO_PUBLICO_BS: '25.00',
      PRECIO_MAYORISTA_BS: '0',
      'VENTA_UNIDAD (SI/NO)': 'NO',
      'VENTA_DOCENA (SI/NO)': 'NO',
      'VENTA_CAJA (SI/NO)': 'NO',
      STOCK_TOTAL_UNIDADES: 'N/D',
      STOCK_POR_SUCURSAL: 'Pendiente inventario almacén',
      'URL_IMAGENES (Comas)': 'ftp://enlace-invalido/foto.bmp',
      ESTADO: 'Activo',
    },
  },
];

export function buildSimulatedPreview(params: {
  classification?: ImportRowClassification;
  review?: ImportReviewFilter;
  q?: string;
  page?: number;
  perPage?: number;
  proposalsByRow: Record<number, ImportStockProposalEvent[]>;
}): CatalogImportPreviewResponse {
  const { classification, review, q, page = 1, perPage = 25, proposalsByRow } = params;

  const summary = {
    rows: SIMULATED_PREVIEW_ROWS.length,
    new: 0,
    exact_match: 0,
    conflict: 0,
    code_review: 0,
    price_review: 0,
    presentation_review: 0,
    image_review: 0,
    stock_pending: 0,
  };

  for (const r of SIMULATED_PREVIEW_ROWS) {
    summary[r.classification] += 1;
    if (r.code_warnings.length > 0) summary.code_review += 1;
    if (r.review.prices.issues.length > 0) summary.price_review += 1;
    if (r.review.presentations.issues.length > 0) summary.presentation_review += 1;
    if (r.review.images.issues.length > 0) summary.image_review += 1;
    if (r.review.stock.issues.length > 0) summary.stock_pending += 1;
  }

  const filtered = SIMULATED_PREVIEW_ROWS.filter((row) => {
    if (classification && row.classification !== classification) return false;
    if (review) {
      if (review === 'code' && row.code_warnings.length === 0) return false;
      if (review === 'price' && row.review.prices.issues.length === 0) return false;
      if (review === 'presentation' && row.review.presentations.issues.length === 0) return false;
      if (review === 'image' && row.review.images.issues.length === 0) return false;
      if (review === 'stock' && row.review.stock.issues.length === 0) return false;
    }
    if (q && q.trim() !== '') {
      const needle = q.toLowerCase();
      const name = String(row.raw.NOMBRE_PRODUCTO ?? '').toLowerCase();
      if (!row.sku.toLowerCase().includes(needle) && !name.includes(needle)) {
        return false;
      }
    }
    return true;
  });

  const totalFiltered = filtered.length;
  const lastPage = Math.max(1, Math.ceil(totalFiltered / perPage));
  const safePage = Math.min(Math.max(1, page), lastPage);
  const slice = filtered.slice((safePage - 1) * perPage, safePage * perPage).map((r) => ({
    ...r,
    proposal_events: (proposalsByRow[r.id] ?? []).length,
  }));

  return {
    batch: SIMULATED_BATCH,
    collation: {
      name: 'simulada_utf8mb4_unicode_ci (datos de demostración)',
      verified: false,
    },
    catalog_sha256: 'sim_cat_9b74c9897bac770ffc029102a200c5de00000000000000000000000000000814',
    result_sha256: 'sim_res_4a44dc15364204a80fe80e9039455cc100000000000000000000000000000814',
    summary,
    generated_at: '2026-12-19T23:55:00Z',
    data: slice,
    current_page: safePage,
    per_page: perPage,
    total_filtered: totalFiltered,
    last_page: lastPage,
  };
}

export function buildSimulatedRowDetail(
  rowId: number,
  proposalsByRow: Record<number, ImportStockProposalEvent[]>,
): CatalogImportRowDetailResponse | null {
  const found = SIMULATED_PREVIEW_ROWS.find((r) => r.id === rowId);
  if (!found) return null;

  const events = [...(proposalsByRow[rowId] ?? [])].sort((a, b) => b.id - a.id);

  return {
    batch: SIMULATED_BATCH,
    collation: {
      name: 'simulada_utf8mb4_unicode_ci (datos de demostración)',
      verified: false,
    },
    row: {
      ...found,
      proposal_events: events.length,
      proposals: events,
    },
  };
}

export const SIMULATED_INITIAL_REPORTS: CatalogImportReportRecord[] = [
  {
    id: 1,
    catalog_import_id: 1,
    user_id: 1,
    catalog_sha256: 'sim_cat_9b74c9897bac770ffc029102a200c5de00000000000000000000000000000814',
    result_sha256: 'sim_res_4a44dc15364204a80fe80e9039455cc100000000000000000000000000000814',
    collation_name: 'simulada_utf8mb4_unicode_ci',
    collation_verified: false,
    summary: {
      rows: 5,
      new: 2,
      exact_match: 1,
      conflict: 2,
      code_review: 2,
      price_review: 4,
      presentation_review: 3,
      image_review: 5,
      stock_pending: 5,
    },
    created_at: '2026-12-19T23:30:00Z',
  },
];
