import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BarcodeIcon,
  BranchIcon,
  CartIcon,
  CashIcon,
  CheckCircleIcon,
  ImageIcon,
  LinkBranchIcon,
  QrCodeIcon,
  RefreshIcon,
  RegisterIcon,
  SearchIcon,
} from '../components/Icons';
import { ProductAvailabilityBadge } from '../components/ProductBadges';
import { QrPaymentModal } from '../components/QrPaymentModal';
import { SaleDetailModal } from '../components/SaleDetailModal';
import type {
  AppScreen,
  Branch,
  BranchCatalogProduct,
  CreateQrAttemptPayload,
  CreateSalePayload,
  CreateSaleResponse,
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
import { clearPendingSale, savePendingSale } from '../utils/pendingSale';
import { useQrPolling } from '../utils/useQrPolling';
import {
  centsToDecimalInput,
  formatCentsToBolivianos,
  formatNullableCents,
  MAX_POS_MONEY_CENTS,
  parseBolivianosToCents,
} from '../utils/money';

export interface PosCartRow {
  rowId: string;
  productId: number;
  sku: string;
  name: string;
  presentation: ProductPresentation;
  quantity: number;
  retailCents: number;
  wholesaleCents: number;
  sellUnit: boolean;
  sellDozen: boolean;
  sellBox: boolean;
  unitsPerBox: number | null;
  imageUrl?: string | null;
  factoryCode?: string | null;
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
  qrSimulated?: boolean;
}

function defaultPresentation(p: BranchCatalogProduct): ProductPresentation | null {
  if (p.sell_unit) return 'unit';
  if (p.sell_dozen) return 'dozen';
  if (p.sell_box && p.units_per_box) return 'box';
  return null;
}

function presentationLabel(pres: ProductPresentation, unitsPerBox: number | null): string {
  if (pres === 'unit') return 'Unidad (1 u.)';
  if (pres === 'dozen') return 'Docena (12 u.)';
  return unitsPerBox ? `Caja (${unitsPerBox} u.)` : 'Caja';
}

function presentationUnits(pres: ProductPresentation, unitsPerBox: number | null): number {
  if (pres === 'dozen') return 12;
  if (pres === 'box') return unitsPerBox ?? 1;
  return 1;
}

const QUICK_BILL_CENTS = [1000, 2000, 5000, 10000, 20000];

export function PosScreen({
  user,
  workstation,
  onSelectWorkstation,
  onNavigate,
  uncertainSale,
  onChangeUncertainSale,
  recoveryError,
  qrCheckoutEnabled = false,
  qrSimulated = false,
}: PosScreenProps) {
  const isAdmin = user.role === 'admin';

  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(
    uncertainSale?.branchId ?? workstation?.branchId ?? null,
  );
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
  const [addingSku, setAddingSku] = useState(false);
  const [skuError, setSkuError] = useState<string | null>(null);
  const [skuInfo, setSkuInfo] = useState<string | null>(null);
  const skuInputRef = useRef<HTMLInputElement | null>(null);
  const manualSearchRef = useRef<HTMLInputElement | null>(null);
  const receivedInputRef = useRef<HTMLInputElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  // Buscador auxiliar de catálogo de sucursal e imágenes de referencia
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogQuery, setCatalogQuery] = useState('');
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

  // Cobro en efectivo con Idempotency-Key
  const [receivedBs, setReceivedBs] = useState<string>(() => uncertainSale?.receivedBs ?? '');
  const [selling, setSelling] = useState(false);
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
        paymentMethod?: 'cash' | 'qr';
        payerSummary?: string | null;
      })
    | null
  >(null);
  const [inspectedSaleDetail, setInspectedSaleDetail] = useState<SaleDetailResponse | null>(null);

  // ==================== ESTADO DE COBRO QR (UI-09 — CONTRATO INTEGRACION_FRONTEND_QR.md) ====================
  const [activeQrAttempt, setActiveQrAttempt] = useState<ActiveQrAttemptState | null>(null);
  const [qrRecoveryError, setQrRecoveryError] = useState<string | null>(null);
  const [qrRecoveryLoading, setQrRecoveryLoading] = useState(false);
  const qrRecoveryBlocked = qrCheckoutEnabled && (qrRecoveryLoading || qrRecoveryError !== null);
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

      if (assigned.length > 1) {
        setSelectedBranchId(null);
        setCurrentSession(null);
        setPageError('Hay varias sucursales asignadas; selecciona una y solicita su revisión al administrador.');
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
        chosen = assigned[0];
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
      if (e.key === 'Escape') {
        if (previewImage) {
          e.preventDefault();
          setPreviewImage(null);
          skuInputRef.current?.focus();
          return;
        }
        if (catalogOpen) {
          e.preventDefault();
          setCatalogOpen(false);
          skuInputRef.current?.focus();
          return;
        }
      }
      if (saleUncertain || selling) return;
      if (e.key === 'F2') {
        e.preventDefault();
        skuInputRef.current?.focus();
        skuInputRef.current?.select();
      } else if (e.key === 'F3') {
        e.preventDefault();
        setCatalogOpen(true);
        window.setTimeout(() => {
          manualSearchRef.current?.focus();
          manualSearchRef.current?.select();
        }, 0);
      } else if (e.key === 'F4') {
        if (receivedInputRef.current && !receivedInputRef.current.disabled) {
          e.preventDefault();
          receivedInputRef.current.focus();
          receivedInputRef.current.select();
        }
      } else if (e.key === 'F8') {
        if (quote) {
          e.preventDefault();
          setReceivedBs(centsToDecimalInput(quote.total_cents));
          window.setTimeout(() => {
            confirmBtnRef.current?.focus();
          }, 0);
        }
      }
    }
    window.addEventListener('keydown', handlePosShortcuts);
    return () => window.removeEventListener('keydown', handlePosShortcuts);
  }, [catalogOpen, previewImage, quote, saleUncertain, selling]);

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
        rows.map((r) => ({
          sku: r.sku,
          presentation: r.presentation,
          quantity: r.quantity,
        })),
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

  // Recuperar automáticamente cualquier intento QR pendiente de la sesión activa (cuando el cobro QR está habilitado)
  useEffect(() => {
    if (!qrCheckoutEnabled || !currentSession) {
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
            return {
              publicId: unresolved.public_id,
              status: unresolved.status,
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
  }, [currentSession, qrCheckoutEnabled, qrRecoveryRetrySeq]);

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
    setQuote(null);
    setSkuError(null);
    setSkuInfo(null);
    setSaleError(null);
    setLastCompletedSale(null);
    setCatalogResults([]);
    void loadSessionForBranch(branch);
  }

  function addProductToCart(product: BranchCatalogProduct, quantityToAdd: number) {
    if (saleUncertain || selling || hasActiveQrLock) return;
    setSkuError(null);
    setSkuInfo(null);
    setSaleError(null);

    if (!product.stock_configured) {
      setSkuError(
        `El producto «${product.name}» (SKU: ${product.sku}) tiene inventario «Sin configurar» en esta sucursal y no puede venderse.`,
      );
      return;
    }

    if (product.stock_mode === 'controlled' && (product.stock_units ?? 0) <= 0) {
      setSkuError(
        `El producto «${product.name}» (SKU: ${product.sku}) está agotado (0 unidades disponibles).`,
      );
      return;
    }

    const pres = defaultPresentation(product);
    if (!pres) {
      setSkuError(`El producto «${product.name}» no tiene presentaciones de venta habilitadas.`);
      return;
    }

    const rowId = `${product.sku}::${pres}`;
    setCart((prev) => {
      const existing = prev.find((r) => r.rowId === rowId);
      if (existing) {
        const nextQty = Math.min(100000, existing.quantity + quantityToAdd);
        return prev.map((r) => (r.rowId === rowId ? { ...r, quantity: nextQty } : r));
      }
      return [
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
          sellUnit: product.sell_unit,
          sellDozen: product.sell_dozen,
          sellBox: product.sell_box,
          unitsPerBox: product.units_per_box,
          imageUrl: product.image_urls?.[0] ?? null,
          factoryCode: product.factory_code ?? null,
        },
      ];
    });
    skuInputRef.current?.focus();
  }

  const runCatalogSearch = useCallback(async (branchId: number, queryText: string) => {
    const seq = ++catalogSeqRef.current;
    setLoadingCatalog(true);
    try {
      const res = await listBranchCatalogProducts({
        branchId,
        q: queryText.trim(),
        page: 1,
        perPage: 12,
      });
      if (seq === catalogSeqRef.current) {
        setCatalogResults(res.data);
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

  useEffect(() => {
    if (!catalogOpen || selectedBranchId === null || saleUncertain || selling) return;
    const timer = window.setTimeout(() => {
      void runCatalogSearch(selectedBranchId, catalogQuery);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [catalogOpen, catalogQuery, runCatalogSearch, saleUncertain, selectedBranchId, selling]);

  async function handleAddByExactSku(event: React.FormEvent) {
    event.preventDefault();
    if (selectedBranchId === null || addingSku || saleUncertain || selling) return;

    setSkuError(null);
    setSkuInfo(null);
    if (skuInput.length === 0) {
      setSkuError('Escanea un SKU o escribe código / nombre del producto.');
      return;
    }

    const parsedQty = Number.parseInt(addQtyInput.trim(), 10);
    if (!Number.isSafeInteger(parsedQty) || parsedQty < 1 || parsedQty > 100000) {
      setSkuError('La cantidad debe ser un entero entre 1 y 100,000.');
      return;
    }

    setAddingSku(true);
    try {
      const found = await findBranchProductByExactSku(selectedBranchId, skuInput);
      addProductToCart(found, parsedQty);
      setSkuInput('');
      setAddQtyInput('1');
      skuInputRef.current?.focus();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 404) {
          const term = skuInput.trim();
          if (term.length > 0) {
            const fallback = await runCatalogSearch(selectedBranchId, term);
            if (fallback && fallback.data.length > 0) {
              setCatalogQuery(term);
              setCatalogOpen(true);
              setSkuInfo(
                `Se encontraron ${fallback.total} coincidencias para «${term}». Elige el producto abajo:`,
              );
              return;
            }
          }
          setSkuError(
            `No existe ningún producto activo para «${skuInput}» por SKU, código de fábrica ni nombre.`,
          );
        } else {
          setSkuError(err.message);
        }
      } else {
        setSkuError('No fue posible consultar el SKU en el servidor.');
      }
    } finally {
      setAddingSku(false);
    }
  }

  async function handleSearchCatalogHelper(event: React.FormEvent) {
    event.preventDefault();
    if (selectedBranchId === null || saleUncertain || selling) return;
    await runCatalogSearch(selectedBranchId, catalogQuery);
  }

  function handleAddFromCatalog(item: BranchCatalogProduct) {
    const parsedQty = Number.parseInt(addQtyInput.trim(), 10);
    const qty =
      Number.isSafeInteger(parsedQty) && parsedQty >= 1 && parsedQty <= 100000 ? parsedQty : 1;
    addProductToCart(item, qty);
    setSkuInput('');
    setAddQtyInput('1');
    setSkuInfo(null);
    skuInputRef.current?.focus();
  }

  function updateRowQuantity(rowId: string, nextQuantity: number) {
    if (saleUncertain || selling || hasActiveQrLock) return;
    if (nextQuantity <= 0) {
      setCart((prev) => prev.filter((r) => r.rowId !== rowId));
      skuInputRef.current?.focus();
      return;
    }
    const clamped = Math.min(100000, Math.trunc(nextQuantity));
    setCart((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, quantity: clamped } : r)));
  }

  function updateRowPresentation(row: PosCartRow, nextPres: ProductPresentation) {
    if (saleUncertain || selling || hasActiveQrLock || row.presentation === nextPres) return;
    const targetRowId = `${row.sku}::${nextPres}`;
    setCart((prev) => {
      const duplicate = prev.find((r) => r.rowId === targetRowId);
      if (duplicate) {
        return prev
          .filter((r) => r.rowId !== row.rowId)
          .map((r) =>
            r.rowId === targetRowId
              ? { ...r, quantity: Math.min(100000, r.quantity + row.quantity) }
              : r,
          );
      }
      return prev.map((r) =>
        r.rowId === row.rowId ? { ...r, rowId: targetRowId, presentation: nextPres } : r,
      );
    });
  }

  const parsedReceivedCents = useMemo(
    () => parseBolivianosToCents(receivedBs, MAX_POS_MONEY_CENTS),
    [receivedBs],
  );

  const estimatedChangeCents = useMemo(() => {
    if (!quote || parsedReceivedCents === null) return null;
    return parsedReceivedCents - quote.total_cents;
  }, [parsedReceivedCents, quote]);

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

  async function handleStartQrCheckout() {
    if (!qrCheckoutEnabled || !activeBranch || selling || saleUncertain) return;
    if (activeQrAttempt && hasActiveQrLock) {
      setQrModalOpen(true);
      return;
    }
    if (qrRecoveryLoading || qrRecoveryError) return;
    if (!currentSession) {
      setSaleError('Debes tener una sesión de caja abierta para iniciar un cobro QR.');
      return;
    }
    if (cart.length === 0 || !quote || stockShortageLines.length > 0) {
      setSaleError('Agrega productos con stock válido y espera la cotización del servidor.');
      return;
    }

    setSaleError(null);
    const payload: CreateQrAttemptPayload = {
      session_id: currentSession.id,
      items: cart.map((r) => ({
        sku: r.sku,
        presentation: r.presentation,
        quantity: r.quantity,
      })),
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
        unit_price_cents: l.unit_price_cents,
        subtotal_cents: l.subtotal_cents,
      }));
      const summaryText = `${cart.length} ${cart.length === 1 ? 'línea' : 'líneas'} · ${totalQuotedUnits} u.`;

      setActiveQrAttempt({
        publicId: created.id,
        status: created.status,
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
    Boolean(qrCheckoutEnabled && qrModalOpen && !qrCancelling && activeQrAttempt?.status === 'pending' && !activeQrAttempt.communicationError),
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

  const finishCompletedOrCancelledQr = useCallback(() => {
    if (!activeQrAttempt) return;
    const completedSaleId = activeQrAttempt.saleId;
    const completedTotalCents = activeQrAttempt.totalCents;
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
        total_cents: completedTotalCents,
        received_cents: completedTotalCents,
        change_cents: 0,
        replayed: false,
        quotedTotalBeforeSale: completedTotalCents,
        paymentMethod: 'qr',
        payerSummary: latestQrPayerSummaryRef.current,
      });
      latestQrPayerSummaryRef.current = null;
      setCart([]);
      setQuote(null);
      setReceivedBs('');
    }
    skuInputRef.current?.focus();
  }, [activeQrAttempt]);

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

  // ==================== COBRO EN EFECTIVO CON IDEMPOTENCY-KEY ====================
  async function submitCashCheckout(useLockedSlot = false) {
    if (!activeBranch || selling || hasActiveQrLock || qrRecoveryBlocked) return;
    if (recoveryError) { setSaleError(recoveryError); return; }

    setSaleError(null);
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
        setSaleError('No hay una sesión de caja activa para registrar la venta.');
        return;
      }

      if (cart.length === 0 || !quote) {
        setSaleError('Agrega al menos un producto válido y espera la cotización del servidor.');
        return;
      }

      if (parsedReceivedCents === null) {
        setSaleError('Ingresa el monto de efectivo recibido del cliente (ej. 50.00).');
        return;
      }

      if (parsedReceivedCents < quote.total_cents) {
        setSaleError(
          `El efectivo recibido (${formatCentsToBolivianos(parsedReceivedCents)}) es menor al total cotizado (${formatCentsToBolivianos(quote.total_cents)}).`,
        );
        return;
      }

      const payload: CreateSalePayload = {
        session_id: currentSession.id,
        payment_method: 'cash',
        received_cents: parsedReceivedCents,
        items: cart.map((r) => ({
          sku: r.sku,
          presentation: r.presentation,
          quantity: r.quantity,
        })),
      };

      slot = resolveIdempotentSlot(saleSlotRef.current, 'pos-sale', payload, 'sale');
      saleSlotRef.current = slot;
    }

    const quotedTotalSnapshot = quote?.total_cents ?? null;
    const pending: UncertainPosSaleState = uncertainSale ?? {
      branchId: activeBranch.id, slot: { ...slot, uncertainNetwork: true },
      cartSnapshot: [...cart], quoteSnapshot: quote, receivedBs,
      errorMessage: 'El resultado aún no está confirmado; reintenta con la misma clave.',
    };
    try { savePendingSale(user.id, pending); }
    catch { setSaleError('No se puede guardar o verificar el cobro en este navegador. No se envió la venta; revisa el almacenamiento.'); return; }
    onChangeUncertainSale(pending);
    setSelling(true);
    try {
      const { data: saleRes, replayed } = await createCashSale(slot.payload, slot.key);
      try { clearPendingSale(user.id, slot.key); }
      catch { setSaleError('La venta respondió, pero no se pudo liberar el cobro guardado. Reintenta con la misma clave o solicita revisión.'); return; }
      saleSlotRef.current = null;
      onChangeUncertainSale(null);
      setRecentSessionSalesCheck(null);
      setConfirmClearAfterCheck(false);
      setLastCompletedSale({
        ...saleRes,
        replayed,
        quotedTotalBeforeSale: quotedTotalSnapshot,
      });
      setCart([]);
      setQuote(null);
      setReceivedBs('');
      await loadSessionForBranch(activeBranch);
      skuInputRef.current?.focus();
    } catch (err) {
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
            receivedBs,
            errorMessage: err.message,
          });
          setSaleError(err.message);
        } else {
          try { clearPendingSale(user.id, slot.key); onChangeUncertainSale(null); saleSlotRef.current = null; }
          catch { setSaleError('No se pudo liberar el cobro guardado; solicita revisión.'); return; }
          setSaleError(err.message);
          if (selectedBranchId !== null && cart.length > 0) {
            void refreshServerQuote(selectedBranchId, cart);
          }
        }
      } else {
        setSaleError('Ocurrió un error inesperado al procesar el cobro.');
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
    setQuote(null);
    setReceivedBs('');
    skuInputRef.current?.focus();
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

  return (
    <div>
      <div className="mj-page-header mj-pos-topbar">
        <div className="mj-pos-topbar-title">
          <h1 className="mj-page-title">Punto de Venta (POS)</h1>
          <span className="mj-pos-cashier-chip">
            {isAdmin ? 'Admin' : 'Cajera'}: {user.name}
          </span>
          {!loadingContext && branches.length > 0 && (
            currentSession ? (
              <span className="mj-pos-session-chip is-open">
                ● {currentSession.register_name} · Sesión #{currentSession.id} · Esperado:{' '}
                {formatNullableCents(currentSession.expected_cash_cents)}
              </span>
            ) : (
              <span className="mj-pos-session-chip is-closed">
                Sin caja abierta en {activeBranch?.name}
              </span>
            )
          )}
        </div>

        <div className="mj-page-actions">
          {!loadingContext && branches.length > 0 && !currentSession && (
            <button
              type="button"
              className="mj-btn mj-btn-primary mj-btn-sm"
              onClick={() => onNavigate('workstation')}
              disabled={saleUncertain}
            >
              <RegisterIcon size={15} />
              <span>Abrir caja</span>
            </button>
          )}
          <button
            type="button"
            className="mj-btn mj-btn-secondary mj-btn-sm"
            onClick={() => onNavigate('qr-payments')}
            disabled={selling}
          >
            <QrCodeIcon size={15} />
            <span>Ver pagos QR</span>
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-secondary mj-btn-sm"
            onClick={() => onNavigate('cash-sessions')}
            disabled={selling}
          >
            <CashIcon size={16} />
            <span>Movimientos y cierre</span>
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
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
            <span>Refrescar caja</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={pageError} onDismiss={() => setPageError(null)} />

      {loadingContext ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
          <p>Preparando Punto de Venta...</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <BranchIcon size={30} />
          <h3>Sin sucursales asignadas para operar el Punto de Venta</h3>
          {isAdmin ? (
            <>
              <p>
                Asigna una sucursal a tu usuario y abre una sesión de caja para registrar ventas.
              </p>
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
            <p>Solicita al administrador que habilite tu sucursal de trabajo.</p>
          )}
        </div>
      ) : (
        <>
          {branches.length > 1 && (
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

          {/* COMPROBANTE DE ÚLTIMA VENTA CONFIRMADA POR EL SERVIDOR */}
          {lastCompletedSale && (
            <div className="mj-receipt-card" role="status" aria-label="Comprobante de última venta">
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  marginBottom: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <CheckCircleIcon size={22} />
                  <div>
                    <div style={{ fontWeight: 900, fontSize: 16, color: 'var(--mj-teal-ink)' }}>
                      {lastCompletedSale.paymentMethod === 'qr'
                        ? `¡Venta #${lastCompletedSale.sale_id} registrada por QR!`
                        : `¡Venta #${lastCompletedSale.sale_id} registrada en efectivo!`}
                    </div>
                    {lastCompletedSale.paymentMethod === 'qr' && (
                      <div style={{ fontSize: 12, color: 'var(--mj-teal-ink)', fontWeight: 700 }}>
                        {lastCompletedSale.payerSummary
                          ? `Pagador: ${lastCompletedSale.payerSummary} · Comprobante enviado a impresora.`
                          : 'Pago bancario verificado · Comprobante enviado automáticamente a impresora.'}
                      </div>
                    )}
                    {lastCompletedSale.replayed && (
                      <div style={{ fontSize: 12, color: 'var(--mj-teal-ink)', fontWeight: 700 }}>
                        Confirmación recuperada sin duplicar cobro ni descontar stock dos veces.
                      </div>
                    )}
                    {lastCompletedSale.quotedTotalBeforeSale !== null &&
                      lastCompletedSale.quotedTotalBeforeSale !== lastCompletedSale.total_cents && (
                        <div style={{ fontSize: 12, color: 'var(--mj-purple)', fontWeight: 700 }}>
                          Se aplicó una actualización de precios vigente al confirmar la venta.
                        </div>
                      )}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="mj-btn mj-btn-secondary mj-btn-sm"
                    onClick={() => void handleOpenSaleLines(lastCompletedSale.sale_id)}
                  >
                    Ver detalle #{lastCompletedSale.sale_id}
                  </button>
                  <button
                    type="button"
                    className="mj-btn mj-btn-ghost mj-btn-sm"
                    disabled
                    title="La impresión física se habilitará en una etapa posterior"
                  >
                    Imprimir (deshabilitado)
                  </button>
                  <button
                    type="button"
                    className="mj-btn mj-btn-ghost mj-btn-sm"
                    onClick={() => setLastCompletedSale(null)}
                  >
                    Ocultar
                  </button>
                </div>
              </div>

              <div className="mj-detail-grid" style={{ margin: 0 }}>
                <div className="mj-detail-box" style={{ background: '#fff' }}>
                  <div className="mj-detail-box-label">Total cobrado</div>
                  <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
                    {formatCentsToBolivianos(lastCompletedSale.total_cents)}
                  </div>
                </div>
                {lastCompletedSale.paymentMethod === 'qr' ? (
                  <div
                    className="mj-detail-box"
                    style={{ background: '#fff', borderColor: 'var(--mj-teal)', gridColumn: 'span 2' }}
                  >
                    <div className="mj-detail-box-label" style={{ color: 'var(--mj-teal-ink)' }}>
                      Método confirmado
                    </div>
                    <div
                      className="mj-detail-box-value"
                      style={{ fontSize: 18, color: 'var(--mj-teal-ink)' }}
                    >
                      QR Banco Económico (sin movimiento de efectivo)
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="mj-detail-box" style={{ background: '#fff' }}>
                      <div className="mj-detail-box-label">Efectivo recibido</div>
                      <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
                        {formatCentsToBolivianos(lastCompletedSale.received_cents)}
                      </div>
                    </div>
                    <div
                      className="mj-detail-box"
                      style={{ background: '#fff', borderColor: 'var(--mj-teal)' }}
                    >
                      <div className="mj-detail-box-label" style={{ color: 'var(--mj-teal-ink)' }}>
                        Cambio a entregar
                      </div>
                      <div
                        className="mj-detail-box-value"
                        style={{ fontSize: 21, color: 'var(--mj-teal-ink)' }}
                      >
                        {formatCentsToBolivianos(lastCompletedSale.change_cents)}
                      </div>
                    </div>
                  </>
                )}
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
                  <div className="mj-field mj-pos-sku-field">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <BarcodeIcon size={16} />
                      <label className="mj-label" htmlFor="pos-sku-input">
                        Código SKU exacto
                      </label>
                      <span className="mj-kbd-hint" aria-hidden="true">
                        F2
                      </span>
                    </div>
                    <input
                      ref={skuInputRef}
                      id="pos-sku-input"
                      type="text"
                      className="mj-input mj-pos-sku-input"
                      placeholder="Escanea SKU exacto o escribe código parcial / nombre y presiona Enter..."
                      value={skuInput}
                      onChange={(e) => setSkuInput(e.target.value)}
                      disabled={addingSku || saleUncertain || selling || hasActiveQrLock}
                    />
                  </div>

                  <div className="mj-field" style={{ width: 92 }}>
                    <label className="mj-label" htmlFor="pos-qty-input">
                      Cantidad
                    </label>
                    <input
                      id="pos-qty-input"
                      type="number"
                      min={1}
                      max={100000}
                      step={1}
                      className="mj-input"
                      value={addQtyInput}
                      onChange={(e) => setAddQtyInput(e.target.value)}
                      disabled={addingSku || saleUncertain || selling || hasActiveQrLock}
                    />
                  </div>

                  <button
                    type="submit"
                    className="mj-btn mj-btn-primary"
                    disabled={addingSku || saleUncertain || selling || hasActiveQrLock}
                  >
                    {addingSku ? 'Agregando...' : 'Agregar al carrito'}
                  </button>

                  <button
                    type="button"
                    className="mj-btn mj-btn-secondary"
                    onClick={() => {
                      setCatalogOpen((prev) => {
                        const next = !prev;
                        if (next) {
                          window.setTimeout(() => manualSearchRef.current?.focus(), 0);
                        }
                        return next;
                      });
                    }}
                    disabled={saleUncertain || selling}
                  >
                    <SearchIcon size={15} />
                    <span>{catalogOpen ? 'Ocultar catálogo' : 'Catálogo'}</span>
                  </button>
                </form>

                <div className="mj-pos-shortcuts-bar" aria-label="Atajos de teclado del punto de venta">
                  <span>
                    <kbd>F2</kbd> Escáner SKU
                  </span>
                  <span>
                    <kbd>F3</kbd> Buscar nombre/código
                  </span>
                  <span>
                    <kbd>F4</kbd> Efectivo recibido
                  </span>
                  <span>
                    <kbd>F8</kbd> Monto exacto
                  </span>
                  <span>
                    <kbd>Esc</kbd> Volver a escáner
                  </span>
                </div>

                {/* BUSCADOR AUXILIAR DE CATÁLOGO */}
                {catalogOpen && (
                  <div className="mj-form-section" style={{ marginTop: 12, marginBottom: 0 }}>
                    <form
                      onSubmit={handleSearchCatalogHelper}
                      style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}
                    >
                      <input
                        ref={manualSearchRef}
                        id="pos-manual-search-input"
                        type="search"
                        className="mj-input"
                        style={{ flex: '1 1 200px' }}
                        placeholder="Buscar por nombre, marca o SKU..."
                        aria-label="Buscar juguete en catálogo"
                        value={catalogQuery}
                        onChange={(e) => setCatalogQuery(e.target.value)}
                        disabled={saleUncertain || selling}
                      />
                      <button
                        type="submit"
                        className="mj-btn mj-btn-secondary mj-btn-sm"
                        disabled={loadingCatalog || saleUncertain || selling}
                      >
                        {loadingCatalog ? 'Buscando...' : 'Buscar'}
                      </button>
                    </form>

                    {catalogResults.length > 0 ? (
                      <div className="mj-table-wrap">
                        <table className="mj-table mj-table-compact">
                          <thead>
                            <tr>
                              <th>SKU</th>
                              <th>Producto</th>
                              <th>Público / Mayorista</th>
                              <th>Stock</th>
                              <th />
                            </tr>
                          </thead>
                          <tbody>
                            {catalogResults.map((item) => {
                              const thumbUrl = item.image_urls?.[0] ?? null;
                              const hasValidImg = Boolean(thumbUrl && !brokenImageUrls[thumbUrl]);
                              return (
                                <tr key={item.id}>
                                  <td>
                                    <span className="mj-sku-pill">{item.sku}</span>
                                    {item.factory_code && item.factory_code !== item.sku && (
                                      <div
                                        style={{
                                          fontSize: 11,
                                          color: 'var(--mj-ink-muted)',
                                          marginTop: 2,
                                        }}
                                      >
                                        Fáb: {item.factory_code}
                                      </div>
                                    )}
                                  </td>
                                  <td>
                                    <div className="mj-pos-product-cell">
                                      {hasValidImg && thumbUrl ? (
                                        <button
                                          type="button"
                                          className="mj-pos-thumb is-clickable"
                                          title={`Ampliar imagen de ${item.name}`}
                                          aria-label={`Ampliar imagen de ${item.name}`}
                                          onClick={() =>
                                            setPreviewImage({
                                              url: thumbUrl,
                                              name: item.name,
                                              sku: item.sku,
                                            })
                                          }
                                        >
                                          <img
                                            src={thumbUrl}
                                            alt={item.name}
                                            loading="lazy"
                                            referrerPolicy="no-referrer"
                                            onError={() =>
                                              setBrokenImageUrls((prev) => ({
                                                ...prev,
                                                [thumbUrl]: true,
                                              }))
                                            }
                                          />
                                        </button>
                                      ) : (
                                        <span className="mj-pos-thumb" aria-hidden="true">
                                          <ImageIcon size={17} />
                                        </span>
                                      )}
                                      <div style={{ minWidth: 0 }}>
                                        <div style={{ fontWeight: 700, color: 'var(--mj-ink)' }}>
                                          {item.name}
                                        </div>
                                        {(item.category || item.brand) && (
                                          <div
                                            style={{
                                              fontSize: 11.5,
                                              color: 'var(--mj-ink-muted)',
                                            }}
                                          >
                                            {[item.category, item.brand]
                                              .filter(Boolean)
                                              .join(' · ')}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                  <td style={{ fontSize: 12.5, fontVariantNumeric: 'tabular-nums' }}>
                                    {formatCentsToBolivianos(item.retail_cents)} /{' '}
                                    <strong>{formatCentsToBolivianos(item.wholesale_cents)}</strong>
                                  </td>
                                  <td>
                                    <ProductAvailabilityBadge product={item} />
                                  </td>
                                  <td style={{ textAlign: 'right' }}>
                                    <button
                                      type="button"
                                      className="mj-btn mj-btn-primary mj-btn-sm"
                                      disabled={
                                        saleUncertain ||
                                        selling ||
                                        !item.stock_configured ||
                                        (item.stock_mode === 'controlled' &&
                                          (item.stock_units ?? 0) <= 0)
                                      }
                                      onClick={() => handleAddFromCatalog(item)}
                                    >
                                      + Agregar
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      !loadingCatalog &&
                      catalogQuery.trim() !== '' && (
                        <div
                          style={{
                            fontSize: 12.5,
                            color: 'var(--mj-ink-muted)',
                            padding: '6px 2px',
                          }}
                        >
                          Sin coincidencias en catálogo para «{catalogQuery.trim()}».
                        </div>
                      )
                    )}
                  </div>
                )}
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
                        Carrito de venta ({cart.length}{' '}
                        {cart.length === 1 ? 'línea' : 'líneas'})
                      </span>
                    </h2>
                    {quoting && (
                      <span className="mj-badge mj-badge-purple">Actualizando precios...</span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                      1–2 u.: Público · 3+ u.: Mayorista
                    </span>
                    {cart.length > 0 && (
                      <button
                        type="button"
                        className="mj-btn mj-btn-ghost mj-btn-sm"
                        onClick={() => {
                          setCart([]);
                          skuInputRef.current?.focus();
                        }}
                        disabled={saleUncertain || selling || hasActiveQrLock}
                      >
                        Vaciar carrito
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
                    message={`Stock insuficiente para: ${stockShortageLines
                      .map(
                        (l) =>
                          `${l.name} (solicitadas ${l.units} u., disponibles ${l.stock_units ?? 0} u.)`,
                      )
                      .join('; ')}. Ajusta las cantidades antes de cobrar.`}
                  />
                )}

                {cart.length === 0 ? (
                  <div className="mj-empty-state" style={{ padding: '28px 14px' }}>
                    <CartIcon size={26} />
                    <h3>El carrito está vacío</h3>
                    <p>Escanea o ingresa un código SKU exacto arriba para agregar productos.</p>
                  </div>
                ) : (
                  <div className="mj-table-wrap">
                    <table className="mj-table mj-table-compact">
                      <thead>
                        <tr>
                          <th>SKU</th>
                          <th>Producto</th>
                          <th>Cantidad</th>
                          <th>Precio aplicado</th>
                          <th style={{ textAlign: 'right' }}>Subtotal</th>
                          <th style={{ textAlign: 'right' }}>Acción</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(() => {
                          const renderedTierProductIds = new Set<number>();
                          return cart.map((row) => {
                            const allowedPresentations: ProductPresentation[] = [];
                            if (row.sellUnit) allowedPresentations.push('unit');
                            if (row.sellDozen) allowedPresentations.push('dozen');
                            if (row.sellBox && row.unitsPerBox) allowedPresentations.push('box');

                            const quoteLine = quoteLineByProductId.get(row.productId);
                            const sameSkuRowCount = rowCountByProductId.get(row.productId) ?? 1;
                            const isPrimarySkuRow = !renderedTierProductIds.has(row.productId);
                            renderedTierProductIds.add(row.productId);

                            const isWholesale = quoteLine ? quoteLine.units >= 3 : false;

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
                                  <span className="mj-sku-pill">{row.sku}</span>
                                  {row.factoryCode && row.factoryCode !== row.sku && (
                                    <div
                                      style={{
                                        fontSize: 11,
                                        color: 'var(--mj-ink-muted)',
                                        marginTop: 2,
                                      }}
                                    >
                                      Fáb: {row.factoryCode}
                                    </div>
                                  )}
                                </td>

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
                                      <div style={{ fontWeight: 700, color: 'var(--mj-ink)' }}>
                                        {quoteLine?.name ?? row.name}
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
                                        className="mj-select"
                                        style={{
                                          minHeight: 28,
                                          padding: '2px 8px',
                                          width: 'auto',
                                          fontSize: 12,
                                        }}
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
                                        style={{
                                          fontSize: 11.5,
                                          color: hasShortage
                                            ? 'var(--mj-red)'
                                            : 'var(--mj-ink-muted)',
                                          fontWeight: hasShortage ? 700 : 500,
                                        }}
                                      >
                                        Stock:{' '}
                                        {quoteLine.stock_mode === 'unlimited'
                                          ? 'Ilimitado'
                                          : `${quoteLine.stock_units ?? 0} u.`}
                                          {hasShortage ? ` (solicitadas ${quoteLine.units} u.)` : ''}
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
                                      −
                                    </button>
                                    <input
                                      type="number"
                                      min={1}
                                      max={100000}
                                      aria-label={`Cantidad de ${row.name}`}
                                      value={row.quantity}
                                      onChange={(e) => {
                                        const val = Number.parseInt(e.target.value, 10);
                                        if (Number.isSafeInteger(val) && val >= 1) {
                                          updateRowQuantity(row.rowId, val);
                                        }
                                      }}
                                      disabled={saleUncertain || selling || hasActiveQrLock}
                                    />
                                    <button
                                      type="button"
                                      aria-label={`Aumentar cantidad de ${row.name}`}
                                      onClick={() =>
                                        updateRowQuantity(row.rowId, row.quantity + 1)
                                      }
                                      disabled={saleUncertain || selling || hasActiveQrLock}
                                    >
                                      +
                                    </button>
                                  </div>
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
                                      <span
                                        style={{
                                          fontWeight: 700,
                                          fontVariantNumeric: 'tabular-nums',
                                        }}
                                      >
                                        {formatCentsToBolivianos(quoteLine.unit_price_cents)} / u.
                                      </span>
                                      {isWholesale ? (
                                        <span className="mj-badge mj-badge-wholesale">
                                          {isPrimarySkuRow ? '★ Mayorista (3+ u.)' : '★ Mayorista'}
                                        </span>
                                      ) : (
                                        <span className="mj-badge mj-badge-purple">
                                          {isPrimarySkuRow ? 'Público (1–2 u.)' : 'Público'}
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    <span
                                      style={{ fontSize: 12.5, color: 'var(--mj-ink-muted)' }}
                                    >
                                      {quoting ? 'Cotizando...' : '—'}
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

                                <td style={{ textAlign: 'right' }}>
                                  <button
                                    type="button"
                                    className="mj-btn mj-btn-ghost mj-btn-sm"
                                    onClick={() => updateRowQuantity(row.rowId, 0)}
                                    disabled={saleUncertain || selling || hasActiveQrLock}
                                  >
                                    Quitar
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
            <div className="mj-card mj-pos-checkout-panel" style={{ marginBottom: 0 }}>
              <div className="mj-pos-total-box">
                <div className="mj-pos-total-head">
                  <span className="mj-pos-total-label">Total a cobrar</span>
                  <span className="mj-pos-total-meta">
                    {cart.length} {cart.length === 1 ? 'línea' : 'líneas'} · {totalQuotedUnits} u.
                  </span>
                </div>
                <div className="mj-pos-total-amount">
                  {quoting && !quote
                    ? 'Calculando...'
                    : quote
                      ? formatCentsToBolivianos(quote.total_cents)
                      : 'Bs. 0.00'}
                </div>
              </div>

              {/* MÉTODO DE PAGO (Efectivo activo; QR deshabilitado en app normal hasta integración backend) */}
              <div style={{ marginBottom: 12 }}>
                <div className="mj-label" style={{ marginBottom: 6 }}>
                  Método de pago
                </div>
                <div className="mj-pay-methods-grid">
                  <button
                    type="button"
                    className="mj-pay-method-btn is-cash-active"
                    aria-pressed={!hasActiveQrLock}
                    disabled={hasActiveQrLock}
                  >
                    <span className="mj-pay-method-title">Efectivo</span>
                    <span className="mj-pay-method-sub">Cobro inmediato en Bs.</span>
                  </button>
                  {qrCheckoutEnabled ? (
                    <button
                      type="button"
                      className="mj-pay-method-btn is-qr-ready"
                      onClick={() => void handleStartQrCheckout()}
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
                      title="Pago QR no disponible hasta completar la integración bancaria"
                    >
                      <span className="mj-pay-method-title">Pago QR (No disponible)</span>
                      <span className="mj-pay-method-sub">Pendiente integración</span>
                    </button>
                  )}
                </div>
              </div>

              {qrCheckoutEnabled && qrRecoveryError && !hasActiveQrLock && (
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
                      'No se recibió confirmación del servidor. La venta no se ha marcado como fallida ni se envió un cobro nuevo.'}
                  </p>
                  <div
                    style={{
                      fontSize: 12,
                      marginBottom: 8,
                      padding: '7px 10px',
                      borderRadius: 8,
                      background: 'rgba(255,255,255,0.65)',
                    }}
                  >
                    <strong>Operación guardada en este navegador:</strong> Sesión #
                    {uncertainSale.slot.payload.session_id} · Recibido{' '}
                    {formatCentsToBolivianos(uncertainSale.slot.payload.received_cents)} · Clave
                    conservada <code>{uncertainSale.slot.key}</code>
                  </div>
                  <div
                    style={{
                      fontSize: 11.5,
                      marginBottom: 10,
                      padding: '6px 10px',
                      borderRadius: 8,
                      background: '#FFF7ED',
                      border: '1px solid #FDBA74',
                      color: '#9A3412',
                    }}
                  >
                    La clave y el contenido se guardaron en este navegador antes de enviar. Tras
                    recargar, inicia sesión con la misma cuenta y reintenta con la misma clave.
                    Si se borran los datos del navegador o cambias de equipo, verifica la sesión
                    antes de cobrar; evita usar varias pestañas para la misma cajera.
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <button
                      type="button"
                      className="mj-btn mj-btn-primary mj-btn-sm mj-btn-block"
                      onClick={() => void submitCashCheckout(true)}
                      disabled={selling}
                    >
                      {selling
                        ? 'Verificando con la misma clave...'
                        : 'Reintentar cobro seguro (misma Idempotency-Key)'}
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
                          Para impedir un cobro duplicado con clave nueva, al salir del modo
                          protegido se vaciará el carrito actual. Si deseas completar esta misma
                          venta, usa «Reintentar cobro seguro».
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
                              Venta #{s.id} · Total {formatCentsToBolivianos(s.total_cents)} ·
                              Recibido {formatNullableCents(s.received_cents)} (
                              <button
                                type="button"
                                style={{
                                  border: 0,
                                  background: 'transparent',
                                  color: 'var(--mj-purple)',
                                  fontWeight: 800,
                                  cursor: 'pointer',
                                  padding: 0,
                                }}
                                onClick={() => void handleOpenSaleLines(s.id)}
                              >
                                ver líneas
                              </button>
                              )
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
                    <span>
                      Debes tener una sesión de caja abierta a tu nombre en{' '}
                      <strong>{activeBranch?.name}</strong> para confirmar el cobro.
                    </span>
                    <button
                      type="button"
                      className="mj-btn mj-btn-primary mj-btn-sm"
                      onClick={() => onNavigate('workstation')}
                    >
                      Ir a abrir mi caja
                    </button>
                  </div>
                </div>
              ) : (
                <form className="mj-form-grid" onSubmit={handleCheckoutSubmit} noValidate>
                  <div className="mj-field">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <label className="mj-label" htmlFor="pos-received-bs">
                        Efectivo recibido del cliente (Bs.) *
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
                      className="mj-input mj-pos-cash-input"
                      placeholder="0.00"
                      value={receivedBs}
                      onChange={(e) => setReceivedBs(e.target.value)}
                      disabled={selling || saleUncertain || hasActiveQrLock || qrRecoveryBlocked || !quote}
                      required
                    />

                    {quote && (
                      <div className="mj-quick-cash-row">
                        <button
                          type="button"
                          className="mj-quick-cash-chip"
                          disabled={selling || saleUncertain}
                          onClick={() => setReceivedBs(centsToDecimalInput(quote.total_cents))}
                        >
                          Exacto ({formatCentsToBolivianos(quote.total_cents)})
                        </button>
                        {QUICK_BILL_CENTS.filter((b) => b >= quote.total_cents).map((bill) => (
                          <button
                            key={bill}
                            type="button"
                            className="mj-quick-cash-chip"
                            disabled={selling || saleUncertain}
                            onClick={() => setReceivedBs(centsToDecimalInput(bill))}
                          >
                            {formatCentsToBolivianos(bill)}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* RESUMEN DE EFECTIVO RECIBIDO Y CAMBIO A ENTREGAR */}
                  <div className="mj-pos-cash-summary">
                    <div className="mj-pos-cash-summary-row">
                      <span>Efectivo recibido</span>
                      <strong>
                        {parsedReceivedCents !== null
                          ? formatCentsToBolivianos(parsedReceivedCents)
                          : 'Bs. 0.00'}
                      </strong>
                    </div>
                    <div
                      className={`mj-pos-change-box ${
                        estimatedChangeCents === null
                          ? ''
                          : estimatedChangeCents < 0
                            ? 'is-short'
                            : 'is-ready'
                      }`}
                    >
                      <span className="mj-pos-change-label">Cambio a entregar</span>
                      <span className="mj-pos-change-value">
                        {estimatedChangeCents === null
                          ? 'Bs. 0.00'
                          : estimatedChangeCents < 0
                            ? `Faltan ${formatCentsToBolivianos(Math.abs(estimatedChangeCents))}`
                            : formatCentsToBolivianos(estimatedChangeCents)}
                      </span>
                    </div>
                  </div>

                  <button
                    ref={confirmBtnRef}
                    type="submit"
                    className="mj-btn mj-btn-primary mj-btn-block"
                    style={{ minHeight: 46, fontSize: 15 }}
                    disabled={
                      selling ||
                      saleUncertain ||
                      hasActiveQrLock ||
                      qrRecoveryBlocked ||
                      quoting ||
                      !quote ||
                      cart.length === 0 ||
                      stockShortageLines.length > 0
                    }
                  >
                    <CashIcon size={19} />
                    <span>
                      {selling ? 'Confirmando cobro en servidor...' : 'Confirmar venta en efectivo'}
                    </span>
                  </button>
                </form>
              )}
            </div>
          </div>
        </>
      )}

      <SaleDetailModal
        sale={inspectedSaleDetail}
        onClose={() => setInspectedSaleDetail(null)}
      />

      {activeQrAttempt && (
        <QrPaymentModal
          open={qrModalOpen}
          publicId={activeQrAttempt.publicId}
          status={activeQrAttempt.status}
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

      {previewImage && (
        <div
          className="mj-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Vista previa de ${previewImage.name}`}
          onClick={() => {
            setPreviewImage(null);
            skuInputRef.current?.focus();
          }}
        >
          <div className="mj-modal" onClick={(e) => e.stopPropagation()}>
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
                className="mj-btn mj-btn-ghost mj-btn-sm"
                onClick={() => {
                  setPreviewImage(null);
                  skuInputRef.current?.focus();
                }}
              >
                Cerrar
              </button>
            </div>

            <div className="mj-pos-img-preview-stage">
              <img
                src={previewImage.url}
                alt={previewImage.name}
                referrerPolicy="no-referrer"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
