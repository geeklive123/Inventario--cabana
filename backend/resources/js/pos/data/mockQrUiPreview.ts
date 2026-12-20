import type {
  AdminQrIncidentDetailResponse,
  QrAttemptRecord,
} from '../types/api';

/**
 * Imagen QR simulada (SVG en data URI) exclusivamente para pruebas unitarias y
 * previsualización de diseño UI-09. No representa un QR bancario real ni pagable.
 */
export const SIMULATED_QR_SVG_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220" width="220" height="220">
      <rect width="220" height="220" fill="#FFFFFF"/>
      <rect x="14" y="14" width="56" height="56" rx="4" fill="none" stroke="#263746" stroke-width="8"/>
      <rect x="28" y="28" width="28" height="28" fill="#263746"/>
      <rect x="150" y="14" width="56" height="56" rx="4" fill="none" stroke="#263746" stroke-width="8"/>
      <rect x="164" y="28" width="28" height="28" fill="#263746"/>
      <rect x="14" y="150" width="56" height="56" rx="4" fill="none" stroke="#263746" stroke-width="8"/>
      <rect x="28" y="164" width="28" height="28" fill="#263746"/>
      <g fill="#263746">
        <rect x="86" y="18" width="12" height="12"/><rect x="106" y="18" width="12" height="12"/><rect x="126" y="18" width="12" height="12"/>
        <rect x="86" y="38" width="12" height="12"/><rect x="118" y="38" width="12" height="12"/>
        <rect x="96" y="58" width="12" height="12"/><rect x="126" y="58" width="12" height="12"/>
        <rect x="18" y="88" width="12" height="12"/><rect x="38" y="88" width="12" height="12"/><rect x="64" y="88" width="12" height="12"/>
        <rect x="28" y="108" width="12" height="12"/><rect x="54" y="108" width="12" height="12"/>
        <rect x="18" y="126" width="12" height="12"/><rect x="46" y="126" width="12" height="12"/><rect x="68" y="126" width="12" height="12"/>
        <rect x="146" y="88" width="12" height="12"/><rect x="172" y="88" width="12" height="12"/><rect x="192" y="88" width="12" height="12"/>
        <rect x="156" y="108" width="12" height="12"/><rect x="184" y="108" width="12" height="12"/>
        <rect x="146" y="128" width="12" height="12"/><rect x="168" y="128" width="12" height="12"/><rect x="192" y="128" width="12" height="12"/>
        <rect x="88" y="148" width="12" height="12"/><rect x="114" y="148" width="12" height="12"/><rect x="142" y="148" width="12" height="12"/><rect x="176" y="148" width="12" height="12"/>
        <rect x="98" y="168" width="12" height="12"/><rect x="128" y="168" width="12" height="12"/><rect x="156" y="168" width="12" height="12"/><rect x="190" y="168" width="12" height="12"/>
        <rect x="86" y="190" width="12" height="12"/><rect x="112" y="190" width="12" height="12"/><rect x="146" y="190" width="12" height="12"/><rect x="172" y="190" width="12" height="12"/><rect x="192" y="190" width="12" height="12"/>
      </g>
      <rect x="86" y="86" width="48" height="48" rx="8" fill="#007EBA"/>
      <text x="110" y="116" text-anchor="middle" fill="#FFFFFF" font-family="Arial, sans-serif" font-weight="bold" font-size="17">QR</text>
    </svg>`,
  );

export const SIMULATED_QR_INCIDENTS: QrAttemptRecord[] = [
  {
    id: 501,
    public_id: 'qri_sim_review_stock_01',
    branch_id: 1,
    register_id: 1,
    register_session_id: 1,
    user_id: 2,
    status: 'review',
    total_cents: 5700,
    currency: 'BOB',
    issue_code: 'sale_finalize_failed',
    cart_snapshot: [
      {
        sku: '6970244642226',
        name: 'JUEGO DE BLOQUES',
        units: 3,
        unit_price_cents: 1900,
        subtotal_cents: 5700,
      },
    ],
    expires_at: '2026-12-20T20:45:00Z',
    created_at: '2026-12-20T20:30:00Z',
    bank_payment_confirmed: true,
    bank_reported_paid: true,
    sale: null,
  },
  {
    id: 502,
    public_id: 'qri_sim_unknown_net_02',
    branch_id: 1,
    register_id: 2,
    register_session_id: 4,
    user_id: 3,
    status: 'unknown',
    total_cents: 3900,
    currency: 'BOB',
    issue_code: 'provider_timeout',
    cart_snapshot: [
      {
        sku: 'DEMO-001',
        name: 'DEMO - Juguete controlado',
        units: 3,
        unit_price_cents: 800,
        subtotal_cents: 2400,
      },
      {
        sku: 'DEMO-002',
        name: 'DEMO - Juguete ilimitado',
        units: 1,
        unit_price_cents: 1500,
        subtotal_cents: 1500,
      },
    ],
    expires_at: '2026-12-20T20:50:00Z',
    created_at: '2026-12-20T20:35:00Z',
    bank_payment_confirmed: false,
    bank_reported_paid: false,
    sale: null,
  },
];

export const SIMULATED_QR_INCIDENT_DETAILS: Record<string, AdminQrIncidentDetailResponse> = {
  qri_sim_review_stock_01: {
    attempt: SIMULATED_QR_INCIDENTS[0],
    sale_id: null,
    bank_reported_paid: true,
    bank_payment_confirmed: true,
    reference_verified: true,
    events: {
      data: [
        {
          id: 1,
          user_id: 2,
          event: 'created',
          from_status: null,
          to_status: 'prepared',
          reason: 'Intento QR preparado con cotización oficial del servidor',
          created_at: '2026-12-20T20:30:00Z',
        },
        {
          id: 2,
          user_id: 2,
          event: 'generated',
          from_status: 'generating',
          to_status: 'pending',
          reason: 'QR bancario emitido (simulación de pruebas)',
          created_at: '2026-12-20T20:30:02Z',
        },
        {
          id: 3,
          user_id: 2,
          event: 'payment_observed',
          from_status: 'pending',
          to_status: 'review',
          reason: 'Pago confirmado pero stock controlado insuficiente al finalizar venta',
          created_at: '2026-12-20T20:32:14Z',
        },
      ],
      current_page: 1,
      per_page: 25,
      total: 3,
      last_page: 1,
    },
  },
  qri_sim_unknown_net_02: {
    attempt: SIMULATED_QR_INCIDENTS[1],
    sale_id: null,
    bank_reported_paid: false,
    bank_payment_confirmed: false,
    reference_verified: false,
    events: {
      data: [
        {
          id: 4,
          user_id: 3,
          event: 'created',
          from_status: null,
          to_status: 'prepared',
          reason: 'Intento QR preparado en sesión #4',
          created_at: '2026-12-20T20:35:00Z',
        },
        {
          id: 5,
          user_id: 3,
          event: 'generation_uncertain',
          from_status: 'generating',
          to_status: 'unknown',
          reason: 'Tiempo de espera agotado al contactar proveedor; requiere verificación',
          created_at: '2026-12-20T20:35:12Z',
        },
      ],
      current_page: 1,
      per_page: 25,
      total: 2,
      last_page: 1,
    },
  },
};
