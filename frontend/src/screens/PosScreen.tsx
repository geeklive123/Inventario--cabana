import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createCashSale,
  findBranchProductByExactSku,
  getCurrentRegisterSession,
  getSaleDetail,
  listAssignedBranches,
  listBranchCatalogProducts,
  listRegisterSessionSales,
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
  LinkBranchIcon,
  RefreshIcon,
  RegisterIcon,
  SearchIcon,
} from '../components/Icons';
import { ProductAvailabilityBadge } from '../components/ProductBadges';
import { SaleDetailModal } from '../components/SaleDetailModal';
import type {
  AppScreen,
  Branch,
  BranchCatalogProduct,
  CreateSalePayload,
  CreateSaleResponse,
  MeResponse,
  ProductPresentation,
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
}

export interface UncertainPosSaleState {
  branchId: number;
  slot: PendingIdempotentSlot<CreateSalePayload>;
  cartSnapshot: PosCartRow[];
  quoteSnapshot: QuoteResponse | null;
  receivedBs: string;
  errorMessage: string;
}

interface PosScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  onSelectWorkstation: (ws: SelectedWorkstation | null) => void;
  onNavigate: (screen: AppScreen) => void;
  uncertainSale: UncertainPosSaleState | null;
  onChangeUncertainSale: (next: UncertainPosSaleState | null) => void;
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

const QUICK_BILL_CENTS = [1000, 2000, 5000, 10000, 20000];

