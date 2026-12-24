export type UserRole = 'admin' | 'cashier' | 'warehouse';

export interface AuthUser {
  id: number;
  name: string;
  email?: string;
  role: UserRole;
}

export interface MeResponse {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  can_manage_bank_settings?: boolean;
  /** Secciones activas de su rol. */
  sections?: string[];
  role_name?: string | null;
  has_open_register?: boolean;
}

/** Columna de la tabla de roles: uno de los 4 base (id null) o uno creado por administración. */
export interface RoleColumn {
  /** "cashier" o "custom-3": es también lo que se envía como rol de una cuenta. */
  key: string;
  id: number | null;
  name: string;
  base: UserRole;
  base_name: string;
  users_count: number;
  /** Rol base con permisos distintos a los iniciales. */
  changed: boolean;
  cells: Record<string, { enabled: boolean; locked: boolean; note: string | null }>;
}

export interface RoleMatrix {
  views: Array<{ key: string; label: string; description: string }>;
  roles: RoleColumn[];
}

export interface LoginResponse {
  user: {
    id: number;
    name: string;
    role: UserRole;
  };
}

export interface AdminUser {
  id: number;
  name: string;
  email: string;
  /** Rol base; si tiene un rol creado, es del que parte. */
  role: UserRole;
  custom_role_id?: number | null;
  role_name?: string;
  active: boolean;
  branch_ids: number[];
}

export interface CreateUserPayload {
  name: string;
  email: string;
  /** Clave del rol: base o "custom-{id}". */
  role: string;
  password: string;
}

export interface UpdateUserPayload {
  name: string;
  email: string;
  /** Clave del rol: base o "custom-{id}". */
  role: string;
  active: boolean;
}

export interface Branch {
  id: number;
  name: string;
}

export interface AdminRegister {
  id: number;
  branch_id: number;
  name: string;
  is_open: boolean;
  /** Sesión abierta en la caja (contrato QA §4); null o ausente si está cerrada. */
  open_session_id?: number | null;
  open_session_user_name?: string | null;
  /** UTC "Y-m-d H:i:s". */
  open_session_opened_at?: string | null;
}

export interface PosRegister {
  id: number;
  name: string;
  is_open: boolean;
  my_session_id: number | null;
}

export interface OpenRegisterSessionResponse {
  session_id: number;
}

export interface CloseRegisterSessionResponse {
  cash_sales_cents: number;
  card_sales_cents?: number;
  qr_sales_cents: number;
  cash_in_cents: number;
  cash_out_cents: number;
  expected_cash_cents: number;
  counted_cents: number;
  difference_cents: number;
}

export interface SelectedWorkstation {
  branchId: number;
  branchName: string;
  registerId: number;
  registerName: string;
  sessionId: number | null;
  isOpen: boolean;
}

// ============================================================================
// Sprint 02 — Productos y Catálogo por Sucursal
// ============================================================================

export type StockMode = 'controlled' | 'unlimited';

export interface ProductBase {
  id: number;
  sku: string;
  /** Otros códigos de barras del mismo producto, además del SKU. */
  barcodes?: string[];
  factory_code: string | null;
  name: string;
  description: string | null;
  category: string | null;
  brand: string | null;
  image_urls: string[];
  retail_cents: number | null;
  wholesale_cents: number | null;
  /** Unidades del mismo producto desde las que se cobra mayorista. */
  wholesale_min_units?: number;
  sell_unit: boolean;
  sell_dozen: boolean;
  sell_box: boolean;
  units_per_box: number | null;
  active?: boolean;
}

export interface BranchCatalogProduct extends ProductBase {
  active?: boolean;
  price_status?: ProductPriceStatus;
  stock_mode: StockMode;
  stock_units: number | null;
  stock_label: string;
  stock_configured: boolean;
}

/** Stock de un producto en una sucursal, tal como lo muestra InventoryStockBadge. */
export interface ProductStockSummary {
  branch_id: number;
  configured: boolean;
  mode: StockMode | null;
  units: number | null;
  label: string;
}

/** Stock de un producto en una de las sucursales asignadas. */
export interface ProductBranchStockRow extends ProductStockSummary {
  branch_name: string;
}

/** Filtro de stock del listado de Productos ('out' = controlado y agotado). */
export type ProductSort = 'name' | 'newest' | 'price_asc' | 'price_desc' | 'stock_asc' | 'stock_desc';

export interface ProductCategory {
  name: string;
  products: number;
}

export type ProductLabelType = 'category' | 'brand';

export interface ProductLabel extends ProductCategory {
  /** La marca por defecto no se renombra ni elimina. */
  is_default: boolean;
}

