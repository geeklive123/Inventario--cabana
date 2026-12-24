import type {
  AdminBulkPricesListResponse,
  AdminBulkPricesQuery,
  AdminProduct,
  AuditLogEntry,
  AuditLogParams,
  ProductBranchStockRow,
  ProductStockFilter,
  AdminProductPayload,
  AdminQrIncidentDetailResponse,
  AdminQrIncidentRetryPayload,
  AdminQrIncidentRetryResponse,
  AdminRegister,
  AdminUser,
  Branch,
  BranchCashReportResponse,
  BranchCatalogProduct,
  BranchInventoryItem,
  CreatePurchaseReceiptPayload,
  PurchaseReceiptDetail,
  PurchaseReceiptList,
  BranchInventoryMovementsReportResponse,
  BranchProductsReportResponse,
  BranchSalesReportResponse,
  BulkPriceUpdateItemPayload,
  BulkPriceUpdateResponse,
  CashMovementRecord,
  CashReportEventType,
  ChangeStockModePayload,
  CloseRegisterSessionResponse,
  ConfigureStockPayload,
  CreateCashMovementPayload,
  CreateCashMovementResponse,
  CreateInventoryMovementPayload,
  CreateQrAttemptPayload,
  CreateQrAttemptResponse,
  CreateSalePayload,
  CreateSaleResponse,
  CreateUserPayload,
  ExchangeRatesOverviewResponse,
  ExchangeRatesPayload,
  ExchangeRatesPreviewResponse,
  IdempotentResult,
  InventoryMovementRecord,
  InventoryMovementType,
  LoginResponse,
  MeResponse,
  OpenRegisterSessionResponse,
  PaginatedResponse,
  PosCartLineInput,
  PosRegister,
  PriceExcelConfirmItemPayload,
  PriceExcelConfirmResponse,
  PriceExcelPreviewResponse,
  BranchAttention,
  CreateStockTransferPayload,
  ProductCategory,
  RoleMatrix,
  UserRole,
  ProductLabel,
  ProductLabelType,
  ProductSort,
  StockCountPayload,
  StockCountProgress,
  StockTransferDetail,
  StockTransferSummary,
  ProductBranchStock,
  ProductHistoricalSaleRecord,
  ProductPriceAuditRecord,
  QrAttemptCancelResponse,
  QrAttemptCheckResponse,
  QrAttemptEventRecord,
  QrAttemptGenerateResponse,
  QrAttemptRecord,
  QuoteResponse,
  RegisterSessionDetail,
  RegisterSessionListItem,
  BranchSaleRecord,
  CreateSaleReturnPayload,
  CreateSaleReturnResponse,
  SaleDetailResponse,
  SessionSaleRecord,
  SessionStatusFilter,
  StockMode,
  StockModeChangeRecord,
  UpdateExchangeRatesResponse,
  UpdateUserPayload,
  UploadProductImageResponse,
  PosQuickPricePreviewResponse,
  AssignPosQuickPricePayload,
  AssignPosQuickPriceResponse,
  PosQuickPriceGlobalSettingResponse,
} from '../types/api';
import { ApiError, buildApiError, type LaravelErrorPayload } from './errors';
import { reportNetworkFailure } from '../utils/serverStatus';

/**
 * El token CSRF se mantiene únicamente en memoria de ejecución.
 * Según backend/CONTRATO_API.md: no debe persistirse en localStorage/sessionStorage ni compartirse.
 */
let csrfTokenMemory: string | null = null;

type UnauthorizedListener = (message: string) => void;
let unauthorizedListener: UnauthorizedListener | null = null;

export function setUnauthorizedListener(listener: UnauthorizedListener | null): void {
  unauthorizedListener = listener;
}

export function clearCsrfToken(): void {
  csrfTokenMemory = null;
}

export function getCachedCsrfToken(): string | null {
  return csrfTokenMemory;
}

export async function fetchCsrfToken(forceRefresh = false): Promise<string> {
  if (csrfTokenMemory && !forceRefresh) {
    return csrfTokenMemory;
  }

  let response: Response;
  try {
    response = await fetch('/api/csrf', {
      method: 'GET',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
      },
    });
  } catch {
    reportNetworkFailure();
    throw new ApiError(
      0,
      'No se pudo conectar con el servidor de Importadora Cabana (/api). Verifica que el servidor Laravel esté en ejecución.',
    );
  }

  if (!response.ok) {
    const payload = await safeParseJson(response);
    throw buildApiError(response.status, payload);
  }

  const data = (await response.json()) as { csrf_token?: string };
  if (!data?.csrf_token) {
    throw new ApiError(500, 'El servidor no devolvió un token CSRF válido.');
  }

  csrfTokenMemory = data.csrf_token;
  return csrfTokenMemory;
}

async function safeParseJson(response: Response): Promise<LaravelErrorPayload | null> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as LaravelErrorPayload;
  } catch {
    return null;
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  suppressUnauthorizedBroadcast?: boolean;
  isRetryAfterCsrf?: boolean;
}

export async function apiRequestWithMeta<T>(
  path: string,
  options: RequestOptions = {},
): Promise<IdempotentResult<T>> {
  const method = options.method ?? 'GET';
  const needsCsrf = method !== 'GET';

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (needsCsrf) {
    const token = await fetchCsrfToken(false);
    headers['X-CSRF-TOKEN'] = token;
  }

  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    reportNetworkFailure();
    throw new ApiError(
      0,
      'La conexión se interrumpió antes de recibir respuesta del servidor (/api). No envíes una operación nueva sin verificar o reintentar de forma segura.',
    );
  }

  // Si el token CSRF venció (419), renovarlo una sola vez y reintentar conservando la MISMA Idempotency-Key y cuerpo.
  if (response.status === 419 && needsCsrf && !options.isRetryAfterCsrf) {
    clearCsrfToken();
    await fetchCsrfToken(true);
    return apiRequestWithMeta<T>(path, { ...options, isRetryAfterCsrf: true });
  }

  if (!response.ok) {
    const payload = await safeParseJson(response);
    const apiError = buildApiError(response.status, payload);

    if (response.status === 401) {
      clearCsrfToken();
      if (!options.suppressUnauthorizedBroadcast && unauthorizedListener) {
        unauthorizedListener(apiError.message);
      }
    }

    throw apiError;
  }

  const replayed = response.headers.get('Idempotent-Replay') === 'true';

  if (response.status === 204) {
    return { data: undefined as T, replayed };
  }

  const text = await response.text();
  const parsed = text ? (JSON.parse(text) as T) : (null as T);
  return { data: parsed, replayed };
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const result = await apiRequestWithMeta<T>(path, options);
  return result.data;
}

