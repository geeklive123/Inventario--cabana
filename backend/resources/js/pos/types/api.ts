export type UserRole = 'admin' | 'cashier';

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
  role: UserRole;
  active: boolean;
  branch_ids: number[];
  /** Solo cajeras: si ya tiene PIN para entrar desde un equipo autorizado. */
  has_pin?: boolean;
}

export interface CreateUserPayload {
  name: string;
  email: string;
  role: UserRole;
  password: string;
}

export interface UpdateUserPayload {
  name: string;
  email: string;
  role: UserRole;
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
  factory_code: string | null;
  name: string;
  description: string | null;
  category: string | null;
  brand: string | null;
  image_urls: string[];
  retail_cents: number;
  wholesale_cents: number;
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
  stock_mode: StockMode;
  stock_units: number | null;
  stock_label: string;
  stock_configured: boolean;
}

export interface AdminProduct extends ProductBase {
  active: boolean;
  cost_cents: number | null;
}

export interface AdminProductPayload {
  sku: string;
  factory_code: string | null;
  name: string;
  description: string | null;
  category: string | null;
  brand: string | null;
  cost_cents: number | null;
  retail_cents: number;
  wholesale_cents: number;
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
  | 'sale';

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
}

export interface QuoteLine {
  product_id: number;
  sku: string;
  name: string;
  units: number;
  unit_price_cents: number;
  subtotal_cents: number;
  price_tier?: 'retail' | 'wholesale';
  wholesale_min_units?: number;
  retail_cents?: number;
  wholesale_cents?: number;
  stock_mode: StockMode;
  stock_units: number | null;
  stock_label: string;
}

export interface QuoteResponse {
  lines: QuoteLine[];
  total_cents: number;
}

export interface CreateSalePayload {
  session_id: number;
  payment_method: 'cash';
  received_cents: number;
  items: PosCartLineInput[];
}

export interface CreateSaleResponse {
  sale_id: number;
  total_cents: number;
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
  opened_at: string;
  closed_at: string | null;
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
  total_cents: number;
  received_cents: number | null;
  change_cents: number | null;
  payment_method: string;
  created_at: string;
}

export interface SaleDetailLine {
  product_id: number;
  sku: string;
  name: string;
  units: number;
  unit_price_cents: number;
  subtotal_cents: number;
}

export interface SaleDetailResponse {
  id: number;
  register_session_id: number;
  total_cents: number;
  received_cents: number | null;
  change_cents: number | null;
  payment_method: string;
  created_at: string;
  lines: SaleDetailLine[];
}

// ============================================================================
// Sprint 05 — Migración de Productos: Vista Previa y Conciliación (Solo Admin)
// ============================================================================

export type ImportRowClassification = 'new' | 'exact_match' | 'conflict';
export type ImportReviewFilter = 'code' | 'price' | 'presentation' | 'image' | 'stock';
export type ImportMatchRelation = 'exact' | 'collation' | 'possible_spaces';

export interface CatalogImportBatch {
  id: number;
  source_name: string;
  source_sha256: string | null;
  staging_sha256: string | null;
  status: string;
  created_by: number | null;
  created_at: string;
}

export interface StageCatalogImportResponse {
  id: number;
  reused: boolean;
  status: string;
  rows: number;
}

export interface ImportCollationInfo {
  name: string;
  verified: boolean;
}

export interface CatalogImportSummary {
  rows: number;
  new: number;
  exact_match: number;
  conflict: number;
  code_review: number;
  price_review: number;
  presentation_review: number;
  image_review: number;
  stock_pending: number;
}

export interface ImportCatalogMatch {
  id: number;
  sku: string;
  name: string;
  factory_code: string | null;
  retail_cents: number;
  wholesale_cents: number;
  relation: ImportMatchRelation;
}

export interface ImportStockCandidate {
  source_branch: string;
  quantity_text: string;
}

export interface ImportRowReview {
  prices: {
    issues: string[];
    public: string | number | null;
    wholesale: string | number | null;
    cost: string | number | null;
    vip: string | number | null;
    offer: string | number | null;
  };
  presentations: {
    issues: string[];
    unit: boolean;
    dozen: boolean;
    box: boolean;
    units_per_box: number | string | null;
  };
  images: {
    issues: string[];
    raw: string;
  };
  stock: {
    issues: string[];
    raw: string;
    total: number | string | null;
    candidates: ImportStockCandidate[];
  };
}

export interface CatalogImportPreviewRow {
  id: number;
  source_row: number;
  sku: string;
  classification: ImportRowClassification;
  matches: ImportCatalogMatch[];
  conflicts: string[];
  code_warnings: string[];
  code_related_source_rows: number[];
  code_related_products: Array<{ id: number; sku: string }>;
  source_conflict_rows: number[];
  source_conflict_count: number;
  source_issues: string[];
  review: ImportRowReview;
  raw: Record<string, unknown>;
  proposal_events?: number;
}