/** Marca que llevan los productos nuevos si no se elige otra. */
export const DEFAULT_BRAND = 'Genérico';

export type ProductStockFilter = 'all' | 'controlled' | 'unlimited' | 'unconfigured' | 'out';

export interface AdminProduct extends ProductBase {
  active: boolean;
  cost_cents: number | null;
  cost_usd_cents?: number | null;
  retail_usd_cents?: number | null;
  wholesale_usd_cents?: number | null;
  pricing_version?: number;
  usd_linked?: boolean;
  price_status?: ProductPriceStatus;
  prices_updated_at?: string | null;
  /** Solo si se pidió el listado con una sucursal. */
  stock?: ProductStockSummary;
}

export interface AdminProductPayload {
  /** Solo al crear: stock de una sucursal, guardado junto con el producto. */
  initial_stock?: { branch_id: number; units: number };
  sku: string;
  /** Si no se envía, el producto conserva los que tenía. */
  barcodes?: string[];
  factory_code: string | null;
  name: string;
  description: string | null;
  category: string | null;
  brand: string | null;
  pricing_mode?: 'usd' | 'legacy_bs';
  pricing_version?: number;
  cost_usd_cents?: number | null;
  retail_usd_cents?: number | null;
  wholesale_usd_cents?: number | null;
  /** Importes en Bs fijados a mano: reemplazan al cálculo y no cambian con el tipo de cambio. */
  cost_fixed_cents?: number;
  retail_fixed_cents?: number;
  wholesale_fixed_cents?: number;
  cost_cents?: number | null;
  retail_cents?: number | null;
  wholesale_cents?: number | null;
  wholesale_min_units?: number;
  image_urls: string[];
  sell_unit: boolean;
  sell_dozen: boolean;
  sell_box: boolean;
  units_per_box: number | null;
  active: boolean;
}

export interface UploadProductImageResponse {
  url: string;
  filename: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  current_page: number;
  per_page: number;
  total: number;
  last_page: number;
}

// ============================================================================
// Sprint 03 — Inventario por Producto y Sucursal
// ============================================================================

export type InventoryModeFilter = 'all' | 'controlled' | 'unlimited' | 'unconfigured';

export interface BranchInventoryItem {
  branch_id: number;
  product_id: number;
  sku: string;
  name: string;
  active: boolean;
  configured: boolean;
  mode: StockMode | null;
  units: number | null;
  label: string;
}

export interface ProductBranchStock {
  branch_id: number;
  product_id: number;
  configured: boolean;
  mode: StockMode | null;
  units: number | null;
  label: string;
}

export type ConfigureStockPayload =
  | {
      mode: 'controlled';
      physical_units: number;
      reason: string;
    }
  | {
      mode: 'unlimited';
      reason: string;
    };

export type ChangeStockModePayload =
  | {
      mode: 'controlled';
      physical_units: number;
      reason: string;
    }
  | {
      mode: 'unlimited';
      reason: string;
    };

export type ManualMovementType = 'entry' | 'adjustment' | 'count';

export type InventoryMovementType =
  | 'initial'
  | 'entry'
  | 'adjustment'
  | 'count'
  | 'mode_change'
  | 'transfer_in'
  | 'transfer_out'
  | 'sale'
  | 'sale_return';

export interface CreateInventoryMovementPayload {
  type: ManualMovementType;
  quantity: number;
  reason: string;
}

export interface InventoryMovementRecord {
  id: number;
  branch_id: number;
  product_id: number;
  user_id: number;
  user_name?: string | null;
  sale_id: number | null;
  type: InventoryMovementType;
  reason: string;
  mode_before: StockMode | null;
  mode_after: StockMode | null;
  units_before: number | null;
  units_after: number | null;
  delta_units: number | null;
  quantity_units: number | null;
  created_at: string;
}

export interface ProductHistoricalSaleRecord {
  sale_line_id: number;
  sale_id: number;
  register_session_id: number;
  user_id: number;
  user_name?: string | null;
  register_name?: string | null;
  register_id: number;
  sku: string;
  name: string;
  units: number;
  unit_price_cents: number;
  subtotal_cents: number;
  payment_method: string;
  created_at: string;
}

export interface StockModeChangeRecord {
  id: number;
  branch_id: number;
  product_id: number;
  user_id: number;
  user_name?: string | null;
  previous_mode: StockMode;
  new_mode: StockMode;
  physical_units: number | null;
  created_at: string;
}

// ============================================================================
// Sprint 04 — Punto de Venta (POS), Sesiones de Caja, Movimientos y Cierres
// ============================================================================