// ============================================================================
// Autenticación y sesión (CONTRATO_API.md)
// ============================================================================

export async function checkCurrentSession(): Promise<MeResponse | null> {
  try {
    const user = await apiRequest<MeResponse>('/api/me', {
      method: 'GET',
      suppressUnauthorizedBroadcast: true,
    });
    await fetchCsrfToken(true);
    return user;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      clearCsrfToken();
      return null;
    }
    throw err;
  }
}

export async function loginWithCredentials(email: string, password: string): Promise<MeResponse> {
  await fetchCsrfToken(true);

  const loginRes = await apiRequest<LoginResponse>('/api/login', {
    method: 'POST',
    body: { email: email.trim(), password },
    suppressUnauthorizedBroadcast: true,
  });

  await fetchCsrfToken(true);

  try {
    return await apiRequest<MeResponse>('/api/me', { method: 'GET' });
  } catch {
    return {
      id: loginRes.user.id,
      name: loginRes.user.name,
      email: email.trim(),
      role: loginRes.user.role,
    };
  }
}

export async function logoutSession(): Promise<void> {
  try {
    await apiRequest<void>('/api/logout', {
      method: 'POST',
      suppressUnauthorizedBroadcast: true,
    });
  } finally {
    clearCsrfToken();
  }
}

// ============================================================================
// Administración — Sprint 01 (solo rol admin)
// ============================================================================

export function listAdminUsers(): Promise<AdminUser[]> {
  return apiRequest<AdminUser[]>('/api/admin/users');
}

export function createAdminUser(payload: CreateUserPayload): Promise<AdminUser> {
  return apiRequest<AdminUser>('/api/admin/users', {
    method: 'POST',
    body: payload,
  });
}

export function updateAdminUser(userId: number, payload: UpdateUserPayload): Promise<AdminUser> {
  return apiRequest<AdminUser>(`/api/admin/users/${userId}`, {
    method: 'PUT',
    body: payload,
  });
}

export function assignUserBranches(userId: number, branchIds: number[]): Promise<AdminUser> {
  return apiRequest<AdminUser>(`/api/admin/users/${userId}/branches`, {
    method: 'PUT',
    body: { branch_ids: branchIds },
  });
}

export function listAdminBranches(): Promise<Branch[]> {
  return apiRequest<Branch[]>('/api/admin/branches');
}

export function createAdminBranch(name: string): Promise<Branch> {
  return apiRequest<Branch>('/api/admin/branches', {
    method: 'POST',
    body: { name: name.trim() },
  });
}

export function updateAdminBranch(branchId: number, name: string): Promise<Branch> {
  return apiRequest<Branch>(`/api/admin/branches/${branchId}`, {
    method: 'PUT',
    body: { name: name.trim() },
  });
}

export function listAdminRegisters(branchId: number): Promise<AdminRegister[]> {
  return apiRequest<AdminRegister[]>(`/api/admin/branches/${branchId}/registers`);
}

export function createAdminRegister(branchId: number, name: string): Promise<AdminRegister> {
  return apiRequest<AdminRegister>(`/api/admin/branches/${branchId}/registers`, {
    method: 'POST',
    body: { name: name.trim() },
  });
}

export function updateAdminRegister(
  branchId: number,
  registerId: number,
  name: string,
): Promise<AdminRegister> {
  return apiRequest<AdminRegister>(`/api/admin/branches/${branchId}/registers/${registerId}`, {
    method: 'PUT',
    body: { name: name.trim() },
  });
}

// ============================================================================
// Sucursales y Cajas — Sprints 01 y 04 (con Idempotency-Key obligatoria)
// ============================================================================

export function listAssignedBranches(): Promise<Branch[]> {
  return apiRequest<Branch[]>('/api/branches');
}

export function listBranchRegisters(branchId: number): Promise<PosRegister[]> {
  const params = new URLSearchParams({ branch_id: String(branchId) });
  return apiRequest<PosRegister[]>(`/api/registers?${params.toString()}`);
}

export function openRegisterSession(
  registerId: number,
  openingCents: number,
  idempotencyKey: string,
): Promise<IdempotentResult<OpenRegisterSessionResponse>> {
  return apiRequestWithMeta<OpenRegisterSessionResponse>('/api/register-sessions', {
    method: 'POST',
    idempotencyKey,
    body: {
      register_id: registerId,
      opening_cents: openingCents,
    },
  });
}

export function closeRegisterSession(
  sessionId: number,
  countedCents: number,
  idempotencyKey: string,
): Promise<IdempotentResult<CloseRegisterSessionResponse>> {
  return apiRequestWithMeta<CloseRegisterSessionResponse>(
    `/api/register-sessions/${sessionId}/close`,
    {
      method: 'POST',
      idempotencyKey,
      body: {
        counted_cents: countedCents,
      },
    },
  );
}

// ============================================================================
// Punto de Venta, Sesiones, Movimientos y Cierres — Sprint 04
// ============================================================================

export function quotePosItems(
  branchId: number,
  items: PosCartLineInput[],
): Promise<QuoteResponse> {
  return apiRequest<QuoteResponse>('/api/quotes', {
    method: 'POST',
    body: {
      branch_id: branchId,
      items,
    },
  });
}

