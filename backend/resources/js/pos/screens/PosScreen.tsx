import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  apiRequest,
  cancelPreparedQrAttempt,
  checkQrAttempt,
  createCashSale,
  createQrAttempt,
  findBranchProductByExactSku,
  generateQrAttempt,
  getCurrentRegisterSession,
  getQrAttempt,
  getQrAttemptImageUrl,
  getSaleDetail,
  listAssignedBranches,
  listBranchCatalogProducts,
  listRegisterSessionSales,
  listSessionQrAttempts,
  quotePosItems,
} from '../api/client';
import { useAdminBranch } from '../hooks/adminBranch';
import { ApiError } from '../api/errors';
import { CashierModal } from '../components/CashierModal';
import { TagSmallIcon, XIcon } from '../components/CashierIcons';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BarcodeIcon,
  PrintIcon,
  BranchIcon,
  CartIcon,
  CashIcon,
  CheckCircleIcon,
  CreditCardIcon,
  ImageIcon,
  InventoryIcon,
  ReceiptIcon,
  LinkBranchIcon,
  MinusIcon,
  PlusIcon,
  QrCodeIcon,
  RefreshIcon,
  RegisterIcon,
  TrashIcon,
} from '../components/Icons';
import { QrPaymentModal } from '../components/QrPaymentModal';
import { PosQuickPriceModal } from '../components/PosQuickPriceModal';
import {
  ProductSearchResults,
  canSelectInPos,
  isCompletelyUnpriced,
  optionId,
} from '../components/ProductSearchResults';
import { SaleDetailModal } from '../components/SaleDetailModal';
import { printSale } from '../utils/printSale';
import type {
  AppScreen,
  Branch,
  BranchCatalogProduct,
  CreateQrAttemptPayload,
  CreateSalePayload,
  CreateSaleResponse,
  CreateSaleWithExpectedTotalPayload,
  MeResponse,
  ProductPresentation,
  QrAttemptRecord,
  QrAttemptSnapshotLine,
  QrAttemptStatus,
  QuoteResponse,
  RegisterSessionDetail,
  SaleDetailResponse,
  SelectedWorkstation,
  SessionSaleRecord,
} from '../types/api';
import {
  resolveIdempotentSlot,
  type PendingIdempotentSlot,
} from '../utils/idempotency';
import { clearCartDraft, readCartDraft, saveCartDraft } from '../utils/cartDraft';
import { formatServerTime } from '../utils/datetime';
import { SectionsContext, sectionsOf, useHasSection } from '../utils/roleSections';
import { clearPendingSale, savePendingSale } from '../utils/pendingSale';
import { setSaleInProgress } from '../utils/saleInProgress';
import { findScannedBranchProduct, notFoundMessage } from '../utils/scanLookup';
import { ScanButton, type ScanResult } from '../components/ScanButton';
import { useQrPolling } from '../utils/useQrPolling';
import {
  centsToDecimalInput,
  formatCentsToBolivianos,
  formatNullableCents,
  MAX_POS_MONEY_CENTS,
  parseMoneyInput,
} from '../utils/money';

/** El servidor decide el tramo; si responde una versión anterior, se usa el mínimo clásico de 3. */
function isWholesaleLine(line: QuoteResponse['lines'][number]): boolean {
  if (line.price_tier) return line.price_tier === 'wholesale';
  return line.units >= (line.wholesale_min_units ?? 3);
}

export interface PosCartRow {
  rowId: string;
  productId: number;
  sku: string;
  name: string;
  presentation: ProductPresentation;
  quantity: number;
  retailCents: number | null;
  wholesaleCents: number | null;
  wholesaleMinUnits?: number;
  sellUnit: boolean;
  sellDozen: boolean;
  sellBox: boolean;
  unitsPerBox: number | null;
  imageUrl?: string | null;
  factoryCode?: string | null;
  applyDiscount?: boolean;
}

export interface UncertainPosSaleState {
  branchId: number;
  slot: PendingIdempotentSlot<CreateSalePayload>;
  cartSnapshot: PosCartRow[];
  quoteSnapshot: QuoteResponse | null;
  receivedBs: string;
  errorMessage: string;
}

interface ActiveQrAttemptState {
  publicId: string;
  status: QrAttemptStatus;
  paymentMode: 'qr' | 'mixed';
  saleTotalCents: number;
  cashAmountCents: number;
  totalCents: number;
  currency: string;
  linesSummary: string;
  lockedLines: QrAttemptSnapshotLine[];
  imageAvailable: boolean;
  expiresAt: string | null;
  isRecovered: boolean;
  communicationError: string | null;
  issueCode: string | null;
  bankPaymentConfirmed: boolean;
  bankReportedPaid: boolean;
  saleId: number | null;
}

function extractSnapshotLines(
  snapshot: QrAttemptRecord['cart_snapshot'],
): QrAttemptSnapshotLine[] {
  if (!snapshot) return [];
  if (Array.isArray(snapshot)) return snapshot;
  if (Array.isArray(snapshot.lines)) return snapshot.lines;
  return [];
}

interface PosScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  onSelectWorkstation: (ws: SelectedWorkstation | null) => void;
  onNavigate: (screen: AppScreen) => void;
  uncertainSale: UncertainPosSaleState | null;
  onChangeUncertainSale: (next: UncertainPosSaleState | null) => void;
  recoveryError?: string | null;
  /**
   * Mantiene deshabilitado el cobro QR en la aplicación normal (default: false)
   * hasta integrar el backend QR correspondiente. Solo se habilita explícitamente
   * en suites de pruebas aisladas.
   */
  qrCheckoutEnabled?: boolean;
  qrReconciliationEnabled?: boolean;
  qrSimulated?: boolean;
  /** Interruptor global independiente del permiso por rol (desactivado por defecto). */
  posQuickPriceGlobalEnabled?: boolean;
}

function defaultPresentation(p: BranchCatalogProduct): ProductPresentation | null {
  if (p.sell_unit) return 'unit';
  if (p.sell_dozen) return 'dozen';
  if (p.sell_box && p.units_per_box) return 'box';
  return null;
}

function presentationLabel(pres: ProductPresentation, unitsPerBox: number | null): string {
  if (pres === 'unit') return 'Unidad';
  if (pres === 'dozen') return 'Docena';
  return unitsPerBox ? `Caja de ${unitsPerBox}` : 'Caja';
}

function presentationUnits(pres: ProductPresentation, unitsPerBox: number | null): number {
  if (pres === 'dozen') return 12;
  if (pres === 'box') return unitsPerBox ?? 1;
  return 1;
}

function toCartLineInput(r: PosCartRow): {
  sku: string;
  presentation: ProductPresentation;
  quantity: number;
  apply_discount?: boolean;
} {
  return r.applyDiscount
    ? {
        sku: r.sku,
        presentation: r.presentation,
        quantity: r.quantity,
        apply_discount: true,
      }
    : {
        sku: r.sku,
        presentation: r.presentation,
        quantity: r.quantity,
      };
}

function normalizeWholesaleDiscounts(rows: PosCartRow[]): {
  rows: PosCartRow[];
  clearedNames: string[];
} {
  const unitsByProduct = new Map<number, number>();
  const minUnitsByProduct = new Map<number, number>();
  for (const r of rows) {
    const units = r.quantity * presentationUnits(r.presentation, r.unitsPerBox);
    unitsByProduct.set(r.productId, (unitsByProduct.get(r.productId) ?? 0) + units);
    if (!minUnitsByProduct.has(r.productId)) {
      minUnitsByProduct.set(r.productId, r.wholesaleMinUnits ?? 3);
    }
  }
  const clearedSet = new Set<string>();
  let changed = false;
  const nextRows = rows.map((r) => {
    const minWholesale = minUnitsByProduct.get(r.productId) ?? r.wholesaleMinUnits ?? 3;
    if (r.applyDiscount && (unitsByProduct.get(r.productId) ?? 0) >= minWholesale) {
      changed = true;
      clearedSet.add(r.name);
      return { ...r, applyDiscount: false };
    }
    return r;
  });
  return { rows: changed ? nextRows : rows, clearedNames: [...clearedSet] };
}

/** Múltiplos de billetes para sugerir montos redondos por encima del total. */
const BILL_STEPS_CENTS = [1000, 2000, 5000, 10000, 20000];
/** Tope del servidor: el efectivo recibido no puede superar el total por más de Bs 2,000. */
const MAX_OVERPAY_CENTS = 200_000;
/** Cambio a partir del cual se pide confirmar (posible error al teclear). */
const LARGE_CHANGE_CENTS = 50_000;
const MAX_QTY = 100000;
const SKU_MAX_LENGTH = 80;

export function suggestCashAmounts(totalCents: number): number[] {
  if (totalCents <= 0) return [];
  const set = new Set<number>();
  const add = (amount: number) => {
    if (amount > totalCents && amount - totalCents <= MAX_OVERPAY_CENTS) set.add(amount);
  };
  for (const step of BILL_STEPS_CENTS) add(Math.ceil(totalCents / step) * step);
  // Si el total ya es casi redondo, ofrecer también los billetes siguientes (ej. 195 → 200, 250, 300).
  const base50 = Math.ceil(totalCents / 5000) * 5000;
  add(base50 + 5000);
  add(base50 + 10000);
  return [...set].sort((a, b) => a - b).slice(0, 4);
}

/** Cantidad escrita por la cajera: solo enteros 1..100000 ("1e3", "2.5" o "-1" no valen). */
export function parseQuantityText(text: string): { value: number | null; error: string | null } {
  const t = text.trim();
  if (t === '') return { value: null, error: 'Escribe una cantidad.' };
  if (!/^\d+$/.test(t)) return { value: null, error: 'Usa solo números enteros, por ejemplo 3.' };
  const n = Number(t);
  if (n < 1) return { value: null, error: 'La cantidad mínima es 1.' };
  if (n > MAX_QTY) return { value: null, error: 'La cantidad máxima es 100,000.' };
  return { value: n, error: null };
}

function isPriceChangedError(err: ApiError): boolean {
  return err.status === 409 && err.code === 'PRICE_CHANGED';
}

function priceChangedQuote(err: ApiError): QuoteResponse | null {
  const q = (err.payload?.quote ?? null) as QuoteResponse | null;
  return q && Array.isArray(q.lines) && Number.isSafeInteger(q.total_cents) ? q : null;
}

const SEARCH_LIST_ID = 'pos-search-results';