export type ProductPresentation = 'unit' | 'dozen' | 'box';

export interface PosCartLineInput {
  sku: string;
  presentation: ProductPresentation;
  quantity: number;
  apply_discount?: boolean;
}

export interface QuoteLine {
  product_id: number;
  sku: string;
  name: string;
  units: number;
  base_unit_price_cents?: number;
  discount_percent?: number;
  discount_cents?: number;
  unit_price_cents: number;
  subtotal_cents: number;
  /** En un cambio: mismo producto, al precio que el cliente ya pagó. */
  paid_price?: boolean;
  price_tier?: 'retail' | 'wholesale';
  wholesale_min_units?: number;
  retail_cents?: number | null;
  wholesale_cents?: number | null;
  stock_mode: StockMode;
  stock_units: number | null;
  stock_label: string;
}

export interface QuoteResponse {
  lines: QuoteLine[];
  subtotal_before_discount_cents?: number;
  discount_cents?: number;
  total_cents: number;
}

export interface CreateSalePayload {
  session_id: number;
  payment_method: 'cash' | 'card';
  received_cents: number;
  items: PosCartLineInput[];
}

export interface CreateSaleResponse {
  sale_id: number;
  payment_method?: 'cash' | 'card';
  total_cents: number;
  discount_cents?: number;
  card_amount_cents?: number | null;
  received_cents: number;
  change_cents: number;
}

export interface IdempotentResult<T> {
  data: T;
  replayed: boolean;
}

export interface RegisterSessionDetail {
  id: number;
  branch_id: number;
  register_id: number;
  register_name: string;
  user_id: number;
  opening_cents: number;
  opened_at: string;
  closed_at: string | null;
  cash_sales_cents: number;
  card_sales_cents?: number;
  qr_sales_cents: number;
  cash_in_cents: number;
  cash_out_cents: number;
  expected_cash_cents: number | null;
  counted_cents: number | null;
  difference_cents: number | null;
}

export type SessionStatusFilter = 'all' | 'open' | 'closed';

export interface RegisterSessionListItem {
  id: number;
  register_id: number;
  register_name: string;
  user_id: number;
  user_name?: string;
  opened_at: string;
  closed_at: string | null;
  /** Códigos QR generados en el turno. */
  qr_count?: number;
}

export type CashMovementType = 'in' | 'out';

export interface CashMovementRecord {
  id: number;
  register_session_id: number;
  user_id: number;
  type: CashMovementType;
  amount_cents: number;
  reason: string;
  created_at: string;
}

export interface CreateCashMovementPayload {
  type: CashMovementType;
  amount_cents: number;
  reason: string;
}

export interface CreateCashMovementResponse {
  movement_id: number;
}

export interface SessionSaleRecord {
  id: number;
  register_session_id: number;
  subtotal_before_discount_cents?: number | null;
  discount_cents?: number;
  discount_user_id?: number | null;
  total_cents: number;
  cash_amount_cents?: number | null;
  qr_amount_cents?: number | null;
  card_amount_cents?: number | null;
  received_cents: number | null;
  change_cents: number | null;
  payment_method: string;
  created_at: string;
  /** Parte pagada con productos devueltos en un cambio. */
  credit_cents?: number;
  return_status?: SaleReturnStatus;
  returned_cents?: number;
}

/** null: nadie devolvió nada de esa venta. */
export type SaleReturnStatus = 'partial' | 'returned' | 'voided' | null;
/** exchange: devuelve productos y se lleva otros; solo se mueve la diferencia. */
export type SaleReturnKind = 'void' | 'return' | 'exchange';
/** external: transferencia o terminal; se anota sin tocar ninguna caja. */
export type RefundMethod = 'cash' | 'external';

export interface BranchSaleRecord {
  id: number;
  total_cents: number;
  payment_method: string;
  created_at: string;
  register_name: string;
  cashier_name: string;
  return_status: SaleReturnStatus;
  returned_cents: number;
}

export interface SaleReturnRecord {
  id: number;
  kind: SaleReturnKind;
  /** none: un cambio sin dinero que devolver. */
  refund_method: RefundMethod | 'none';
  /** Valor de los productos devueltos. */
  total_cents: number;
  /** Dinero entregado; en un cambio puede ser menor que total_cents. */
  refund_cents?: number;
  new_sale_id?: number | null;
  reason: string;
  user_name: string;
  register_session_id: number | null;
  created_at: string;
  lines: { sale_line_id: number; name: string; units: number; amount_cents: number; restocked: boolean }[];
}