export function createCashSale(
  payload: CreateSalePayload,
  idempotencyKey: string,
): Promise<IdempotentResult<CreateSaleResponse>> {
  return apiRequestWithMeta<CreateSaleResponse>('/api/sales', {
    method: 'POST',
    idempotencyKey,
    body: payload,
  });
}

export function getCurrentRegisterSession(
  branchId: number,
): Promise<RegisterSessionDetail | null> {
  return apiRequest<RegisterSessionDetail | null>(
    `/api/register-sessions/current?branch_id=${encodeURIComponent(String(branchId))}`,
  );
}

export interface ListRegisterSessionsParams {
  branchId: number;
  status?: SessionStatusFilter;
  page?: number;
  perPage?: number;
}

export function listBranchRegisterSessions({
  branchId,
  status = 'all',
  page = 1,
  perPage = 25,
}: ListRegisterSessionsParams): Promise<PaginatedResponse<RegisterSessionListItem>> {
  const queryParts = [
    `status=${encodeURIComponent(status)}`,
    `page=${encodeURIComponent(String(page))}`,
    `per_page=${encodeURIComponent(String(perPage))}`,
  ];
  return apiRequest<PaginatedResponse<RegisterSessionListItem>>(
    `/api/branches/${branchId}/register-sessions?${queryParts.join('&')}`,
  );
}

export function getRegisterSessionDetail(sessionId: number): Promise<RegisterSessionDetail> {
  return apiRequest<RegisterSessionDetail>(`/api/register-sessions/${sessionId}`);
}

export function listRegisterSessionMovements(
  sessionId: number,
  page = 1,
  perPage = 25,
): Promise<PaginatedResponse<CashMovementRecord>> {
  return apiRequest<PaginatedResponse<CashMovementRecord>>(
    `/api/register-sessions/${sessionId}/movements?page=${page}&per_page=${perPage}`,
  );
}

export function createRegisterCashMovement(
  sessionId: number,
  payload: CreateCashMovementPayload,
  idempotencyKey: string,
): Promise<IdempotentResult<CreateCashMovementResponse>> {
  return apiRequestWithMeta<CreateCashMovementResponse>(
    `/api/register-sessions/${sessionId}/movements`,
    {
      method: 'POST',
      idempotencyKey,
      body: payload,
    },
  );
}

export function listRegisterSessionSales(
  sessionId: number,
  page = 1,
  perPage = 25,
): Promise<PaginatedResponse<SessionSaleRecord>> {
  return apiRequest<PaginatedResponse<SessionSaleRecord>>(
    `/api/register-sessions/${sessionId}/sales?page=${page}&per_page=${perPage}`,
  );
}

export function getSaleDetail(saleId: number): Promise<SaleDetailResponse> {
  return apiRequest<SaleDetailResponse>(`/api/sales/${saleId}`);
}

export function listBranchSales(
  branchId: number,
  { number, page = 1, perPage = 25 }: { number?: string; page?: number; perPage?: number } = {},
): Promise<PaginatedResponse<BranchSaleRecord>> {
  const query = new URLSearchParams({ page: String(page), per_page: String(perPage) });
  if (number) query.set('number', number);
  return apiRequest<PaginatedResponse<BranchSaleRecord>>(`/api/branches/${branchId}/sales?${query}`);
}

/** Precio de lo que se lleva en un cambio. Depende de lo que devuelve: el mismo producto respeta lo ya pagado. */
export function quoteExchange(
  saleId: number,
  items: { sale_line_id: number; units: number }[],
  newItems: PosCartLineInput[],
): Promise<QuoteResponse> {
  return apiRequest<QuoteResponse>(`/api/sales/${saleId}/exchange-quote`, {
    method: 'POST',
    body: { items, new_items: newItems },
  });
}

/** Anula una venta o devuelve productos. Repetir la misma clave no devuelve el dinero dos veces. */
export function createSaleReturn(
  saleId: number,
  payload: CreateSaleReturnPayload,
  idempotencyKey: string,
): Promise<IdempotentResult<CreateSaleReturnResponse>> {
  return apiRequestWithMeta<CreateSaleReturnResponse>(`/api/sales/${saleId}/returns`, {
    method: 'POST',
    idempotencyKey,
    body: payload,
  });
}

// ============================================================================
// Productos — Sprint 02 (CONTRATO_API.md)
// ============================================================================

export interface BranchCatalogParams {
  branchId: number;
  q?: string;
  page?: number;
  perPage?: number;
  /** Primero lo que tiene stock para vender. */
  availableFirst?: boolean;
}

export function listBranchCatalogProducts({
  branchId,
  q,
  page = 1,
  perPage = 25,
  availableFirst = false,
}: BranchCatalogParams): Promise<PaginatedResponse<BranchCatalogProduct>> {
  const queryParts = [
    `branch_id=${encodeURIComponent(String(branchId))}`,
    `page=${encodeURIComponent(String(page))}`,
    `per_page=${encodeURIComponent(String(perPage))}`,
  ];
  if (q !== undefined && q !== '') {
    queryParts.push(`q=${encodeURIComponent(q)}`);
  }
  if (availableFirst) queryParts.push('available_first=1');
  return apiRequest<PaginatedResponse<BranchCatalogProduct>>(
    `/api/catalog/products?${queryParts.join('&')}`,
  );
}

export function findBranchProductByExactSku(
  branchId: number,
  exactSku: string,
): Promise<BranchCatalogProduct> {
  const url = `/api/products?branch_id=${encodeURIComponent(String(branchId))}&sku=${encodeURIComponent(exactSku)}`;
  return apiRequest<BranchCatalogProduct>(url);
}

export interface AdminProductsParams {
  q?: string;
  page?: number;
  perPage?: number;
  /** Sucursal cuyo stock se incluye en cada producto. */
  branchId?: number | null;
  stock?: ProductStockFilter;
  category?: string;
  sort?: ProductSort;
}