export function PosScreen({
  user,
  workstation,
  onSelectWorkstation,
  onNavigate,
  uncertainSale,
  onChangeUncertainSale,
  recoveryError,
  qrCheckoutEnabled = false,
  qrReconciliationEnabled = false,
  qrSimulated = false,
  posQuickPriceGlobalEnabled = false,
}: PosScreenProps) {
  const canResolvePendingQr = qrCheckoutEnabled || qrReconciliationEnabled;
  const isAdmin = user.role === 'admin';

  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(
    uncertainSale?.branchId ?? workstation?.branchId ?? null,
  );
  const menuScope = useAdminBranch();
  const menuBranchId = menuScope?.branchId ?? null;
  const menuBranchRef = useRef(menuBranchId);
  menuBranchRef.current = menuBranchId;
  const workstationRef = useRef(workstation);
  workstationRef.current = workstation;
  const uncertainSaleRef = useRef(uncertainSale);
  uncertainSaleRef.current = uncertainSale;

  const [currentSession, setCurrentSession] = useState<RegisterSessionDetail | null>(null);
  const [loadingContext, setLoadingContext] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  // Entrada por SKU exacto o búsqueda rápida automática
  const [skuInput, setSkuInput] = useState('');
  const [addQtyInput, setAddQtyInput] = useState('1');
  // Búsquedas de código en curso: el campo sigue libre para no perder el siguiente escaneo.
  const [pendingLookups, setPendingLookups] = useState(0);
  const addingSku = pendingLookups > 0;
  const [skuError, setSkuError] = useState<string | null>(null);
  const [skuInfo, setSkuInfo] = useState<string | null>(null);
  const [addQtyError, setAddQtyError] = useState<string | null>(null);
  // Cantidades del carrito en edición: se validan al salir del campo o con Enter
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [qtyErrors, setQtyErrors] = useState<Record<string, string>>({});
  const [wholesaleNotice, setWholesaleNotice] = useState<string | null>(null);
  const [priceChangedNotice, setPriceChangedNotice] = useState<string | null>(null);
  const checkoutPanelRef = useRef<HTMLDivElement | null>(null);
  const nextCustomerBtnRef = useRef<HTMLButtonElement | null>(null);
  const draftRestoredRef = useRef(false);
  const wholesaleSeenRef = useRef<Map<number, boolean> | null>(new Map());
  const wholesaleTimerRef = useRef<number | null>(null);
  const skuInputRef = useRef<HTMLInputElement | null>(null);
  const receivedInputRef = useRef<HTMLInputElement | null>(null);
  const cardInputRef = useRef<HTMLInputElement | null>(null);
  const mixedCashInputRef = useRef<HTMLInputElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  // Coincidencias del buscador (código o nombre) mientras se escribe
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogTerm, setCatalogTerm] = useState('');
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [highlighted, setHighlighted] = useState(-1);
  const [catalogResults, setCatalogResults] = useState<BranchCatalogProduct[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const catalogSeqRef = useRef(0);
  const [brokenImageUrls, setBrokenImageUrls] = useState<Record<string, boolean>>({});
  const [previewImage, setPreviewImage] = useState<{
    url: string;
    name: string;
    sku: string;
  } | null>(null);

  // Carrito y cotización oficial del servidor (/api/quotes)
  // Si existe una venta incierta retenida en memoria de App, restaurar exactamente su carrito y cotización
  const [cart, setCart] = useState<PosCartRow[]>(() =>
    uncertainSale ? [...uncertainSale.cartSnapshot] : [],
  );
  const [quote, setQuote] = useState<QuoteResponse | null>(
    () => uncertainSale?.quoteSnapshot ?? null,
  );
  const [quoting, setQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const quoteSeqRef = useRef(0);

  // Cobro en efectivo, tarjeta (terminal físico externo) y modo mixto (Efectivo + QR)
  const [checkoutMode, setCheckoutMode] = useState<'cash' | 'card' | 'mixed'>(() =>
    uncertainSale?.slot.payload.payment_method === 'card' ? 'card' : 'cash',
  );
  const [receivedBs, setReceivedBs] = useState<string>(() =>
    uncertainSale?.slot.payload.payment_method === 'card' ? '' : (uncertainSale?.receivedBs ?? ''),
  );
  const [cardAmountBs, setCardAmountBs] = useState<string>(() =>
    uncertainSale?.slot.payload.payment_method === 'card' ? (uncertainSale?.receivedBs ?? '') : '',
  );
  const [mixedCashBs, setMixedCashBs] = useState<string>('');
  const [selling, setSelling] = useState(false);
  // Un código que se terminó de buscar mientras ya se cobraba no debe entrar al carrito.
  const cartLockedRef = useRef(false);
  const [saleError, setSaleError] = useState<string | null>(
    () => uncertainSale?.errorMessage ?? null,
  );
  const [recentSessionSalesCheck, setRecentSessionSalesCheck] = useState<
    SessionSaleRecord[] | null
  >(null);
  const [confirmClearAfterCheck, setConfirmClearAfterCheck] = useState(false);
  const saleSlotRef = useRef<PendingIdempotentSlot<CreateSalePayload> | null>(
    uncertainSale?.slot ?? null,
  );

  const saleUncertain = uncertainSale !== null;

  useEffect(() => {
    if (uncertainSale) {
      saleSlotRef.current = uncertainSale.slot;
    }
  }, [uncertainSale]);

  // Último comprobante confirmado por servidor y modal de detalle
  const [lastCompletedSale, setLastCompletedSale] = useState<
    | (CreateSaleResponse & {
        replayed: boolean;
        quotedTotalBeforeSale: number | null;
        paymentMethod?: 'cash' | 'card' | 'qr' | 'mixed';
        qrAmountCents?: number;
        payerSummary?: string | null;
      })
    | null
  >(null);
  const [inspectedSaleDetail, setInspectedSaleDetail] = useState<SaleDetailResponse | null>(null);

  // ==================== ESTADO DE COBRO QR (UI-09 — CONTRATO INTEGRACION_FRONTEND_QR.md) ====================
  const [activeQrAttempt, setActiveQrAttempt] = useState<ActiveQrAttemptState | null>(null);
  const [qrRecoveryError, setQrRecoveryError] = useState<string | null>(null);
  const [qrRecoveryLoading, setQrRecoveryLoading] = useState(false);
  const qrRecoveryBlocked = canResolvePendingQr && (qrRecoveryLoading || qrRecoveryError !== null);
  const [qrRecoveryRetrySeq, setQrRecoveryRetrySeq] = useState(0);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrGenerating, setQrGenerating] = useState(false);
  const [qrChecking, setQrChecking] = useState(false);
  const [qrCancelling, setQrCancelling] = useState(false);
  const [qrNowMs, setQrNowMs] = useState<number>(() => Date.now());
  const qrCreateSlotRef = useRef<PendingIdempotentSlot<CreateQrAttemptPayload> | null>(null);
  const qrCancelSlotRef = useRef<PendingIdempotentSlot<{ attemptId: string }> | null>(null);
  const qrCheckInFlightRef = useRef(false);
  const latestQrPayerSummaryRef = useRef<string | null>(null);

  const hasActiveQrLock =
    activeQrAttempt !== null &&
    activeQrAttempt.status !== 'completed' &&
    activeQrAttempt.status !== 'cancelled';

  const qrIsExpired = useMemo(() => {
    if (!activeQrAttempt?.expiresAt) return false;
    const expMs = Date.parse(activeQrAttempt.expiresAt);
    if (Number.isNaN(expMs)) return false;
    return qrNowMs >= expMs;
  }, [activeQrAttempt?.expiresAt, qrNowMs]);

  useEffect(() => {
    if (!activeQrAttempt?.expiresAt || !hasActiveQrLock) return;
    setQrNowMs(Date.now());
    const timer = window.setInterval(() => setQrNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeQrAttempt?.expiresAt, hasActiveQrLock]);

  cartLockedRef.current = saleUncertain || selling || hasActiveQrLock;
  const activeSections = useContext(SectionsContext) ?? sectionsOf(user);
  const canAssignPendingPrice =
    posQuickPriceGlobalEnabled && activeSections.includes('pos-quick-price');
  const [quickPriceTarget, setQuickPriceTarget] = useState<{
    product: BranchCatalogProduct;
    quantityToAdd: number;
    focusSearch: boolean;
  } | null>(null);
  const saleInProgress =
    cart.length > 0 || saleUncertain || selling || hasActiveQrLock || quickPriceTarget !== null;
  useEffect(() => {
    setSaleInProgress(saleInProgress);
    return () => setSaleInProgress(false);
  }, [saleInProgress]);

  const loadSessionForBranch = useCallback(
    async (branch: Branch) => {
      setPageError(null);
      try {
        const session = await getCurrentRegisterSession(branch.id);
        setCurrentSession(session);
        if (session) {
          onSelectWorkstation({
            branchId: branch.id,
            branchName: branch.name,
            registerId: session.register_id,
            registerName: session.register_name,
            sessionId: session.id,
            isOpen: true,
          });
        }
      } catch (err) {
        if (err instanceof ApiError) {
          setPageError(err.message);
        } else {
          setPageError('No se pudo verificar tu sesión activa en esta sucursal.');
        }
      }
    },
    [onSelectWorkstation],
  );

  const loadInitialBranches = useCallback(async () => {
    setLoadingContext(true);
    setPageError(null);
    try {
      const assigned = await listAssignedBranches();
      setBranches(assigned);
      if (assigned.length === 0) {
        setSelectedBranchId(null);
        setCurrentSession(null);
        return;
      }

      const lockedUncertain = uncertainSaleRef.current;
      if (lockedUncertain) {
        const lockedBranch = assigned.find((b) => b.id === lockedUncertain.branchId);
        if (!lockedBranch) {
          setSelectedBranchId(null);
          setCurrentSession(null);
          setPageError('La sucursal de la venta pendiente ya no está asignada. Solicita revisión antes de reintentar.');
          return;
        }
        setSelectedBranchId(lockedBranch.id);
        await loadSessionForBranch(lockedBranch);
        return;
      }

      const ws = workstationRef.current;
      let chosen = (ws && assigned.find((b) => b.id === ws.branchId)) ?? null;

      if (!chosen) {
        for (const b of assigned) {
          const s = await getCurrentRegisterSession(b.id);
          if (s) {
            chosen = b;
            setSelectedBranchId(b.id);
            setCurrentSession(s);
            onSelectWorkstation({
              branchId: b.id,
              branchName: b.name,
              registerId: s.register_id,
              registerName: s.register_name,
              sessionId: s.id,
              isOpen: true,
            });
            return;
          }
        }
        const fromMenu = assigned.find((b) => b.id === menuBranchRef.current) ?? null;
        if (assigned.length > 1 && !fromMenu) {
          // Varias sucursales y ninguna caja propia abierta: la persona elige.
          setSelectedBranchId(null);
          setCurrentSession(null);
          return;
        }
        chosen = fromMenu ?? assigned[0];
      }

      setSelectedBranchId(chosen.id);
      await loadSessionForBranch(chosen);
    } catch (err) {
      if (err instanceof ApiError) {
        setPageError(err.message);
      } else {
        setPageError('No fue posible cargar el contexto inicial del Punto de Venta.');
      }
    } finally {
      setLoadingContext(false);
    }
  }, [loadSessionForBranch, onSelectWorkstation]);

  useEffect(() => {
    void loadInitialBranches();
  }, [loadInitialBranches]);

  const activeBranch = branches.find((b) => b.id === selectedBranchId) ?? null;

  useEffect(() => {
    if (!loadingContext && activeBranch && !saleUncertain) {
      skuInputRef.current?.focus();
    }
  }, [activeBranch, loadingContext, saleUncertain]);

  useEffect(() => {
    function handlePosShortcuts(e: KeyboardEvent) {
      if (quickPriceTarget) return;
      if (e.key === 'Escape') {
        if (previewImage) return;
        if (catalogOpen) {
          e.preventDefault();
          closeSearch();
          skuInputRef.current?.focus();
          return;
        }
      }
      if (saleUncertain || selling) return;
      if (e.key === 'F2' || e.key === 'F3') {
        e.preventDefault();
        skuInputRef.current?.focus();
        skuInputRef.current?.select();
      } else if (e.key === 'F4') {
        const targetInput =
          checkoutMode === 'mixed'
            ? mixedCashInputRef.current
            : checkoutMode === 'card'
              ? cardInputRef.current
              : receivedInputRef.current;
        if (targetInput && !targetInput.disabled) {
          e.preventDefault();
          targetInput.focus();
          targetInput.select();
        }
      } else if (e.key === 'F8') {
        if (quote && checkoutMode === 'cash') {
          e.preventDefault();
          setReceivedBs(centsToDecimalInput(quote.total_cents));
          window.setTimeout(() => {
            confirmBtnRef.current?.focus();
          }, 0);
        } else if (quote && checkoutMode === 'card') {
          e.preventDefault();
          setCardAmountBs(centsToDecimalInput(quote.total_cents));
          window.setTimeout(() => {
            confirmBtnRef.current?.focus();
          }, 0);
        }
      }
    }
    window.addEventListener('keydown', handlePosShortcuts);
    return () => window.removeEventListener('keydown', handlePosShortcuts);
  }, [catalogOpen, checkoutMode, previewImage, quickPriceTarget, quote, saleUncertain, selling]);

  // Recalcular cotización en el servidor cada vez que cambia el carrito (salvo cuando está bloqueado en estado incierto)
  const refreshServerQuote = useCallback(async (branchId: number, rows: PosCartRow[]) => {
    const seq = ++quoteSeqRef.current;
    if (rows.length === 0) {
      setQuote(null);
      setQuoteError(null);
      setQuoting(false);
      return;
    }

    setQuoting(true);
    setQuoteError(null);
    try {
      const res = await quotePosItems(
        branchId,
        rows.map(toCartLineInput),
      );
      if (seq === quoteSeqRef.current) {
        setQuote(res);
      }
    } catch (err) {
      if (seq === quoteSeqRef.current) {
        setQuote(null);
        if (err instanceof ApiError) {
          setQuoteError(err.message);
        } else {
          setQuoteError('No se pudo obtener la cotización del servidor.');
        }
      }
    } finally {
      if (seq === quoteSeqRef.current) {
        setQuoting(false);
      }
    }
  }, []);

  useEffect(() => {
    if (selectedBranchId !== null && !saleUncertain && !hasActiveQrLock) {
      void refreshServerQuote(selectedBranchId, cart);
    }
  }, [cart, hasActiveQrLock, refreshServerQuote, saleUncertain, selectedBranchId]);

  // Recuperar automáticamente cualquier intento QR pendiente de la sesión activa (incluso si se deshabilitó emitir nuevos QR)
  useEffect(() => {
    if (!canResolvePendingQr || !currentSession) {
      setQrRecoveryError(null);
      setQrRecoveryLoading(false);
      return;
    }
    let cancelled = false;
    setQrRecoveryLoading(true);
    async function checkSessionPendingQr() {
      if (!currentSession) return;
      try {
        const res = await listSessionQrAttempts(currentSession.id, 1, 10);
        if (cancelled) return;
        setQrRecoveryError(null);
        const unresolved = res.data.find((a) =>
          ['prepared', 'generating', 'pending', 'unknown', 'review'].includes(a.status),
        );
        if (unresolved) {
          const snapLines = extractSnapshotLines(unresolved.cart_snapshot);
          const totalUnits = snapLines.reduce((acc, l) => acc + l.units, 0);
          setActiveQrAttempt((prev) => {
            if (prev && prev.publicId === unresolved.public_id) return prev;
            const recoveredCashCents = unresolved.cash_amount_cents ?? 0;
            const recoveredMode =
              unresolved.payment_mode === 'mixed' || recoveredCashCents > 0 ? 'mixed' : 'qr';
            const recoveredSaleTotal =
              unresolved.sale_total_cents ?? unresolved.total_cents + recoveredCashCents;
            return {
              publicId: unresolved.public_id,
              status: unresolved.status,
              paymentMode: recoveredMode,
              saleTotalCents: recoveredSaleTotal,
              cashAmountCents: recoveredCashCents,
              totalCents: unresolved.total_cents,
              currency: unresolved.currency,
              linesSummary:
                snapLines.length > 0
                  ? `${snapLines.length} ${snapLines.length === 1 ? 'línea' : 'líneas'} · ${totalUnits} u.`
                  : 'Intento de sesión',
              lockedLines: snapLines,
              imageAvailable: unresolved.status === 'pending',
              expiresAt: unresolved.expires_at ?? null,
              isRecovered: true,
              communicationError: null,
              issueCode: unresolved.issue_code ?? null,
              bankPaymentConfirmed: Boolean(unresolved.bank_payment_confirmed),
              bankReportedPaid: Boolean(unresolved.bank_reported_paid),
              saleId: unresolved.sale?.id ?? null,
            };
          });
          setQrModalOpen(true);
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError) {
          setQrRecoveryError(err.message);
        } else {
          setQrRecoveryError(
            'No se pudo comprobar si existe un cobro QR pendiente en esta sesión. Reintenta antes de emitir un nuevo QR.',
          );
        }
      } finally {
        if (!cancelled) setQrRecoveryLoading(false);
      }
    }
    void checkSessionPendingQr();
    return () => {
      cancelled = true;
    };
  }, [canResolvePendingQr, currentSession, qrRecoveryRetrySeq]);

  // Si se edita el precio o nombre de un producto en otra pestaña y se regresa al POS, recotizar automáticamente
  useEffect(() => {
    if (selectedBranchId === null || saleUncertain || selling || cart.length === 0) return;

    function handleFocusOrVisible() {
      if (document.visibilityState === 'hidden') return;
      if (selectedBranchId !== null && !saleUncertain && !selling && cart.length > 0) {
        void refreshServerQuote(selectedBranchId, cart);
      }
    }

    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [cart, refreshServerQuote, saleUncertain, selectedBranchId, selling]);

  // ==================== BORRADOR DEL CARRITO (sobrevive a cambiar de pantalla y recargar) ====================
  useEffect(() => {
    if (draftRestoredRef.current || loadingContext || selectedBranchId === null) return;
    draftRestoredRef.current = true;
    if (uncertainSaleRef.current) {
      clearCartDraft(user.id);
      return;
    }
    const draft = readCartDraft(user.id, selectedBranchId);
    if (!draft) return;
    if (draft.sessionId !== null && currentSession && currentSession.id !== draft.sessionId) {
      // La caja se cerró y volvió a abrir: ese carrito ya no corresponde a esta sesión.
      clearCartDraft(user.id);
      return;
    }
    wholesaleSeenRef.current = null; // la primera cotización restaurada no genera aviso
    setCart((prev) => (prev.length === 0 ? draft.rows : prev));
    setReceivedBs((prev) => (prev === '' ? draft.receivedBs : prev));
    setSkuInfo(
      `Recuperamos el carrito que tenías: ${draft.rows.length} ${draft.rows.length === 1 ? 'producto' : 'productos'}.`,
    );
  }, [currentSession, loadingContext, selectedBranchId, user.id]);

  useEffect(() => {
    if (!draftRestoredRef.current || selectedBranchId === null) return;
    if (saleUncertain || hasActiveQrLock) {
      // El cobro en curso guarda su propio respaldo; el borrador ya no aplica.
      clearCartDraft(user.id);
      return;
    }
    saveCartDraft(user.id, selectedBranchId, currentSession?.id ?? null, cart, receivedBs);
  }, [cart, currentSession?.id, hasActiveQrLock, receivedBs, saleUncertain, selectedBranchId, user.id]);

  // Aviso breve cuando una línea alcanza el mínimo mayorista de su producto
  useEffect(() => {
    if (!quote) return;
    const seen = wholesaleSeenRef.current;
    const next = new Map<number, boolean>();
    let newlyWholesale: string | null = null;
    for (const line of quote.lines) {
      const isWholesale = isWholesaleLine(line);
      next.set(line.product_id, isWholesale);
      if (seen && isWholesale && seen.get(line.product_id) !== true) newlyWholesale = line.name;
    }
    wholesaleSeenRef.current = next;
    if (!newlyWholesale) return;
    setWholesaleNotice(newlyWholesale);
    if (wholesaleTimerRef.current !== null) window.clearTimeout(wholesaleTimerRef.current);
    wholesaleTimerRef.current = window.setTimeout(() => {
      wholesaleTimerRef.current = null;
      setWholesaleNotice(null);
    }, 3500);
  }, [quote]);

  useEffect(
    () => () => {
      if (wholesaleTimerRef.current !== null) window.clearTimeout(wholesaleTimerRef.current);
    },
    [],
  );

  const quoteLineByProductId = useMemo(() => {
    const map = new Map<number, QuoteResponse['lines'][number]>();
    if (quote) {
      for (const line of quote.lines) {
        map.set(line.product_id, line);
      }
    }
    return map;
  }, [quote]);

  const rowCountByProductId = useMemo(() => {
    const map = new Map<number, number>();
    for (const row of cart) {
      map.set(row.productId, (map.get(row.productId) ?? 0) + 1);
    }
    return map;
  }, [cart]);

  const totalQuotedUnits = useMemo(() => {
    if (!quote) return 0;
    return quote.lines.reduce((acc, line) => acc + line.units, 0);
  }, [quote]);

  const stockShortageLines = useMemo(() => {
    if (!quote) return [];
    return quote.lines.filter(
      (line) => line.stock_mode === 'controlled' && (line.stock_units ?? 0) < line.units,
    );
  }, [quote]);

  function handleSelectBranch(branch: Branch) {
    if (saleUncertain || selling || hasActiveQrLock) return;
    setSelectedBranchId(branch.id);
    setCart([]);
    setQtyDrafts({});
    setQtyErrors({});
    setQuote(null);
    setSkuError(null);
    setSkuInfo(null);
    setSaleError(null);
    setLastCompletedSale(null);
    setCatalogResults([]);
    void loadSessionForBranch(branch);
  }

  /** Devuelve por qué no se pudo agregar, o null si entró al carrito. */
  function addProductToCart(product: BranchCatalogProduct, quantityToAdd: number, focusSearch = true): string | null {
    if (cartLockedRef.current) return 'Termina el cobro en curso antes de agregar productos.';
    const reject = (message: string) => {
      setSkuError(message);
      return message;
    };
    setSkuError(null);
    setSkuInfo(null);
    setSaleError(null);
    setPriceChangedNotice(null);
    setLastCompletedSale(null);

    if (!product.stock_configured) {
      return reject(
        `«${product.name}» · ${product.sku} todavía no tiene stock configurado en esta sucursal. Pide a administración que lo configure.`,
      );
    }

    if (product.stock_mode === 'controlled' && (product.stock_units ?? 0) <= 0) {
      return reject(
        `«${product.name}» · ${product.sku} está agotado.`,
      );
    }

    const pres = defaultPresentation(product);
    if (!pres) {
      return reject(`«${product.name}» no tiene una presentación de venta habilitada.`);
    }

    const unitsAdded = quantityToAdd * presentationUnits(pres, product.units_per_box);
    const existingProductUnits = cart
      .filter((r) => r.productId === product.id)
      .reduce((acc, r) => acc + r.quantity * presentationUnits(r.presentation, r.unitsPerBox), 0);
    const projectedUnits = existingProductUnits + unitsAdded;

    const minWholesale = product.wholesale_min_units ?? 3;

    if (isCompletelyUnpriced(product)) {
      if (canAssignPendingPrice) {
        closeSearch();
        setQuickPriceTarget({ product, quantityToAdd, focusSearch });
        return null;
      }
      return reject(
        `«${product.name}» · ${product.sku} aún no tiene precios configurados. Solicita a administración asignarle precio antes de vender.`,
      );
    }

    if (product.price_status === 'incomplete') {
      return reject(
        `«${product.name}» · ${product.sku} tiene una configuración parcial de precios. Solicita a administración completarla desde Productos.`,
      );
    }

    if (
      (product.retail_cents === null || product.retail_cents <= 0) &&
      (product.wholesale_cents === null || product.wholesale_cents <= 0)
    ) {
      return reject(
        `«${product.name}» · ${product.sku} aún no tiene precios configurados. Solicita a administración asignarle precio antes de vender.`,
      );
    }

    if (projectedUnits < minWholesale && (product.retail_cents === null || product.retail_cents <= 0)) {
      return reject(
        `«${product.name}» · ${product.sku} aún no tiene Precio público configurado. Solicita a administración asignarle precio antes de vender.`,
      );
    }

    if (projectedUnits >= minWholesale && (product.wholesale_cents === null || product.wholesale_cents <= 0)) {
      return reject(
        `«${product.name}» · ${product.sku} no tiene Precio mayorista configurado para ${minWholesale} o más unidades. Solicita a administración configurarlo antes de cobrar.`,
      );
    }

    const rowId = `${product.sku}::${pres}`;
    setCart((prev) => {
      const existing = prev.find((r) => r.rowId === rowId);
      const rawNext = existing
        ? prev.map((r) =>
            r.rowId === rowId
              ? { ...r, quantity: Math.min(100000, existing.quantity + quantityToAdd) }
              : r,
          )
        : [
            ...prev,
            {
              rowId,
              productId: product.id,
              sku: product.sku,
              name: product.name,
              presentation: pres,
              quantity: Math.min(100000, quantityToAdd),
              retailCents: product.retail_cents,
              wholesaleCents: product.wholesale_cents,
              wholesaleMinUnits: minWholesale,
              sellUnit: product.sell_unit,
              sellDozen: product.sell_dozen,
              sellBox: product.sell_box,
              unitsPerBox: product.units_per_box,
              imageUrl: product.image_urls?.[0] ?? null,
              factoryCode: product.factory_code ?? null,
              applyDiscount: false,
            },
          ];
      const normalized = normalizeWholesaleDiscounts(rawNext);
      if (normalized.clearedNames.length > 0) {
        const names = normalized.clearedNames.join(', ');
        queueMicrotask(() => {
          setSkuInfo(
            `Al llegar a 3+ unidades en «${names}» se aplica Precio Mayorista (no acumulable con el 10% individual).`,
          );
        });
      }
      return normalized.rows;
    });
    if (focusSearch) skuInputRef.current?.focus();
    return null;
  }

  /** Cámara del celular: suma una unidad por lectura y sigue leyendo. */
  async function handleCameraCode(code: string): Promise<ScanResult> {
    if (selectedBranchId === null) return { close: true };
    const product = await findScannedBranchProduct(selectedBranchId, code);
    if (!product) return { ok: false, message: notFoundMessage(code) };
    const willOpenQuickPrice =
      canAssignPendingPrice &&
      isCompletelyUnpriced(product) &&
      product.stock_configured &&
      (product.stock_mode !== 'controlled' || (product.stock_units ?? 0) > 0) &&
      (product.sell_unit || product.sell_dozen || product.sell_box);
    const problem = addProductToCart(product, 1, false);
    if (problem) return { ok: false, message: problem };
    if (willOpenQuickPrice) return { close: true };
    return { ok: true, message: `Agregado: ${product.name}` };
  }

  const runCatalogSearch = useCallback(async (branchId: number, queryText: string) => {
    const seq = ++catalogSeqRef.current;
    setLoadingCatalog(true);
    try {
      const res = await listBranchCatalogProducts({
        branchId,
        q: queryText.trim(),
        page: 1,
        perPage: 20,
        availableFirst: true,
      });
      if (seq === catalogSeqRef.current) {
        setCatalogResults(Array.isArray(res?.data) ? res.data : []);
        setCatalogTotal(res?.total ?? 0);
        setCatalogTerm(queryText.trim());
        setHighlighted(-1);
        setCatalogOpen(true);
      }
      return res;
    } catch (err) {
      if (seq === catalogSeqRef.current && err instanceof ApiError) {
        setSkuError(err.message);
      }
      return null;
    } finally {
      if (seq === catalogSeqRef.current) {
        setLoadingCatalog(false);
      }
    }
  }, []);

  /** Cierra las coincidencias y descarta cualquier búsqueda que siga en camino. */
  const closeSearch = useCallback(() => {
    catalogSeqRef.current += 1;
    setLoadingCatalog(false);
    setCatalogOpen(false);
    setCatalogResults([]);
    setHighlighted(-1);
  }, []);

  // Busca mientras se escribe. Un lector termina con Enter antes de la espera y no llega a buscar.
  useEffect(() => {
    const term = skuInput.trim();
    if (term.length < 2 || selectedBranchId === null || saleUncertain || selling || hasActiveQrLock) return;
    const timer = window.setTimeout(() => {
      void runCatalogSearch(selectedBranchId, term);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [hasActiveQrLock, runCatalogSearch, saleUncertain, selectedBranchId, selling, skuInput]);

  async function handleAddByExactSku(event: React.FormEvent) {
    event.preventDefault();
    if (selectedBranchId === null || cartLockedRef.current) return;

    const term = skuInput.trim();
    if (term.length === 0) {
      if (addingSku) return;
      setSkuInfo(null);
      setSkuError('Escanea el código o escribe el nombre del producto.');
      skuInputRef.current?.focus();
      return;
    }
    // Solo se agrega una coincidencia si la persona la eligió con las flechas.
    const chosen = catalogOpen ? catalogResults[highlighted] : undefined;
    if (chosen) {
      if (canSelectInPos(chosen, canAssignPendingPrice)) handleAddFromCatalog(chosen);
      return;
    }

    setSkuError(null);
    setSkuInfo(null);
    const qty = parseQuantityText(addQtyInput);
    if (qty.value === null) {
      setAddQtyError(qty.error);
      return;
    }
    setAddQtyError(null);

    // El campo se libera ya: si se escanea otro producto enseguida, los dos entran.
    setSkuInput('');
    setAddQtyInput('1');
    closeSearch();
    skuInputRef.current?.focus();
    const giveBack = () => {
      setSkuInput((current) => (current === '' ? term : current));
      setAddQtyInput((current) => (current === '1' ? addQtyInput : current));
    };
    setPendingLookups((n) => n + 1);
    try {
      addProductToCart(await findBranchProductByExactSku(selectedBranchId, term), qty.value);
    } catch (err) {
      giveBack();
      if (!(err instanceof ApiError)) {
        setSkuError('No se pudo buscar el producto. Revisa la conexión e intenta de nuevo.');
      } else if (err.status !== 404) {
        setSkuError(err.message);
      } else {
        const fallback = await runCatalogSearch(selectedBranchId, term);
        if (fallback && fallback.data.length === 0) {
          closeSearch();
          setSkuError(`No encontramos «${term}». Revisa el código o prueba con parte del nombre.`);
        }
      }
    } finally {
      setPendingLookups((n) => n - 1);
    }
  }

  function handleSearchKeyDown(event: React.KeyboardEvent) {
    if (!catalogOpen || catalogResults.length === 0) return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    setHighlighted((i) => Math.max(-1, Math.min(catalogResults.length - 1, i + step)));
  }

  function handleAddFromCatalog(item: BranchCatalogProduct) {
    const parsed = parseQuantityText(addQtyInput);
    if (parsed.value === null) {
      setAddQtyError(parsed.error);
      return;
    }
    const opensQuickPrice = canAssignPendingPrice && isCompletelyUnpriced(item);
    setAddQtyError(null);
    addProductToCart(item, parsed.value, !opensQuickPrice);
    closeSearch();
    setSkuInput('');
    setAddQtyInput('1');
    setSkuInfo(null);
    if (!opensQuickPrice) {
      skuInputRef.current?.focus();
    }
  }

  function clearQtyDraft(rowId: string) {
    setQtyDrafts(({ [rowId]: _d, ...rest }) => rest);
    setQtyErrors(({ [rowId]: _e, ...rest }) => rest);
  }

  /** Valida la cantidad escrita en una línea del carrito (al salir del campo o con Enter). */
  function commitQtyDraft(row: PosCartRow) {
    const draft = qtyDrafts[row.rowId];
    if (draft === undefined) return;
    const parsed = parseQuantityText(draft);
    if (parsed.value === null) {
      // Se conserva la cantidad anterior y se explica por qué no se aceptó.
      setQtyDrafts(({ [row.rowId]: _d, ...rest }) => rest);
      setQtyErrors((prev) => ({ ...prev, [row.rowId]: `${parsed.error} Se mantuvo ${row.quantity}.` }));
      return;
    }
    clearQtyDraft(row.rowId);
    if (parsed.value !== row.quantity) updateRowQuantity(row.rowId, parsed.value);
  }

  function updateRowQuantity(rowId: string, nextQuantity: number) {
    if (saleUncertain || selling || hasActiveQrLock) return;
    clearQtyDraft(rowId);
    setPriceChangedNotice(null);
    if (nextQuantity <= 0) {
      setCart((prev) => prev.filter((r) => r.rowId !== rowId));
      skuInputRef.current?.focus();
      return;
    }
    const clamped = Math.min(MAX_QTY, Math.trunc(nextQuantity));
    setCart((prev) => {
      const rawNext = prev.map((r) => (r.rowId === rowId ? { ...r, quantity: clamped } : r));
      const normalized = normalizeWholesaleDiscounts(rawNext);
      if (normalized.clearedNames.length > 0) {
        const names = normalized.clearedNames.join(', ');
        queueMicrotask(() => {
          setSkuInfo(
            `Al llegar a 3+ unidades en «${names}» se aplica Precio Mayorista (no acumulable con el 10% individual).`,
          );
        });
      }
      return normalized.rows;
    });
  }

  function updateRowPresentation(row: PosCartRow, nextPres: ProductPresentation) {
    if (saleUncertain || selling || hasActiveQrLock || row.presentation === nextPres) return;
    const targetRowId = `${row.sku}::${nextPres}`;
    setCart((prev) => {
      const duplicate = prev.find((r) => r.rowId === targetRowId);
      const rawNext = duplicate
        ? prev
            .filter((r) => r.rowId !== row.rowId)
            .map((r) =>
              r.rowId === targetRowId
                ? { ...r, quantity: Math.min(100000, r.quantity + row.quantity) }
                : r,
            )
        : prev.map((r) =>
            r.rowId === row.rowId ? { ...r, rowId: targetRowId, presentation: nextPres } : r,
          );
      const normalized = normalizeWholesaleDiscounts(rawNext);
      if (normalized.clearedNames.length > 0) {
        const names = normalized.clearedNames.join(', ');
        queueMicrotask(() => {
          setSkuInfo(
            `Al llegar a 3+ unidades en «${names}» se aplica Precio Mayorista (no acumulable con el 10% individual).`,
          );
        });
      }
      return normalized.rows;
    });
  }

  function toggleRowDiscount(row: PosCartRow) {
    if (saleUncertain || selling || hasActiveQrLock) return;
    const totalUnitsForProduct = cart
      .filter((r) => r.productId === row.productId)
      .reduce((acc, r) => acc + r.quantity * presentationUnits(r.presentation, r.unitsPerBox), 0);
    const minWholesale =
      quoteLineByProductId.get(row.productId)?.wholesale_min_units ?? row.wholesaleMinUnits ?? 3;
    if (totalUnitsForProduct >= minWholesale) {
      setSkuInfo(
        `«${row.name}» ya tiene Precio Mayorista (${minWholesale}+ u.). El descuento individual del 10% no es acumulable.`,
      );
      return;
    }
    setPriceChangedNotice(null);
    setSaleError(null);
    const nextValue = !Boolean(row.applyDiscount);
    setCart((prev) =>
      prev.map((r) => (r.productId === row.productId ? { ...r, applyDiscount: nextValue } : r)),
    );
  }

  const receivedParse = useMemo(() => parseMoneyInput(receivedBs, MAX_POS_MONEY_CENTS), [receivedBs]);
  const parsedReceivedCents = receivedParse.cents;

  const estimatedChangeCents = useMemo(() => {
    if (!quote || parsedReceivedCents === null) return null;
    return parsedReceivedCents - quote.total_cents;
  }, [parsedReceivedCents, quote]);

  const receivedError: string | null =
    receivedParse.error ??
    (quote && estimatedChangeCents !== null && estimatedChangeCents > MAX_OVERPAY_CENTS
      ? `El cambio no puede pasar de ${formatCentsToBolivianos(MAX_OVERPAY_CENTS)}. Revisa el monto recibido.`
      : null);

  const cardParse = useMemo(() => parseMoneyInput(cardAmountBs, MAX_POS_MONEY_CENTS), [cardAmountBs]);
  const parsedCardCents = cardParse.cents;

  const cardAmountError: string | null = useMemo(() => {
    if (cardParse.error) return cardParse.error;
    if (parsedCardCents === null) return null;
    if (parsedCardCents < 1) {
      return 'El monto cobrado con tarjeta debe ser mayor a Bs. 0.00.';
    }
    if (quote && parsedCardCents > quote.total_cents) {
      return 'El monto cobrado con tarjeta no puede superar el total a cobrar (no entrega cambio en efectivo).';
    }
    return null;
  }, [cardParse.error, parsedCardCents, quote]);

  const mixedCashParse = useMemo(
    () => parseMoneyInput(mixedCashBs, MAX_POS_MONEY_CENTS),
    [mixedCashBs],
  );
  const parsedMixedCashCents = mixedCashParse.cents;

  const mixedCashError: string | null = useMemo(() => {
    if (mixedCashParse.error) return mixedCashParse.error;
    if (parsedMixedCashCents === null) return null;
    if (parsedMixedCashCents < 1) {
      return 'El efectivo del pago mixto debe ser mayor a Bs. 0.00.';
    }
    if (quote && parsedMixedCashCents >= quote.total_cents) {
      return 'El efectivo cubre todo el total. Usa el método «Efectivo» para cobrar con cambio.';
    }
    return null;
  }, [mixedCashParse.error, parsedMixedCashCents, quote]);

  const mixedQrBalanceCents: number | null = useMemo(() => {
    if (
      !quote ||
      parsedMixedCashCents === null ||
      mixedCashError !== null ||
      parsedMixedCashCents < 1 ||
      parsedMixedCashCents >= quote.total_cents
    ) {
      return null;
    }
    return quote.total_cents - parsedMixedCashCents;
  }, [mixedCashError, parsedMixedCashCents, quote]);

  // ==================== COBRO QR CON IDEMPOTENCY-KEY Y BLOQUEO DE IMPORTE ====================
  async function handleGenerateQrForAttempt(publicId: string) {
    setQrGenerating(true);
    try {
      const gen = await generateQrAttempt(publicId);
      setActiveQrAttempt((prev) =>
        prev && prev.publicId === publicId
          ? {
              ...prev,
              status: gen.status,
              issueCode: gen.issue_code,
              imageAvailable: gen.image_available,
              expiresAt: gen.expires_at ?? null,
              communicationError: null,
            }
          : prev,
      );
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Error de comunicación al solicitar la emisión del código QR.';
      setActiveQrAttempt((prev) =>
        prev && prev.publicId === publicId
          ? {
              ...prev,
              status:
                err instanceof ApiError && err.status === 503
                  ? prev.status
                  : prev.status === 'prepared'
                    ? 'unknown'
                    : prev.status,
              communicationError: msg,
            }
          : prev,
      );
    } finally {
      setQrGenerating(false);
    }
  }

  async function handleStartQrCheckout(cashAmountCents = 0) {
    if (activeQrAttempt && hasActiveQrLock) {
      setQrModalOpen(true);
      return;
    }
    if (!qrCheckoutEnabled || !activeBranch || selling || saleUncertain) return;
    if (qrRecoveryLoading || qrRecoveryError) return;
    if (!currentSession) {
      setSaleError('Debes tener una sesión de caja abierta para iniciar un cobro QR.');
      return;
    }
    if (cart.length === 0 || !quote || stockShortageLines.length > 0) {
      setSaleError('Agrega productos con stock válido y espera la cotización del servidor.');
      return;
    }
    if (cashAmountCents > 0 && cashAmountCents >= quote.total_cents) {
      setSaleError('El efectivo asignado cubre todo el total; usa el modo Efectivo.');
      return;
    }

    setSaleError(null);
    const payload: CreateQrAttemptPayload =
      cashAmountCents > 0
        ? {
            session_id: currentSession.id,
            items: cart.map(toCartLineInput),
            cash_amount_cents: cashAmountCents,
          }
        : {
            session_id: currentSession.id,
            items: cart.map(toCartLineInput),
          };

    const slot = resolveIdempotentSlot(qrCreateSlotRef.current, 'qr-attempt', payload, 'qra');
    qrCreateSlotRef.current = slot;

    setQrGenerating(true);
    try {
      const { data: created } = await createQrAttempt(slot.payload, slot.key);
      const lockedLines: QrAttemptSnapshotLine[] = quote.lines.map((l) => ({
        product_id: l.product_id,
        sku: l.sku,
        name: l.name,
        units: l.units,
        base_unit_price_cents: l.base_unit_price_cents,
        discount_percent: l.discount_percent,
        discount_cents: l.discount_cents,
        unit_price_cents: l.unit_price_cents,
        subtotal_cents: l.subtotal_cents,
      }));
      const summaryText = `${cart.length} ${cart.length === 1 ? 'línea' : 'líneas'} · ${totalQuotedUnits} u.`;
      const resolvedCashCents = created.cash_amount_cents ?? cashAmountCents;
      const resolvedMode =
        created.payment_mode ?? (resolvedCashCents > 0 ? 'mixed' : 'qr');
      const resolvedSaleTotal =
        created.sale_total_cents ?? resolvedCashCents + created.total_cents;

      // Protección §15: si el servidor cotizó un total diferente al que veía la cajera antes de emitir el QR bancario,
      // cancelar el intento preparado localmente, refrescar el carrito y pedir confirmación del nuevo importe.
      if (resolvedSaleTotal !== quote.total_cents && created.status === 'prepared') {
        qrCreateSlotRef.current = null;
        try {
          const cancelSlot = resolveIdempotentSlot(
            null,
            'qr-cancel-price-change',
            { attempt_id: created.id },
            'qrc',
          );
          await cancelPreparedQrAttempt(created.id, cancelSlot.key);
        } catch {
          // Si falla la cancelación local, la consulta de sesión lo mostrará para resolución segura.
        }
        if (selectedBranchId !== null && cart.length > 0) {
          void refreshServerQuote(selectedBranchId, cart);
        }
        setPriceChangedNotice(
          `Los precios cambiaron y el QR no fue emitido. Nuevo total: ${formatCentsToBolivianos(resolvedSaleTotal)}. Revisa el carrito con el cliente y vuelve a cobrar.`,
        );
        setQrGenerating(false);
        return;
      }

      setActiveQrAttempt({
        publicId: created.id,
        status: created.status,
        paymentMode: resolvedMode,
        saleTotalCents: resolvedSaleTotal,
        cashAmountCents: resolvedCashCents,
        totalCents: created.total_cents,
        currency: created.currency,
        linesSummary: summaryText,
        lockedLines,
        imageAvailable: false,
        expiresAt: null,
        isRecovered: false,
        communicationError: null,
        issueCode: null,
        bankPaymentConfirmed: false,
        bankReportedPaid: false,
        saleId: null,
      });
      setQrModalOpen(true);
      await handleGenerateQrForAttempt(created.id);
    } catch (err) {
      if (err instanceof ApiError && isPriceChangedError(err) && !err.isUncertainNetwork) {
        qrCreateSlotRef.current = null;
        const fresh = priceChangedQuote(err);
        if (fresh) {
          quoteSeqRef.current += 1;
          setQuote(fresh);
        } else if (selectedBranchId !== null && cart.length > 0) {
          void refreshServerQuote(selectedBranchId, cart);
        }
        setPriceChangedNotice(
          fresh
            ? `Los precios cambiaron y el QR no se generó. Nuevo total: ${formatCentsToBolivianos(fresh.total_cents)}. Revísalo con el cliente y vuelve a cobrar.`
            : 'Los precios cambiaron y el QR no se generó. Revisa el nuevo total con el cliente y vuelve a cobrar.',
        );
        setQrGenerating(false);
        return;
      }
      if (!(err instanceof ApiError) || err.isUncertainNetwork || err.status >= 500) {
        setQrRecoveryError('No se confirmó la creación del intento. Consulta la sesión antes de emitir otro QR.');
      }
      if (err instanceof ApiError) {
        setSaleError(err.message);
      } else {
        setSaleError('No fue posible preparar el intento de cobro QR en el servidor.');
      }
      setQrGenerating(false);
    }
  }

  async function handleCheckQrStatus() {
    if (!activeQrAttempt || qrCheckInFlightRef.current) return;
    qrCheckInFlightRef.current = true;
    setQrChecking(true);
    const targetId = activeQrAttempt.publicId;
    try {
      const res = await checkQrAttempt(targetId);
      setActiveQrAttempt((prev) =>
        prev && prev.publicId === targetId
          ? {
              ...prev,
              status: res.status,
              issueCode: res.issue_code,
              bankPaymentConfirmed: res.bank_payment_confirmed,
              bankReportedPaid: res.bank_reported_paid,
              saleId: res.sale_id,
              communicationError: null,
            }
          : prev,
      );
      if (res.status === 'completed' && res.sale_id !== null && activeBranch) {
        qrCreateSlotRef.current = null;
        latestQrPayerSummaryRef.current = null;
        void getQrAttempt(targetId)
          .then((detail) => {
            const p = detail.payer_info;
            if (!p) return;
            const summaryParts = [
              p.sender_name,
              p.sender_bank_name,
              p.transaction_id ? `Tx #${p.transaction_id}` : null,
            ].filter(Boolean);
            const summary = summaryParts.length > 0 ? summaryParts.join(' · ') : null;
            if (summary) {
              latestQrPayerSummaryRef.current = summary;
              setLastCompletedSale((prev) =>
                prev && prev.sale_id === res.sale_id ? { ...prev, payerSummary: summary } : prev,
              );
            }
          })
          .catch(() => {});
        await loadSessionForBranch(activeBranch);
      }
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.status === 429
            ? 'Consulta demasiado frecuente (429). Espera unos segundos antes de volver a verificar.'
            : err.message
          : 'Error de comunicación con el servidor. El intento QR continúa protegido.';
      setActiveQrAttempt((prev) =>
        prev && prev.publicId === targetId
          ? {
              ...prev,
              communicationError: msg,
            }
          : prev,
      );
    } finally {
      qrCheckInFlightRef.current = false;
      setQrChecking(false);
    }
  }

  // Solo consulta mientras la cajera espera; ante error se pausa hasta reintento manual.
  useQrPolling(
    Boolean(canResolvePendingQr && qrModalOpen && !qrCancelling && activeQrAttempt?.status === 'pending' && !activeQrAttempt.communicationError),
    () => { void handleCheckQrStatus(); },
    6500,
  );

  async function handleCancelBankQr() {
    if (!activeQrAttempt || activeQrAttempt.status !== 'pending' || qrCancelling || qrChecking) return;
    const id=activeQrAttempt.publicId; setQrCancelling(true);
    try {
      const result=await apiRequest<{status: QrAttemptStatus; issue_code: string | null}>(`/api/qr-attempts/${encodeURIComponent(id)}/cancel-bank`,{method:'POST'});
      setActiveQrAttempt((prev)=>prev && prev.publicId===id ? {...prev,status:result.status,issueCode:result.issue_code,communicationError:null} : prev);
    } catch {
      setActiveQrAttempt((prev)=>prev && prev.publicId===id ? {...prev,status:'unknown',communicationError:'La cancelación es incierta. Consulta el estado antes de cobrar de nuevo.'} : prev);
    } finally { setQrCancelling(false); }
  }
  async function handleCancelPreparedQr() {
    if (!activeQrAttempt || activeQrAttempt.status !== 'prepared' || qrCancelling) return;
    const targetId = activeQrAttempt.publicId;
    const slot = resolveIdempotentSlot(
      qrCancelSlotRef.current,
      'qr-cancel-prepared',
      { attemptId: targetId },
      'qrc',
    );
    qrCancelSlotRef.current = slot;

    setQrCancelling(true);
    try {
      const { data: res } = await cancelPreparedQrAttempt(targetId, slot.key);
      qrCancelSlotRef.current = null;
      qrCreateSlotRef.current = null;
      setActiveQrAttempt((prev) =>
        prev && prev.publicId === targetId
          ? { ...prev, status: res.status, communicationError: null }
          : prev,
      );
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : 'No fue posible cancelar el intento preparado.';
      setActiveQrAttempt((prev) =>
        prev && prev.publicId === targetId ? { ...prev, communicationError: msg } : prev,
      );
    } finally {
      setQrCancelling(false);
    }
  }

  const resetInputsForNextCustomer = useCallback(() => {
    setCart([]);
    setQtyDrafts({});
    setQtyErrors({});
    setQuote(null);
    setReceivedBs('');
    setCardAmountBs('');
    setMixedCashBs('');
    setCheckoutMode('cash');
    setSkuInput('');
    setAddQtyInput('1');
    setSkuError(null);
    setSkuInfo(null);
    setSaleError(null);
    setPriceChangedNotice(null);
    closeSearch();
    clearCartDraft(user.id);
  }, [closeSearch, user.id]);

  const finishCompletedOrCancelledQr = useCallback(() => {
    if (!activeQrAttempt) return;
    const completedSaleId = activeQrAttempt.saleId;
    const completedQrCents = activeQrAttempt.totalCents;
    const completedCashCents = activeQrAttempt.cashAmountCents;
    const completedSaleTotalCents = activeQrAttempt.saleTotalCents;
    const completedMode = activeQrAttempt.paymentMode;
    const wasCompleted = activeQrAttempt.status === 'completed' && completedSaleId !== null;
    const wasCancelled = activeQrAttempt.status === 'cancelled';
    if (!wasCompleted && !wasCancelled) return;

    setQrModalOpen(false);
    setActiveQrAttempt(null);
    qrCreateSlotRef.current = null;
    qrCancelSlotRef.current = null;
    if (wasCompleted && completedSaleId !== null) {
      setLastCompletedSale({
        sale_id: completedSaleId,
        total_cents: completedSaleTotalCents,
        received_cents: completedMode === 'mixed' ? completedCashCents : completedQrCents,
        qrAmountCents: completedQrCents,
        change_cents: 0,
        replayed: false,
        quotedTotalBeforeSale: completedSaleTotalCents,
        paymentMethod: completedMode,
        payerSummary: latestQrPayerSummaryRef.current,
      });
      latestQrPayerSummaryRef.current = null;
      resetInputsForNextCustomer();
    }
    skuInputRef.current?.focus();
  }, [activeQrAttempt, resetInputsForNextCustomer]);

  function handleFinishCompletedOrCancelledQr() {
    finishCompletedOrCancelledQr();
  }

  // Cerrar automáticamente la ventana QR tras confirmar el pago bancario para agilizar la fila
  useEffect(() => {
    if (
      !qrModalOpen ||
      !activeQrAttempt ||
      activeQrAttempt.status !== 'completed' ||
      activeQrAttempt.saleId === null ||
      inspectedSaleDetail !== null
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      finishCompletedOrCancelledQr();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [activeQrAttempt, finishCompletedOrCancelledQr, inspectedSaleDetail, qrModalOpen]);

  // Limpiar automáticamente el aviso verde de venta confirmada tras unos segundos para dejar el POS limpio
  useEffect(() => {
    if (!lastCompletedSale || inspectedSaleDetail !== null) return;
    const delayMs =
      lastCompletedSale.paymentMethod === 'qr' || lastCompletedSale.paymentMethod === 'mixed'
        ? 4000
        : 7000;
    const timer = window.setTimeout(() => {
      setLastCompletedSale(null);
      skuInputRef.current?.focus();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [inspectedSaleDetail, lastCompletedSale]);

  // ==================== COBRO DIRECTO (EFECTIVO O TARJETA) CON IDEMPOTENCY-KEY ====================
  async function submitCashCheckout(useLockedSlot = false) {
    if (!activeBranch || selling || hasActiveQrLock || qrRecoveryBlocked) return;
    if (recoveryError) { setSaleError(recoveryError); return; }

    setSaleError(null);
    setPriceChangedNotice(null);
    setConfirmClearAfterCheck(false);

    let slot = uncertainSale?.slot ?? saleSlotRef.current;

    if (useLockedSlot) {
      if (!slot) return;
    } else {
      // Si hay un cobro incierto pendiente, jamás construir ni enviar un payload o clave nueva
      if (saleUncertain && slot) {
        return;
      }

      if (!currentSession) {
        setSaleError('Abre tu caja para poder cobrar.');
        return;
      }

      if (cart.length === 0 || !quote) {
        setSaleError('Agrega productos y espera a que se calcule el total.');
        return;
      }

      if (checkoutMode === 'card') {
        if (cardAmountError || parsedCardCents === null || parsedCardCents !== quote.total_cents) {
          cardInputRef.current?.focus();
          return;
        }
        const payload: CreateSaleWithExpectedTotalPayload = {
          session_id: currentSession.id,
          payment_method: 'card',
          received_cents: parsedCardCents,
          expected_total_cents: quote.total_cents,
          items: cart.map(toCartLineInput),
        };
        slot = resolveIdempotentSlot(saleSlotRef.current, 'pos-sale', payload, 'sale');
        saleSlotRef.current = slot;
      } else {
        if (receivedError || parsedReceivedCents === null) {
          receivedInputRef.current?.focus();
          return;
        }

        if (parsedReceivedCents < quote.total_cents) {
          receivedInputRef.current?.focus();
          return;
        }

        const changeCents = parsedReceivedCents - quote.total_cents;
        if (
          changeCents > LARGE_CHANGE_CENTS &&
          typeof window.confirm === 'function' &&
          !window.confirm(
            `Vas a entregar ${formatCentsToBolivianos(changeCents)} de cambio. ¿El cliente te dio ${formatCentsToBolivianos(parsedReceivedCents)}?`,
          )
        ) {
          receivedInputRef.current?.focus();
          receivedInputRef.current?.select();
          return;
        }

        const payload: CreateSaleWithExpectedTotalPayload = {
          session_id: currentSession.id,
          payment_method: 'cash',
          received_cents: parsedReceivedCents,
          expected_total_cents: quote.total_cents,
          items: cart.map(toCartLineInput),
        };

        slot = resolveIdempotentSlot(saleSlotRef.current, 'pos-sale', payload, 'sale');
        saleSlotRef.current = slot;
      }
    }

    const activeMethod = slot.payload.payment_method;
    const activeEnteredBs = activeMethod === 'card' ? cardAmountBs : receivedBs;
    const quotedTotalSnapshot = quote?.total_cents ?? null;
    const pending: UncertainPosSaleState = uncertainSale ?? {
      branchId: activeBranch.id, slot: { ...slot, uncertainNetwork: true },
      cartSnapshot: [...cart], quoteSnapshot: quote, receivedBs: activeEnteredBs,
      errorMessage: 'Todavía no sabemos si la venta se registró. Reintenta el cobro seguro: no se cobrará dos veces.',
    };
    try { savePendingSale(user.id, pending); }
    catch { setSaleError('Este navegador no pudo guardar el respaldo del cobro, así que la venta no se envió. Pide ayuda a administración.'); return; }
    onChangeUncertainSale(pending);
    setSelling(true);
    try {
      const { data: saleRes, replayed } = await createCashSale(slot.payload, slot.key);
      try { clearPendingSale(user.id, slot.key); }
      catch { setSaleError('La venta se registró, pero no se pudo liberar el respaldo del cobro. Reintenta el cobro seguro o pide revisión.'); return; }
      saleSlotRef.current = null;
      onChangeUncertainSale(null);
      setRecentSessionSalesCheck(null);
      setConfirmClearAfterCheck(false);
      setLastCompletedSale({
        ...saleRes,
        replayed,
        quotedTotalBeforeSale: quotedTotalSnapshot,
        paymentMethod: saleRes.payment_method ?? activeMethod,
      });
      resetInputsForNextCustomer();
      await loadSessionForBranch(activeBranch);
      window.setTimeout(() => nextCustomerBtnRef.current?.focus(), 0);
    } catch (err) {
      if (err instanceof ApiError && isPriceChangedError(err) && !err.isUncertainNetwork) {
        // El servidor rechazó la venta porque los precios cambiaron: NO se registró.
        // Se libera el respaldo y la clave; el próximo intento usará una clave nueva.
        try { clearPendingSale(user.id, slot.key); onChangeUncertainSale(null); saleSlotRef.current = null; }
        catch { setSaleError('No se pudo liberar el cobro guardado; pide revisión.'); return; }
        const fresh = priceChangedQuote(err);
        if (fresh) {
          quoteSeqRef.current += 1;
          setQuote(fresh);
        } else if (selectedBranchId !== null && cart.length > 0) {
          void refreshServerQuote(selectedBranchId, cart);
        }
        setPriceChangedNotice(
          fresh
            ? `Los precios cambiaron y la venta no se registró. Nuevo total: ${formatCentsToBolivianos(fresh.total_cents)}. Revísalo con el cliente y vuelve a cobrar.`
            : 'Los precios cambiaron y la venta no se registró. Revisa el nuevo total con el cliente y vuelve a cobrar.',
        );
        return;
      }
      if (err instanceof ApiError) {
        if (err.isUncertainNetwork || err.status !== 422 || useLockedSlot) {
          // Estado incierto: persistir clave, cuerpo, carrito y cotización en App para no perderlos ni al cambiar de pantalla
          const lockedSlot: PendingIdempotentSlot<CreateSalePayload> = {
            ...slot,
            uncertainNetwork: true,
          };
          saleSlotRef.current = lockedSlot;
          onChangeUncertainSale({
            branchId: activeBranch.id,
            slot: lockedSlot,
            cartSnapshot: [...cart],
            quoteSnapshot: quote,
            receivedBs: activeEnteredBs,
            errorMessage: err.message,
          });
          setSaleError(err.message);
        } else {
          try { clearPendingSale(user.id, slot.key); onChangeUncertainSale(null); saleSlotRef.current = null; }
          catch { setSaleError('No se pudo liberar el cobro guardado; pide revisión.'); return; }
          setSaleError(err.message);
          if (selectedBranchId !== null && cart.length > 0) {
            void refreshServerQuote(selectedBranchId, cart);
          }
        }
      } else {
        setSaleError('Algo falló al cobrar. Revisa las ventas de la sesión antes de intentar otra vez.');
      }
    } finally {
      setSelling(false);
    }
  }

  function handleCheckoutSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (saleUncertain) {
      void submitCashCheckout(true);
    } else {
      void submitCashCheckout(false);
    }
  }

  async function handleInspectServerSalesAfterUncertain() {
    const targetSessionId = uncertainSale?.slot.payload.session_id ?? currentSession?.id;
    if (!targetSessionId || !activeBranch) return;
    setSelling(true);
    try {
      const [salesRes] = await Promise.all([
        listRegisterSessionSales(targetSessionId, 1, 5),
        loadSessionForBranch(activeBranch),
      ]);
      setRecentSessionSalesCheck(salesRes.data);
    } catch (err) {
      if (err instanceof ApiError) {
        setSaleError(err.message);
      }
    } finally {
      setSelling(false);
    }
  }

  /**
   * Limpia simultáneamente la operación retenida y el carrito completo para la siguiente atención.
   * Nunca deja el mismo carrito cargado sin su Idempotency-Key original, evitando generar una venta
   * duplicada con clave nueva por error.
   */
  function handleClearCartAfterVerification() {
    if (!uncertainSale) return;
    try { clearPendingSale(user.id, uncertainSale.slot.key); }
    catch { setSaleError('No se pudo liberar el cobro guardado; solicita revisión.'); return; }
    saleSlotRef.current = null;
    onChangeUncertainSale(null);
    setRecentSessionSalesCheck(null);
    setConfirmClearAfterCheck(false);
    setSaleError(null);
    setCart([]);
    setQtyDrafts({});
    setQtyErrors({});
    setQuote(null);
    setReceivedBs('');
    setCardAmountBs('');
    setCheckoutMode('cash');
    clearCartDraft(user.id);
    skuInputRef.current?.focus();
  }

  function handleNextCustomer() {
    setLastCompletedSale(null);
    resetInputsForNextCustomer();
    window.setTimeout(() => skuInputRef.current?.focus(), 0);
  }

  function focusCheckout() {
    checkoutPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => {
      const input =
        checkoutMode === 'card'
          ? cardInputRef.current
          : checkoutMode === 'mixed'
            ? mixedCashInputRef.current
            : receivedInputRef.current;
      if (input && !input.disabled) input.focus({ preventScroll: true });
    }, 250);
  }

  async function handlePrintSale(saleId: number) {
    try {
      printSale(await getSaleDetail(saleId));
    } catch (err) {
      setSkuError(err instanceof ApiError ? err.message : 'No se pudo preparar la nota de venta.');
    }
  }

  async function handleOpenSaleLines(saleId: number) {
    try {
      const detail = await getSaleDetail(saleId);
      setInspectedSaleDetail(detail);
    } catch (err) {
      if (err instanceof ApiError) {
        setPageError(err.message);
      }
    }
  }

  const hasSection = useHasSection();

  /** Sin caja abierta, esta pantalla muestra las cajas: soltar la selección vieja lleva a esa vista. */
  function goOpenRegister() {
    onSelectWorkstation(null);
    onNavigate('pos');
  }
  const quickCashOptions = quote ? suggestCashAmounts(quote.total_cents) : [];
  const shortCents =
    quote && parsedReceivedCents !== null && parsedReceivedCents < quote.total_cents
      ? quote.total_cents - parsedReceivedCents
      : null;
  const hasQtyErrors = Object.keys(qtyDrafts).length > 0;
  const checkoutBlocked =
    selling ||
    saleUncertain ||
    hasActiveQrLock ||
    qrRecoveryBlocked ||
    quoting ||
    !quote ||
    cart.length === 0 ||
    stockShortageLines.length > 0;
  let chargeLabel: string;
  if (selling) chargeLabel = 'Cobrando…';
  else if (cart.length === 0) chargeLabel = 'Agrega productos para cobrar';
  else if (!quote) chargeLabel = quoting ? 'Calculando total…' : 'Agrega productos para cobrar';
  else if (parsedReceivedCents === null || receivedError) chargeLabel = 'Ingresa el efectivo recibido';
  else if (shortCents !== null) chargeLabel = `Faltan ${formatCentsToBolivianos(shortCents)}`;
  else chargeLabel = `Cobrar ${formatCentsToBolivianos(quote.total_cents)}`;
  const chargeDisabled =
    checkoutBlocked ||
    hasQtyErrors ||
    parsedReceivedCents === null ||
    receivedError !== null ||
    shortCents !== null;
  const cardShortCents =
    quote && parsedCardCents !== null && parsedCardCents < quote.total_cents
      ? quote.total_cents - parsedCardCents
      : null;
  let cardChargeLabel: string;
  if (selling) cardChargeLabel = 'Confirmando pago…';
  else if (cart.length === 0) cardChargeLabel = 'Agrega productos para cobrar';
  else if (!quote) cardChargeLabel = quoting ? 'Calculando total…' : 'Agrega productos para cobrar';
  else if (parsedCardCents === null || cardAmountError)
    cardChargeLabel = 'Ingresa el monto cobrado en terminal';
  else if (cardShortCents !== null)
    cardChargeLabel = `Faltan ${formatCentsToBolivianos(cardShortCents)}`;
  else cardChargeLabel = `Confirmar pago con tarjeta ${formatCentsToBolivianos(quote.total_cents)}`;
  const cardChargeDisabled =
    checkoutBlocked ||
    hasQtyErrors ||
    parsedCardCents === null ||
    cardAmountError !== null ||
    !quote ||
    parsedCardCents !== quote.total_cents;

  const receivedDescribedBy = receivedError ? 'pos-received-error' : 'pos-change-status';

  return (
    <div className={cart.length > 0 ? 'cb-pos-has-mobile-bar' : undefined}>
      <div className="mj-page-header mj-pos-topbar">
        <div className="mj-pos-topbar-title">
          <h1 className="mj-page-title">Nueva venta</h1>
          {!loadingContext && branches.length > 0 && (
            currentSession ? (
              <span className="mj-pos-session-chip is-open">
                <span className="mj-dot" aria-hidden="true" />
                {currentSession.register_name} · Sesión #{currentSession.id}
              </span>
            ) : (
              <span className="mj-pos-session-chip is-closed">
                <span className="mj-dot is-hollow" aria-hidden="true" />
                Caja cerrada
              </span>
            )
          )}
        </div>

        <div className="mj-page-actions">
          {!loadingContext && branches.length > 0 && !currentSession && (
            <button
              type="button"
              className="mj-btn mj-btn-primary mj-btn-sm"
              onClick={() => goOpenRegister()}
              disabled={saleUncertain}
            >
              <RegisterIcon size={15} />
              <span>Abrir caja</span>
            </button>
          )}
          {canResolvePendingQr && (user.role === 'admin' || hasSection('qr-payments')) && (
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={() => onNavigate('qr-payments')}
              disabled={selling}
            >
              <QrCodeIcon size={15} />
              <span>Ver pagos QR</span>
            </button>
          )}
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
            onClick={() => {
              if (!activeBranch) return;
              void loadSessionForBranch(activeBranch);
              if (!saleUncertain && cart.length > 0) {
                void refreshServerQuote(activeBranch.id, cart);
              }
            }}
            disabled={loadingContext || selling}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={pageError} onDismiss={() => setPageError(null)} />

      {loadingContext ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
          <p>Preparando la caja…</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <BranchIcon size={30} />
          <h3>No tienes una sucursal asignada</h3>
          {isAdmin ? (
            <>
              <p>Asígnate una sucursal y abre una caja para registrar ventas.</p>
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                onClick={() => onNavigate('admin-assignments')}
              >
                <LinkBranchIcon size={18} />
                <span>Asignarme una sucursal</span>
              </button>
            </>
          ) : (
            <p>Pide a administración que te asigne tu sucursal de trabajo.</p>
          )}
        </div>
      ) : (
        <>
          {!activeBranch && <h2 className="mj-section-title">Elige tu sucursal</h2>}
          {/* El menú no mueve una venta en curso: se vende donde está abierta la caja. */}
          {currentSession && activeBranch && menuBranchId !== null && menuBranchId !== activeBranch.id && (
            <div className="mj-banner mj-banner-info" role="status">
              <div className="mj-banner-body">
                <span className="mj-banner-text">
                  Tu caja abierta es de <strong>{activeBranch.name}</strong>: lo que vendas sale de ahí, aunque en el menú
                  esté {menuScope?.branch?.name}. Para vender en otra, primero cierra esta caja.
                </span>
              </div>
            </div>
          )}
          {branches.length > 1 && menuBranchId === null && (
            <div className="mj-branch-tabs" style={{ marginBottom: 12 }}>
              {branches.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`mj-branch-tab ${b.id === selectedBranchId ? 'is-active' : ''}`}
                  onClick={() => handleSelectBranch(b)}
                  disabled={saleUncertain || selling}
                >
                  <BranchIcon size={17} />
                  <span>{b.name}</span>
                </button>
              ))}
            </div>
          )}

          {recoveryError && (
            <div role="alert" className="mj-alert mj-alert-error">{recoveryError}</div>
          )}

          {/* CONFIRMACIÓN DE LA ÚLTIMA VENTA */}
          {lastCompletedSale && (
            <div className="mj-receipt-card cb-sale-done" role="status" aria-label="Comprobante de última venta">
              <div className="cb-sale-done-main">
                <span className="cb-sale-done-icon">
                  <CheckCircleIcon size={26} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="cb-sale-done-title">
                    {lastCompletedSale.paymentMethod === 'mixed'
                      ? `Venta #${lastCompletedSale.sale_id} · Pago mixto confirmado`
                      : lastCompletedSale.paymentMethod === 'qr'
                        ? `Venta #${lastCompletedSale.sale_id} · Pago QR confirmado`
                        : lastCompletedSale.paymentMethod === 'card'
                          ? `Venta #${lastCompletedSale.sale_id} · Pago con tarjeta confirmado`
                          : `Venta #${lastCompletedSale.sale_id} · Cambio ${formatCentsToBolivianos(
                              lastCompletedSale.change_cents,
                            )}`}
                  </div>
                  <div className="cb-sale-done-sub">
                    {lastCompletedSale.paymentMethod === 'mixed'
                      ? `Total ${formatCentsToBolivianos(
                          lastCompletedSale.total_cents,
                        )} · Efectivo ${formatCentsToBolivianos(
                          lastCompletedSale.received_cents,
                        )} + QR ${formatCentsToBolivianos(
                          lastCompletedSale.qrAmountCents ??
                            lastCompletedSale.total_cents - lastCompletedSale.received_cents,
                        )}${
                          lastCompletedSale.payerSummary
                            ? ` · Pagador: ${lastCompletedSale.payerSummary}`
                            : ''
                        }`
                      : lastCompletedSale.paymentMethod === 'qr'
                        ? `Total ${formatCentsToBolivianos(lastCompletedSale.total_cents)}${
                            lastCompletedSale.payerSummary
                              ? ` · Pagador: ${lastCompletedSale.payerSummary}`
                              : ' · Comprobante enviado automáticamente a impresora'
                          }`
                        : lastCompletedSale.paymentMethod === 'card'
                          ? `Total ${formatCentsToBolivianos(
                              lastCompletedSale.total_cents,
                            )} · Cobrado en terminal físico`
                          : `Total ${formatCentsToBolivianos(
                              lastCompletedSale.total_cents,
                            )} · Recibido ${formatCentsToBolivianos(
                              lastCompletedSale.received_cents,
                            )}`}
                  </div>
                  {lastCompletedSale.replayed && (
                    <div className="cb-sale-done-sub">Venta confirmada sin cobrar dos veces.</div>
                  )}
                  {lastCompletedSale.quotedTotalBeforeSale !== null &&
                    lastCompletedSale.quotedTotalBeforeSale !== lastCompletedSale.total_cents && (
                      <div className="cb-sale-done-sub">Se cobró con los precios vigentes al confirmar.</div>
                    )}
                </div>
              </div>

              <div className="cb-sale-done-actions">
                <button
                  type="button"
                  className="mj-btn mj-btn-secondary"
                  onClick={() => void handleOpenSaleLines(lastCompletedSale.sale_id)}
                >
                  <ReceiptIcon size={16} />
                  <span>Ver detalle</span>
                </button>
                <button
                  type="button"
                  className="mj-btn mj-btn-secondary"
                  onClick={() => void handlePrintSale(lastCompletedSale.sale_id)}
                >
                  <PrintIcon size={16} />
                  <span>Imprimir</span>
                </button>
                <button
                  ref={nextCustomerBtnRef}
                  type="button"
                  className="mj-btn mj-btn-primary cb-next-customer"
                  onClick={handleNextCustomer}
                  onKeyDown={(e) => {
                    // Si la cajera escanea directamente, el código va al campo de SKU.
                    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
                      handleNextCustomer();
                      skuInputRef.current?.focus();
                    }
                  }}
                >
                  <span>Siguiente cliente</span>
                  <span className="mj-kbd-hint cb-kbd-on-primary" aria-hidden="true">Enter</span>
                </button>
              </div>
            </div>
          )}
          <div className="mj-pos-grid">
            {/* COLUMNA IZQUIERDA: ESCÁNER DE SKU PRIORITARIO + TABLA COMPACTA DE CARRITO */}
            <div className="mj-pos-cart-column">
              <div className="mj-card mj-pos-scanner-card" style={{ marginBottom: 0 }}>
                <FeedbackBanner
                  kind="error"
                  message={skuError}
                  onDismiss={() => setSkuError(null)}
                />
                <FeedbackBanner
                  kind="info"
                  message={skuInfo}
                  onDismiss={() => setSkuInfo(null)}
                />

                <form
                  onSubmit={handleAddByExactSku}
                  className="mj-pos-scanner-form"
                  noValidate
                >
                  <div
                    className="mj-field mj-pos-sku-field"
                    onBlur={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget)) closeSearch();
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <BarcodeIcon size={16} />
                      <label className="mj-label" htmlFor="pos-sku-input">
                        Escanea o busca por nombre
                      </label>
                      <span className="mj-kbd-hint" aria-hidden="true">
                        F2
                      </span>
                    </div>
                    <div className="mj-scan-field">
                    <input
                      ref={skuInputRef}
                      id="pos-sku-input"
                      type="text"
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={catalogOpen && catalogResults.length > 0}
                      aria-controls={SEARCH_LIST_ID}
                      aria-activedescendant={
                        catalogOpen && catalogResults[highlighted]
                          ? optionId(SEARCH_LIST_ID, catalogResults[highlighted].id)
                          : undefined
                      }
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      maxLength={SKU_MAX_LENGTH}
                      enterKeyHint="search"
                      className="mj-input mj-pos-sku-input"
                      placeholder="Código, nombre o marca"
                      value={skuInput}
                      onChange={(e) => {
                        setSkuInput(e.target.value);
                        setHighlighted(-1);
                        if (skuError) setSkuError(null);
                        if (e.target.value.trim().length < 2) closeSearch();
                      }}
                      onKeyDown={handleSearchKeyDown}
                      disabled={saleUncertain || selling || hasActiveQrLock}
                    />
                    <ScanButton
                      title="Escanear productos"
                      onCode={handleCameraCode}
                      disabled={saleUncertain || selling || hasActiveQrLock}
                    />
                    </div>
                    {catalogOpen && (
                      <ProductSearchResults
                        id={SEARCH_LIST_ID}
                        term={catalogTerm}
                        results={catalogResults}
                        total={catalogTotal}
                        loading={loadingCatalog}
                        highlighted={highlighted}
                        onPick={handleAddFromCatalog}
                        canAssignPendingPrice={canAssignPendingPrice}
                      />
                    )}
                  </div>

                  <div className="mj-field cb-scan-qty-field">
                    <label className="mj-label" htmlFor="pos-qty-input">
                      Cantidad
                    </label>
                    <input
                      id="pos-qty-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={6}
                      className={`mj-input ${addQtyError ? 'has-error' : ''}`}
                      value={addQtyInput}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => {
                        setAddQtyInput(e.target.value);
                        if (addQtyError) setAddQtyError(null);
                      }}
                      onBlur={() => {
                        if (addQtyInput.trim() !== '') setAddQtyError(parseQuantityText(addQtyInput).error);
                      }}
                      disabled={saleUncertain || selling || hasActiveQrLock}
                      aria-invalid={addQtyError ? true : undefined}
                      aria-describedby={addQtyError ? 'pos-qty-error' : undefined}
                    />
                  </div>

                  <button
                    type="submit"
                    className="mj-btn mj-btn-primary"
                    disabled={saleUncertain || selling || hasActiveQrLock}
                  >
                    <PlusIcon size={16} />
                    <span>{addingSku ? 'Agregando…' : 'Agregar al carrito'}</span>
                  </button>
                </form>
                {addQtyError && (
                  <span id="pos-qty-error" className="mj-field-error cb-scan-qty-error" role="alert">
                    {addQtyError}
                  </span>
                )}

                <div className="mj-pos-shortcuts-bar" aria-label="Atajos de teclado">
                  <span>
                    <kbd>F2</kbd> Buscar
                  </span>
                  <span>
                    <kbd>↑</kbd> <kbd>↓</kbd> Elegir
                  </span>
                  <span>
                    <kbd>F4</kbd> Efectivo recibido
                  </span>
                  <span>
                    <kbd>F8</kbd> Monto exacto
                  </span>
                </div>
              </div>

              {/* TABLA COMPACTA UNIFICADA DEL CARRITO Y PRECIO APLICADO */}
              <div className="mj-card mj-pos-cart-card" style={{ marginBottom: 0 }}>
                <div className="mj-card-header" style={{ marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <h2
                      className="mj-card-title"
                      style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                    >
                      <CartIcon size={19} />
                      <span>
                        Carrito · {cart.length} {cart.length === 1 ? 'línea' : 'líneas'}
                      </span>
                    </h2>
                    {quoting && (
                      <span className="mj-badge mj-badge-info">Actualizando precios…</span>
                    )}
                    {wholesaleNotice && (
                      <span className="mj-badge mj-badge-wholesale cb-wholesale-notice" role="status">
                        <TagSmallIcon size={13} />
                        Precio mayorista aplicado
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <span className="cb-tier-hint">
                      <TagSmallIcon size={13} />
                      El precio mayorista se cobra desde el mínimo de cada producto
                    </span>
                    {cart.length > 0 && (
                      <button
                        type="button"
                        className="mj-btn mj-btn-ghost mj-btn-sm"
                        onClick={() => {
                          if (
                            cart.length > 1 &&
                            typeof window.confirm === 'function' &&
                            !window.confirm('¿Vaciar el carrito? Se quitarán todos los productos.')
                          ) {
                            return;
                          }
                          setCart([]);
                          setQtyDrafts({});
                          setQtyErrors({});
                          setReceivedBs('');
                          setPriceChangedNotice(null);
                          clearCartDraft(user.id);
                          skuInputRef.current?.focus();
                        }}
                        disabled={saleUncertain || selling || hasActiveQrLock}
                      >
                        <TrashIcon size={15} />
                        <span>Vaciar carrito</span>
                      </button>
                    )}
                  </div>
                </div>

                <FeedbackBanner
                  kind="error"
                  message={quoteError}
                  onDismiss={() => setQuoteError(null)}
                />

                {stockShortageLines.length > 0 && (
                  <FeedbackBanner
                    kind="warning"
                    message={`No alcanza el stock: ${stockShortageLines
                      .map((l) => `${l.name}, pides ${l.units} u. y hay ${l.stock_units ?? 0} u.`)
                      .join('; ')}. Baja la cantidad antes de cobrar.`}
                  />
                )}

                {cart.length === 0 ? (
                  <div className="mj-empty-state mj-cart-empty">
                    <BarcodeIcon size={28} />
                    <h3>El carrito está vacío</h3>
                    <p>Escanea un producto o búscalo por nombre para empezar.</p>
                  </div>
                ) : (
                  <div className="mj-table-wrap">
                    <table className="mj-table mj-table-compact mj-cart-table">
                      <thead>
                        <tr>
                          <th>Producto</th>
                          <th>Cantidad</th>
                          <th>Precio</th>
                          <th style={{ textAlign: 'right' }}>Subtotal</th>
                          <th>
                            <span className="mj-sr-only">Acción</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {(() => {
                          return cart.map((row) => {
                            const allowedPresentations: ProductPresentation[] = [];
                            if (row.sellUnit) allowedPresentations.push('unit');
                            if (row.sellDozen) allowedPresentations.push('dozen');
                            if (row.sellBox && row.unitsPerBox) allowedPresentations.push('box');

                            const quoteLine = quoteLineByProductId.get(row.productId);
                            const sameSkuRowCount = rowCountByProductId.get(row.productId) ?? 1;

                            const isWholesale = quoteLine ? isWholesaleLine(quoteLine) : false;
                            const wholesaleMin = quoteLine?.wholesale_min_units ?? 3;
                            const unitsToWholesale =
                              quoteLine && !isWholesale ? wholesaleMin - quoteLine.units : 0;

                            const hasShortage = quoteLine
                              ? quoteLine.stock_mode === 'controlled' &&
                                (quoteLine.stock_units ?? 0) < quoteLine.units
                              : false;

                            const rowUnits =
                              row.quantity *
                              presentationUnits(row.presentation, row.unitsPerBox);
                            const rowSubtotalCents = quoteLine
                              ? sameSkuRowCount === 1
                                ? quoteLine.subtotal_cents
                                : rowUnits * quoteLine.unit_price_cents
                              : null;

                            return (
                              <tr key={row.rowId}>
                                <td>
                                  <div className="mj-pos-product-cell">
                                    {row.imageUrl && !brokenImageUrls[row.imageUrl] ? (
                                      <button
                                        type="button"
                                        className="mj-pos-thumb mj-pos-thumb-cart is-clickable"
                                        title={`Ampliar imagen de ${quoteLine?.name ?? row.name}`}
                                        aria-label={`Ampliar imagen de ${quoteLine?.name ?? row.name}`}
                                        onClick={() =>
                                          setPreviewImage({
                                            url: row.imageUrl!,
                                            name: quoteLine?.name ?? row.name,
                                            sku: row.sku,
                                          })
                                        }
                                      >
                                        <img
                                          src={row.imageUrl}
                                          alt={quoteLine?.name ?? row.name}
                                          loading="lazy"
                                          referrerPolicy="no-referrer"
                                          onError={() =>
                                            setBrokenImageUrls((prev) => ({
                                              ...prev,
                                              [row.imageUrl!]: true,
                                            }))
                                          }
                                        />
                                      </button>
                                    ) : (
                                      <span
                                        className="mj-pos-thumb mj-pos-thumb-cart"
                                        aria-hidden="true"
                                      >
                                        <ImageIcon size={16} />
                                      </span>
                                    )}
                                    <div style={{ minWidth: 0 }}>
                                      <div className="mj-cart-name">
                                        {quoteLine?.name ?? row.name}
                                      </div>
                                      <div className="mj-cart-codes">
                                        <span className="mj-sku-pill">{row.sku}</span>
                                        {row.factoryCode && row.factoryCode !== row.sku && (
                                          <span className="mj-cart-factory">
                                            Fáb: {row.factoryCode}
                                          </span>
                                        )}
                                      </div>
                                  <div
                                    style={{
                                      display: 'flex',
                                      flexWrap: 'wrap',
                                      alignItems: 'center',
                                      gap: 6,
                                      marginTop: 3,
                                    }}
                                  >
                                    {allowedPresentations.length <= 1 ? (
                                      <span className="mj-badge mj-badge-neutral">
                                        {presentationLabel(row.presentation, row.unitsPerBox)}
                                      </span>
                                    ) : (
                                      <select
                                        className="mj-select mj-select-sm"
                                        aria-label={`Presentación de ${row.name}`}
                                        value={row.presentation}
                                        onChange={(e) =>
                                          updateRowPresentation(
                                            row,
                                            e.target.value as ProductPresentation,
                                          )
                                        }
                                        disabled={saleUncertain || selling}
                                      >
                                        {allowedPresentations.map((pres) => (
                                          <option key={pres} value={pres}>
                                            {presentationLabel(pres, row.unitsPerBox)}
                                          </option>
                                        ))}
                                      </select>
                                    )}
                                    {quoteLine && (
                                      <span
                                        className="mj-stock-line"
                                        style={{
                                          fontSize: 11.5,
                                          color: hasShortage
                                            ? 'var(--mj-red)'
                                            : 'var(--mj-ink-muted)',
                                          fontWeight: hasShortage ? 700 : 500,
                                        }}
                                      >
                                        <InventoryIcon size={13} />
                                        Stock:{' '}
                                        {quoteLine.stock_mode === 'unlimited'
                                          ? 'Ilimitado'
                                          : `${quoteLine.stock_units ?? 0} u.`}
                                          {hasShortage ? ` · pides ${quoteLine.units} u.` : ''}
                                        </span>
                                      )}
                                      </div>
                                    </div>
                                  </div>
                                </td>

                                <td>
                                  <div className="mj-qty-stepper">
                                    <button
                                      type="button"
                                      aria-label={`Disminuir cantidad de ${row.name}`}
                                      onClick={() =>
                                        updateRowQuantity(row.rowId, row.quantity - 1)
                                      }
                                      disabled={saleUncertain || selling || hasActiveQrLock}
                                    >
                                      <MinusIcon size={16} />
                                    </button>
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      autoComplete="off"
                                      maxLength={6}
                                      aria-label={`Cantidad de ${row.name}`}
                                      value={qtyDrafts[row.rowId] ?? String(row.quantity)}
                                      onChange={(e) => {
                                        const value = e.target.value;
                                        setQtyDrafts((prev) => ({ ...prev, [row.rowId]: value }));
                                        if (qtyErrors[row.rowId]) {
                                          setQtyErrors(({ [row.rowId]: _e, ...rest }) => rest);
                                        }
                                      }}
                                      onFocus={(e) => e.currentTarget.select()}
                                      onBlur={() => commitQtyDraft(row)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          commitQtyDraft(row);
                                        } else if (e.key === 'Escape') {
                                          e.stopPropagation();
                                          clearQtyDraft(row.rowId);
                                        }
                                      }}
                                      disabled={saleUncertain || selling || hasActiveQrLock}
                                      aria-invalid={qtyErrors[row.rowId] ? true : undefined}
                                      aria-describedby={qtyErrors[row.rowId] ? `qty-error-${row.rowId}` : undefined}
                                    />
                                    <button
                                      type="button"
                                      aria-label={`Aumentar cantidad de ${row.name}`}
                                      onClick={() =>
                                        updateRowQuantity(row.rowId, row.quantity + 1)
                                      }
                                      disabled={saleUncertain || selling || hasActiveQrLock}
                                    >
                                      <PlusIcon size={16} />
                                    </button>
                                  </div>
                                  {qtyErrors[row.rowId] && (
                                    <div id={`qty-error-${row.rowId}`} className="mj-field-error cb-qty-error">
                                      {qtyErrors[row.rowId]}
                                    </div>
                                  )}
                                </td>

                                <td>
                                  {quoteLine ? (
                                    <div
                                      style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        alignItems: 'flex-start',
                                        gap: 3,
                                      }}
                                    >
                                      {(quoteLine.discount_percent ?? 0) > 0 &&
                                        (quoteLine.discount_cents ?? 0) > 0 && (
                                          <span className="cb-price-original">
                                            {formatCentsToBolivianos(
                                              quoteLine.base_unit_price_cents ?? row.retailCents ?? 0,
                                            )}{' '}
                                            / u.
                                          </span>
                                        )}
                                      <span
                                        style={{
                                          fontWeight: 700,
                                          fontVariantNumeric: 'tabular-nums',
                                        }}
                                      >
                                        {formatCentsToBolivianos(quoteLine.unit_price_cents)} / u.
                                      </span>
                                      <div className="cb-price-badges-row">
                                        {isWholesale ? (
                                          <span className="mj-badge mj-badge-wholesale">
                                            Mayorista
                                          </span>
                                        ) : (
                                          <span className="mj-badge mj-badge-neutral">
                                            Público
                                          </span>
                                        )}
                                        <button
                                          type="button"
                                          className={`cb-discount-toggle ${
                                            row.applyDiscount && !isWholesale ? 'is-active' : ''
                                          }`}
                                          aria-pressed={Boolean(row.applyDiscount && !isWholesale)}
                                          aria-label={
                                            isWholesale
                                              ? `Descuento 10% no acumulable con mayorista en ${row.name}`
                                              : row.applyDiscount
                                                ? `Quitar descuento 10% de ${row.name}`
                                                : `Aplicar descuento 10% a ${row.name}`
                                          }
                                          title={
                                            isWholesale
                                              ? 'No acumulable con precio mayorista (3+ u.)'
                                              : row.applyDiscount
                                                ? 'Quitar descuento individual del 10%'
                                                : 'Aplicar descuento individual del 10%'
                                          }
                                          disabled={
                                            saleUncertain ||
                                            selling ||
                                            hasActiveQrLock ||
                                            isWholesale
                                          }
                                          onClick={() => toggleRowDiscount(row)}
                                        >
                                          <TagSmallIcon size={12} />
                                          <span>
                                            {row.applyDiscount && !isWholesale
                                              ? 'Quitar −10%'
                                              : 'Aplicar −10%'}
                                          </span>
                                        </button>
                                      </div>
                                      {(quoteLine.discount_cents ?? 0) > 0 && (
                                        <span className="cb-discount-saving-note">
                                          Ahorro: −{formatCentsToBolivianos(quoteLine.discount_cents ?? 0)}
                                        </span>
                                      )}
                                      {unitsToWholesale > 0 &&
                                        (quoteLine.wholesale_cents ?? 0) <
                                          (quoteLine.retail_cents ?? 0) && (
                                          <span className="cb-tier-min">
                                            Mayorista desde {wholesaleMin} u. (faltan {unitsToWholesale})
                                          </span>
                                        )}
                                    </div>
                                  ) : (
                                    <span
                                      style={{ fontSize: 12.5, color: 'var(--mj-ink-muted)' }}
                                    >
                                      {quoting ? 'Calculando…' : '—'}
                                    </span>
                                  )}
                                </td>

                                <td
                                  style={{
                                    textAlign: 'right',
                                    fontWeight: 800,
                                    fontVariantNumeric: 'tabular-nums',
                                  }}
                                >
                                  {rowSubtotalCents !== null
                                    ? formatCentsToBolivianos(rowSubtotalCents)
                                    : '—'}
                                </td>

                                <td className="mj-cart-remove-cell">
                                  <button
                                    type="button"
                                    className="mj-btn mj-btn-ghost mj-btn-sm mj-cart-remove"
                                    title={`Quitar ${quoteLine?.name ?? row.name}`}
                                    onClick={() => updateRowQuantity(row.rowId, 0)}
                                    disabled={saleUncertain || selling || hasActiveQrLock}
                                  >
                                    <TrashIcon size={16} />
                                    <span className="mj-cart-remove-label">Quitar</span>
                                  </button>
                                </td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* COLUMNA DERECHA: VISOR OSCURO #263746, MÉTODO DE PAGO Y COBRO EN EFECTIVO */}
            <div className="mj-card mj-pos-checkout-panel" style={{ marginBottom: 0 }} ref={checkoutPanelRef}>
              <div className="mj-pos-total-box">
                <div className="mj-pos-total-head">
                  <span className="mj-pos-total-label">Total a cobrar</span>
                  <span className="mj-pos-total-meta">
                    {cart.length} {cart.length === 1 ? 'producto' : 'productos'} · {totalQuotedUnits} u.
                  </span>
                </div>
                <div className="mj-pos-total-amount">
                  {quoting && !quote
                    ? 'Calculando…'
                    : quote
                      ? formatCentsToBolivianos(quote.total_cents)
                      : 'Bs. 0.00'}
                </div>
                {quote && (quote.discount_cents ?? 0) > 0 && (
                  <div className="cb-pos-discount-summary">
                    <span>
                      Subtotal:{' '}
                      {formatCentsToBolivianos(
                        quote.subtotal_before_discount_cents ??
                          quote.total_cents + (quote.discount_cents ?? 0),
                      )}
                    </span>
                    <span className="cb-pos-discount-saving">
                      Descuento 10%: −{formatCentsToBolivianos(quote.discount_cents ?? 0)}
                    </span>
                  </div>
                )}
              </div>

              {/* MÉTODO DE PAGO: Efectivo, Tarjeta, Cobro con QR y Pago Mixto (Efectivo + QR) */}
              <div style={{ marginBottom: 12 }}>
                <div className="mj-label" style={{ marginBottom: 6 }}>
                  Método de pago
                </div>
                <div className="mj-pay-methods-grid is-four">
                  <button
                    type="button"
                    className={`mj-pay-method-btn ${
                      checkoutMode === 'cash' && !hasActiveQrLock
                        ? 'is-cash-active'
                        : 'is-method-idle'
                    }`}
                    aria-pressed={checkoutMode === 'cash' && !hasActiveQrLock}
                    disabled={hasActiveQrLock || saleUncertain || selling}
                    onClick={() => {
                      setCheckoutMode('cash');
                      window.setTimeout(() => receivedInputRef.current?.focus(), 0);
                    }}
                  >
                    <span className="mj-pay-method-icon">
                      <CashIcon size={20} />
                    </span>
                    <span className="mj-pay-method-title">Efectivo</span>
                    <span className="mj-pay-method-sub">Cobro inmediato en Bs.</span>
                  </button>
                  <button
                    type="button"
                    className={`mj-pay-method-btn ${
                      checkoutMode === 'card' && !hasActiveQrLock
                        ? 'is-cash-active'
                        : 'is-method-idle'
                    }`}
                    aria-pressed={checkoutMode === 'card' && !hasActiveQrLock}
                    disabled={hasActiveQrLock || saleUncertain || selling}
                    onClick={() => {
                      setCheckoutMode('card');
                      window.setTimeout(() => cardInputRef.current?.focus(), 0);
                    }}
                  >
                    <span className="mj-pay-method-icon">
                      <CreditCardIcon size={20} />
                    </span>
                    <span className="mj-pay-method-title">Tarjeta</span>
                    <span className="mj-pay-method-sub">Terminal físico en Bs.</span>
                  </button>
                  {qrCheckoutEnabled ? (
                    <button
                      type="button"
                      className="mj-pay-method-btn is-qr-ready"
                      onClick={() => void handleStartQrCheckout(0)}
                      disabled={
                        selling ||
                        saleUncertain ||
                        qrGenerating ||
                        (!hasActiveQrLock &&
                          (qrRecoveryError !== null ||
                            qrRecoveryLoading ||
                            !currentSession ||
                            quoting ||
                            !quote ||
                            cart.length === 0 ||
                            stockShortageLines.length > 0))
                      }
                    >
                      <span className="mj-pay-method-icon">
                        <QrCodeIcon size={20} />
                      </span>
                      <span className="mj-pay-method-title">
                        {hasActiveQrLock ? 'Ver cobro QR activo' : 'Cobro con QR'}
                      </span>
                      <span className="mj-pay-method-sub">
                        {hasActiveQrLock
                          ? `Intento ${activeQrAttempt?.publicId}`
                          : 'Generar QR bancario'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="mj-pay-method-btn is-qr-disabled"
                      disabled
                      title="Pago QR no disponible hasta habilitar la integración bancaria"
                    >
                      <span className="mj-pay-method-icon">
                        <QrCodeIcon size={20} />
                      </span>
                      <span className="mj-pay-method-title">Pago QR</span>
                      <span className="mj-pay-method-sub">Aún no disponible</span>
                    </button>
                  )}
                  {qrCheckoutEnabled ? (
                    <button
                      type="button"
                      className={`mj-pay-method-btn ${
                        checkoutMode === 'mixed' && !hasActiveQrLock
                          ? 'is-cash-active'
                          : 'is-method-idle'
                      }`}
                      aria-pressed={checkoutMode === 'mixed' && !hasActiveQrLock}
                      disabled={selling || saleUncertain || hasActiveQrLock}
                      onClick={() => {
                        setCheckoutMode('mixed');
                        window.setTimeout(() => mixedCashInputRef.current?.focus(), 0);
                      }}
                    >
                      <span className="mj-pay-method-icon">
                        <QrCodeIcon size={20} />
                      </span>
                      <span className="mj-pay-method-title">Efectivo + QR</span>
                      <span className="mj-pay-method-sub">Pago mixto por saldo</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="mj-pay-method-btn is-qr-disabled"
                      disabled
                      title="Pago mixto requiere cobro QR habilitado"
                    >
                      <span className="mj-pay-method-icon">
                        <QrCodeIcon size={20} />
                      </span>
                      <span className="mj-pay-method-title">Efectivo + QR</span>
                      <span className="mj-pay-method-sub">Requiere QR activo</span>
                    </button>
                  )}
                </div>
              </div>

              {canResolvePendingQr && qrRecoveryError && !hasActiveQrLock && (
                <div className="mj-qr-locked-banner" role="alert">
                  <div style={{ fontWeight: 800, marginBottom: 4 }}>
                    Verificación de cobros QR pendientes requerida
                  </div>
                  <div style={{ marginBottom: 8 }}>{qrRecoveryError}</div>
                  <button
                    type="button"
                    className="mj-btn mj-btn-secondary mj-btn-sm mj-btn-block"
                    onClick={() => setQrRecoveryRetrySeq((n) => n + 1)}
                  >
                    Reintentar consulta QR de la sesión
                  </button>
                </div>
              )}

              {/* BANNER PERSISTENTE SI UN INTENTO QR PENDIENTE SE MINIMIZÓ (NUNCA SE ABANDONA EN SILENCIO) */}
              {hasActiveQrLock && activeQrAttempt && !qrModalOpen && (
                <div className="mj-qr-locked-banner" role="alert">
                  <div style={{ fontWeight: 800, marginBottom: 4 }}>
                    Intento de cobro QR pendiente ({activeQrAttempt.publicId})
                  </div>
                  <div style={{ marginBottom: 8 }}>
                    Importe bloqueado:{' '}
                    <strong>{formatCentsToBolivianos(activeQrAttempt.totalCents)}</strong> · Estado:{' '}
                    <strong>{activeQrAttempt.status}</strong>. El carrito permanece bloqueado hasta
                    verificar o resolver este intento.
                  </div>
                  <button
                    type="button"
                    className="mj-btn mj-btn-primary mj-btn-sm mj-btn-block"
                    onClick={() => setQrModalOpen(true)}
                  >
                    <QrCodeIcon size={16} />
                    <span>Abrir ventana de cobro QR</span>
                  </button>
                </div>
              )}

              {/* CAJA DE RECUPERACIÓN ANTE RESPUESTA INCIERTA DE RED */}
              {saleUncertain && uncertainSale ? (
                <div className="mj-uncertain-box" role="alert">
                  <h3>Resultado incierto por interrupción de conexión</h3>
                  <p>
                    {saleError ??
                      'No llegó la confirmación. No cobres de nuevo: reintenta el cobro seguro o revisa las ventas de la sesión.'}
                  </p>
                  <div className="cb-uncertain-facts">
                    <strong>Cobro guardado:</strong> Sesión #{uncertainSale.slot.payload.session_id} ·
                    Recibido {formatCentsToBolivianos(uncertainSale.slot.payload.received_cents)}
                  </div>
                  <div className="cb-uncertain-help">
                    Los datos del cobro se guardaron en este navegador antes de enviar. Si recargas,
                    entra con la misma cuenta y pulsa «Reintentar cobro seguro»: no se cobrará dos veces.
                    Usa una sola pestaña para vender.
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <button
                      type="button"
                      className="mj-btn mj-btn-primary mj-btn-sm mj-btn-block"
                      onClick={() => void submitCashCheckout(true)}
                      disabled={selling}
                    >
                      {selling
                        ? 'Verificando…'
                        : 'Reintentar cobro seguro'}
                    </button>
                    <button
                      type="button"
                      className="mj-btn mj-btn-secondary mj-btn-sm mj-btn-block"
                      onClick={() => void handleInspectServerSalesAfterUncertain()}
                      disabled={selling}
                    >
                      Consultar últimas ventas de la sesión
                    </button>

                    {recentSessionSalesCheck !== null && !confirmClearAfterCheck && (
                      <button
                        type="button"
                        className="mj-btn mj-btn-ghost mj-btn-sm mj-btn-block"
                        onClick={() => setConfirmClearAfterCheck(true)}
                        disabled={selling}
                      >
                        Finalizar recuperación y vaciar carrito para nuevo cliente
                      </button>
                    )}

                    {confirmClearAfterCheck && (
                      <div
                        style={{
                          padding: 10,
                          borderRadius: 10,
                          background: '#fff',
                          border: '1px solid var(--mj-border)',
                          color: 'var(--mj-ink)',
                          fontSize: 12.5,
                        }}
                      >
                        <div style={{ marginBottom: 8 }}>
                          Para no cobrar dos veces, al terminar la revisión se vaciará el carrito.
                          Si quieres completar esta misma venta, usa «Reintentar cobro seguro».
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            className="mj-btn mj-btn-accent mj-btn-sm"
                            onClick={handleClearCartAfterVerification}
                          >
                            Confirmar y vaciar carrito
                          </button>
                          <button
                            type="button"
                            className="mj-btn mj-btn-ghost mj-btn-sm"
                            onClick={() => setConfirmClearAfterCheck(false)}
                          >
                            Conservar bloqueado
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {recentSessionSalesCheck && (
                    <div
                      style={{
                        marginTop: 12,
                        padding: 10,
                        borderRadius: 10,
                        background: '#fff',
                        color: 'var(--mj-ink)',
                        fontSize: 12.5,
                      }}
                    >
                      <strong>Últimas ventas registradas en tu sesión:</strong>
                      {recentSessionSalesCheck.length === 0 ? (
                        <div>No figuran ventas registradas aún en esta sesión.</div>
                      ) : (
                        <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                          {recentSessionSalesCheck.map((s) => (
                            <li key={s.id}>
                              Venta #{s.id} · {formatServerTime(s.created_at)} · Total{' '}
                              {formatCentsToBolivianos(s.total_cents)}
                              {(s.credit_cents ?? 0) > 0 && ` · Con devolución −${formatCentsToBolivianos(s.credit_cents ?? 0)}`}
                              {' · Recibido '}
                              {formatNullableCents(s.received_cents)} ·{' '}
                              <button
                                type="button"
                                className="cb-link-btn"
                                onClick={() => void handleOpenSaleLines(s.id)}
                              >
                                Ver detalle
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <FeedbackBanner
                  kind="error"
                  message={saleError}
                  onDismiss={() => setSaleError(null)}
                />
              )}

              {!currentSession && !saleUncertain ? (
                <div className="mj-banner mj-banner-warning" style={{ marginBottom: 0 }}>
                  <div className="mj-banner-body" style={{ flexDirection: 'column', gap: 8 }}>
                    <span className="mj-banner-text">
                      Para cobrar necesitas tener tu caja abierta en <strong>{activeBranch?.name}</strong>.
                    </span>
                    <button
                      type="button"
                      className="mj-btn mj-btn-primary mj-btn-sm"
                      onClick={() => goOpenRegister()}
                    >
                      <RegisterIcon size={15} />
                      <span>Abrir mi caja</span>
                    </button>
                  </div>
                </div>
              ) : checkoutMode === 'mixed' && qrCheckoutEnabled && !saleUncertain ? (
                <form
                  className="mj-form-grid"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (
                      parsedMixedCashCents !== null &&
                      mixedQrBalanceCents !== null &&
                      !checkoutBlocked &&
                      !hasQtyErrors
                    ) {
                      void handleStartQrCheckout(parsedMixedCashCents);
                    }
                  }}
                  noValidate
                >
                  <FeedbackBanner
                    kind="warning"
                    message={priceChangedNotice}
                    onDismiss={() => setPriceChangedNotice(null)}
                  />

                  <div className="mj-field">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <label className="mj-label" htmlFor="pos-mixed-cash-bs">
                        Efectivo asignado al pago mixto
                      </label>
                      <span className="mj-kbd-hint" aria-hidden="true">
                        F4
                      </span>
                    </div>
                    <input
                      ref={mixedCashInputRef}
                      id="pos-mixed-cash-bs"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={20}
                      className={`mj-input mj-pos-cash-input ${mixedCashError ? 'has-error' : ''}`}
                      placeholder="0,00"
                      value={mixedCashBs}
                      onChange={(e) => setMixedCashBs(e.target.value)}
                      disabled={
                        selling ||
                        saleUncertain ||
                        hasActiveQrLock ||
                        qrRecoveryBlocked ||
                        qrGenerating ||
                        !quote
                      }
                      required
                      aria-invalid={mixedCashError ? true : undefined}
                      aria-describedby={mixedCashError ? 'pos-mixed-cash-error' : undefined}
                    />
                    {mixedCashError && (
                      <span id="pos-mixed-cash-error" className="mj-field-error" role="alert">
                        {mixedCashError}
                      </span>
                    )}
                  </div>

                  <div className="cb-mixed-breakdown" aria-live="polite">
                    <div className="cb-mixed-breakdown-row">
                      <span>Total de la venta</span>
                      <strong>
                        {quote ? formatCentsToBolivianos(quote.total_cents) : 'Bs. 0.00'}
                      </strong>
                    </div>
                    <div className="cb-mixed-breakdown-row">
                      <span>Efectivo recibido (sin cambio)</span>
                      <strong>
                        {parsedMixedCashCents !== null && !mixedCashError
                          ? formatCentsToBolivianos(parsedMixedCashCents)
                          : '—'}
                      </strong>
                    </div>
                    <div className="cb-mixed-breakdown-row cb-mixed-qr-amount">
                      <span>Saldo pendiente a generar por QR</span>
                      <strong>
                        {mixedQrBalanceCents !== null
                          ? formatCentsToBolivianos(mixedQrBalanceCents)
                          : '—'}
                      </strong>
                    </div>
                  </div>

                  <div className="cb-mixed-cash-rule">
                    <strong>Custodia del efectivo:</strong> conserva aparte el efectivo recibido sin
                    mezclarlo en gaveta hasta que el QR se confirme e imprima el ticket. Si el QR no
                    se paga y se cancela, devuelve ese efectivo al cliente.
                  </div>

                  <button
                    type="submit"
                    className="mj-btn mj-btn-primary mj-btn-block cb-charge-btn"
                    disabled={
                      checkoutBlocked ||
                      hasQtyErrors ||
                      qrGenerating ||
                      mixedQrBalanceCents === null ||
                      parsedMixedCashCents === null ||
                      mixedCashError !== null
                    }
                  >
                    <QrCodeIcon size={19} />
                    <span>
                      {qrGenerating
                        ? 'Generando QR del saldo…'
                        : mixedQrBalanceCents !== null
                          ? `Generar QR por saldo ${formatCentsToBolivianos(mixedQrBalanceCents)}`
                          : 'Ingresa el efectivo para calcular el saldo QR'}
                    </span>
                  </button>
                </form>
              ) : checkoutMode === 'card' && !saleUncertain ? (
                <form className="mj-form-grid" onSubmit={handleCheckoutSubmit} noValidate>
                  <FeedbackBanner
                    kind="warning"
                    message={priceChangedNotice}
                    onDismiss={() => setPriceChangedNotice(null)}
                  />
                  <div className="mj-field">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <label className="mj-label" htmlFor="pos-card-amount-bs">
                        Monto cobrado en terminal (Bs.)
                      </label>
                      <span className="mj-kbd-hint" aria-hidden="true">
                        F4
                      </span>
                    </div>
                    <input
                      ref={cardInputRef}
                      id="pos-card-amount-bs"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={20}
                      className={`mj-input mj-pos-cash-input ${cardAmountError ? 'has-error' : ''}`}
                      placeholder="0,00"
                      value={cardAmountBs}
                      onChange={(e) => setCardAmountBs(e.target.value)}
                      disabled={selling || saleUncertain || hasActiveQrLock || qrRecoveryBlocked || !quote}
                      required
                      aria-invalid={cardAmountError ? true : undefined}
                      aria-describedby={cardAmountError ? 'pos-card-amount-error' : 'pos-card-status'}
                    />
                    {cardAmountError && (
                      <span id="pos-card-amount-error" className="mj-field-error" role="alert">
                        {cardAmountError}
                      </span>
                    )}

                    {quote && (
                      <div className="mj-quick-cash-row" aria-label="Monto exacto tarjeta">
                        <button
                          type="button"
                          className="mj-quick-cash-chip is-exact"
                          disabled={selling || saleUncertain || hasActiveQrLock}
                          onClick={() => {
                            setCardAmountBs(centsToDecimalInput(quote.total_cents));
                            window.setTimeout(() => confirmBtnRef.current?.focus(), 0);
                          }}
                        >
                          Monto exacto ({formatCentsToBolivianos(quote.total_cents)})
                        </button>
                      </div>
                    )}
                  </div>

                  <div
                    id="pos-card-status"
                    aria-live="polite"
                    className={`mj-pos-change-box ${
                      parsedCardCents === null || cardAmountError
                        ? ''
                        : cardShortCents !== null
                          ? 'is-short'
                          : 'is-ready'
                    }`}
                  >
                    <span className="mj-pos-change-label">
                      {parsedCardCents !== null && !cardAmountError && cardShortCents !== null
                        ? 'Faltan en terminal'
                        : 'Terminal bancario físico'}
                    </span>
                    <span className="mj-pos-change-value">
                      {parsedCardCents === null || cardAmountError
                        ? 'Sin datos de tarjeta'
                        : cardShortCents !== null
                          ? formatCentsToBolivianos(cardShortCents)
                          : 'Monto exacto'}
                    </span>
                  </div>

                  <button
                    ref={confirmBtnRef}
                    type="submit"
                    className="mj-btn mj-btn-primary mj-btn-block cb-charge-btn"
                    disabled={cardChargeDisabled}
                  >
                    <CreditCardIcon size={19} />
                    <span>{cardChargeLabel}</span>
                  </button>
                  {hasQtyErrors && !checkoutBlocked && (
                    <span className="mj-field-hint">
                      Termina de escribir la cantidad en el carrito para cobrar.
                    </span>
                  )}
                </form>
              ) : (
                <form className="mj-form-grid" onSubmit={handleCheckoutSubmit} noValidate>
                  <FeedbackBanner
                    kind="warning"
                    message={priceChangedNotice}
                    onDismiss={() => setPriceChangedNotice(null)}
                  />
                  <div className="mj-field">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <label className="mj-label" htmlFor="pos-received-bs">
                        Efectivo recibido
                      </label>
                      <span className="mj-kbd-hint" aria-hidden="true">
                        F4
                      </span>
                    </div>
                    <input
                      ref={receivedInputRef}
                      id="pos-received-bs"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={20}
                      className={`mj-input mj-pos-cash-input ${receivedError ? 'has-error' : ''}`}
                      placeholder="0,00"
                      value={receivedBs}
                      onChange={(e) => setReceivedBs(e.target.value)}
                      disabled={selling || saleUncertain || hasActiveQrLock || qrRecoveryBlocked || !quote}
                      required
                      aria-invalid={receivedError ? true : undefined}
                      aria-describedby={receivedDescribedBy}
                    />
                    {receivedError && (
                      <span id="pos-received-error" className="mj-field-error">
                        {receivedError}
                      </span>
                    )}

                    {quote && (
                      <div className="mj-quick-cash-row" aria-label="Montos rápidos">
                        <button
                          type="button"
                          className="mj-quick-cash-chip is-exact"
                          disabled={selling || saleUncertain || hasActiveQrLock}
                          onClick={() => {
                            setReceivedBs(centsToDecimalInput(quote.total_cents));
                            window.setTimeout(() => confirmBtnRef.current?.focus(), 0);
                          }}
                        >
                          Monto exacto
                        </button>
                        {quickCashOptions.map((amount) => (
                          <button
                            key={amount}
                            type="button"
                            className="mj-quick-cash-chip"
                            disabled={selling || saleUncertain || hasActiveQrLock}
                            onClick={() => {
                              setReceivedBs(centsToDecimalInput(amount));
                              window.setTimeout(() => confirmBtnRef.current?.focus(), 0);
                            }}
                          >
                            {formatCentsToBolivianos(amount)}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* CAMBIO A ENTREGAR O MONTO QUE FALTA */}
                  <div
                    id="pos-change-status"
                    aria-live="polite"
                    className={`mj-pos-change-box ${
                      estimatedChangeCents === null || receivedError
                        ? ''
                        : estimatedChangeCents < 0
                          ? 'is-short'
                          : 'is-ready'
                    }`}
                  >
                    <span className="mj-pos-change-label">
                      {estimatedChangeCents !== null && !receivedError && estimatedChangeCents < 0
                        ? 'Faltan'
                        : 'Cambio a entregar'}
                    </span>
                    <span className="mj-pos-change-value">
                      {estimatedChangeCents === null || receivedError
                        ? '—'
                        : formatCentsToBolivianos(Math.abs(estimatedChangeCents))}
                    </span>
                  </div>

                  <button
                    ref={confirmBtnRef}
                    type="submit"
                    className="mj-btn mj-btn-primary mj-btn-block cb-charge-btn"
                    disabled={chargeDisabled}
                  >
                    <CashIcon size={19} />
                    <span>{chargeLabel}</span>
                  </button>
                  {hasQtyErrors && !checkoutBlocked && (
                    <span className="mj-field-hint">Termina de escribir la cantidad en el carrito para cobrar.</span>
                  )}
                </form>
              )}
            </div>
          </div>

          {/* BARRA FIJA EN MÓVIL: TOTAL Y ACCESO AL COBRO */}
          {cart.length > 0 && (
            <div className="cb-pos-mobile-bar">
              <div className="cb-pos-mobile-total">
                <span>Total</span>
                <strong>{quote ? formatCentsToBolivianos(quote.total_cents) : 'Calculando…'}</strong>
              </div>
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                onClick={focusCheckout}
                disabled={!quote || saleUncertain}
              >
                <CashIcon size={18} />
                <span>Cobrar</span>
              </button>
            </div>
          )}
        </>
      )}

      <SaleDetailModal
        sale={inspectedSaleDetail}
        onClose={() => setInspectedSaleDetail(null)}
        onChanged={setInspectedSaleDetail}
      />

      {activeQrAttempt && (
        <QrPaymentModal
          open={qrModalOpen}
          publicId={activeQrAttempt.publicId}
          status={activeQrAttempt.status}
          paymentMode={activeQrAttempt.paymentMode}
          saleTotalCents={activeQrAttempt.saleTotalCents}
          cashAmountCents={activeQrAttempt.cashAmountCents}
          totalCents={activeQrAttempt.totalCents}
          currency={activeQrAttempt.currency}
          cashierName={user.name}
          registerLabel={
            currentSession
              ? `${currentSession.register_name} · Sesión #${currentSession.id}`
              : activeBranch?.name ?? 'Caja activa'
          }
          linesSummary={activeQrAttempt.linesSummary}
          lockedLines={activeQrAttempt.lockedLines}
          imageUrl={
            activeQrAttempt.imageAvailable
              ? getQrAttemptImageUrl(activeQrAttempt.publicId)
              : null
          }
          imageAvailable={activeQrAttempt.imageAvailable}
          checking={qrChecking}
          generating={qrGenerating}
          cancelling={qrCancelling}
          isExpired={qrIsExpired}
          isRecovered={activeQrAttempt.isRecovered}
          communicationError={activeQrAttempt.communicationError}
          issueCode={activeQrAttempt.issueCode}
          bankPaymentConfirmed={activeQrAttempt.bankPaymentConfirmed}
          bankReportedPaid={activeQrAttempt.bankReportedPaid}
          saleId={activeQrAttempt.saleId}
          expiresAt={activeQrAttempt.expiresAt}
          simulatedBank={qrSimulated}
          onCheckNow={() => void handleCheckQrStatus()}
          onCancelBank={activeQrAttempt.status === 'pending' ? () => void handleCancelBankQr() : undefined}
          onGenerate={
            activeQrAttempt.status === 'prepared'
              ? () => void handleGenerateQrForAttempt(activeQrAttempt.publicId)
              : undefined
          }
          onCancelPrepared={
            activeQrAttempt.status === 'prepared'
              ? () => void handleCancelPreparedQr()
              : undefined
          }
          onMinimizeLocked={() => setQrModalOpen(false)}
          onFinishCompleted={handleFinishCompletedOrCancelledQr}
          onViewSaleDetail={(saleId) => void handleOpenSaleLines(saleId)}
        />
      )}

      {quickPriceTarget && selectedBranchId !== null && (
        <PosQuickPriceModal
          product={quickPriceTarget.product}
          branchId={selectedBranchId}
          sessionId={currentSession?.id ?? null}
          onClose={() => {
            setQuickPriceTarget(null);
            window.setTimeout(() => skuInputRef.current?.focus(), 0);
          }}
          onAssigned={(updatedProduct, wasConcurrentExisting) => {
            const qty = quickPriceTarget.quantityToAdd;
            setQuickPriceTarget(null);
            setCatalogResults((prev) =>
              prev.map((item) => (item.id === updatedProduct.id ? updatedProduct : item)),
            );
            const problem = addProductToCart(updatedProduct, qty, true);
            if (!problem) {
              setSkuInfo(
                wasConcurrentExisting
                  ? `Se aplicó el precio vigente de «${updatedProduct.name}» y se agregó al carrito.`
                  : `Precio guardado para «${updatedProduct.name}» y agregado al carrito.`,
              );
            }
          }}
        />
      )}

      {previewImage && (
        <CashierModal
          label={`Foto de ${previewImage.name}`}
          onClose={() => setPreviewImage(null)}
          closeOnBackdrop
        >
          <div className="mj-modal-header">
            <div>
              <h2 className="mj-modal-title" style={{ fontSize: 17 }}>
                {previewImage.name}
              </h2>
              <span className="mj-sku-pill" style={{ marginTop: 4 }}>
                {previewImage.sku}
              </span>
            </div>
            <button
              type="button"
              className="mj-banner-close cb-modal-close"
              onClick={() => setPreviewImage(null)}
              aria-label="Cerrar foto"
            >
              <XIcon size={18} />
            </button>
          </div>

          <div className="mj-pos-img-preview-stage">
            <img src={previewImage.url} alt={previewImage.name} referrerPolicy="no-referrer" />
          </div>
        </CashierModal>
      )}
    </div>
  );
}