export interface CreateSaleReturnPayload {
  kind: SaleReturnKind;
  /** En un cambio, null salvo que haya diferencia a favor del cliente. */
  refund_method: RefundMethod | null;
  register_session_id: number | null;
  reason: string;
  /** Solo al devolver productos; al anular se revierte todo. */
  items?: { sale_line_id: number; units: number; restock: boolean }[];
  /** Solo en un cambio: lo que se lleva, el total visto y cómo paga la diferencia si le toca pagar. */
  new_items?: PosCartLineInput[];
  expected_total_cents?: number;
  payment_method?: 'cash' | 'card' | null;
  received_cents?: number | null;
}

export interface CreateSaleReturnResponse {
  return_id: number;
  sale_id: number;
  kind: SaleReturnKind;
  refund_method: RefundMethod | 'none';
  total_cents: number;
  refund_cents?: number;
  new_sale_id?: number | null;
  charged_cents?: number;
  change_cents?: number;
}

export interface SaleDetailLine {
  id?: number;
  returned_units?: number;
  product_id: number;
  sku: string;
  name: string;
  units: number;
  base_unit_price_cents?: number | null;
  discount_percent?: number;
  discount_cents?: number;
  discount_user_id?: number | null;
  unit_price_cents: number;
  subtotal_cents: number;
}

export interface SaleDetailResponse {
  id: number;
  register_session_id: number;
  subtotal_before_discount_cents?: number | null;
  discount_cents?: number;
  discount_user_id?: number | null;
  discount_user_name?: string | null;
  total_cents: number;
  cash_amount_cents?: number | null;
  qr_amount_cents?: number | null;
  card_amount_cents?: number | null;
  received_cents: number | null;
  change_cents: number | null;
  payment_method: string;
  created_at: string;
  branch_name?: string | null;
  register_name?: string | null;
  cashier_name?: string | null;
  branch_id?: number | null;
  return_status?: SaleReturnStatus;
  returned_cents?: number;
  returns?: SaleReturnRecord[];
  /** Parte pagada con productos devueltos en un cambio. */
  credit_cents?: number;
  exchanged_from_sale_id?: number | null;
  lines: SaleDetailLine[];
}

// ============================================================================
// Sprint 06 — Reportes por Sucursal
// ============================================================================

export interface BranchSalesReportRow {
  sale_date: string;
  register_id: number;
  register_name: string;
  cashier_id: number;
  cashier_name: string;
  sales_count: number;
  discount_cents?: number;
  cash_cents?: number;
  card_cents?: number;
  qr_cents?: number;
  total_cents: number;
  returned_cents?: number;
}

export interface BranchSalesReportResponse {
  branch_id: number;
  from: string;
  to: string;
  timezone: string;
  summary: {
    sales_count: number;
    discount_cents?: number;
    cash_cents?: number;
    card_cents?: number;
    qr_cents?: number;
    total_cents: number;
    returns_count?: number;
    returned_cents?: number;
    net_cents?: number;
  };
  details: PaginatedResponse<BranchSalesReportRow>;
}

export interface BranchProductsReportRow {
  sku: string;
  /** Nombre con el que se vendió (instantánea de la línea de venta). */
  name?: string | null;
  product_count: number;
  units: number;
  discount_cents?: number;
  total_cents: number;
  returned_units?: number;
  returned_cents?: number;
}

export interface BranchProductsReportResponse {
  branch_id: number;
  from: string;
  to: string;
  timezone: string;
  summary: {
    units: number;
    discount_cents?: number;
    total_cents: number;
    returned_units?: number;
    returned_cents?: number;
  };
  details: PaginatedResponse<BranchProductsReportRow>;
}

export type CashReportEventType =
  | 'opening'
  | 'cash_sale'
  | 'card_sale'
  | 'qr_sale'
  | 'in'
  | 'out'
  | 'closing';

export interface CashReportBucketSummary {
  count: number;
  known_amount_cents: number;
  unknown_amount_count: number;
}

export interface CashReportClosingSummary extends CashReportBucketSummary {
  known_difference_cents: number;
  unknown_difference_count: number;
  unknown_expected_count: number;
}

export interface CashReportEventRow {
  event_id: number;
  event_type: CashReportEventType;
  occurred_at: string;
  session_id: number;
  register_id: number;
  register_name: string;
  cashier_id: number;
  cashier_name: string;
  actor_id: number;
  actor_name: string;
  amount_cents: number | null;
  expected_cents: number | null;
  difference_cents: number | null;
  reason: string | null;
}