export function listAdminProducts({
  q,
  page = 1,
  perPage = 25,
  branchId,
  stock,
  category,
  sort,
}: AdminProductsParams = {}): Promise<PaginatedResponse<AdminProduct>> {
  const queryParts = [
    `page=${encodeURIComponent(String(page))}`,
    `per_page=${encodeURIComponent(String(perPage))}`,
  ];
  if (q !== undefined && q !== '') {
    queryParts.push(`q=${encodeURIComponent(q)}`);
  }
  if (branchId !== undefined && branchId !== null) {
    queryParts.push(`branch_id=${encodeURIComponent(String(branchId))}`);
    if (stock !== undefined && stock !== 'all') queryParts.push(`stock=${encodeURIComponent(stock)}`);
  }
  if (category) queryParts.push(`category=${encodeURIComponent(category)}`);
  if (sort && sort !== 'name') queryParts.push(`sort=${sort}`);
  return apiRequest<PaginatedResponse<AdminProduct>>(`/api/admin/products?${queryParts.join('&')}`);
}

/** Stock del producto en cada sucursal asignada. */
export function getAdminProductStocks(productId: number): Promise<ProductBranchStockRow[]> {
  return apiRequest<ProductBranchStockRow[]>(`/api/admin/products/${productId}/stocks`);
}

export function listAuditLogs({
  q,
  category,
  userId,
  branchId,
  from,
  to,
  page = 1,
  perPage = 50,
}: AuditLogParams = {}): Promise<PaginatedResponse<AuditLogEntry>> {
  const params = new URLSearchParams({ page: String(page), per_page: String(perPage) });
  if (q) params.set('q', q);
  if (category) params.set('category', category);
  if (userId) params.set('user_id', String(userId));
  if (branchId) params.set('branch_id', String(branchId));
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  return apiRequest<PaginatedResponse<AuditLogEntry>>(`/api/admin/audit-logs?${params.toString()}`);
}

export function listProductAuditLogs(productId: number, page = 1, perPage = 20): Promise<PaginatedResponse<AuditLogEntry>> {
  return apiRequest<PaginatedResponse<AuditLogEntry>>(
    `/api/admin/products/${productId}/audit-logs?page=${page}&per_page=${perPage}`,
  );
}

export function getAdminProduct(productId: number): Promise<AdminProduct> {
  return apiRequest<AdminProduct>(`/api/admin/products/${productId}`);
}

export function createAdminProduct(payload: AdminProductPayload): Promise<AdminProduct> {
  return apiRequest<AdminProduct>('/api/admin/products', {
    method: 'POST',
    body: payload,
  });
}

export function updateAdminProduct(
  productId: number,
  payload: AdminProductPayload,
): Promise<AdminProduct> {
  return apiRequest<AdminProduct>(`/api/admin/products/${productId}`, {
    method: 'PUT',
    body: payload,
  });
}

export async function uploadAdminProductImage(
  file: File,
  isRetryAfterCsrf = false,
): Promise<UploadProductImageResponse> {
  const token = await fetchCsrfToken(false);
  const formData = new FormData();
  formData.append('image', file);

  let response: Response;
  try {
    response = await fetch('/api/admin/product-images', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'X-CSRF-TOKEN': token,
      },
      body: formData,
    });
  } catch {
    reportNetworkFailure();
    throw new ApiError(
      0,
      'No se pudo subir la imagen por un problema de conexión con el servidor.',
    );
  }

  if (response.status === 419 && !isRetryAfterCsrf) {
    clearCsrfToken();
    await fetchCsrfToken(true);
    return uploadAdminProductImage(file, true);
  }

  if (!response.ok) {
    const payload = await safeParseJson(response);
    const apiError = buildApiError(response.status, payload);
    if (response.status === 401) {
      clearCsrfToken();
      if (unauthorizedListener) {
        unauthorizedListener(apiError.message);
      }
    }
    throw apiError;
  }

  return (await response.json()) as UploadProductImageResponse;
}

// ============================================================================
// Inventario — Sprint 03 (CONTRATO_API.md)
// ============================================================================

export interface BranchInventoryListParams {
  branchId: number;
  q?: string;
  mode?: StockMode | 'unconfigured';
  page?: number;
  perPage?: number;
}

export function listBranchInventory({
  branchId,
  q,
  mode,
  page = 1,
  perPage = 25,
}: BranchInventoryListParams): Promise<PaginatedResponse<BranchInventoryItem>> {
  const queryParts = [
    `page=${encodeURIComponent(String(page))}`,
    `per_page=${encodeURIComponent(String(perPage))}`,
  ];
  if (q !== undefined && q !== '') {
    queryParts.push(`q=${encodeURIComponent(q)}`);
  }
  if (mode) {
    queryParts.push(`mode=${encodeURIComponent(mode)}`);
  }
  return apiRequest<PaginatedResponse<BranchInventoryItem>>(
    `/api/branches/${branchId}/inventory?${queryParts.join('&')}`,
  );
}

export function getProductBranchStock(
  branchId: number,
  productId: number,
): Promise<ProductBranchStock> {
  return apiRequest<ProductBranchStock>(`/api/branches/${branchId}/stocks/${productId}`);
}

export function configureProductBranchStock(
  branchId: number,
  productId: number,
  payload: ConfigureStockPayload,
): Promise<ProductBranchStock> {
  return apiRequest<ProductBranchStock>(
    `/api/branches/${branchId}/stocks/${productId}/configure`,
    {
      method: 'PUT',
      body: payload,
    },
  );
}

export function changeProductBranchStockMode(
  branchId: number,
  productId: number,
  payload: ChangeStockModePayload,
): Promise<void> {
  return apiRequest<void>(`/api/branches/${branchId}/stocks/${productId}/mode`, {
    method: 'PUT',
    body: payload,
  });
}