export function PosScreen({
  user,
  workstation,
  onSelectWorkstation,
  onNavigate,
  uncertainSale,
  onChangeUncertainSale,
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

  // Entrada por SKU exacto
  const [skuInput, setSkuInput] = useState('');
  const [addQtyInput, setAddQtyInput] = useState('1');
  const [addingSku, setAddingSku] = useState(false);
  const [skuError, setSkuError] = useState<string | null>(null);
  const skuInputRef = useRef<HTMLInputElement | null>(null);

  // Buscador auxiliar de catálogo de sucursal
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogResults, setCatalogResults] = useState<BranchCatalogProduct[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);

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
    (CreateSaleResponse & { replayed: boolean; quotedTotalBeforeSale: number | null }) | null
  >(null);
  const [inspectedSaleDetail, setInspectedSaleDetail] = useState<SaleDetailResponse | null>(null);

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
        const lockedBranch =
          assigned.find((b) => b.id === lockedUncertain.branchId) ?? assigned[0];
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
    if (selectedBranchId !== null && !saleUncertain) {
      void refreshServerQuote(selectedBranchId, cart);
    }
  }, [cart, refreshServerQuote, saleUncertain, selectedBranchId]);

  const productPricingById = useMemo(() => {
    const map = new Map<number, { retail: number; wholesale: number }>();
    for (const row of cart) {
      map.set(row.productId, { retail: row.retailCents, wholesale: row.wholesaleCents });
    }
    return map;
  }, [cart]);

  const stockShortageLines = useMemo(() => {
    if (!quote) return [];
    return quote.lines.filter(
      (line) => line.stock_mode === 'controlled' && (line.stock_units ?? 0) < line.units,
    );
  }, [quote]);

  function handleSelectBranch(branch: Branch) {
    if (saleUncertain || selling) return;
    setSelectedBranchId(branch.id);
    setCart([]);
    setQuote(null);
    setSkuError(null);
    setSaleError(null);
    setLastCompletedSale(null);
    setCatalogResults([]);
    void loadSessionForBranch(branch);
  }

  function addProductToCart(product: BranchCatalogProduct, quantityToAdd: number) {
    if (saleUncertain || selling) return;
    setSkuError(null);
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
        },
      ];
    });
  }

  async function handleAddByExactSku(event: React.FormEvent) {
    event.preventDefault();
    if (selectedBranchId === null || addingSku || saleUncertain || selling) return;

    setSkuError(null);
    if (skuInput.length === 0) {
      setSkuError('Escanea o escribe un código SKU exacto.');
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
          setSkuError(
            `No existe un producto activo con el SKU exacto «${skuInput}» en esta sucursal (404).`,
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
    setLoadingCatalog(true);
    try {
      const res = await listBranchCatalogProducts({
        branchId: selectedBranchId,
        q: catalogQuery,
        page: 1,
        perPage: 10,
      });
      setCatalogResults(res.data);
    } catch (err) {
      if (err instanceof ApiError) {
        setSkuError(err.message);
      }
    } finally {
      setLoadingCatalog(false);
    }
  }

  function updateRowQuantity(rowId: string, nextQuantity: number) {
    if (saleUncertain || selling) return;
    if (nextQuantity <= 0) {
      setCart((prev) => prev.filter((r) => r.rowId !== rowId));
      return;
    }
    const clamped = Math.min(100000, Math.trunc(nextQuantity));
    setCart((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, quantity: clamped } : r)));
  }

  function updateRowPresentation(row: PosCartRow, nextPres: ProductPresentation) {
    if (saleUncertain || selling || row.presentation === nextPres) return;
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

  // ==================== COBRO EN EFECTIVO CON IDEMPOTENCY-KEY ====================
  async function submitCashCheckout(useLockedSlot = false) {
    if (!activeBranch || selling) return;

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
    setSelling(true);
    try {
      const { data: saleRes, replayed } = await createCashSale(slot.payload, slot.key);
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
        if (err.isUncertainNetwork) {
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
          if (err.status === 409) {
            saleSlotRef.current = null;
          }
          onChangeUncertainSale(null);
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
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">Operación · Cobro en Tienda</div>
          <h1 className="mj-page-title">Punto de Venta (POS)</h1>
          <p className="mj-page-subtitle">
            Escanea o ingresa códigos SKU exactos, verifica la cotización oficial del servidor
            (público o mayorista desde 3 unidades) y registra el cobro en efectivo.
          </p>
        </div>

        <div className="mj-page-actions">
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
            onClick={() => activeBranch && void loadSessionForBranch(activeBranch)}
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
                Incluso como administrador necesitas asignarte explícitamente una sucursal y abrir
                una sesión de caja para registrar ventas.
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
          {/* SELECTOR DE SUCURSAL + BARRA DE SESIÓN ACTIVA */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              marginBottom: 18,
            }}
          >
            <div className="mj-branch-tabs" style={{ marginBottom: 0 }}>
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

            {currentSession ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '9px 15px',
                  borderRadius: 12,
                  background: 'var(--mj-teal-soft)',
                  border: '1px solid #a7f3d0',
                  color: 'var(--mj-teal-ink)',
                  fontSize: 13.5,
                  fontWeight: 700,
                }}
              >
                <span>
                  ● {currentSession.register_name} · Sesión #{currentSession.id}
                </span>
                <span>|</span>
                <span>
                  Esperado en caja: {formatNullableCents(currentSession.expected_cash_cents)}
                </span>
              </div>
            ) : (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 14px',
                  borderRadius: 12,
                  background: 'var(--mj-gold-soft)',
                  border: '1px solid #fde68a',
                  color: 'var(--mj-gold-ink)',
                  fontSize: 13,
                  fontWeight: 700,
                }}
              >
                <span>Sin caja abierta en {activeBranch?.name}</span>
                <button
                  type="button"
                  className="mj-btn mj-btn-primary mj-btn-sm"
                  onClick={() => onNavigate('workstation')}
                  disabled={saleUncertain}
                >
                  <RegisterIcon size={15} />
                  <span>Abrir caja</span>
                </button>
              </div>
            )}
          </div>

          {/* COMPROBANTE DE ÚLTIMA VENTA CONFIRMADA POR EL SERVIDOR */}
          {lastCompletedSale && (
            <div className="mj-receipt-card" role="status" aria-label="Comprobante de última venta">
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  marginBottom: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <CheckCircleIcon size={24} />
                  <div>
                    <div style={{ fontWeight: 900, fontSize: 17, color: 'var(--mj-teal-ink)' }}>
                      ¡Venta #{lastCompletedSale.sale_id} registrada en efectivo!
                    </div>
                    {lastCompletedSale.replayed && (
                      <div style={{ fontSize: 12.5, color: 'var(--mj-teal-ink)', fontWeight: 700 }}>
                        Confirmación recuperada mediante Idempotency-Key sin duplicar cobro ni
                        descontar stock dos veces.
                      </div>
                    )}
                    {lastCompletedSale.quotedTotalBeforeSale !== null &&
                      lastCompletedSale.quotedTotalBeforeSale !== lastCompletedSale.total_cents && (
                        <div style={{ fontSize: 12.5, color: 'var(--mj-purple)', fontWeight: 700 }}>
                          Nota: El servidor aplicó una actualización de precios vigente al momento
                          de confirmar la transacción.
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
                  <div className="mj-detail-box-label">Total cobrado (servidor)</div>
                  <div className="mj-detail-box-value" style={{ fontSize: 20 }}>
                    {formatCentsToBolivianos(lastCompletedSale.total_cents)}
                  </div>
                </div>
                <div className="mj-detail-box" style={{ background: '#fff' }}>
                  <div className="mj-detail-box-label">Efectivo recibido</div>
                  <div className="mj-detail-box-value" style={{ fontSize: 20 }}>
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
                    style={{ fontSize: 22, color: 'var(--mj-teal-ink)' }}
                  >
                    {formatCentsToBolivianos(lastCompletedSale.change_cents)}
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="mj-pos-grid">
            {/* COLUMNA IZQUIERDA: LECTURA DE SKU, CARRITO Y COTIZACIÓN */}
            <div>
              {/* ESCÁNER / LECTURA EXACTA DE SKU */}
              <div className="mj-card">
                <div className="mj-card-header" style={{ marginBottom: 10 }}>
                  <h2
                    className="mj-card-title"
                    style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                  >
                    <BarcodeIcon size={20} />
                    <span>Agregar producto por SKU exacto</span>
                  </h2>
                  <button
                    type="button"
                    className="mj-btn mj-btn-ghost mj-btn-sm"
                    onClick={() => setCatalogOpen((v) => !v)}
                    disabled={saleUncertain || selling}
                  >
                    <SearchIcon size={15} />
                    <span>{catalogOpen ? 'Ocultar buscador' : 'Buscar en catálogo'}</span>
                  </button>
                </div>

                <FeedbackBanner
                  kind="error"
                  message={skuError}
                  onDismiss={() => setSkuError(null)}
                />

                <form
                  onSubmit={handleAddByExactSku}
                  style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}
                  noValidate
                >
                  <div className="mj-field" style={{ flex: '1 1 220px' }}>
                    <label className="mj-label" htmlFor="pos-sku-input">
                      Código SKU exacto
                    </label>
                    <input
                      ref={skuInputRef}
                      id="pos-sku-input"
                      type="text"
                      className="mj-input"
                      placeholder="Escanea o escribe el SKU (ej. DEMO-001, DEMO-002)..."
                      value={skuInput}
                      onChange={(e) => setSkuInput(e.target.value)}
                      disabled={addingSku || saleUncertain || selling}
                    />
                  </div>

                  <div className="mj-field" style={{ width: 105 }}>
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
                      disabled={addingSku || saleUncertain || selling}
                    />
                  </div>

                  <button
                    type="submit"
                    className="mj-btn mj-btn-primary"
                    disabled={addingSku || saleUncertain || selling}
                  >
                    {addingSku ? 'Agregando...' : 'Agregar al carrito'}
                  </button>
                </form>

                {/* BUSCADOR AUXILIAR DE CATÁLOGO */}
                {catalogOpen && (
                  <div className="mj-form-section" style={{ marginTop: 14 }}>
                    <form
                      onSubmit={handleSearchCatalogHelper}
                      style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}
                    >
                      <input
                        type="search"
                        className="mj-input"
                        style={{ flex: '1 1 200px' }}
                        placeholder="Buscar juguete por nombre, marca o SKU..."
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

                    {catalogResults.length > 0 && (
                      <div className="mj-table-wrap">
                        <table className="mj-table">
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
                            {catalogResults.map((item) => (
                              <tr key={item.id}>
                                <td>
                                  <span className="mj-sku-pill">{item.sku}</span>
                                </td>
                                <td style={{ fontWeight: 700 }}>{item.name}</td>
                                <td style={{ fontSize: 12.5 }}>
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
                                    onClick={() => addProductToCart(item, 1)}
                                  >
                                    + Agregar
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* LÍNEAS DEL CARRITO */}
              <div className="mj-card">
                <div className="mj-card-header">
                  <h2
                    className="mj-card-title"
                    style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                  >
                    <CartIcon size={20} />
                    <span>Carrito actual ({cart.length} líneas)</span>
                  </h2>
                  {cart.length > 0 && (
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm"
                      onClick={() => setCart([])}
                      disabled={saleUncertain || selling}
                    >
                      Vaciar carrito
                    </button>
                  )}
                </div>

                {cart.length === 0 ? (
                  <div className="mj-empty-state" style={{ padding: '26px 14px' }}>
                    <CartIcon size={28} />
                    <h3>El carrito está vacío</h3>
                    <p>Escanea un SKU exacto arriba para comenzar a cotizar la venta.</p>
                  </div>
                ) : (
                  <div className="mj-table-wrap">
                    <table className="mj-table">
                      <thead>
                        <tr>
                          <th>Producto / SKU</th>
                          <th>Presentación</th>
                          <th>Cantidad</th>
                          <th style={{ textAlign: 'right' }}>Quitar</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cart.map((row) => {
                          const allowedPresentations: ProductPresentation[] = [];
                          if (row.sellUnit) allowedPresentations.push('unit');
                          if (row.sellDozen) allowedPresentations.push('dozen');
                          if (row.sellBox && row.unitsPerBox) allowedPresentations.push('box');

                          return (
                            <tr key={row.rowId}>
                              <td>
                                <div style={{ fontWeight: 800 }}>{row.name}</div>
                                <span className="mj-sku-pill" style={{ marginTop: 3 }}>
                                  {row.sku}
                                </span>
                              </td>

                              <td>
                                {allowedPresentations.length <= 1 ? (
                                  <span className="mj-badge mj-badge-neutral">
                                    {presentationLabel(row.presentation, row.unitsPerBox)}
                                  </span>
                                ) : (
                                  <select
                                    className="mj-select"
                                    style={{ minHeight: 35, padding: '4px 10px', width: 'auto' }}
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
                              </td>

                              <td>
                                <div className="mj-qty-stepper">
                                  <button
                                    type="button"
                                    aria-label={`Disminuir cantidad de ${row.name}`}
                                    onClick={() => updateRowQuantity(row.rowId, row.quantity - 1)}
                                    disabled={saleUncertain || selling}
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
                                    disabled={saleUncertain || selling}
                                  />
                                  <button
                                    type="button"
                                    aria-label={`Aumentar cantidad de ${row.name}`}
                                    onClick={() => updateRowQuantity(row.rowId, row.quantity + 1)}
                                    disabled={saleUncertain || selling}
                                  >
                                    +
                                  </button>
                                </div>
                              </td>

                              <td style={{ textAlign: 'right' }}>
                                <button
                                  type="button"
                                  className="mj-btn mj-btn-ghost mj-btn-sm"
                                  onClick={() => updateRowQuantity(row.rowId, 0)}
                                  disabled={saleUncertain || selling}
                                >
                                  Quitar
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* DESGLOSE DE COTIZACIÓN CALCULADA EN EL SERVIDOR (/api/quotes) */}
              {cart.length > 0 && (
                <div className="mj-card">
                  <div className="mj-card-header">
                    <div>
                      <h2 className="mj-card-title">Cotización oficial del servidor</h2>
                      <div style={{ fontSize: 12.5, color: 'var(--mj-ink-muted)' }}>
                        1 a 2 unidades del mismo SKU aplican precio público; 3 o más unidades
                        aplican precio mayorista a todas sus unidades.
                      </div>
                    </div>
                    {quoting && (
                      <span className="mj-badge mj-badge-purple">Recalculando en servidor...</span>
                    )}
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

                  {quote && (
                    <div className="mj-table-wrap">
                      <table className="mj-table">
                        <thead>
                          <tr>
                            <th>Producto (agrupado por SKU)</th>
                            <th>Total unidades</th>
                            <th>Tarifa aplicada</th>
                            <th>Precio unitario</th>
                            <th style={{ textAlign: 'right' }}>Subtotal</th>
                          </tr>
                        </thead>
                        <tbody>
                          {quote.lines.map((line) => {
                            const refPrice = productPricingById.get(line.product_id);
                            const isWholesale =
                              line.units >= 3 ||
                              (refPrice !== undefined &&
                                line.unit_price_cents === refPrice.wholesale &&
                                refPrice.wholesale < refPrice.retail);
                            const hasShortage =
                              line.stock_mode === 'controlled' &&
                              (line.stock_units ?? 0) < line.units;

                            return (
                              <tr key={line.product_id}>
                                <td>
                                  <div style={{ fontWeight: 800 }}>{line.name}</div>
                                  <div
                                    style={{
                                      display: 'flex',
                                      gap: 6,
                                      alignItems: 'center',
                                      marginTop: 3,
                                    }}
                                  >
                                    <span className="mj-sku-pill">{line.sku}</span>
                                    <span style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                                      Disp:{' '}
                                      {line.stock_mode === 'unlimited'
                                        ? 'Ilimitado'
                                        : `${line.stock_units ?? 0} u.`}
                                    </span>
                                  </div>
                                </td>

                                <td style={{ fontWeight: 800 }}>
                                  {line.units} u.
                                  {hasShortage && (
                                    <div style={{ color: 'var(--mj-red)', fontSize: 11.5 }}>
                                      Excede stock ({line.stock_units ?? 0} u.)
                                    </div>
                                  )}
                                </td>

                                <td>
                                  {isWholesale ? (
                                    <span className="mj-badge mj-badge-teal">
                                      ★ Mayorista (3+ u.)
                                    </span>
                                  ) : (
                                    <span className="mj-badge mj-badge-purple">
                                      Público (1–2 u.)
                                    </span>
                                  )}
                                </td>

                                <td>{formatCentsToBolivianos(line.unit_price_cents)}</td>

                                <td style={{ textAlign: 'right', fontWeight: 900 }}>
                                  {formatCentsToBolivianos(line.subtotal_cents)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* COLUMNA DERECHA: PANEL DE COBRO EN EFECTIVO E IDEMPOTENCIA */}
            <div className="mj-card mj-pos-checkout-panel">
              <div className="mj-pos-total-box">
                <div className="mj-pos-total-label">Total a cobrar (servidor)</div>
                <div className="mj-pos-total-amount">
                  {quoting
                    ? 'Calculando...'
                    : quote
                      ? formatCentsToBolivianos(quote.total_cents)
                      : 'Bs. 0.00'}
                </div>
                <div style={{ fontSize: 12, opacity: 0.85, marginTop: 4 }}>
                  El servidor recalcula y bloquea precios y stock al confirmar la venta.
                </div>
              </div>

              {/* MÉTODO DE PAGO (Efectivo activo, QR deshabilitado) */}
              <div style={{ marginBottom: 14 }}>
                <div className="mj-label" style={{ marginBottom: 6 }}>
                  Método de pago
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <button type="button" className="mj-op-pill is-active" aria-pressed="true">
                    💵 Efectivo
                  </button>
                  <button
                    type="button"
                    className="mj-op-pill"
                    disabled
                    title="Pagos QR deshabilitados hasta validar la integración bancaria"
                    style={{ opacity: 0.55, cursor: 'not-allowed' }}
                  >
                    📱 QR (Próximamente)
                  </button>
                </div>
              </div>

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
                    <strong>Operación protegida en memoria:</strong> Sesión #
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
                    <strong>Limitación importante (no recargues ni cierres la pestaña):</strong> La
                    clave y el cuerpo solo se mantienen en memoria mientras la aplicación permanezca
                    abierta. Si recargas o cierras el navegador se perderán y{' '}
                    <strong>no habrá protección automática tras recargar</strong>; en ese caso
                    verifica primero la sesión en «Movimientos y cierres» antes de volver a cobrar.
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
                    <label className="mj-label" htmlFor="pos-received-bs">
                      Efectivo recibido del cliente (Bs.) *
                    </label>
                    <input
                      id="pos-received-bs"
                      type="text"
                      inputMode="decimal"
                      className="mj-input"
                      style={{ fontSize: 18, fontWeight: 800 }}
                      placeholder="0.00"
                      value={receivedBs}
                      onChange={(e) => setReceivedBs(e.target.value)}
                      disabled={selling || saleUncertain || !quote}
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

                  {/* PREVISUALIZACIÓN DE CAMBIO */}
                  <div className="mj-detail-box" style={{ margin: 0 }}>
                    <div className="mj-detail-box-label">Cambio estimado (referencial)</div>
                    <div
                      className="mj-detail-box-value"
                      style={{
                        fontSize: 20,
                        color:
                          estimatedChangeCents === null
                            ? 'var(--mj-ink-muted)'
                            : estimatedChangeCents < 0
                              ? 'var(--mj-red)'
                              : 'var(--mj-teal-ink)',
                      }}
                    >
                      {estimatedChangeCents === null
                        ? 'Ingresa monto recibido'
                        : estimatedChangeCents < 0
                          ? `Faltan ${formatCentsToBolivianos(Math.abs(estimatedChangeCents))}`
                          : formatCentsToBolivianos(estimatedChangeCents)}
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="mj-btn mj-btn-primary mj-btn-block"
                    style={{ minHeight: 48, fontSize: 15.5 }}
                    disabled={
                      selling ||
                      saleUncertain ||
                      quoting ||
                      !quote ||
                      cart.length === 0 ||
                      stockShortageLines.length > 0
                    }
                  >
                    <CashIcon size={20} />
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
    </div>
  );
}