export interface BranchCashReportResponse {
  branch_id: number;
  from: string;
  to: string;
  timezone: string;
  summary: {
    opening: CashReportBucketSummary;
    cash_sale: CashReportBucketSummary;
    card_sale?: CashReportBucketSummary;
    qr_sale?: CashReportBucketSummary;
    in: CashReportBucketSummary;
    out: CashReportBucketSummary;
    closing: CashReportClosingSummary;
  };
  events: PaginatedResponse<CashReportEventRow>;
}

export interface BranchInventoryMovementReportRow {
  id: number;
  branch_id: number;
  product_id: number;
  sku: string;
  product_name: string;
  user_id: number;
  user_name: string;
  sale_id: number | null;
  type: InventoryMovementType;
  reason: string;
  mode_before: StockMode | null;
  mode_after: StockMode | null;
  delta_units: number | null;
  quantity_units: number | null;
  units_before: number | null;
  units_after: number | null;
  created_at: string;
}

export interface BranchInventoryMovementsReportResponse {
  branch_id: number;
  from: string;
  to: string;
  timezone: string;
  movements: PaginatedResponse<BranchInventoryMovementReportRow>;
}

// ============================================================================
// Pagos QR e Incidencias Administrativas QR — Fase UI-09 (INTEGRACION_FRONTEND_QR.md)
// ============================================================================

export type QrAttemptStatus =
  | 'prepared'
  | 'generating'
  | 'pending'
  | 'unknown'
  | 'review'
  | 'completed'
  | 'cancelled';

export interface QrAttemptSnapshotLine {
  product_id?: number;
  sku: string;
  name?: string;
  presentation?: ProductPresentation;
  quantity?: number;
  units: number;
  base_unit_price_cents?: number;
  discount_percent?: number;
  discount_cents?: number;
  unit_price_cents: number;
  subtotal_cents: number;
}

export interface CreateQrAttemptPayload {
  session_id: number;
  items: PosCartLineInput[];
  cash_amount_cents?: number;
}

export interface CreateQrAttemptResponse {
  id: string;
  status: QrAttemptStatus;
  payment_mode?: 'qr' | 'mixed';
  sale_total_cents?: number;
  cash_amount_cents?: number;
  total_cents: number;
  currency: string;
}

export interface QrAttemptGenerateResponse {
  id: string;
  status: QrAttemptStatus;
  issue_code: string | null;
  image_available: boolean;
  expires_at: string | null;
}

export interface QrAttemptCheckResponse {
  id: string;
  status: QrAttemptStatus;
  issue_code: string | null;
  bank_payment_confirmed: boolean;
  bank_reported_paid: boolean;
  sale_id: number | null;
}

export interface QrAttemptCancelResponse {
  id: string;
  status: QrAttemptStatus;
}

export interface QrPayerInfo {
  sender_name: string | null;
  sender_bank_code: string | null;
  sender_bank_name: string | null;
  sender_account_masked: string | null;
  payment_date: string | null;
  payment_time: string | null;
  transaction_id: string | null;
}

export interface QrAttemptRecord {
  id?: number;
  public_id: string;
  branch_id: number;
  register_id?: number;
  register_session_id: number;
  user_id: number;
  commercial_reference?: string | null;
  bank_qr_id?: string | null;
  status: QrAttemptStatus;
  payment_mode?: 'qr' | 'mixed';
  sale_total_cents?: number;
  cash_amount_cents?: number;
  total_cents: number;
  currency: string;
  issue_code: string | null;
  cart_snapshot: QrAttemptSnapshotLine[] | { lines?: QrAttemptSnapshotLine[]; items?: PosCartLineInput[] } | null;
  expires_at: string | null;
  last_checked_at?: string | null;
  created_at: string;
  updated_at?: string;
  bank_payment_confirmed?: boolean;
  bank_reported_paid?: boolean;
  payer_info?: QrPayerInfo | null;
  sale?: { id: number; qr_payment_attempt_id?: number } | null;
}

export interface QrAttemptEventRecord {
  id: number;
  qr_payment_attempt_id?: number;
  user_id: number | null;
  event: string;
  from_status: QrAttemptStatus | null;
  to_status: QrAttemptStatus | null;
  reason: string | null;
  created_at: string;
}

export interface AdminQrIncidentDetailResponse {
  attempt: QrAttemptRecord;
  sale_id: number | null;
  bank_reported_paid: boolean;
  bank_payment_confirmed: boolean;
  reference_verified: boolean;
  events: PaginatedResponse<QrAttemptEventRecord>;
}

export interface AdminQrIncidentRetryPayload {
  reason: string;
}

export interface AdminQrIncidentRetryResponse {
  id: string;
  status: QrAttemptStatus;
  issue_code: string | null;
  sale_id: number | null;
}

