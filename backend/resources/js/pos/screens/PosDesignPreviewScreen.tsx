import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarcodeIcon,
  BranchIcon,
  CartIcon,
  CashIcon,
  CheckCircleIcon,
  PackageIcon,
  QrCodeIcon,
  ReceiptIcon,
  RegisterIcon,
  SearchIcon,
} from '../components/Icons';
import {
  INITIAL_DEMO_CART,
  PREVIEW_CATEGORIES,
  PREVIEW_POS_PRODUCTS,
  PREVIEW_SESSION_INFO,
  SHORTAGE_DEMO_CART,
  type PreviewCartItem,
  type PreviewPosProduct,
  type PreviewProductCategory,
} from '../data/mockPosRedesignData';
import '../styles/posRedesignPreview.css';
import { formatCentsToBolivianos, parseBolivianosToCents } from '../utils/money';

export type PosMockupVariant = 'a' | 'b' | 'c';
export type PreviewScenarioId = 'filled' | 'empty' | 'shortage' | 'ticket';

interface ComputedCartLine {
  item: PreviewCartItem;
  product: PreviewPosProduct;
  totalUnits: number;
  isWholesale: boolean;
  unitPriceCents: number;
  subtotalCents: number;
  savingsCents: number;
  hasStockShortage: boolean;
}

interface SimulatedVirtualTicket {
  ticketNumber: string;
  issuedAt: string;
  lines: ComputedCartLine[];
  totalCents: number;
  receivedCents: number;
  changeCents: number;
}

function getInitialVariantFromUrl(): PosMockupVariant {
  if (typeof window === 'undefined') return 'a';
  const raw = (new URLSearchParams(window.location.search).get('mockup') ?? 'a').toLowerCase();
  if (raw === 'b' || raw === 'c') return raw;
  return 'a';
}

function getInitialScenarioFromUrl(): PreviewScenarioId {
  if (typeof window === 'undefined') return 'filled';
  const raw = (new URLSearchParams(window.location.search).get('escenario') ?? '').toLowerCase();
  if (raw === 'vacio' || raw === 'empty') return 'empty';
  if (raw === 'stock' || raw === 'shortage') return 'shortage';
  if (raw === 'ticket') return 'ticket';
  return 'filled';
}

function TrashMiniIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    </svg>
  );
}

function GridMiniIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

function ListMiniIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  );
}

function computeUnits(item: PreviewCartItem, product: PreviewPosProduct): number {
  const mult =
    item.presentation === 'dozen'
      ? 12
      : item.presentation === 'box'
        ? product.unitsPerBox ?? 1
        : 1;
  return item.quantity * mult;
}