export function createProductInventoryMovement(
  branchId: number,
  productId: number,
  payload: CreateInventoryMovementPayload,
): Promise<ProductBranchStock> {
  return apiRequest<ProductBranchStock>(
    `/api/branches/${branchId}/stocks/${productId}/movements`,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export function listProductInventoryMovements(
  branchId: number,
  productId: number,
  page = 1,
  perPage = 25,
): Promise<PaginatedResponse<InventoryMovementRecord>> {
  return apiRequest<PaginatedResponse<InventoryMovementRecord>>(
    `/api/branches/${branchId}/stocks/${productId}/movements?page=${page}&per_page=${perPage}`,
  );
}

export function listProductHistoricalSales(
  branchId: number,
  productId: number,
  page = 1,
  perPage = 25,
): Promise<PaginatedResponse<ProductHistoricalSaleRecord>> {
  return apiRequest<PaginatedResponse<ProductHistoricalSaleRecord>>(
    `/api/branches/${branchId}/stocks/${productId}/sales?page=${page}&per_page=${perPage}`,
  );
}

export function listProductStockModeChanges(
  branchId: number,
  productId: number,
  page = 1,
  perPage = 25,
): Promise<PaginatedResponse<StockModeChangeRecord>> {
  return apiRequest<PaginatedResponse<StockModeChangeRecord>>(
    `/api/branches/${branchId}/stocks/${productId}/mode-changes?page=${page}&per_page=${perPage}`,
  );
}


// ============================================================================
// Reportes por Sucursal — Sprint 06
// ============================================================================

export interface BaseBranchPeriodReportParams {
  branchId: number;
  from: string;
  to: string;
  page?: number;
  perPage?: number;
}

export interface FinancialBranchReportParams extends BaseBranchPeriodReportParams {
  registerId?: number;
  cashierId?: number;
}

export interface CashBranchReportParams extends FinancialBranchReportParams {
  type?: CashReportEventType;
}

export interface InventoryMovementsReportParams extends BaseBranchPeriodReportParams {
  productId?: number;
  userId?: number;
  type?: InventoryMovementType;
}

function buildPeriodReportQuery({
  from,
  to,
  page = 1,
  perPage = 25,
  extra = {},
}: {
  from: string;
  to: string;
  page?: number;
  perPage?: number;
  extra?: Record<string, string | number | undefined>;
}): string {
  const parts = [
    `from=${encodeURIComponent(from)}`,
    `to=${encodeURIComponent(to)}`,
    `page=${encodeURIComponent(String(page))}`,
    `per_page=${encodeURIComponent(String(perPage))}`,
  ];
  for (const [key, val] of Object.entries(extra)) {
    if (val !== undefined && val !== '') {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(val))}`);
    }
  }
  return parts.join('&');
}

export function getBranchSalesReport({
  branchId,
  from,
  to,
  registerId,
  cashierId,
  page = 1,
  perPage = 25,
}: FinancialBranchReportParams): Promise<BranchSalesReportResponse> {
  const qs = buildPeriodReportQuery({
    from,
    to,
    page,
    perPage,
    extra: {
      register_id: registerId,
      cashier_id: cashierId,
    },
  });
  return apiRequest<BranchSalesReportResponse>(
    `/api/branches/${branchId}/reports/sales?${qs}`,
  );
}

export interface StagnantProductRow {
  product_id: number;
  sku: string;
  name: string;
  category: string | null;
  retail_cents: number | null;
  units: number | null;
  last_sale_at: string | null;
}

export interface StagnantProductsResponse {
  summary: { products: number; units: number; cost_cents: number };
  details: PaginatedResponse<StagnantProductRow>;
}

export function getBranchStagnantProducts(
  branchId: number,
  from: string,
  to: string,
  page = 1,
  perPage = 25,
): Promise<StagnantProductsResponse> {
  const qs = new URLSearchParams({ from, to, page: String(page), per_page: String(perPage) });
  return apiRequest<StagnantProductsResponse>(`/api/branches/${branchId}/reports/stagnant-products?${qs}`);
}

export function getBranchProductsReport({
  branchId,
  from,
  to,
  registerId,
  cashierId,
  page = 1,
  perPage = 25,
}: FinancialBranchReportParams): Promise<BranchProductsReportResponse> {
  const qs = buildPeriodReportQuery({
    from,
    to,
    page,
    perPage,
    extra: {
      register_id: registerId,
      cashier_id: cashierId,
    },
  });
  return apiRequest<BranchProductsReportResponse>(
    `/api/branches/${branchId}/reports/products?${qs}`,
  );
}

export function getBranchCashReport({
  branchId,
  from,
  to,
  registerId,
  cashierId,
  type,
  page = 1,
  perPage = 25,
}: CashBranchReportParams): Promise<BranchCashReportResponse> {
  const qs = buildPeriodReportQuery({
    from,
    to,
    page,
    perPage,
    extra: {
      register_id: registerId,
      cashier_id: cashierId,
      type,
    },
  });
  return apiRequest<BranchCashReportResponse>(
    `/api/branches/${branchId}/reports/cash?${qs}`,
  );
}

export function getBranchInventoryMovementsReport({
  branchId,
  from,
  to,
  productId,
  userId,
  type,
  page = 1,
  perPage = 25,
}: InventoryMovementsReportParams): Promise<BranchInventoryMovementsReportResponse> {
  const qs = buildPeriodReportQuery({
    from,
    to,
    page,
    perPage,
    extra: {
      product_id: productId,
      user_id: userId,
      type,
    },
  });
  return apiRequest<BranchInventoryMovementsReportResponse>(
    `/api/branches/${branchId}/reports/inventory-movements?${qs}`,
  );
}

// ============================================================================
// Pagos QR e Incidencias QR — Fase UI-09 (INTEGRACION_FRONTEND_QR.md)
// ============================================================================

export function createQrAttempt(
  payload: CreateQrAttemptPayload,
  idempotencyKey: string,
): Promise<IdempotentResult<CreateQrAttemptResponse>> {
  return apiRequestWithMeta<CreateQrAttemptResponse>('/api/qr-attempts', {
    method: 'POST',
    idempotencyKey,
    body: payload,
  });
}

export function generateQrAttempt(publicId: string): Promise<QrAttemptGenerateResponse> {
  return apiRequest<QrAttemptGenerateResponse>(
    `/api/qr-attempts/${encodeURIComponent(publicId)}/generate`,
    { method: 'POST' },
  );
}

export function checkQrAttempt(publicId: string): Promise<QrAttemptCheckResponse> {
  return apiRequest<QrAttemptCheckResponse>(
    `/api/qr-attempts/${encodeURIComponent(publicId)}/check`,
    { method: 'POST' },
  );
}

export function getQrAttempt(publicId: string): Promise<QrAttemptRecord> {
  return apiRequest<QrAttemptRecord>(`/api/qr-attempts/${encodeURIComponent(publicId)}`);
}

export function listSessionQrAttempts(
  sessionId: number,
  page = 1,
  perPage = 25,
): Promise<PaginatedResponse<QrAttemptRecord>> {
  return apiRequest<PaginatedResponse<QrAttemptRecord>>(
    `/api/register-sessions/${sessionId}/qr-attempts?page=${page}&per_page=${perPage}`,
  );
}

export function listQrAttemptEvents(
  publicId: string,
  page = 1,
): Promise<PaginatedResponse<QrAttemptEventRecord>> {
  return apiRequest<PaginatedResponse<QrAttemptEventRecord>>(
    `/api/qr-attempts/${encodeURIComponent(publicId)}/events?page=${page}`,
  );
}

export function cancelPreparedQrAttempt(
  publicId: string,
  idempotencyKey: string,
): Promise<IdempotentResult<QrAttemptCancelResponse>> {
  return apiRequestWithMeta<QrAttemptCancelResponse>(
    `/api/qr-attempts/${encodeURIComponent(publicId)}/cancel`,
    {
      method: 'POST',
      idempotencyKey,
    },
  );
}

export function getQrAttemptImageUrl(publicId: string): string {
  return `/api/qr-attempts/${encodeURIComponent(publicId)}/image`;
}

export function listAdminQrIncidents(
  branchId: number,
  page = 1,
  perPage = 25,
): Promise<PaginatedResponse<QrAttemptRecord>> {
  return apiRequest<PaginatedResponse<QrAttemptRecord>>(
    `/api/admin/branches/${branchId}/qr-incidents?page=${page}&per_page=${perPage}`,
  );
}

export function getAdminQrIncidentDetail(
  publicId: string,
): Promise<AdminQrIncidentDetailResponse> {
  return apiRequest<AdminQrIncidentDetailResponse>(
    `/api/admin/qr-incidents/${encodeURIComponent(publicId)}`,
  );
}

export function retryAdminQrIncident(
  publicId: string,
  payload: AdminQrIncidentRetryPayload,
): Promise<AdminQrIncidentRetryResponse> {
  return apiRequest<AdminQrIncidentRetryResponse>(
    `/api/admin/qr-incidents/${encodeURIComponent(publicId)}/retry`,
    {
      method: 'POST',
      body: payload,
    },
  );
}

/** Cierra como «no cobrado» un cobro trabado que el banco no reportó pagado. */
export function dismissAdminQrIncident(
  publicId: string,
  payload: { reason: string },
): Promise<{ id: string; status: AdminQrIncidentRetryResponse['status']; issue_code: string | null }> {
  return apiRequest(`/api/admin/qr-incidents/${encodeURIComponent(publicId)}/dismiss`, {
    method: 'POST',
    body: payload,
  });
}

export function getPosCapabilities(): Promise<{
  qr_checkout_enabled: boolean;
  qr_reconciliation_enabled?: boolean;
  qr_simulated?: boolean;
  pos_quick_price_enabled?: boolean;
}> {
  return apiRequest('/api/pos-capabilities');
}

// ============================================================================
// Administración — contraseñas y cierre forzado de caja (contrato QA §4 y §5)
// ============================================================================

export function resetAdminUserPassword(userId: number, password: string): Promise<void> {
  return apiRequest<void>(`/api/admin/users/${userId}/password`, {
    method: 'PUT',
    body: { password },
  });
}

export function forceCloseRegisterSession(
  sessionId: number,
  countedCents: number,
  reason: string,
  idempotencyKey: string,
): Promise<IdempotentResult<CloseRegisterSessionResponse>> {
  return apiRequestWithMeta<CloseRegisterSessionResponse>(
    `/api/admin/register-sessions/${sessionId}/force-close`,
    {
      method: 'POST',
      idempotencyKey,
      body: { counted_cents: countedCents, reason },
    },
  );
}

/** Movimiento de inventario con Idempotency-Key (contrato §6): misma clave al reintentar el mismo envío. */
export function createProductInventoryMovementIdempotent(
  branchId: number,
  productId: number,
  payload: CreateInventoryMovementPayload,
  idempotencyKey: string,
): Promise<ProductBranchStock> {
  return apiRequest<ProductBranchStock>(
    `/api/branches/${branchId}/stocks/${productId}/movements`,
    {
      method: 'POST',
      body: payload,
      idempotencyKey,
    },
  );
}

// ============================================================================
// Caja — cierre con justificación de diferencia (contrato §3)
// ============================================================================

/** Cierre de caja con `difference_note` (obligatoria cuando lo contado ≠ esperado). */
export function closeRegisterSessionWithNote(
  sessionId: number,
  countedCents: number,
  differenceNote: string | null,
  idempotencyKey: string,
): Promise<IdempotentResult<CloseRegisterSessionResponse>> {
  const body: { counted_cents: number; difference_note?: string } = { counted_cents: countedCents };
  if (differenceNote) body.difference_note = differenceNote;
  return apiRequestWithMeta<CloseRegisterSessionResponse>(
    `/api/register-sessions/${sessionId}/close`,
    { method: 'POST', idempotencyKey, body },
  );
}

// ============================================================================
// Tipos de cambio comerciales — Administración (Importadora Cabana)
// ============================================================================

export function getAdminExchangeRates(
  page = 1,
  perPage = 15,
): Promise<ExchangeRatesOverviewResponse> {
  return apiRequest<ExchangeRatesOverviewResponse>(
    `/api/admin/exchange-rates?page=${page}&per_page=${perPage}`,
  );
}

export function previewAdminExchangeRates(
  payload: ExchangeRatesPayload,
): Promise<ExchangeRatesPreviewResponse> {
  return apiRequest<ExchangeRatesPreviewResponse>('/api/admin/exchange-rates/preview', {
    method: 'POST',
    body: {
      purchase_rate: payload.purchase_rate,
      retail_rate: payload.retail_rate,
      wholesale_rate: payload.wholesale_rate,
      ...(payload.min_wholesale_margin_bs !== undefined
        ? { min_wholesale_margin_bs: payload.min_wholesale_margin_bs }
        : {}),
    },
  });
}

export function updateAdminExchangeRates(
  payload: ExchangeRatesPayload,
): Promise<UpdateExchangeRatesResponse> {
  return apiRequest<UpdateExchangeRatesResponse>('/api/admin/exchange-rates', {
    method: 'PUT',
    body: payload,
  });
}

// ============================================================================
// Edición masiva de precios USD — Administración (Importadora Cabana)
// ============================================================================

export function listAdminBulkProductPrices(
  params: AdminBulkPricesQuery = {},
): Promise<AdminBulkPricesListResponse> {
  const qs = new URLSearchParams();
  if (params.name && params.name.trim()) qs.set('name', params.name.trim());
  if (params.sku && params.sku !== '') qs.set('sku', params.sku);
  if (params.factory_code && params.factory_code.trim()) {
    qs.set('factory_code', params.factory_code.trim());
  }
  if (params.category && params.category.trim()) qs.set('category', params.category.trim());
  if (params.price_status && params.price_status !== 'all') {
    qs.set('price_status', params.price_status);
  }
  qs.set('page', String(params.page ?? 1));
  qs.set('per_page', String(params.per_page ?? 50));
  return apiRequest<AdminBulkPricesListResponse>(`/api/admin/product-prices?${qs.toString()}`);
}

export function saveAdminBulkProductPrices(payload: {
  items: BulkPriceUpdateItemPayload[];
  note?: string | null;
}): Promise<BulkPriceUpdateResponse> {
  return apiRequest<BulkPriceUpdateResponse>('/api/admin/product-prices/bulk', {
    method: 'PUT',
    body: payload,
  });
}

export async function downloadAdminProductPricesExcel(): Promise<{
  blob: Blob;
  filename: string;
}> {
  let response: Response;
  try {
    response = await fetch('/api/admin/product-prices/export', {
      method: 'GET',
      credentials: 'same-origin',
      headers: {
        Accept:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/json',
      },
    });
  } catch {
    throw new ApiError(0, 'No se pudo descargar la plantilla Excel de precios.');
  }

  if (!response.ok) {
    const payload = await safeParseJson(response);
    throw buildApiError(response.status, payload);
  }

  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] ?? 'plantilla_precios_usd_cabana.xlsx';
  const blob = await response.blob();
  return { blob, filename };
}

export async function previewAdminProductPricesExcel(
  file: File,
  isRetryAfterCsrf = false,
): Promise<PriceExcelPreviewResponse> {
  const token = await fetchCsrfToken(false);
  const formData = new FormData();
  formData.append('file', file);

  let response: Response;
  try {
    response = await fetch('/api/admin/product-prices/import/preview', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'X-CSRF-TOKEN': token,
      },
      body: formData,
    });
  } catch {
    throw new ApiError(0, 'No se pudo analizar el archivo Excel por un problema de conexión.');
  }

  if (response.status === 419 && !isRetryAfterCsrf) {
    clearCsrfToken();
    await fetchCsrfToken(true);
    return previewAdminProductPricesExcel(file, true);
  }

  if (!response.ok) {
    const payload = await safeParseJson(response);
    throw buildApiError(response.status, payload);
  }

  return (await response.json()) as PriceExcelPreviewResponse;
}

export function confirmAdminProductPricesExcel(payload: {
  items: PriceExcelConfirmItemPayload[];
  note?: string | null;
}): Promise<PriceExcelConfirmResponse> {
  return apiRequest<PriceExcelConfirmResponse>('/api/admin/product-prices/import/confirm', {
    method: 'POST',
    body: payload,
  });
}

export function listAdminProductPriceAudits(params: {
  sku?: string;
  source?: string;
  page?: number;
  perPage?: number;
} = {}): Promise<PaginatedResponse<ProductPriceAuditRecord>> {
  const qs = new URLSearchParams();
  if (params.sku && params.sku !== '') qs.set('sku', params.sku);
  if (params.source && params.source !== 'all') qs.set('source', params.source);
  qs.set('page', String(params.page ?? 1));
  qs.set('per_page', String(params.perPage ?? 20));
  return apiRequest<PaginatedResponse<ProductPriceAuditRecord>>(
    `/api/admin/product-price-audits?${qs.toString()}`,
  );
}

// ============================================================================
// Recepción de mercadería
// ============================================================================

export function listPurchaseReceipts({
  branchId,
  q,
  page = 1,
  perPage = 25,
}: {
  branchId: number;
  q?: string;
  page?: number;
  perPage?: number;
}): Promise<PurchaseReceiptList> {
  const params = new URLSearchParams({ page: String(page), per_page: String(perPage) });
  if (q) params.set('q', q);
  return apiRequest<PurchaseReceiptList>(
    `/api/admin/branches/${branchId}/receipts?${params.toString()}`,
  );
}

export function getPurchaseReceipt(
  branchId: number,
  receiptId: number,
): Promise<PurchaseReceiptDetail> {
  return apiRequest<PurchaseReceiptDetail>(`/api/admin/branches/${branchId}/receipts/${receiptId}`);
}

export function createPurchaseReceipt(
  branchId: number,
  payload: CreatePurchaseReceiptPayload,
  idempotencyKey: string,
): Promise<PurchaseReceiptDetail> {
  return apiRequest<PurchaseReceiptDetail>(`/api/admin/branches/${branchId}/receipts`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}


// ============================================================================
// Panel, conteo físico y traslados
// ============================================================================

export function listProductCategories(): Promise<ProductCategory[]> {
  return apiRequest<ProductCategory[]>('/api/admin/product-categories');
}

export function listRoleSections(): Promise<RoleMatrix> {
  return apiRequest<RoleMatrix>('/api/admin/role-sections');
}

export function updateRoleSection(role: string, section: string, enabled: boolean): Promise<RoleMatrix> {
  return apiRequest<RoleMatrix>('/api/admin/role-sections', { method: 'PUT', body: { role, section, enabled } });
}

export function resetBaseRoles(): Promise<RoleMatrix> {
  return apiRequest<RoleMatrix>('/api/admin/role-sections/reset', { method: 'POST' });
}

export function createCustomRole(name: string, base: UserRole): Promise<RoleMatrix> {
  return apiRequest<RoleMatrix>('/api/admin/roles', { method: 'POST', body: { name, base } });
}

export function renameCustomRole(id: number, name: string): Promise<RoleMatrix> {
  return apiRequest<RoleMatrix>(`/api/admin/roles/${id}`, { method: 'PUT', body: { name } });
}

export function deleteCustomRole(id: number): Promise<RoleMatrix> {
  return apiRequest<RoleMatrix>(`/api/admin/roles/${id}`, { method: 'DELETE' });
}

export function listProductLabels(type: ProductLabelType): Promise<ProductLabel[]> {
  return apiRequest<ProductLabel[]>(`/api/admin/product-labels/${type}`);
}

export function createProductLabel(type: ProductLabelType, name: string): Promise<ProductLabel[]> {
  return apiRequest<ProductLabel[]>(`/api/admin/product-labels/${type}`, { method: 'POST', body: { name } });
}

export interface ProductLabelChange {
  /** Productos que cambiaron. */
  moved: number;
  labels: ProductLabel[];
}

export function renameProductLabel(
  type: ProductLabelType,
  name: string,
  newName: string,
  merge: boolean,
): Promise<ProductLabelChange> {
  return apiRequest<ProductLabelChange>(`/api/admin/product-labels/${type}`, {
    method: 'PUT',
    body: { name, new_name: newName, merge },
  });
}

/** `moveTo`: a dónde pasan sus productos; null los deja sin asignar, undefined si no los tiene. */
export function removeProductLabel(
  type: ProductLabelType,
  name: string,
  moveTo?: string | null,
): Promise<ProductLabelChange> {
  return apiRequest<ProductLabelChange>(`/api/admin/product-labels/${type}/remove`, {
    method: 'POST',
    body: moveTo === undefined ? { name } : { name, move_to: moveTo },
  });
}

export function getBranchAttention(branchId: number): Promise<BranchAttention> {
  return apiRequest<BranchAttention>(`/api/admin/branches/${branchId}/attention`);
}

export function getStockCountProgress(
  branchId: number,
  since: string,
  page = 1,
  perPage = 25,
): Promise<StockCountProgress> {
  return apiRequest<StockCountProgress>(
    `/api/admin/branches/${branchId}/stock-count?since=${encodeURIComponent(since)}&page=${page}&per_page=${perPage}`,
  );
}

export function saveStockCount(
  branchId: number,
  payload: StockCountPayload,
  idempotencyKey: string,
): Promise<ProductBranchStock> {
  return apiRequest<ProductBranchStock>(`/api/admin/branches/${branchId}/stock-count`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

export function listStockTransfers(
  branchId: number,
  page = 1,
  perPage = 25,
): Promise<PaginatedResponse<StockTransferSummary>> {
  return apiRequest<PaginatedResponse<StockTransferSummary>>(
    `/api/admin/branches/${branchId}/transfers?page=${page}&per_page=${perPage}`,
  );
}

export function getStockTransfer(branchId: number, transferId: number): Promise<StockTransferDetail> {
  return apiRequest<StockTransferDetail>(`/api/admin/branches/${branchId}/transfers/${transferId}`);
}

export function createStockTransfer(
  fromBranchId: number,
  payload: CreateStockTransferPayload,
  idempotencyKey: string,
): Promise<StockTransferDetail> {
  return apiRequest<StockTransferDetail>(`/api/admin/branches/${fromBranchId}/transfers`, {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });
}

export function previewPosQuickPrice(unitUsdCents: number): Promise<PosQuickPricePreviewResponse> {
  return apiRequest<PosQuickPricePreviewResponse>(
    `/api/pos/quick-price-preview?unit_usd_cents=${encodeURIComponent(String(unitUsdCents))}`,
  );
}

export function assignPosQuickPrice(
  productId: number,
  payload: AssignPosQuickPricePayload,
): Promise<AssignPosQuickPriceResponse> {
  return apiRequest<AssignPosQuickPriceResponse>(`/api/pos/products/${productId}/quick-price`, {
    method: 'POST',
    body: payload,
  });
}

export function getPosQuickPriceSetting(): Promise<PosQuickPriceGlobalSettingResponse> {
  return apiRequest<PosQuickPriceGlobalSettingResponse>('/api/admin/pos-quick-price-setting');
}

export function updatePosQuickPriceSetting(
  enabled: boolean,
): Promise<PosQuickPriceGlobalSettingResponse> {
  return apiRequest<PosQuickPriceGlobalSettingResponse>('/api/admin/pos-quick-price-setting', {
    method: 'PUT',
    body: { enabled },
  });
}