export type AppScreen =
  | 'dashboard'
  | 'pos'
  | 'qr-payments'
  | 'workstation'
  | 'cash-sessions'
  | 'sales'
  | 'catalog-products'
  | 'inventory'
  | 'admin-receipts'
  | 'admin-stock-count'
  | 'admin-transfers'
  | 'admin-reports'
  | 'admin-products'
  | 'admin-exchange-rates'
  | 'admin-bulk-prices'
  | 'admin-product-labels'
  | 'admin-catalog-imports'
  | 'admin-qr-incidents'
  | 'admin-print'
  | 'admin-bank-settings'
  | 'admin-users'
  | 'admin-assignments'
  | 'admin-branches'
  | 'admin-registers'
  | 'admin-audit-log';

// ============================================================================
// Caja — campos nuevos del contrato QA (pueden faltar en servidores antiguos)
// ============================================================================

/** Venta en efectivo con el total que vio la cajera; si no coincide el servidor responde 409 PRICE_CHANGED. */
export interface CreateSaleWithExpectedTotalPayload extends CreateSalePayload {
  expected_total_cents?: number;
}

/** Detalle de sesión con la justificación de diferencia y el cierre forzado. */
export interface RegisterSessionDetailExtended extends RegisterSessionDetail {
  difference_note?: string | null;
  forced_close?: boolean;
  close_reason?: string | null;
}

// ============================================================================
// Tipos de cambio comerciales y Precios USD — Importadora Cabana
// ============================================================================

export type ExchangeRateType = 'purchase' | 'retail' | 'wholesale';
export type ProductPriceStatus = 'unpriced' | 'incomplete' | 'configured';

export interface ExchangeRateInfo {
  rate_type: ExchangeRateType;
  label: string;
  rate_scaled: number;
  rate_decimal: string;
  updated_at: string | null;
  updated_by_user_id: number | null;
  updated_by_user_name: string | null;
  linked_products_count: number;
}

export interface ExchangeRatesMap {
  purchase: ExchangeRateInfo;
  retail: ExchangeRateInfo;
  wholesale: ExchangeRateInfo;
}

export interface MinWholesaleMarginInfo {
  margin_cents: number;
  margin_decimal: string;
  updated_at: string | null;
  updated_by_user_id: number | null;
  updated_by_user_name: string | null;
  floored_products_count: number;
}

export interface ExchangeRateHistoryRecord {
  id: number;
  batch_id: string | null;
  rate_type: ExchangeRateType | 'min_wholesale_margin';
  rate_label: string;
  unit?: 'Bs/USD' | 'Bs';
  previous_rate_scaled: number | null;
  previous_rate_decimal: string | null;
  new_rate_scaled: number;
  new_rate_decimal: string;
  affected_products_count: number;
  user_id: number | null;
  user_name: string;
  note: string | null;
  created_at: string | null;
}

export interface ExchangeRatesOverviewResponse {
  rates: ExchangeRatesMap;
  min_wholesale_margin?: MinWholesaleMarginInfo;
  catalog_summary: {
    total_products: number;
    usd_linked_products: number;
    legacy_or_unpriced_products: number;
  };
  history: PaginatedResponse<ExchangeRateHistoryRecord>;
}

export interface ExchangeRatesPayload {
  purchase_rate: string;
  retail_rate: string;
  wholesale_rate: string;
  min_wholesale_margin_bs?: string;
  note?: string | null;
  expected_previous_scaled?: Record<ExchangeRateType, number>;
  expected_previous_margin_cents?: number | null;
}

export interface ExchangeRatePreviewSample {
  product_id: number;
  sku: string;
  name: string;
  usd_cents: number;
  previous_bs_cents: number;
  new_bs_cents: number;
}

export interface ExchangeRatePreviewItem {
  rate_type: ExchangeRateType;
  label: string;
  changed: boolean;
  previous_rate_scaled: number;
  previous_rate_decimal: string;
  new_rate_scaled: number;
  new_rate_decimal: string;
  affected_products_count: number;
  samples: ExchangeRatePreviewSample[];
}

export interface MinWholesaleMarginPreviewItem {
  changed: boolean;
  label: string;
  previous_margin_cents: number;
  previous_margin_decimal: string;
  new_margin_cents: number;
  new_margin_decimal: string;
  affected_products_count: number;
  samples: ExchangeRatePreviewSample[];
}