export function PosDesignPreviewScreen() {
  const initialScenario = getInitialScenarioFromUrl();

  const [variant, setVariant] = useState<PosMockupVariant>(getInitialVariantFromUrl);
  const [scenario, setScenario] = useState<PreviewScenarioId>(initialScenario);
  const [cart, setCart] = useState<PreviewCartItem[]>(() => {
    if (initialScenario === 'empty') return [];
    if (initialScenario === 'shortage') return SHORTAGE_DEMO_CART;
    return INITIAL_DEMO_CART;
  });

  const [skuInput, setSkuInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<PreviewProductCategory>('Todos');
  const [hybridCenterMode, setHybridCenterMode] = useState<'grid' | 'table'>('grid');

  const [receivedBs, setReceivedBs] = useState('300.00');
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const [processingSale, setProcessingSale] = useState(false);
  const [mobileCheckoutOpen, setMobileCheckoutOpen] = useState(false);

  // Drawers laterales sin modales intrusivos: Ticket Virtual y Movimientos/Cierre de Caja
  const [virtualTicket, setVirtualTicket] = useState<SimulatedVirtualTicket | null>(null);
  const [cashDrawerOpen, setCashDrawerOpen] = useState(false);
  const [countedCloseBs, setCountedCloseBs] = useState('1835.00');
  const [movementType, setMovementType] = useState<'in' | 'out'>('in');
  const [movementAmountBs, setMovementAmountBs] = useState('');
  const [movementReason, setMovementReason] = useState('');
  const [extraCashInCents, setExtraCashInCents] = useState(0);
  const [extraCashOutCents, setExtraCashOutCents] = useState(0);

  const skuInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const cashInputRef = useRef<HTMLInputElement | null>(null);

  const focusSkuScanner = () => {
    window.setTimeout(() => {
      skuInputRef.current?.focus();
    }, 0);
  };

  useEffect(() => {
    focusSkuScanner();
  }, [variant]);

  const computedLines = useMemo<ComputedCartLine[]>(() => {
    return cart
      .map((item) => {
        const product = PREVIEW_POS_PRODUCTS.find((p) => p.id === item.productId);
        if (!product) return null;
        const totalUnits = computeUnits(item, product);
        // Regla comercial oficial: 1–2 unidades -> Público; 3+ unidades del mismo SKU -> Mayorista
        const isWholesale = totalUnits >= 3;
        const unitPriceCents = isWholesale ? product.wholesaleCents : product.retailCents;
        const subtotalCents = totalUnits * unitPriceCents;
        const savingsCents = isWholesale
          ? totalUnits * (product.retailCents - product.wholesaleCents)
          : 0;
        const hasStockShortage =
          product.stockMode === 'controlled' &&
          product.stockUnits !== null &&
          totalUnits > product.stockUnits;

        return {
          item,
          product,
          totalUnits,
          isWholesale,
          unitPriceCents,
          subtotalCents,
          savingsCents,
          hasStockShortage,
        };
      })
      .filter((x): x is ComputedCartLine => x !== null);
  }, [cart]);

  const totalCents = useMemo(
    () => computedLines.reduce((acc, l) => acc + l.subtotalCents, 0),
    [computedLines],
  );
  const totalUnitsInCart = useMemo(
    () => computedLines.reduce((acc, l) => acc + l.totalUnits, 0),
    [computedLines],
  );
  const totalSavingsCents = useMemo(
    () => computedLines.reduce((acc, l) => acc + l.savingsCents, 0),
    [computedLines],
  );
  const shortageLines = useMemo(
    () => computedLines.filter((l) => l.hasStockShortage),
    [computedLines],
  );

  // Si el escenario inicial por URL es 'ticket', preparar el ticket virtual de ejemplo
  useEffect(() => {
    if (initialScenario === 'ticket' && !virtualTicket && computedLines.length > 0) {
      setVirtualTicket({
        ticketNumber: 'SIM-4092',
        issuedAt: '20/12/2026 19:25',
        lines: computedLines,
        totalCents,
        receivedCents: 30000,
        changeCents: Math.max(0, 30000 - totalCents),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const receivedCents = useMemo(() => parseBolivianosToCents(receivedBs) ?? 0, [receivedBs]);
  const changeCents = receivedCents - totalCents;
  const canConfirmCashSale =
    !processingSale &&
    computedLines.length > 0 &&
    shortageLines.length === 0 &&
    receivedCents >= totalCents;

  // Productos filtrados por categoría y búsqueda (nombre, SKU o código de fábrica independiente)
  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase();
    return PREVIEW_POS_PRODUCTS.filter((prod) => {
      if (selectedCategory !== 'Todos' && prod.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        prod.name.toLocaleLowerCase().includes(q) ||
        prod.sku.toLocaleLowerCase().includes(q) ||
        prod.factoryCode.toLocaleLowerCase().includes(q)
      );
    });
  }, [searchQuery, selectedCategory]);

  // Atajos de teclado comerciales sin conflictos: F2, F3, F4, F8 y Esc
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'F2') {
        e.preventDefault();
        skuInputRef.current?.focus();
      } else if (e.key === 'F3') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        cashInputRef.current?.focus();
      } else if (e.key === 'F8') {
        e.preventDefault();
        if (totalCents > 0) {
          setReceivedBs((totalCents / 100).toFixed(2));
        }
      } else if (e.key === 'Escape') {
        setVirtualTicket(null);
        setCashDrawerOpen(false);
        setMobileCheckoutOpen(false);
        focusSkuScanner();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [totalCents]);

  function applyScenario(next: PreviewScenarioId) {
    setScenario(next);
    setToast(null);
    setCashDrawerOpen(false);
    if (next === 'empty') {
      setCart([]);
      setReceivedBs('0.00');
      setVirtualTicket(null);
    } else if (next === 'shortage') {
      setCart(SHORTAGE_DEMO_CART);
      setReceivedBs('600.00');
      setVirtualTicket(null);
    } else if (next === 'filled') {
      setCart(INITIAL_DEMO_CART);
      setReceivedBs('300.00');
      setVirtualTicket(null);
    } else if (next === 'ticket') {
      setCart(INITIAL_DEMO_CART);
      setReceivedBs('300.00');
      const demoTotal = 27800;
      setVirtualTicket({
        ticketNumber: 'SIM-4092',
        issuedAt: '20/12/2026 19:25',
        lines: INITIAL_DEMO_CART.map((it) => {
          const p = PREVIEW_POS_PRODUCTS.find((x) => x.id === it.productId)!;
          const units = computeUnits(it, p);
          const whole = units >= 3;
          const up = whole ? p.wholesaleCents : p.retailCents;
          return {
            item: it,
            product: p,
            totalUnits: units,
            isWholesale: whole,
            unitPriceCents: up,
            subtotalCents: units * up,
            savingsCents: whole ? units * (p.retailCents - p.wholesaleCents) : 0,
            hasStockShortage: false,
          };
        }),
        totalCents: demoTotal,
        receivedCents: 30000,
        changeCents: 30000 - demoTotal,
      });
    }
    focusSkuScanner();
  }

  function addProductToCart(product: PreviewPosProduct, returnFocusToSku = true) {
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id);
      if (existing) {
        return prev.map((i) =>
          i.productId === product.id ? { ...i, quantity: i.quantity + 1 } : i,
        );
      }
      return [...prev, { productId: product.id, quantity: 1, presentation: 'unit' }];
    });
    setToast({ text: `✓ Agregado: ${product.name} (${product.sku})` });
    if (returnFocusToSku) {
      focusSkuScanner();
    }
  }

  function handleBarcodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    const raw = skuInput.trim();
    if (!raw) return;

    // 1) Coincidencia exacta por SKU (conservando ceros a la izquierda)
    const exact = PREVIEW_POS_PRODUCTS.find(
      (p) => p.sku.toLocaleLowerCase() === raw.toLocaleLowerCase(),
    );
    if (exact) {
      addProductToCart(exact, true);
      setSkuInput('');
      return;
    }

    // 2) Si escribió código de fábrica o texto parcial, filtrar catálogo sin ventanas emergentes
    const partial = PREVIEW_POS_PRODUCTS.filter(
      (p) =>
        p.sku.toLocaleLowerCase().includes(raw.toLocaleLowerCase()) ||
        p.factoryCode.toLocaleLowerCase().includes(raw.toLocaleLowerCase()) ||
        p.name.toLocaleLowerCase().includes(raw.toLocaleLowerCase()),
    );
    if (partial.length === 1) {
      addProductToCart(partial[0], true);
      setSkuInput('');
    } else if (partial.length > 1) {
      setSearchQuery(raw);
      setToast({
        text: `${partial.length} coincidencias para «${raw}». Elige el producto abajo.`,
      });
    } else {
      setToast({
        text: `No se encontró ningún producto con el código «${raw}».`,
        isError: true,
      });
    }
    focusSkuScanner();
  }

  function updateQuantity(productId: number, nextQty: number) {
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((i) => i.productId !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((i) =>
        i.productId === productId ? { ...i, quantity: Math.min(999, nextQty) } : i,
      ),
    );
  }

  function updatePresentation(productId: number, presentation: 'unit' | 'dozen' | 'box') {
    setCart((prev) =>
      prev.map((i) => (i.productId === productId ? { ...i, presentation } : i)),
    );
  }

  function handleConfirmSimulatedSale() {
    if (!canConfirmCashSale) return;
    // Bloqueo contra doble clic / confirmación duplicada
    setProcessingSale(true);
    const snapshotLines = [...computedLines];
    const snapTotal = totalCents;
    const snapReceived = receivedCents;
    const snapChange = Math.max(0, snapReceived - snapTotal);

    window.setTimeout(() => {
      setVirtualTicket({
        ticketNumber: `SIM-${Math.floor(4100 + Math.random() * 800)}`,
        issuedAt: new Date().toLocaleString('es-BO', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }),
        lines: snapshotLines,
        totalCents: snapTotal,
        receivedCents: snapReceived,
        changeCents: snapChange,
      });
      setProcessingSale(false);
      setMobileCheckoutOpen(false);
      setToast({ text: '✓ Venta simulada confirmada (sin afectar base de datos real).' });
    }, 260);
  }

  function handleStartNewSaleFromTicket() {
    setVirtualTicket(null);
    setCart([]);
    setReceivedBs('0.00');
    setScenario('empty');
    focusSkuScanner();
  }

  // Teclado numérico virtual para Mockup C
  function handleNumpadPress(token: string) {
    if (token === 'C') {
      setReceivedBs('0');
      return;
    }
    if (token === 'EXACT') {
      setReceivedBs((totalCents / 100).toFixed(2));
      return;
    }
    if (token.startsWith('+')) {
      const addBs = Number.parseFloat(token.slice(1));
      const baseBs = (parseBolivianosToCents(receivedBs) ?? 0) / 100;
      setReceivedBs((baseBs + addBs).toFixed(2));
      return;
    }
    setReceivedBs((prev) => {
      const clean = prev === '0' || prev === '0.00' ? '' : prev;
      if (token === '.' && clean.includes('.')) return clean || '0.';
      const candidate = `${clean}${token}`;
      if (/^\d{0,7}(\.\d{0,2})?$/.test(candidate)) {
        return candidate;
      }
      return prev;
    });
  }

  const expectedDrawerCents =
    PREVIEW_SESSION_INFO.openingCents +
    PREVIEW_SESSION_INFO.cashSalesCents +
    PREVIEW_SESSION_INFO.cashInCents +
    extraCashInCents -
    PREVIEW_SESSION_INFO.cashOutCents -
    extraCashOutCents;
  const countedCloseCents = parseBolivianosToCents(countedCloseBs) ?? 0;
  const closeDiffCents = countedCloseCents - expectedDrawerCents;

  function handleSimulatedCashMovement(e: React.FormEvent) {
    e.preventDefault();
    const amt = parseBolivianosToCents(movementAmountBs);
    if (!amt || amt <= 0 || !movementReason.trim()) return;
    if (movementType === 'in') {
      setExtraCashInCents((p) => p + amt);
    } else {
      setExtraCashOutCents((p) => p + amt);
    }
    setMovementAmountBs('');
    setMovementReason('');
  }

  // Renderizado reutilizable de insignia de disponibilidad (Controlado vs Ilimitado)
  function renderStockBadge(product: PreviewPosProduct, requestedUnits = 0) {
    if (product.stockMode === 'unlimited') {
      return <span className="posp-stock-pill posp-stock-unlim">∞ Ilimitado</span>;
    }
    const available = product.stockUnits ?? 0;
    const isShort = requestedUnits > available;
    return (
      <span className={`posp-stock-pill ${isShort ? 'posp-stock-bad' : 'posp-stock-ok'}`}>
        {isShort ? `⚠ Solo ${available} disp.` : `${available} disp.`}
      </span>
    );
  }

  // Renderizado reutilizable del panel de cobro (adaptado a A, B y C con numpad en C)
  function renderCheckoutPanel(includeVirtualNumpad: boolean) {
    return (
      <section
        className={`posp-card posp-checkout-panel posp-desktop-checkout-only ${
          mobileCheckoutOpen ? 'is-mobile-expanded' : ''
        }`}
        aria-label="Panel de cobro"
      >
        {/* TOTAL SIEMPRE VISIBLE CON ALTO CONTRASTE */}
        <div className="posp-total-hero">
          <div className="posp-total-top">
            <span>Total a cobrar</span>
            <span>
              {computedLines.length} {computedLines.length === 1 ? 'producto' : 'productos'} ·{' '}
              {totalUnitsInCart} u.
            </span>
          </div>
          <div className="posp-total-amount">{formatCentsToBolivianos(totalCents)}</div>
          {totalSavingsCents > 0 && (
            <div className="posp-savings-note">
              ★ Precio mayorista activo (ahorro {formatCentsToBolivianos(totalSavingsCents)})
            </div>
          )}
        </div>

        {/* ALERTA CLARA DE STOCK INSUFICIENTE */}
        {shortageLines.length > 0 && (
          <div
            role="alert"
            style={{
              padding: '9px 11px',
              borderRadius: 8,
              background: 'var(--posp-danger-soft)',
              border: '1px solid var(--posp-danger-border)',
              color: 'var(--posp-danger)',
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            ⚠ Stock insuficiente en «{shortageLines[0].product.name}»: pediste{' '}
            {shortageLines[0].totalUnits} u. y solo quedan {shortageLines[0].product.stockUnits} u.
            Ajusta la cantidad para cobrar.
          </div>
        )}

        {/* MÉTODOS DE PAGO: EFECTIVO ACTIVO Y QR VISIBLE PERO DESHABILITADO */}
        <div className="posp-methods-grid">
          <button type="button" className="posp-method-btn" aria-pressed="true">
            <span className="posp-method-title">
              <CashIcon size={16} />
              <span>Efectivo</span>
            </span>
            <span className="posp-method-sub">Cobro inmediato en Bs.</span>
          </button>

          <button
            type="button"
            className="posp-method-btn is-disabled"
            disabled
            title="El cobro por QR permanece deshabilitado hasta contar con integración bancaria"
          >
            <span className="posp-method-title">
              <QrCodeIcon size={16} />
              <span>Pago QR</span>
            </span>
            <span className="posp-method-sub">No disponible aún</span>
          </button>
        </div>

        {/* INGRESO DE EFECTIVO RECIBIDO */}
        <div>
          <div className="posp-field-lbl">
            <label htmlFor="posp-cash-received">Efectivo recibido (Bs.)</label>
            <span className="posp-kbd">F4</span>
          </div>
          <input
            ref={cashInputRef}
            id="posp-cash-received"
            type="text"
            inputMode="decimal"
            className="posp-cash-input"
            value={receivedBs}
            onChange={(e) => setReceivedBs(e.target.value)}
            aria-label="Efectivo recibido en bolivianos"
          />
        </div>

        {/* EN DISEÑO C: TECLADO NUMÉRICO VIRTUAL + CORTES RÁPIDOS; EN A Y B: BILLETES RÁPIDOS */}
        {includeVirtualNumpad ? (
          <div className="posp-numpad-grid" aria-label="Teclado numérico virtual">
            {['7', '8', '9', '+20', '4', '5', '6', '+50', '1', '2', '3', '+100', 'C', '0', '.', 'EXACT'].map(
              (key) => (
                <button
                  key={key}
                  type="button"
                  className={`posp-pad-key ${
                    key === 'EXACT' || key.startsWith('+') ? 'is-quick' : ''
                  }`}
                  onClick={() => handleNumpadPress(key)}
                >
                  {key === 'EXACT' ? 'Exacto' : key.startsWith('+') ? `Bs.${key}` : key}
                </button>
              ),
            )}
          </div>
        ) : (
          <div className="posp-bills-row">
            <button
              type="button"
              className="posp-bill-chip"
              onClick={() => setReceivedBs((totalCents / 100).toFixed(2))}
            >
              Exacto (F8)
            </button>
            {[20, 50, 100, 200, 300].map((bill) => (
              <button
                key={bill}
                type="button"
                className="posp-bill-chip"
                onClick={() => setReceivedBs(bill.toFixed(2))}
              >
                Bs. {bill}
              </button>
            ))}
          </div>
        )}

        {/* CÁLCULO AUTOMÁTICO DEL CAMBIO */}
        <div
          className={`posp-change-box ${
            totalCents > 0 && changeCents < 0 ? 'is-short' : ''
          }`}
        >
          <span className="posp-change-lbl">
            {totalCents > 0 && changeCents < 0 ? 'Falta por cubrir' : 'Cambio a devolver'}
          </span>
          <span className="posp-change-val">
            {totalCents === 0
              ? 'Bs. 0.00'
              : changeCents < 0
                ? formatCentsToBolivianos(Math.abs(changeCents))
                : formatCentsToBolivianos(changeCents)}
          </span>
        </div>

        {/* CONFIRMACIÓN DE VENTA CON PROTECCIÓN CONTRA DOBLE CLIC */}
        <button
          type="button"
          className="posp-charge-btn"
          disabled={!canConfirmCashSale}
          onClick={handleConfirmSimulatedSale}
        >
          <CheckCircleIcon size={18} />
          <span>
            {processingSale
              ? 'Procesando cobro...'
              : totalCents > 0
                ? `Confirmar venta · ${formatCentsToBolivianos(totalCents)}`
                : 'Agrega productos para cobrar'}
          </span>
        </button>
      </section>
    );
  }

  return (
    <div className={`posp-root theme-${variant}`}>
      {/* BARRA SUPERIOR INDEPENDIENTE DEL LABORATORIO DE PROPUESTAS */}
      <div className="posp-lab-bar" role="region" aria-label="Selector de propuestas de rediseño POS">
        <div className="posp-lab-left">
          <span className="posp-sim-tag">Previsualización POS · Datos ficticios</span>
          <div className="posp-design-switcher" role="tablist" aria-label="Propuestas visuales POS">
            <button
              type="button"
              role="tab"
              aria-selected={variant === 'a'}
              className={`posp-design-tab ${variant === 'a' ? 'is-active' : ''}`}
              onClick={() => setVariant('a')}
            >
              Diseño A — Profesional
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={variant === 'b'}
              className={`posp-design-tab ${variant === 'b' ? 'is-active' : ''}`}
              onClick={() => setVariant('b')}
            >
              Diseño B — Visual
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={variant === 'c'}
              className={`posp-design-tab ${variant === 'c' ? 'is-active' : ''}`}
              onClick={() => setVariant('c')}
            >
              Diseño C — Híbrido Premium
            </button>
          </div>
        </div>

        <div className="posp-lab-scenarios" aria-label="Estados de prueba rápida">
          <button
            type="button"
            className={`posp-scenario-btn ${scenario === 'filled' ? 'is-active' : ''}`}
            onClick={() => applyScenario('filled')}
          >
            Carrito mayorista + cambio
          </button>
          <button
            type="button"
            className={`posp-scenario-btn ${scenario === 'empty' ? 'is-active' : ''}`}
            onClick={() => applyScenario('empty')}
          >
            Carrito vacío
          </button>
          <button
            type="button"
            className={`posp-scenario-btn ${scenario === 'shortage' ? 'is-active' : ''}`}
            onClick={() => applyScenario('shortage')}
          >
            Stock insuficiente
          </button>
          <button
            type="button"
            className={`posp-scenario-btn ${scenario === 'ticket' ? 'is-active' : ''}`}
            onClick={() => applyScenario('ticket')}
          >
            Ticket virtual
          </button>
        </div>
      </div>

      {/* CABECERA OPERATIVA CON SUCURSAL, CAJERA, CAJA Y ACCESO A MOVIMIENTOS / CIERRE */}
      <header className="posp-topbar">
        <div className="posp-brand-block">
          <div className="posp-brand-mark">MJ</div>
          <div>
            <div className="posp-brand-name">Mundo Juguete · Punto de Venta</div>
            <div className="posp-brand-meta">
              <BranchIcon size={13} />
              <span>{PREVIEW_SESSION_INFO.branchName}</span>
              <span>·</span>
              <span>Cajera: {PREVIEW_SESSION_INFO.cashierName}</span>
            </div>
          </div>
        </div>

        <div className="posp-session-badges">
          {toast && (
            <div className={`posp-toast ${toast.isError ? 'is-err' : ''}`} role="status">
              <span>{toast.text}</span>
            </div>
          )}

          <span className="posp-chip is-live">
            <RegisterIcon size={14} />
            <span>
              {PREVIEW_SESSION_INFO.registerName} · Sesión #{PREVIEW_SESSION_INFO.sessionNumber}
            </span>
          </span>

          <button
            type="button"
            className="posp-btn-outline"
            onClick={() => setCashDrawerOpen(true)}
          >
            <CashIcon size={15} />
            <span>Movimientos y cierre</span>
          </button>
        </div>
      </header>

      {/* ====================================================================
          MOCKUP A — POS PROFESIONAL MINIMALISTA (70% VENTAS / 30% COBRO)
         ==================================================================== */}
      {variant === 'a' && (
        <main className="posp-body-a">
          <div className="posp-a-left">
            {/* BARRA SIEMPRE VISIBLE DE ESCÁNER SKU + BUSCADOR */}
            <div className="posp-card">
              <form className="posp-scanner-bar" onSubmit={handleBarcodeSubmit}>
                <div>
                  <div className="posp-field-lbl">
                    <label htmlFor="posp-a-sku">Lector de código de barras / SKU exacto</label>
                    <span className="posp-kbd">F2 · Auto-foco</span>
                  </div>
                  <div className="posp-input-wrap">
                    <span className="posp-input-icon">
                      <BarcodeIcon size={17} />
                    </span>
                    <input
                      ref={skuInputRef}
                      id="posp-a-sku"
                      type="text"
                      className="posp-input"
                      placeholder="Escanea código SKU (ej. MJ-589210, 00489120, MD-18)..."
                      value={skuInput}
                      onChange={(e) => setSkuInput(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <div className="posp-field-lbl">
                    <label htmlFor="posp-a-search">Buscar por nombre o cód. fábrica</label>
                    <span className="posp-kbd">F3</span>
                  </div>
                  <div className="posp-input-wrap">
                    <span className="posp-input-icon">
                      <SearchIcon size={16} />
                    </span>
                    <input
                      ref={searchInputRef}
                      id="posp-a-search"
                      type="search"
                      className="posp-input"
                      placeholder="Ej: Dinosaurio, 24CBA-10, Pelota..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>
                </div>

                <button type="submit" className="posp-btn-primary">
                  + Agregar
                </button>
              </form>

              {/* Tira rápida de sugerencias (siempre accesible con 1 clic sin modales) */}
              <div className="posp-quick-results" aria-label="Sugerencias rápidas de productos">
                {filteredCatalog.slice(0, 5).map((prod) => (
                  <button
                    key={prod.id}
                    type="button"
                    className="posp-quick-pill"
                    onClick={() => addProductToCart(prod, true)}
                  >
                    <img src={prod.imageSvgDataUri} alt={prod.name} />
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--posp-ink)' }}>
                        {prod.name}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--posp-muted)' }}>
                        {prod.sku} · {formatCentsToBolivianos(prod.retailCents)} (May.{' '}
                        {formatCentsToBolivianos(prod.wholesaleCents)})
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* TABLA DE CARRITO CON MINIATURAS Y EDICIÓN DIRECTA */}
            <div className="posp-card posp-cart-card">
              <div className="posp-cart-header">
                <div className="posp-cart-title">
                  <CartIcon size={18} />
                  <span>Detalle de venta actual</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontSize: 11.5, color: 'var(--posp-muted)', fontWeight: 600 }}>
                    1–2 u.: Precio Público · 3+ u. mismo SKU: Precio Mayorista
                  </span>
                  {computedLines.length > 0 && (
                    <button
                      type="button"
                      className="posp-btn-outline"
                      style={{ height: 28, fontSize: 11.5 }}
                      onClick={() => applyScenario('empty')}
                    >
                      Vaciar
                    </button>
                  )}
                </div>
              </div>

              {computedLines.length === 0 ? (
                <div className="posp-empty-state">
                  <div className="posp-empty-icon">
                    <BarcodeIcon size={26} />
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--posp-ink)' }}>
                    Carrito listo para nueva venta
                  </div>
                  <div style={{ maxWidth: 380, fontSize: 13 }}>
                    Escanea un código de barras directamente (el lector ya tiene el foco activo) o
                    elige un juguete de la barra superior.
                  </div>
                </div>
              ) : (
                <div className="posp-cart-scroll">
                  <table className="posp-table">
                    <thead>
                      <tr>
                        <th>Producto / SKU / Fábrica</th>
                        <th>Presentación</th>
                        <th>Cantidad</th>
                        <th>Precio unitario</th>
                        <th style={{ textAlign: 'right' }}>Subtotal</th>
                        <th style={{ width: 42 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {computedLines.map((line) => (
                        <tr
                          key={line.product.id}
                          className={line.hasStockShortage ? 'is-shortage' : undefined}
                        >
                          <td>
                            <div className="posp-prod-cell">
                              <img
                                className="posp-thumb"
                                src={line.product.imageSvgDataUri}
                                alt={line.product.name}
                              />
                              <div>
                                <div className="posp-prod-name">{line.product.name}</div>
                                <div className="posp-prod-codes">
                                  SKU: {line.product.sku} · Fáb: {line.product.factoryCode}
                                </div>
                                <div style={{ marginTop: 3 }}>
                                  {renderStockBadge(line.product, line.totalUnits)}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td>
                            <select
                              aria-label={`Presentación de ${line.product.name}`}
                              className="posp-btn-outline"
                              value={line.item.presentation}
                              onChange={(e) =>
                                updatePresentation(
                                  line.product.id,
                                  e.target.value as 'unit' | 'dozen' | 'box',
                                )
                              }
                            >
                              {line.product.sellUnit && <option value="unit">Unidad (1 u.)</option>}
                              {line.product.sellDozen && (
                                <option value="dozen">Docena (12 u.)</option>
                              )}
                              {line.product.sellBox && (
                                <option value="box">
                                  Caja ({line.product.unitsPerBox} u.)
                                </option>
                              )}
                            </select>
                          </td>

                          <td>
                            <div className="posp-qty-stepper">
                              <button
                                type="button"
                                className="posp-qty-btn"
                                aria-label={`Disminuir ${line.product.name}`}
                                onClick={() =>
                                  updateQuantity(line.product.id, line.item.quantity - 1)
                                }
                              >
                                −
                              </button>
                              <input
                                type="number"
                                min={1}
                                className="posp-qty-input"
                                aria-label={`Cantidad de ${line.product.name}`}
                                value={line.item.quantity}
                                onChange={(e) =>
                                  updateQuantity(
                                    line.product.id,
                                    Number.parseInt(e.target.value, 10) || 1,
                                  )
                                }
                              />
                              <button
                                type="button"
                                className="posp-qty-btn"
                                aria-label={`Aumentar ${line.product.name}`}
                                onClick={() =>
                                  updateQuantity(line.product.id, line.item.quantity + 1)
                                }
                              >
                                +
                              </button>
                            </div>
                          </td>

                          <td>
                            <div style={{ fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                              {formatCentsToBolivianos(line.unitPriceCents)} / u.
                            </div>
                            <span
                              className={`posp-tier-badge ${
                                line.isWholesale ? 'posp-tier-wholesale' : 'posp-tier-retail'
                              }`}
                            >
                              {line.isWholesale ? '★ Mayorista (3+ u.)' : 'Público (1–2 u.)'}
                            </span>
                          </td>

                          <td
                            style={{
                              textAlign: 'right',
                              fontWeight: 800,
                              fontSize: 14.5,
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {formatCentsToBolivianos(line.subtotalCents)}
                          </td>

                          <td>
                            <button
                              type="button"
                              className="posp-icon-del"
                              aria-label={`Quitar ${line.product.name}`}
                              onClick={() => updateQuantity(line.product.id, 0)}
                            >
                              <TrashMiniIcon />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {renderCheckoutPanel(false)}
        </main>
      )}

      {/* ====================================================================
          MOCKUP B — POS VISUAL TIPO SUPERMERCADO (CATÁLOGO + CARRITO TÁCTIL)
         ==================================================================== */}
      {variant === 'b' && (
        <main className="posp-body-b">
          <div className="posp-b-catalog">
            {/* OMNIBAR DE ESCANEO/BÚSQUEDA + PESTAÑAS HORIZONTALES DE CATEGORÍA */}
            <div className="posp-card posp-b-omnibar">
              <form
                onSubmit={handleBarcodeSubmit}
                style={{ display: 'flex', gap: 8, alignItems: 'center' }}
              >
                <div className="posp-input-wrap" style={{ flex: 1 }}>
                  <span className="posp-input-icon">
                    <BarcodeIcon size={17} />
                  </span>
                  <input
                    ref={skuInputRef}
                    type="text"
                    className="posp-input"
                    placeholder="Escanea código SKU o escribe nombre / cód. fábrica (ej. 24CBA-10, Muñeca, RC)..."
                    value={searchQuery || skuInput}
                    onChange={(e) => {
                      setSkuInput(e.target.value);
                      setSearchQuery(e.target.value);
                    }}
                  />
                </div>
                {searchQuery && (
                  <button
                    type="button"
                    className="posp-btn-outline"
                    onClick={() => {
                      setSearchQuery('');
                      setSkuInput('');
                      focusSkuScanner();
                    }}
                  >
                    Limpiar
                  </button>
                )}
              </form>

              <div className="posp-cat-tabs" role="tablist" aria-label="Categorías de juguetes">
                {PREVIEW_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    role="tab"
                    aria-selected={selectedCategory === cat}
                    className={`posp-cat-tab ${selectedCategory === cat ? 'is-active' : ''}`}
                    onClick={() => setSelectedCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {/* CUADRÍCULA FOTOGRÁFICA CON FONDO BLANCO Y TARIFAS PÚBLICO/MAYORISTA */}
            <div className="posp-product-grid">
              {filteredCatalog.map((prod) => {
                const lineInCart = computedLines.find((l) => l.product.id === prod.id);
                return (
                  <button
                    key={prod.id}
                    type="button"
                    className={`posp-visual-card ${lineInCart ? 'in-cart' : ''}`}
                    onClick={() => addProductToCart(prod, false)}
                  >
                    <div className="posp-visual-img-box">
                      <img src={prod.imageSvgDataUri} alt={prod.name} />
                      {lineInCart && (
                        <span className="posp-card-qty-pill">
                          {lineInCart.totalUnits} en carrito
                          {lineInCart.isWholesale ? ' · ★ May.' : ''}
                        </span>
                      )}
                      <span className="posp-card-stock-pill">
                        {renderStockBadge(prod, lineInCart?.totalUnits ?? 0)}
                      </span>
                    </div>

                    <div
                      style={{
                        fontSize: 11,
                        fontFamily: 'var(--posp-mono)',
                        color: 'var(--posp-muted)',
                      }}
                    >
                      {prod.sku} · Fáb: {prod.factoryCode}
                    </div>
                    <div className="posp-visual-title">{prod.name}</div>

                    <div className="posp-visual-prices">
                      <div>
                        <div style={{ fontSize: 10, color: 'var(--posp-muted)' }}>Público</div>
                        <div className="posp-vp-public">
                          {formatCentsToBolivianos(prod.retailCents)}
                        </div>
                      </div>
                      <span className="posp-vp-whole">
                        3+ May: {formatCentsToBolivianos(prod.wholesaleCents)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* COLUMNA DERECHA UNIFICADA: CARRITO TÁCTIL + COBRO */}
          <div className="posp-b-sidebar posp-card">
            <div className="posp-cart-header">
              <div className="posp-cart-title">
                <CartIcon size={18} />
                <span>Carrito ({totalUnitsInCart} u.)</span>
              </div>
              {computedLines.length > 0 && (
                <button
                  type="button"
                  className="posp-btn-outline"
                  style={{ height: 28, fontSize: 11.5 }}
                  onClick={() => applyScenario('empty')}
                >
                  Vaciar
                </button>
              )}
            </div>

            {computedLines.length === 0 ? (
              <div className="posp-empty-state">
                <div className="posp-empty-icon">
                  <PackageIcon size={24} />
                </div>
                <div style={{ fontWeight: 800, color: 'var(--posp-ink)' }}>Carrito vacío</div>
                <div style={{ fontSize: 12.5 }}>
                  Toca cualquier tarjeta fotográfica o escanea un código de barras para comenzar.
                </div>
              </div>
            ) : (
              <div className="posp-b-cart-list">
                {computedLines.map((line) => (
                  <div
                    key={line.product.id}
                    className={`posp-b-line ${
                      line.hasStockShortage
                        ? 'is-shortage'
                        : line.isWholesale
                          ? 'is-whole'
                          : ''
                    }`}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <div style={{ fontWeight: 700, fontSize: 12.5 }}>{line.product.name}</div>
                      <div
                        style={{
                          fontWeight: 800,
                          fontSize: 13.5,
                          fontVariantNumeric: 'tabular-nums',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {formatCentsToBolivianos(line.subtotalCents)}
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <div>
                        <span
                          className={`posp-tier-badge ${
                            line.isWholesale ? 'posp-tier-wholesale' : 'posp-tier-retail'
                          }`}
                        >
                          {line.isWholesale ? '★ Mayorista' : 'Público'} ·{' '}
                          {formatCentsToBolivianos(line.unitPriceCents)}
                        </span>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          className="posp-touch-btn"
                          aria-label={`Restar ${line.product.name}`}
                          onClick={() =>
                            updateQuantity(line.product.id, line.item.quantity - 1)
                          }
                        >
                          −
                        </button>
                        <span
                          style={{
                            minWidth: 26,
                            textAlign: 'center',
                            fontWeight: 800,
                            fontSize: 14,
                          }}
                        >
                          {line.item.quantity}
                        </span>
                        <button
                          type="button"
                          className="posp-touch-btn"
                          aria-label={`Sumar ${line.product.name}`}
                          onClick={() =>
                            updateQuantity(line.product.id, line.item.quantity + 1)
                          }
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div style={{ borderTop: '1px solid var(--posp-border)' }}>
              {renderCheckoutPanel(false)}
            </div>
          </div>
        </main>
      )}

      {/* ====================================================================
          MOCKUP C — POS HÍBRIDO PREMIUM (TABLA ↔ CUADRÍCULA + NUMPAD VIRTUAL)
         ==================================================================== */}
      {variant === 'c' && (
        <main className="posp-body-c">
          <div className="posp-c-center">
            {/* BARRA CENTRAL CON ESCÁNER, BUSCADOR Y CONMUTADOR TABLA ↔ CUADRÍCULA */}
            <div className="posp-card" style={{ padding: '10px 12px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <form
                  onSubmit={handleBarcodeSubmit}
                  style={{ display: 'flex', gap: 8, flex: '1 1 320px' }}
                >
                  <div className="posp-input-wrap" style={{ flex: 1 }}>
                    <span className="posp-input-icon">
                      <BarcodeIcon size={17} />
                    </span>
                    <input
                      ref={skuInputRef}
                      type="text"
                      className="posp-input"
                      placeholder="Escanea SKU exacto o filtra catálogo (F2)..."
                      value={skuInput}
                      onChange={(e) => {
                        setSkuInput(e.target.value);
                        setSearchQuery(e.target.value);
                      }}
                    />
                  </div>
                  <button
                    type="submit"
                    className="posp-btn-primary"
                    style={{ background: '#0d9488' }}
                  >
                    Escanear
                  </button>
                </form>

                <div className="posp-view-toggle" role="group" aria-label="Cambiar vista central">
                  <button
                    type="button"
                    className={`posp-view-btn ${hybridCenterMode === 'grid' ? 'is-active' : ''}`}
                    onClick={() => setHybridCenterMode('grid')}
                  >
                    <GridMiniIcon />
                    <span>Cuadrícula</span>
                  </button>
                  <button
                    type="button"
                    className={`posp-view-btn ${hybridCenterMode === 'table' ? 'is-active' : ''}`}
                    onClick={() => setHybridCenterMode('table')}
                  >
                    <ListMiniIcon />
                    <span>Tabla</span>
                  </button>
                </div>
              </div>

              <div className="posp-cat-tabs" style={{ marginTop: 8 }}>
                {PREVIEW_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`posp-cat-tab ${selectedCategory === cat ? 'is-active' : ''}`}
                    onClick={() => setSelectedCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {/* PANEL CENTRAL ADAPTABLE: VISTA CUADRÍCULA O VISTA TABLA DE CATÁLOGO */}
            {hybridCenterMode === 'grid' ? (
              <div className="posp-product-grid">
                {filteredCatalog.map((prod) => {
                  const lineInCart = computedLines.find((l) => l.product.id === prod.id);
                  return (
                    <button
                      key={prod.id}
                      type="button"
                      className={`posp-visual-card ${lineInCart ? 'in-cart' : ''}`}
                      style={
                        lineInCart
                          ? {
                              borderColor: '#0d9488',
                              boxShadow: '0 0 0 2px rgba(13,148,136,0.18)',
                            }
                          : undefined
                      }
                      onClick={() => addProductToCart(prod, true)}
                    >
                      <div className="posp-visual-img-box">
                        <img src={prod.imageSvgDataUri} alt={prod.name} />
                        {lineInCart && (
                          <span
                            className="posp-card-qty-pill"
                            style={{ background: '#0d9488' }}
                          >
                            {lineInCart.totalUnits} u.
                          </span>
                        )}
                        <span className="posp-card-stock-pill">
                          {renderStockBadge(prod, lineInCart?.totalUnits ?? 0)}
                        </span>
                      </div>
                      <div className="posp-visual-title">{prod.name}</div>
                      <div className="posp-visual-prices">
                        <span className="posp-vp-public">
                          {formatCentsToBolivianos(prod.retailCents)}
                        </span>
                        <span
                          className="posp-vp-whole"
                          style={{ background: '#f0fdfa', color: '#0f766e' }}
                        >
                          3+: {formatCentsToBolivianos(prod.wholesaleCents)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="posp-card posp-cart-card">
                <div className="posp-cart-scroll">
                  <table className="posp-table">
                    <thead>
                      <tr>
                        <th>Juguete</th>
                        <th>SKU / Fábrica</th>
                        <th>Público</th>
                        <th>Mayorista (3+)</th>
                        <th>Stock</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCatalog.map((prod) => (
                        <tr key={prod.id}>
                          <td>
                            <div className="posp-prod-cell">
                              <img
                                className="posp-thumb"
                                src={prod.imageSvgDataUri}
                                alt={prod.name}
                              />
                              <span className="posp-prod-name">{prod.name}</span>
                            </div>
                          </td>
                          <td style={{ fontFamily: 'var(--posp-mono)', fontSize: 12 }}>
                            {prod.sku}
                            <div style={{ color: 'var(--posp-muted)', fontSize: 11 }}>
                              {prod.factoryCode}
                            </div>
                          </td>
                          <td style={{ fontWeight: 700 }}>
                            {formatCentsToBolivianos(prod.retailCents)}
                          </td>
                          <td style={{ fontWeight: 700, color: '#0f766e' }}>
                            {formatCentsToBolivianos(prod.wholesaleCents)}
                          </td>
                          <td>{renderStockBadge(prod)}</td>
                          <td>
                            <button
                              type="button"
                              className="posp-btn-primary"
                              style={{ height: 32, padding: '0 10px', background: '#0d9488' }}
                              onClick={() => addProductToCart(prod, true)}
                            >
                              + Añadir
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* SUITE LATERAL DERECHA: RESUMEN COMPACTO DE CARRITO + TECLADO NUMÉRICO VIRTUAL */}
          <div className="posp-c-right">
            <div className="posp-card posp-cart-card">
              <div className="posp-cart-header">
                <div className="posp-cart-title">
                  <CartIcon size={17} />
                  <span>Orden activa ({totalUnitsInCart} u.)</span>
                </div>
                {computedLines.length > 0 && (
                  <button
                    type="button"
                    className="posp-btn-outline"
                    style={{ height: 26, fontSize: 11, background: '#fff', color: '#0f172a' }}
                    onClick={() => applyScenario('empty')}
                  >
                    Limpiar
                  </button>
                )}
              </div>

              {computedLines.length === 0 ? (
                <div className="posp-empty-state" style={{ padding: 14 }}>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>Sin productos en la orden</div>
                  <div style={{ fontSize: 12 }}>Escanea SKU o selecciona del panel izquierdo.</div>
                </div>
              ) : (
                <div className="posp-b-cart-list">
                  {computedLines.map((line) => (
                    <div
                      key={line.product.id}
                      className={`posp-b-line ${line.hasStockShortage ? 'is-shortage' : ''}`}
                      style={
                        line.isWholesale && !line.hasStockShortage
                          ? { borderColor: '#5eead4', background: '#f0fdfa' }
                          : undefined
                      }
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div
                            style={{
                              fontWeight: 700,
                              fontSize: 12.5,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {line.product.name}
                          </div>
                          <span
                            className={`posp-tier-badge ${
                              line.isWholesale ? 'posp-tier-wholesale' : 'posp-tier-retail'
                            }`}
                          >
                            {line.isWholesale ? '★ Mayorista' : 'Público'} ·{' '}
                            {formatCentsToBolivianos(line.unitPriceCents)}
                          </span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <div className="posp-qty-stepper">
                            <button
                              type="button"
                              className="posp-qty-btn"
                              style={{ width: 26, height: 26 }}
                              onClick={() =>
                                updateQuantity(line.product.id, line.item.quantity - 1)
                              }
                            >
                              −
                            </button>
                            <span
                              style={{
                                padding: '0 8px',
                                fontWeight: 800,
                                fontSize: 12.5,
                              }}
                            >
                              {line.item.quantity}
                            </span>
                            <button
                              type="button"
                              className="posp-qty-btn"
                              style={{ width: 26, height: 26 }}
                              onClick={() =>
                                updateQuantity(line.product.id, line.item.quantity + 1)
                              }
                            >
                              +
                            </button>
                          </div>
                          <strong
                            style={{
                              minWidth: 70,
                              textAlign: 'right',
                              fontSize: 13,
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {formatCentsToBolivianos(line.subtotalCents)}
                          </strong>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {renderCheckoutPanel(true)}
          </div>
        </main>
      )}

      {/* BARRA INFERIOR FIJA EN TABLET VERTICAL Y MÓVIL (SIEMPRE ACCESIBLE) */}
      <div className="posp-mobile-dock">
        <div>
          <div style={{ fontSize: 10.5, color: '#94a3b8', fontWeight: 700 }}>
            TOTAL ({totalUnitsInCart} u.)
          </div>
          <div style={{ fontSize: 20, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
            {formatCentsToBolivianos(totalCents)}
          </div>
        </div>
        <button
          type="button"
          className="posp-mobile-dock-btn"
          onClick={() => setMobileCheckoutOpen((prev) => !prev)}
        >
          {mobileCheckoutOpen ? 'Cerrar panel ↓' : 'Cobrar en efectivo ↑'}
        </button>
      </div>

      {/* PANEL DE TICKET VIRTUAL (SIN IMPRESIÓN FÍSICA NI VENTA REAL) */}
      {virtualTicket && (
        <div
          className="posp-drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Ticket virtual de venta"
        >
          <div className="posp-drawer">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800 }}>
                <ReceiptIcon size={20} />
                <span>Ticket Virtual #{virtualTicket.ticketNumber}</span>
              </div>
              <button
                type="button"
                className="posp-btn-outline"
                onClick={() => setVirtualTicket(null)}
              >
                Cerrar (Esc)
              </button>
            </div>

            <div className="posp-ticket-paper">
              <div style={{ textAlign: 'center', borderBottom: '1px dashed #cbd5e1', paddingBottom: 8 }}>
                <div style={{ fontWeight: 800, fontSize: 15 }}>MUNDO JUGUETE</div>
                <div style={{ color: 'var(--posp-muted)', fontSize: 11.5 }}>
                  {PREVIEW_SESSION_INFO.branchName}
                </div>
                <div style={{ color: 'var(--posp-muted)', fontSize: 11.5 }}>
                  {PREVIEW_SESSION_INFO.registerName} · Cajera: {PREVIEW_SESSION_INFO.cashierName}
                </div>
                <div style={{ color: 'var(--posp-muted)', fontSize: 11 }}>
                  Fecha: {virtualTicket.issuedAt} · Comprobante simulado
                </div>
              </div>

              {virtualTicket.lines.map((l) => (
                <div
                  key={l.product.id}
                  style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}
                >
                  <div>
                    <div style={{ fontWeight: 700 }}>{l.product.name}</div>
                    <div style={{ fontSize: 11, color: 'var(--posp-muted)' }}>
                      {l.totalUnits} u. × {formatCentsToBolivianos(l.unitPriceCents)}{' '}
                      {l.isWholesale ? '(Mayorista)' : '(Público)'}
                    </div>
                  </div>
                  <strong style={{ whiteSpace: 'nowrap' }}>
                    {formatCentsToBolivianos(l.subtotalCents)}
                  </strong>
                </div>
              ))}

              <div
                style={{
                  borderTop: '1px dashed #cbd5e1',
                  paddingTop: 8,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15 }}>
                  <strong>TOTAL COBRADO</strong>
                  <strong>{formatCentsToBolivianos(virtualTicket.totalCents)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Efectivo recibido</span>
                  <span>{formatCentsToBolivianos(virtualTicket.receivedCents)}</span>
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    color: 'var(--posp-action-ink)',
                    fontWeight: 800,
                  }}
                >
                  <span>Cambio entregado</span>
                  <span>{formatCentsToBolivianos(virtualTicket.changeCents)}</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="posp-charge-btn"
              onClick={handleStartNewSaleFromTicket}
            >
              Nueva venta (F2)
            </button>
          </div>
        </div>
      )}

      {/* PANEL DE MOVIMIENTOS Y CIERRE INDIVIDUAL DE CAJA */}
      {cashDrawerOpen && (
        <div
          className="posp-drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Movimientos y cierre individual de caja"
        >
          <div className="posp-drawer">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 15 }}>
                Movimientos y cierre · Sesión #{PREVIEW_SESSION_INFO.sessionNumber}
              </strong>
              <button
                type="button"
                className="posp-btn-outline"
                onClick={() => setCashDrawerOpen(false)}
              >
                Cerrar
              </button>
            </div>

            <div className="posp-ticket-paper">
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Monto de apertura</span>
                <strong>{formatCentsToBolivianos(PREVIEW_SESSION_INFO.openingCents)}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Ventas en efectivo</span>
                <strong>{formatCentsToBolivianos(PREVIEW_SESSION_INFO.cashSalesCents)}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Ingresos manuales</span>
                <strong>
                  {formatCentsToBolivianos(PREVIEW_SESSION_INFO.cashInCents + extraCashInCents)}
                </strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Egresos / retiros</span>
                <strong>
                  {formatCentsToBolivianos(PREVIEW_SESSION_INFO.cashOutCents + extraCashOutCents)}
                </strong>
              </div>
              <div
                style={{
                  borderTop: '1px solid #e2e8f0',
                  paddingTop: 6,
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 14.5,
                }}
              >
                <strong>Efectivo esperado en caja</strong>
                <strong>{formatCentsToBolivianos(expectedDrawerCents)}</strong>
              </div>
            </div>

            <form
              onSubmit={handleSimulatedCashMovement}
              style={{
                border: '1px solid var(--posp-border)',
                borderRadius: 10,
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <strong style={{ fontSize: 13 }}>Registrar ingreso o retiro (simulado)</strong>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <select
                  className="posp-btn-outline"
                  value={movementType}
                  onChange={(e) => setMovementType(e.target.value as 'in' | 'out')}
                >
                  <option value="in">Ingreso (+)</option>
                  <option value="out">Egreso / Retiro (−)</option>
                </select>
                <input
                  type="text"
                  className="posp-input"
                  style={{ height: 34, paddingLeft: 10 }}
                  placeholder="Monto Bs."
                  value={movementAmountBs}
                  onChange={(e) => setMovementAmountBs(e.target.value)}
                />
              </div>
              <input
                type="text"
                className="posp-input"
                style={{ height: 34, paddingLeft: 10 }}
                placeholder="Motivo obligatorio (ej. Cambio sencillo)"
                value={movementReason}
                onChange={(e) => setMovementReason(e.target.value)}
              />
              <button type="submit" className="posp-btn-primary" style={{ height: 34 }}>
                Registrar movimiento
              </button>
            </form>

            <div
              style={{
                border: '1px solid var(--posp-border)',
                borderRadius: 10,
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <strong style={{ fontSize: 13 }}>Arqueo de cierre individual</strong>
              <label style={{ fontSize: 12, fontWeight: 600 }}>
                Efectivo físico contado por {PREVIEW_SESSION_INFO.cashierName} (Bs.):
              </label>
              <input
                type="text"
                className="posp-cash-input"
                value={countedCloseBs}
                onChange={(e) => setCountedCloseBs(e.target.value)}
              />
              <div className="posp-change-box">
                <span className="posp-change-lbl">Diferencia (Contado − Esperado)</span>
                <span className="posp-change-val" style={{ fontSize: 17 }}>
                  {closeDiffCents >= 0
                    ? formatCentsToBolivianos(closeDiffCents)
                    : `-${formatCentsToBolivianos(Math.abs(closeDiffCents))}`}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