export interface CatalogImportPreviewResponse {
  batch: CatalogImportBatch;
  collation: ImportCollationInfo;
  catalog_sha256: string;
  result_sha256: string;
  summary: CatalogImportSummary;
  generated_at: string;
  data: CatalogImportPreviewRow[];
  current_page: number;
  per_page: number;
  total_filtered: number;
  last_page: number;
}

export interface ImportStockProposalEvent {
  id: number;
  branch_id: number;
  user_id: number | null;
  quantity_units: number | null;
  note: string;
  created_at: string;
}

export interface CatalogImportRowDetail extends CatalogImportPreviewRow {
  proposals: ImportStockProposalEvent[];
}

export interface CatalogImportRowDetailResponse {
  batch: CatalogImportBatch;
  collation: ImportCollationInfo;
  row: CatalogImportRowDetail;
}

export interface SaveStockProposalPayload {
  quantity_units: number | null;
  note: string;
}

export interface SaveStockProposalResponse {
  id: number;
  reused: boolean;
  status: 'pending_review';
}

export interface CatalogImportReportRecord {
  id: number;
  catalog_import_id: number;
  user_id: number | null;
  catalog_sha256: string;
  result_sha256: string;
  collation_name: string;
  collation_verified: boolean;
  summary: CatalogImportSummary;
  created_at: string;
}

export interface SaveCatalogImportReportResponse {
  id: number;
  reused: boolean;
  status: 'preview';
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
  total_cents: number;
}

export interface BranchSalesReportResponse {
  branch_id: number;
  from: string;
  to: string;
  timezone: string;
  summary: {
    sales_count: number;
    total_cents: number;
  };
  details: PaginatedResponse<BranchSalesReportRow>;
}

export interface BranchProductsReportRow {
  sku: string;
  product_count: number;
  units: number;
  total_cents: number;
}

export interface BranchProductsReportResponse {
  branch_id: number;
  from: string;
  to: string;
  timezone: string;
  summary: {
    units: number;
    total_cents: number;
  };
  details: PaginatedResponse<BranchProductsReportRow>;
}

export type CashReportEventType = 'opening' | 'cash_sale' | 'in' | 'out' | 'closing';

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
  unit_price_cents: number;
  subtotal_cents: number;
}

export interface CreateQrAttemptPayload {
  session_id: number;
  items: PosCartLineInput[];
}

export interface CreateQrAttemptResponse {
  id: string;
  status: QrAttemptStatus;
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

export interface QrAttemptRecord {
  id?: number;
  public_id: string;
  branch_id: number;
  register_id?: number;
  register_session_id: number;
  user_id: number;
  status: QrAttemptStatus;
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
  | 'workstation'
  | 'cash-sessions'
  | 'catalog-products'
  | 'inventory'
  | 'admin-receipts'
  | 'admin-reports'
  | 'admin-products'
  | 'admin-catalog-imports'
  | 'admin-qr-incidents'
  | 'admin-bank-settings'
  | 'admin-users'
  | 'admin-assignments'
  | 'admin-branches'
  | 'admin-registers';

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

export interface PurchaseReceiptCorrection {
  id: number;
  reason: string;
  delta_units: number;
  user_name: string | null;
  created_at: string;
  lines: Array<{
    sku: string;
    name: string;
    units_before: number;
    units_after: number;
    cost_before_cents: number | null;
    cost_after_cents: number | null;
  }>;
}

export interface PurchaseReceiptFile {
  id: number;
  name: string;
  mime: string;
  size_bytes: number;
  is_image: boolean;
  user_name: string | null;
  url: string;
  created_at: string;
}

export interface PurchaseReceiptDetail extends PurchaseReceiptSummary {
  lines: PurchaseReceiptLine[];
  corrections?: PurchaseReceiptCorrection[];
  files?: PurchaseReceiptFile[];
}

export interface CorrectPurchaseReceiptPayload {
  reason: string;
  lines: Array<{ sku: string; units: number; unit_cost_cents?: number | null }>;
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
// Historial de cambios del producto
// ============================================================================

export interface ProductChange {
  id: number;
  /** create, update, receipt_cost */
  action: string;
  note: string | null;
  user_name: string | null;
  created_at: string;
  /** campo → [antes, después] */
  changes: Record<string, [string | number | boolean | null, string | number | boolean | null]>;
}

// ============================================================================
// Equipos autorizados y entrada con PIN
// ============================================================================

export interface DeviceStatus {
  authorized: boolean;
  name: string | null;
}

export interface PosDevice {
  id: number;
  name: string;
  is_current: boolean;
  created_by_name: string | null;
  created_at: string;
  last_used_at: string | null;
}