export interface ExchangeRatesPreviewResponse {
  has_changes: boolean;
  changed_types: ExchangeRateType[];
  margin_changed?: boolean;
  total_distinct_affected_products: number;
  wholesale_above_retail_warnings_count?: number;
  expected_previous_scaled?: Record<ExchangeRateType, number>;
  expected_previous_margin_cents?: number;
  rates: Record<ExchangeRateType, ExchangeRatePreviewItem>;
  margin_change?: MinWholesaleMarginPreviewItem;
}

export interface UpdateExchangeRatesResponse extends ExchangeRatesOverviewResponse {
  batch_id: string;
  updated_types: Array<ExchangeRateType | 'min_wholesale_margin'>;
  affected_by_type: Record<ExchangeRateType, number>;
  affected_by_margin?: number;
  total_distinct_updated_products: number;
}

export type BulkPriceStatusFilter = 'all' | 'unpriced' | 'incomplete' | 'configured';

export interface AdminBulkPricesQuery {
  name?: string;
  sku?: string;
  factory_code?: string;
  category?: string;
  price_status?: BulkPriceStatusFilter;
  page?: number;
  per_page?: 20 | 50 | 100;
}

export interface AdminBulkPricesListResponse {
  products: PaginatedResponse<AdminProduct>;
  categories: string[];
  rates: ExchangeRatesMap;
  min_wholesale_margin?: MinWholesaleMarginInfo;
  status_counts: {
    all: number;
    unpriced: number;
    incomplete: number;
    configured: number;
  };
}

export interface BulkPriceUpdateItemPayload {
  product_id: number;
  expected_pricing_version: number;
  cost_usd_cents: number | null;
  retail_usd_cents: number | null;
  wholesale_usd_cents: number | null;
  cost_fixed_cents?: number;
  retail_fixed_cents?: number;
  wholesale_fixed_cents?: number;
}

export interface BulkPriceUpdateResponse {
  batch_id: string;
  updated_count: number;
  products: AdminProduct[];
}

export interface BulkPriceConflictItem {
  product_id: number;
  sku: string;
  name: string;
  expected_pricing_version: number;
  current_pricing_version: number;
  current_product: AdminProduct;
}

export type PriceExcelFieldAction = 'keep' | 'set' | 'clear';

export interface PriceExcelSnapshotValues {
  cost_usd_cents: number | null;
  retail_usd_cents: number | null;
  wholesale_usd_cents: number | null;
  cost_cents: number | null;
  retail_cents: number | null;
  wholesale_cents: number | null;
}

export interface PriceExcelPreviewRow {
  excel_row: number;
  sku: string;
  product_id: number | null;
  product_name: string | null;
  expected_pricing_version: number | null;
  status: 'ready' | 'unchanged' | 'error';
  errors: string[];
  cost_action: PriceExcelFieldAction;
  retail_action: PriceExcelFieldAction;
  wholesale_action: PriceExcelFieldAction;
  current: PriceExcelSnapshotValues;
  proposed: PriceExcelSnapshotValues;
}

export interface PriceExcelPreviewResponse {
  summary: {
    total_rows: number;
    ready_to_update: number;
    unchanged: number;
    errors: number;
    duplicate_rows: number;
    missing_products: number;
  };
  can_confirm: boolean;
  rates: ExchangeRatesMap;
  min_wholesale_margin?: MinWholesaleMarginInfo;
  rows: PriceExcelPreviewRow[];
}

export interface PriceExcelConfirmItemPayload {
  product_id: number;
  sku: string;
  expected_pricing_version: number;
  cost_action: PriceExcelFieldAction;
  retail_action: PriceExcelFieldAction;
  wholesale_action: PriceExcelFieldAction;
  cost_usd_cents: number | null;
  retail_usd_cents: number | null;
  wholesale_usd_cents: number | null;
}

export interface PriceExcelConfirmResponse {
  batch_id: string;
  updated_count: number;
}

export type PriceAuditSource =
  | 'individual'
  | 'bulk_grid'
  | 'excel_import'
  | 'exchange_rate'
  | 'imported_zero_cleanup'
  | 'pos_quick';

export interface ProductPriceAuditRecord {
  id: number;
  product_id: number;
  sku: string;
  product_name: string;
  user_id: number | null;
  user_name: string;
  source: PriceAuditSource;
  batch_id: string | null;
  old_values: PriceExcelSnapshotValues;
  new_values: PriceExcelSnapshotValues;
  exchange_rates_snapshot: Record<string, unknown> | null;
  created_at: string | null;
}

// ============================================================================
// Recepción de mercadería (contenedores y pedidos)
// ============================================================================

export interface PurchaseReceiptSummary {
  id: number;
  branch_id: number;
  supplier: string | null;
  container: string | null;
  document: string | null;
  note: string | null;
  /** manual: registrada aquí; migrated: historial del sistema anterior (no movió stock). */
  source: 'manual' | 'migrated' | string;
  total_units: number;
  total_cost_cents: number | null;
  line_count: number;
  user_name: string | null;
  received_at: string;
}

export interface PurchaseReceiptLine {
  product_id: number;
  sku: string;
  name: string;
  units: number;
  unit_cost_cents: number | null;
  image_url: string | null;
}

export interface PurchaseReceiptDetail extends PurchaseReceiptSummary {
  lines: PurchaseReceiptLine[];
}

export interface PurchaseReceiptList extends PaginatedResponse<PurchaseReceiptSummary> {
  totals: { receipts: number; units: number; containers: number };
}

export interface CreatePurchaseReceiptPayload {
  supplier: string | null;
  container: string | null;
  document: string | null;
  note: string | null;
  update_cost: boolean;
  lines: Array<{ sku: string; units: number; unit_cost_cents: number | null }>;
}


// ============================================================================
// Bitácora — quién cambió qué y cuándo
// ============================================================================

export type AuditCategory = 'products' | 'users' | 'access' | 'branches' | 'cash' | 'receipts' | 'bank';

export interface AuditChange {
  field: string;
  from: string | number | boolean | string[] | null;
  to: string | number | boolean | string[] | null;
}

export interface AuditLogEntry {
  id: number;
  /** UTC "Y-m-d H:i:s". */
  created_at: string;
  user_id: number | null;
  user_name: string | null;
  action: string;
  subject_type: string | null;
  subject_id: number | null;
  subject_label: string | null;
  branch_id: number | null;
  branch_name: string | null;
  changes: AuditChange[];
  meta: Record<string, string | number | boolean | null>;
  ip: string | null;
}

export interface AuditLogParams {
  q?: string;
  category?: AuditCategory | '';
  userId?: number | null;
  branchId?: number | null;
  from?: string;
  to?: string;
  page?: number;
  perPage?: number;
}

// ============================================================================
// Panel, conteo físico y traslados
// ============================================================================

export interface BranchAttention {
  qr_to_review: number;
  out_of_stock: number;
  /** Agotados que se vendieron en los últimos 30 días. */
  out_of_stock_selling: number;
  /** Cierres con diferencia en los últimos 7 días. */
  cash_differences: { count: number; total_cents: number };
  /** Cajas abiertas desde un día anterior. */
  stale_open_sessions: number;
}

export interface StockCountPayload {
  product_id: number;
  units: number;
  /** Stock que se mostró al contar; null si no estaba configurado. */
  expected_units: number | null;
}

export interface StockCountPendingRow {
  product_id: number;
  sku: string;
  name: string;
  category: string | null;
  image_url: string | null;
  units: number | null;
}

export interface StockCountRecentRow {
  id: number;
  product_id: number;
  sku: string;
  name: string;
  user_name: string;
  units_before: number | null;
  units_after: number;
  created_at: string;
}

export interface StockCountProgress {
  since: string;
  total: number;
  counted: number;
  recent: StockCountRecentRow[];
  pending: PaginatedResponse<StockCountPendingRow>;
}

export interface StockTransferSummary {
  id: number;
  from_branch_id: number;
  from_branch_name: string;
  to_branch_id: number;
  to_branch_name: string;
  user_name: string;
  note: string | null;
  total_units: number;
  line_count: number;
  created_at: string;
}

export interface StockTransferDetail extends StockTransferSummary {
  lines: Array<{ product_id: number; sku: string; name: string; units: number; image_url: string | null }>;
}

export interface CreateStockTransferPayload {
  to_branch_id: number;
  note: string | null;
  lines: Array<{ sku: string; units: number }>;
}

// ============================================================================
// Asignación rápida de precio USD desde POS
// ============================================================================

export interface PosQuickPricePreviewResponse {
  unit_usd_cents: number;
  unit_usd_decimal: string | null;
  cost_cents?: number;
  retail_cents: number;
  wholesale_cents: number;
  purchase_rate_decimal?: string;
  retail_rate_decimal: string;
  wholesale_rate_decimal: string;
}

export interface AssignPosQuickPricePayload {
  branch_id: number;
  session_id?: number | null;
  unit_usd_cents: number;
}

export interface AssignPosQuickPriceResponse {
  product: BranchCatalogProduct;
}

export interface PosQuickPriceGlobalSettingResponse {
  enabled: boolean;
  updated_at: string | null;
  updated_by_user_id: number | null;
  updated_by_user_name: string | null;
}
