import { SlidingMarker } from '../components/SlidingMarker';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  changeProductBranchStockMode,
  configureProductBranchStock,
  createProductInventoryMovementIdempotent,
  getProductBranchStock,
  listAdminUsers,
  listAssignedBranches,
  listBranchInventory,
  listBranchRegisters,
  listProductHistoricalSales,
  listProductInventoryMovements,
  listProductStockModeChanges,
} from '../api/client';
import { ApiError } from '../api/errors';
import { useAdminBranch } from '../hooks/adminBranch';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BranchIcon,
  InventoryIcon,
  LinkBranchIcon,
  RefreshIcon,
  ChevronLeftIcon,
} from '../components/Icons';
import { InventoryStockBadge } from '../components/ProductBadges';
import type {
  AppScreen,
  Branch,
  BranchInventoryItem,
  InventoryModeFilter,
  InventoryMovementRecord,
  ManualMovementType,
  MeResponse,
  ProductBranchStock,
  ProductHistoricalSaleRecord,
  SelectedWorkstation,
  StockMode,
  StockModeChangeRecord,
} from '../types/api';
import { formatCentsToBolivianos, formatUnits } from '../utils/money';
import { useLiveSearch } from '../hooks/useLiveSearch';
import { formatServerDateTime } from '../utils/datetime';
import { resolveIdempotentSlot, type PendingIdempotentSlot } from '../utils/idempotency';
import { setNavigationGuard } from '../utils/navigationGuard';

const MAX_INVENTORY_UNITS = 4_294_967_295;

export interface InitialInventoryTarget {
  branchId: number;
  productId: number;
  sku: string;
  name: string;
  active?: boolean;
}

interface InventoryScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  initialTarget: InitialInventoryTarget | null;
  onConsumeInitialTarget: () => void;
  onNavigate: (screen: AppScreen) => void;
  /**
   * Dentro de la ficha de Productos: muestra solo el stock y el kárdex del producto de
   * `initialTarget`, sin encabezado, pestañas de sucursal ni listado.
   */
  embedded?: boolean;
  /** Se llama cada vez que se lee o cambia el stock del producto abierto. */
  onStockChanged?: () => void;
  /** En la ficha: reemplaza el encabezado del panel (por ejemplo, las pestañas de sucursal). */
  embeddedHeader?: React.ReactNode;
}

type HistoryTab = 'movements' | 'sales' | 'mode-changes';

/** El listado de inventario puede traer la foto principal del producto. */
type InventoryItemWithImages = BranchInventoryItem & { image_urls?: string[] | null };

function parseStrictInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** Solo dígitos: los campos de unidades no aceptan letras, signos ni decimales. */
function digitsOnly(raw: string): string {
  return raw.replace(/\D+/g, '').slice(0, 10);
}

/** Cambios grandes que conviene confirmar antes de guardarlos. */
const LARGE_MOVEMENT_UNITS = 100;
const LARGE_ENTRY_UNITS = 10_000;

const MAX_REASON_LENGTH = 255;

interface IconProps {
  size?: number;
}

function SvgIcon({ size = 16, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

function EntryIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M12 4v11" />
      <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
      <path d="M4 19h16" />
    </SvgIcon>
  );
}

function AdjustIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M4 7h10" />
      <path d="M18 7h2" />
      <circle cx="16" cy="7" r="2" />
      <path d="M4 17h2" />
      <path d="M10 17h10" />
      <circle cx="8" cy="17" r="2" />
    </SvgIcon>
  );
}

function CountIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4.5V3h6v1.5" />
      <path d="m9 13 2 2 4-4.5" />
    </SvgIcon>
  );
}

function CloseIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M6 6l12 12" />
      <path d="M18 6 6 18" />
    </SvgIcon>
  );
}

function PlusIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </SvgIcon>
  );
}

function MinusIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M5 12h14" />
    </SvgIcon>
  );
}

function ImagePlaceholderIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m20 16-4.5-4.5L7 19.5" />
    </SvgIcon>
  );
}

/** Miniatura del producto; acepta URL absoluta o relativa (/media/products/…). */
function ProductThumb({ url, name }: { url?: string | null; name: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="mj-row-thumb">
      {url && !broken ? (
        <img src={url} alt={name} loading="lazy" onError={() => setBroken(true)} />
      ) : (
        <ImagePlaceholderIcon size={18} />
      )}
    </span>
  );
}

function formatStockBalanceSide(
  mode: StockMode | null,
  units: number | null,
): string {
  if (mode === null) return 'Sin configurar';
  if (mode === 'unlimited') return 'Ilimitado';
  return units !== null ? `${units} u.` : 'Controlado';
}

function movementTypeMeta(type: InventoryMovementRecord['type']): {
  label: string;
  origin: string;
  badgeClass: string;
} {
  switch (type) {
    case 'initial':
      return {
        label: 'Stock inicial',
        origin: 'Apertura de inventario',
        badgeClass: 'mj-badge-info',
      };
    case 'entry':
      return {
        label: 'Entrada',
        origin: 'Ingreso de mercadería',
        badgeClass: 'mj-badge-success',
      };
    case 'adjustment':
      return {
        label: 'Ajuste',
        origin: 'Corrección manual',
        badgeClass: 'mj-badge-warning',
      };
    case 'sale_return':
      return {
        label: 'Devolución',
        origin: 'Venta anulada o devuelta',
        badgeClass: 'mj-badge-success',
      };
    case 'transfer_in':
      return {
        label: 'Traslado recibido',
        origin: 'Llegó de otra sucursal',
        badgeClass: 'mj-badge-success',
      };
    case 'transfer_out':
      return {
        label: 'Traslado enviado',
        origin: 'Salió a otra sucursal',
        badgeClass: 'mj-badge-warning',
      };
    case 'count':
      return {
        label: 'Conteo',
        origin: 'Conteo en tienda',
        badgeClass: 'mj-badge-info',
      };
    case 'mode_change':
      return {
        label: 'Cambio de control',
        origin: 'Cambio de control de stock',
        badgeClass: 'mj-badge-neutral',
      };
    case 'sale':
      return {
        label: 'Venta',
        origin: 'Venta en caja',
        badgeClass: 'mj-badge-neutral',
      };
  }
}

export function InventoryScreen({
  user,
  workstation,
  initialTarget,
  onConsumeInitialTarget,
  onNavigate,
  embedded = false,
  onStockChanged,
  embeddedHeader,
}: InventoryScreenProps) {
  // Administración y almacén cargan y corrigen el stock; la cajera solo lo consulta.
  const canManageStock = user.role !== 'cashier';
  // Administración usa la sucursal activa del menú.
  const branchScope = useAdminBranch();
  const scopedBranchId = branchScope?.branchId ?? null;
  const scopedBranchRef = useRef(scopedBranchId);
  scopedBranchRef.current = scopedBranchId;

  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(
    initialTarget?.branchId ?? workstation?.branchId ?? null,
  );
  const workstationRef = useRef(workstation);
  workstationRef.current = workstation;

  // Mapas auxiliares para mostrar nombres legibles de usuarios y cajas
  const [userNamesById, setUserNamesById] = useState<Map<number, string>>(new Map());
  const [registerNamesById, setRegisterNamesById] = useState<Map<number, string>>(new Map());

  // Listado paginado de inventario de la sucursal
  const [items, setItems] = useState<BranchInventoryItem[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<InventoryModeFilter>('all');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);

  const [loadingBranches, setLoadingBranches] = useState(true);
  const [loadingInventory, setLoadingInventory] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageSuccess, setPageSuccess] = useState<string | null>(null);

  // Panel / vista detallada de producto seleccionado en la sucursal
  const [selectedProductMeta, setSelectedProductMeta] = useState<{
    productId: number;
    sku: string;
    name: string;
    active: boolean;
  } | null>(null);
  const [stockState, setStockState] = useState<ProductBranchStock | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailSuccess, setDetailSuccess] = useState<string | null>(null);

  // Historial en 3 pestañas separadas (no suma mode-changes con movements)
  const [historyTab, setHistoryTab] = useState<HistoryTab>('movements');
  const [movements, setMovements] = useState<InventoryMovementRecord[]>([]);
  const [movementsPage, setMovementsPage] = useState(1);
  const [movementsLastPage, setMovementsLastPage] = useState(1);
  const [movementsTotal, setMovementsTotal] = useState(0);

  const [sales, setSales] = useState<ProductHistoricalSaleRecord[]>([]);
  const [salesPage, setSalesPage] = useState(1);
  const [salesLastPage, setSalesLastPage] = useState(1);
  const [salesTotal, setSalesTotal] = useState(0);
  const [highlightedSaleId, setHighlightedSaleId] = useState<number | null>(null);

  const [modeChanges, setModeChanges] = useState<StockModeChangeRecord[]>([]);
  const [modeChangesPage, setModeChangesPage] = useState(1);
  const [modeChangesLastPage, setModeChangesLastPage] = useState(1);
  const [modeChangesTotal, setModeChangesTotal] = useState(0);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Formulario 1: Configurar inventario inicial (PUT /configure)
  const [cfgMode, setCfgMode] = useState<StockMode>('controlled');
  const [cfgUnitsInput, setCfgUnitsInput] = useState('0');
  const [cfgReason, setCfgReason] = useState('');
  const [cfgSaving, setCfgSaving] = useState(false);
  const [cfgFieldErrors, setCfgFieldErrors] = useState<Record<string, string[]>>({});

  // Formulario 2: Registrar movimiento manual (POST /movements)
  const [mvType, setMvType] = useState<ManualMovementType>('entry');
  const [mvQuantityInput, setMvQuantityInput] = useState('');
  // Ajuste: el signo se elige con botones (Sumar / Restar) y la cantidad va sin signo.
  const [mvSign, setMvSign] = useState<1 | -1>(-1);
  // Clave de idempotencia del último envío: se reutiliza si se reintenta el mismo movimiento.
  const mvSlotRef = useRef<PendingIdempotentSlot<unknown> | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [mvReason, setMvReason] = useState('');
  // En la ficha los formularios empiezan cerrados: se abren al elegir qué registrar.
  const [mvOpen, setMvOpen] = useState(!embedded);
  const [chgOpen, setChgOpen] = useState(!embedded);
  const [mvSaving, setMvSaving] = useState(false);
  const [mvFieldErrors, setMvFieldErrors] = useState<Record<string, string[]>>({});

  // Formulario 3: Cambiar modalidad (PUT /mode)
  const [chgUnitsInput, setChgUnitsInput] = useState('0');
  const [chgReason, setChgReason] = useState('');
  const [chgSaving, setChgSaving] = useState(false);
  const [chgFieldErrors, setChgFieldErrors] = useState<Record<string, string[]>>({});

  const resolveUserLabel = useCallback(
    (userId: number, name?: string | null): string => {
      if (userId === user.id) {
        return `${user.name} (tú)`;
      }
      const found = userNamesById.get(userId);
      return name ?? found ?? 'Otro usuario';
    },
    [user.id, user.name, userNamesById],
  );

  const resolveRegisterLabel = useCallback(
    (registerId: number): string => {
      const found = registerNamesById.get(registerId);
      return found ?? 'Caja';
    },
    [registerNamesById],
  );

  const loadBranchRegistersLookup = useCallback(async (branchId: number) => {
    // Almacén no consulta cajas: el historial ya trae el nombre de cada una.
    if (user.role === 'warehouse') return;
    try {
      const regs = await listBranchRegisters(branchId);
      const map = new Map<number, string>();
      for (const r of regs) {
        map.set(r.id, r.name);
      }
      setRegisterNamesById(map);
    } catch {
      setRegisterNamesById(new Map());
    }
  }, [user.role]);

  // Solo vale la última consulta: una respuesta lenta no pisa a la más nueva.
  const inventorySeqRef = useRef(0);
  /** `quiet`: deja la lista a la vista mientras llega la nueva (al escribir en el buscador). */
  const fetchInventoryPage = useCallback(
    async (
      branchId: number,
      q: string,
      filter: InventoryModeFilter,
      targetPage: number,
      targetPerPage: number,
      quiet = false,
    ) => {
      const seq = ++inventorySeqRef.current;
      if (!quiet) setLoadingInventory(true);
      setPageError(null);
      try {
        const res = await listBranchInventory({
          branchId,
          q,
          mode: filter === 'all' ? undefined : filter,
          page: targetPage,
          perPage: targetPerPage,
        });
        if (seq !== inventorySeqRef.current) return;
        setItems(res.data);
        setPage(res.current_page);
        setTotal(res.total);
        setLastPage(Math.max(1, res.last_page));
      } catch (err) {
        if (seq !== inventorySeqRef.current) return;
        setItems([]);
        if (err instanceof ApiError) {
          setPageError(err.message);
        } else {
          setPageError('No fue posible consultar el inventario de la sucursal.');
        }
      } finally {
        if (seq === inventorySeqRef.current) setLoadingInventory(false);
      }
    },
    [],
  );

  const loadProductHistoryPages = useCallback(
    async (
      branchId: number,
      productId: number,
      mvPage = 1,
      slPage = 1,
      mcPage = 1,
    ) => {
      setLoadingHistory(true);
      try {
        const [mvRes, slRes, mcRes] = await Promise.all([
          listProductInventoryMovements(branchId, productId, mvPage, 15),
          listProductHistoricalSales(branchId, productId, slPage, 15),
          listProductStockModeChanges(branchId, productId, mcPage, 15),
        ]);
        setMovements(mvRes.data);
        setMovementsPage(mvRes.current_page);
        setMovementsLastPage(Math.max(1, mvRes.last_page));
        setMovementsTotal(mvRes.total);

        setSales(slRes.data);
        setSalesPage(slRes.current_page);
        setSalesLastPage(Math.max(1, slRes.last_page));
        setSalesTotal(slRes.total);

        setModeChanges(mcRes.data);
        setModeChangesPage(mcRes.current_page);
        setModeChangesLastPage(Math.max(1, mcRes.last_page));
        setModeChangesTotal(mcRes.total);
      } catch (err) {
        if (err instanceof ApiError) {
          setDetailError(err.message);
        } else {
          setDetailError('No se pudo cargar el historial del producto.');
        }
      } finally {
        setLoadingHistory(false);
      }
    },
    [],
  );

  const openProductDetail = useCallback(
    async (
      branchId: number,
      meta: { productId: number; sku: string; name: string; active: boolean },
      preserveSuccess = false,
    ) => {
      setSelectedProductMeta(meta);
      setLoadingDetail(true);
      setDetailError(null);
      if (!preserveSuccess) {
        setDetailSuccess(null);
      }
      setHighlightedSaleId(null);
      setCfgFieldErrors({});
      setMvFieldErrors({});
      setChgFieldErrors({});

      try {
        const currentStock = await getProductBranchStock(branchId, meta.productId);
        setStockState(currentStock);
        await loadProductHistoryPages(branchId, meta.productId, 1, 1, 1);
      } catch (err) {
        if (err instanceof ApiError) {
          setDetailError(err.message);
        } else {
          setDetailError('No fue posible consultar el stock de este producto.');
        }
      } finally {
        setLoadingDetail(false);
      }
    },
    [loadProductHistoryPages],
  );

  const loadInitialContext = useCallback(async () => {
    setLoadingBranches(true);
    setPageError(null);
    try {
      const assigned = await listAssignedBranches();
      setBranches(assigned);

      if (user.role === 'admin') {
        try {
          const allUsers = await listAdminUsers();
          const map = new Map<number, string>();
          for (const u of allUsers) {
            map.set(u.id, u.name);
          }
          setUserNamesById(map);
        } catch {
          // Si falla la carga auxiliar de usuarios, se mostrarán los IDs sin bloquear la vista
        }
      }

      if (assigned.length === 0) {
        setSelectedBranchId(null);
        setItems([]);
        return;
      }

      const scoped = scopedBranchRef.current;
      const scopedValid = scoped !== null && assigned.some((b) => b.id === scoped);
      if (assigned.length > 1 && !initialTarget && !workstationRef.current && !scopedValid) {
        // Varias sucursales: la persona elige una en las pestañas.
        setSelectedBranchId(null);
        setItems([]);
        return;
      }

      const ws = workstationRef.current;
      const chosenBranchId =
        (initialTarget && assigned.some((b) => b.id === initialTarget.branchId)
          ? initialTarget.branchId
          : null) ??
        (scopedValid ? scoped : null) ??
        (ws && assigned.some((b) => b.id === ws.branchId) ? ws.branchId : null) ??
        assigned[0].id;

      setSelectedBranchId(chosenBranchId);
      await Promise.all([
        embedded ? Promise.resolve() : fetchInventoryPage(chosenBranchId, '', 'all', 1, 25),
        loadBranchRegistersLookup(chosenBranchId),
      ]);

      if (initialTarget && chosenBranchId === initialTarget.branchId) {
        const targetMeta = {
          productId: initialTarget.productId,
          sku: initialTarget.sku,
          name: initialTarget.name,
          active: initialTarget.active ?? true,
        };
        onConsumeInitialTarget();
        await openProductDetail(chosenBranchId, targetMeta);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setPageError(err.message);
      } else {
        setPageError('No se pudieron cargar tus sucursales asignadas.');
      }
    } finally {
      setLoadingBranches(false);
    }
  }, [
    embedded,
    fetchInventoryPage,
    initialTarget,
    user.role,
    loadBranchRegistersLookup,
    onConsumeInitialTarget,
    openProductDetail,
  ]);

  useEffect(() => {
    void loadInitialContext();
  }, [loadInitialContext]);

  const activeBranch = branches.find((b) => b.id === selectedBranchId) ?? null;

  const onStockChangedRef = useRef(onStockChanged);
  onStockChangedRef.current = onStockChanged;
  useEffect(() => {
    if (stockState) onStockChangedRef.current?.();
  }, [stockState]);

  // Conjunto de eventos mode_change ya visibles en `movements` para señalarlos en `mode-changes` sin sumarlos dos veces
  const modeChangeSignaturesInMovements = useMemo(() => {
    const signatures = new Set<string>();
    for (const m of movements) {
      if (m.type === 'mode_change') {
        signatures.add(
          `${m.user_id}|${m.mode_before ?? ''}|${m.mode_after ?? ''}|${m.units_after ?? 'null'}|${m.created_at}`,
        );
      }
    }
    return signatures;
  }, [movements]);

  useEffect(() => {
    // En la ficha la sucursal la elige la propia ficha, no el menú.
    if (embedded || scopedBranchId === null || loadingBranches) return;
    if (scopedBranchId !== selectedBranchId && branches.some((b) => b.id === scopedBranchId)) {
      handleSelectBranch(scopedBranchId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedBranchId, loadingBranches]);

  function handleSelectBranch(branchId: number) {
    setSelectedBranchId(branchId);
    setSelectedProductMeta(null);
    setStockState(null);
    setPageSuccess(null);
    setPage(1);
    void Promise.all([
      fetchInventoryPage(branchId, appliedQuery, modeFilter, 1, perPage),
      loadBranchRegistersLookup(branchId),
    ]);
  }

  function applySearch() {
    if (selectedBranchId === null) return;
    const q = searchInput.trim();
    setAppliedQuery(q);
    setPage(1);
    void fetchInventoryPage(selectedBranchId, q, modeFilter, 1, perPage, true);
  }
  useLiveSearch(searchInput.trim(), appliedQuery, applySearch, selectedBranchId !== null);

  function handleSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    applySearch();
  }

  function handleClearSearch() {
    if (selectedBranchId === null) return;
    setSearchInput('');
    setAppliedQuery('');
    setPage(1);
    void fetchInventoryPage(selectedBranchId, '', modeFilter, 1, perPage);
  }

  function handleModeFilterChange(nextFilter: InventoryModeFilter) {
    setModeFilter(nextFilter);
    setPage(1);
    if (selectedBranchId === null) return;
    void fetchInventoryPage(selectedBranchId, appliedQuery, nextFilter, 1, perPage);
  }

  async function refreshAfterMutation(message: string) {
    if (selectedBranchId === null || !selectedProductMeta) return;
    // Un solo aviso, dentro del panel del producto.
    setDetailSuccess(message);
    setPageSuccess(null);
    await Promise.all([
      fetchInventoryPage(selectedBranchId, appliedQuery, modeFilter, page, perPage),
      openProductDetail(selectedBranchId, selectedProductMeta, true),
    ]);
  }

  // ==================== 1. CONFIGURACIÓN INICIAL ====================
  async function handleConfigureSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (selectedBranchId === null || !selectedProductMeta) return;

    setDetailError(null);
    setDetailSuccess(null);
    setCfgFieldErrors({});

    const localErrors: Record<string, string[]> = {};
    const trimmedReason = cfgReason.trim();
    if (!trimmedReason) {
      localErrors.reason = ['Escribe el motivo.'];
    } else if (trimmedReason.length > MAX_REASON_LENGTH) {
      localErrors.reason = ['El motivo no debe superar los 255 caracteres.'];
    }

    let parsedUnits = 0;
    if (cfgMode === 'controlled') {
      const val = parseStrictInt(cfgUnitsInput);
      if (val === null || val < 0 || val > MAX_INVENTORY_UNITS) {
        localErrors.physical_units = ['Escribe cuántas unidades hay, con un número entero (0 o más).'];
      } else {
        parsedUnits = val;
      }
    }

    if (Object.keys(localErrors).length > 0) {
      setCfgFieldErrors(localErrors);
      document.getElementById(localErrors.physical_units ? 'cfg-physical-units' : 'cfg-reason')?.focus();
      return;
    }

    setCfgSaving(true);
    try {
      const payload =
        cfgMode === 'controlled'
          ? { mode: 'controlled' as const, physical_units: parsedUnits, reason: trimmedReason }
          : { mode: 'unlimited' as const, reason: trimmedReason };

      await configureProductBranchStock(
        selectedBranchId,
        selectedProductMeta.productId,
        payload,
      );
      setCfgReason('');
      await refreshAfterMutation(
        cfgMode === 'controlled'
          ? `Stock inicial guardado: ${parsedUnits} ${parsedUnits === 1 ? 'unidad' : 'unidades'}.`
          : 'Stock inicial guardado como ilimitado.',
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setDetailError(err.message);
        setCfgFieldErrors(err.fieldErrors);
      } else {
        setDetailError('No fue posible configurar el inventario inicial.');
      }
    } finally {
      setCfgSaving(false);
    }
  }

  // ==================== 2. ENTRADA, AJUSTE O CONTEO ====================
  async function handleMovementSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (selectedBranchId === null || !selectedProductMeta || !stockState) return;

    setDetailError(null);
    setDetailSuccess(null);
    setMvFieldErrors({});

    const localErrors: Record<string, string[]> = {};
    const trimmedReason = mvReason.trim();
    if (!trimmedReason) {
      localErrors.reason = ['Escribe el motivo del movimiento.'];
    } else if (trimmedReason.length > MAX_REASON_LENGTH) {
      localErrors.reason = ['El motivo no debe superar los 255 caracteres.'];
    }

    const rawQty = parseStrictInt(mvQuantityInput);
    const qty = rawQty === null ? null : mvType === 'adjustment' ? rawQty * mvSign : rawQty;
    const currentUnits = stockState.units ?? 0;

    if (rawQty === null) {
      localErrors.quantity = ['Escribe la cantidad con un número entero, sin letras ni decimales.'];
    } else if (mvType === 'entry' && (rawQty < 1 || rawQty > MAX_INVENTORY_UNITS)) {
      localErrors.quantity = ['La entrada debe ser de al menos 1 unidad.'];
    } else if (mvType === 'adjustment' && (rawQty === 0 || rawQty > MAX_INVENTORY_UNITS)) {
      localErrors.quantity = ['El ajuste debe ser de al menos 1 unidad.'];
    } else if (mvType === 'adjustment' && qty !== null && currentUnits + qty < 0) {
      localErrors.quantity = [
        `No puedes restar ${rawQty}: solo hay ${currentUnits} ${currentUnits === 1 ? 'unidad' : 'unidades'}.`,
      ];
    } else if (mvType === 'count' && (rawQty < 0 || rawQty > MAX_INVENTORY_UNITS)) {
      localErrors.quantity = ['El conteo debe ser 0 o más unidades.'];
    }

    if (Object.keys(localErrors).length > 0 || qty === null) {
      setMvFieldErrors(localErrors);
      const firstId = localErrors.quantity ? 'mv-quantity' : 'mv-reason';
      document.getElementById(firstId)?.focus();
      return;
    }

    // Confirmar cambios grandes o que dejan el producto sin stock.
    const resulting = mvType === 'count' ? qty : currentUnits + qty;
    let confirmMessage: string | null = null;
    if (mvType === 'entry' && qty >= LARGE_ENTRY_UNITS) {
      confirmMessage = `Vas a registrar una entrada de ${formatUnits(qty)} unidades. ¿Es correcto?`;
    } else if (resulting === 0 && currentUnits > 0) {
      confirmMessage = `El stock quedará en 0 y el producto no se podrá vender en esta sucursal. ¿Continuar?`;
    } else if (mvType !== 'entry' && Math.abs(resulting - currentUnits) >= LARGE_MOVEMENT_UNITS) {
      confirmMessage = `El stock pasará de ${currentUnits} a ${resulting} unidades. ¿Es correcto?`;
    }
    if (confirmMessage && typeof window.confirm === 'function' && !window.confirm(confirmMessage)) {
      return;
    }

    const payload = { type: mvType, quantity: qty, reason: trimmedReason };
    const slot = resolveIdempotentSlot(
      mvSlotRef.current,
      `inventory-movement:${selectedBranchId}:${selectedProductMeta.productId}`,
      payload as unknown,
      'inv',
    );
    mvSlotRef.current = slot;

    setMvSaving(true);
    try {
      await createProductInventoryMovementIdempotent(
        selectedBranchId,
        selectedProductMeta.productId,
        payload,
        slot.key,
      );
      mvSlotRef.current = null;
      setMvQuantityInput('');
      setMvReason('');
      if (embedded) setMvOpen(false);
      const unitsWord = (n: number) => (Math.abs(n) === 1 ? 'unidad' : 'unidades');
      const actionLabel =
        mvType === 'entry'
          ? `Entrada de ${qty} ${unitsWord(qty)} guardada`
          : mvType === 'adjustment'
            ? `Ajuste de ${qty > 0 ? `+${qty}` : qty} ${unitsWord(qty)} guardado`
            : `Conteo guardado: ${qty} ${unitsWord(qty)}`;
      await refreshAfterMutation(`${actionLabel}.`);
    } catch (err) {
      if (err instanceof ApiError) {
        // 409/422: el contenido no sirve con esa clave; el próximo envío usa una nueva.
        if (!err.isUncertainNetwork) mvSlotRef.current = null;
        setDetailError(
          err.isUncertainNetwork
            ? 'Se perdió la conexión. Revisa el historial antes de repetir; si vuelves a guardar el mismo movimiento no se duplicará.'
            : err.message,
        );
        setMvFieldErrors(err.fieldErrors);
      } else {
        setDetailError('No se pudo guardar el movimiento. Intenta de nuevo.');
      }
    } finally {
      setMvSaving(false);
    }
  }

  // ==================== 3. CAMBIO DE MODALIDAD ====================
  async function handleChangeModeSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (selectedBranchId === null || !selectedProductMeta || !stockState?.configured) return;

    setDetailError(null);
    setDetailSuccess(null);
    setChgFieldErrors({});

    const nextMode: StockMode = stockState.mode === 'controlled' ? 'unlimited' : 'controlled';
    const localErrors: Record<string, string[]> = {};

    const trimmedReason = chgReason.trim();
    if (!trimmedReason) {
      localErrors.reason = ['Escribe el motivo del cambio.'];
    } else if (trimmedReason.length > MAX_REASON_LENGTH) {
      localErrors.reason = ['El motivo no debe superar los 255 caracteres.'];
    }

    let parsedUnits = 0;
    if (nextMode === 'controlled') {
      const val = parseStrictInt(chgUnitsInput);
      if (val === null || val < 0 || val > MAX_INVENTORY_UNITS) {
        localErrors.physical_units = ['Escribe cuántas unidades hay ahora (0 o más).'];
      } else {
        parsedUnits = val;
      }
    }

    if (Object.keys(localErrors).length > 0) {
      setChgFieldErrors(localErrors);
      document.getElementById(localErrors.physical_units ? 'chg-physical-units' : 'chg-reason')?.focus();
      return;
    }

    if (
      nextMode === 'controlled' &&
      parsedUnits === 0 &&
      typeof window.confirm === 'function' &&
      !window.confirm('El stock quedará en 0 y el producto no se podrá vender en esta sucursal. ¿Continuar?')
    ) {
      return;
    }

    setChgSaving(true);
    try {
      const payload =
        nextMode === 'controlled'
          ? { mode: 'controlled' as const, physical_units: parsedUnits, reason: trimmedReason }
          : { mode: 'unlimited' as const, reason: trimmedReason };

      await changeProductBranchStockMode(
        selectedBranchId,
        selectedProductMeta.productId,
        payload,
      );
      setChgReason('');
      if (embedded) setChgOpen(false);
      await refreshAfterMutation(
        nextMode === 'controlled'
          ? `Ahora se controla el stock: ${parsedUnits} ${parsedUnits === 1 ? 'unidad' : 'unidades'}.`
          : 'Ahora el stock es ilimitado.',
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setDetailError(err.message);
        setChgFieldErrors(err.fieldErrors);
      } else {
        setDetailError('No se pudo cambiar el control de stock. Intenta de nuevo.');
      }
    } finally {
      setChgSaving(false);
    }
  }

  // Vista previa de unidades resultantes en formulario de movimiento controlado
  const previewResultUnits = useMemo(() => {
    if (!stockState?.configured || stockState.mode !== 'controlled') return null;
    const raw = parseStrictInt(mvQuantityInput);
    if (raw === null) return null;
    const curr = stockState.units ?? 0;
    if (mvType === 'count') return raw;
    if (mvType === 'adjustment') return curr + raw * mvSign;
    return curr + raw;
  }, [mvQuantityInput, mvType, mvSign, stockState]);

  const hasUnsavedMovement = Boolean(
    selectedProductMeta &&
      canManageStock &&
      (mvQuantityInput.trim() || mvReason.trim() || cfgReason.trim() || chgReason.trim()),
  );

  useEffect(() => {
    setNavigationGuard(
      'inventory-movement',
      hasUnsavedMovement ? 'Tienes un movimiento de inventario sin guardar. ¿Salir y descartarlo?' : null,
    );
    return () => setNavigationGuard('inventory-movement', null);
  }, [hasUnsavedMovement]);

  function closeProductPanel() {
    if (
      hasUnsavedMovement &&
      typeof window.confirm === 'function' &&
      !window.confirm('Tienes un movimiento sin guardar. ¿Cerrar y descartarlo?')
    ) {
      return;
    }
    setSelectedProductMeta(null);
    setStockState(null);
    setMvQuantityInput('');
    setMvReason('');
    setCfgReason('');
    setChgReason('');
    mvSlotRef.current = null;
  }

  return (
    <div className={`mj-inventory-screen${embedded ? ' is-embedded' : ''}`}>
      {!embedded && (
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">{canManageStock ? 'Inventario' : 'Stock e historial'}</h1>
          <p className="mj-page-subtitle">
            {canManageStock
              ? 'Revisa el stock de cada sucursal y registra entradas, ajustes y conteos.'
              : 'Existencias de tu sucursal y los movimientos de cada producto.'}
          </p>
        </div>

        <div className="mj-page-actions">
          {!canManageStock && (
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={() => onNavigate('catalog-products')}
            >
              <ChevronLeftIcon size={16} />
              <span>Volver a Productos</span>
            </button>
          )}
          {/* Con la ficha abierta, la cajera la actualiza desde la propia ficha. */}
          {(canManageStock || !selectedProductMeta) && (
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
            onClick={() =>
              selectedBranchId !== null
                ? void fetchInventoryPage(selectedBranchId, appliedQuery, modeFilter, page, perPage)
                : void loadInitialContext()
            }
            disabled={loadingBranches || loadingInventory}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
          )}
        </div>
      </div>
      )}

      <FeedbackBanner kind="error" message={pageError} onDismiss={() => setPageError(null)} />
      <FeedbackBanner kind="success" message={pageSuccess} onDismiss={() => setPageSuccess(null)} />

      {loadingBranches ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
          <p>Consultando tus sucursales habilitadas...</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <BranchIcon size={30} />
          <h3>No tienes sucursales asignadas</h3>
          {user.role === 'admin' ? (
            <>
              <p>Asígnate a una sucursal para ver su inventario.</p>
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                onClick={() => onNavigate('admin-assignments')}
              >
                <LinkBranchIcon size={18} />
                <span>Asignarme sucursales ahora</span>
              </button>
            </>
          ) : (
            <p>
              Pide a administración que te asigne a tu sucursal.
            </p>
          )}
        </div>
      ) : (
        <>
          {/* SELECTOR DE SUCURSAL */}
          <div className="mj-branch-tabs" role="tablist" aria-label="Sucursales asignadas" style={{ display: embedded || branchScope || branches.length === 1 ? 'none' : undefined }}>
            {branches.map((b) => {
              const isSelected = b.id === selectedBranchId;
              return (
                <button
                  key={b.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`mj-branch-tab ${isSelected ? 'is-active' : ''}`}
                  onClick={() => handleSelectBranch(b.id)}
                >
                  <BranchIcon size={17} />
                  <span>{b.name}</span>
                </button>
              );
            })}
          </div>

          {/* PANEL DE PRODUCTO SELECCIONADO: GESTIÓN + KÁRDEX */}
          {selectedProductMeta && activeBranch && (
            <div
              ref={panelRef}
              className="mj-card"
              style={{
                marginBottom: 22,
                scrollMarginTop: 16,
                borderColor: 'var(--cb-brand-blue)',
                boxShadow: 'var(--mj-shadow-md)',
              }}
              aria-label={`Inventario de ${selectedProductMeta.name}`}
            >
              {embedded ? (
                <div className="mj-inv-embedded-header">
                  <h2 className="mj-card-title">Stock</h2>
                  {embeddedHeader}
                </div>
              ) : (
              <div className="mj-card-header mj-inv-panel-header">
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    {!embedded && (
                      <span className="mj-sku-pill" title={selectedProductMeta.sku}>
                        {selectedProductMeta.sku}
                      </span>
                    )}
                    <span className="mj-badge mj-badge-neutral">
                      <BranchIcon size={14} />
                      {activeBranch.name}
                    </span>
                    {!selectedProductMeta.active && !embedded && (
                      <span className="mj-badge mj-badge-danger">Producto inactivo</span>
                    )}
                  </div>
                  <h2 className="mj-card-title" style={{ fontSize: 21, marginTop: 8 }}>
                    {embedded ? 'Stock y kárdex' : selectedProductMeta.name}
                  </h2>
                </div>

                <div className="mj-inv-panel-actions">
                  <button
                    type="button"
                    className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
                    onClick={() =>
                      void openProductDetail(activeBranch.id, selectedProductMeta, false)
                    }
                    disabled={loadingDetail || loadingHistory}
                  >
                    <RefreshIcon />
                    <span>Actualizar</span>
                  </button>
                  {canManageStock && !embedded && (
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm"
                      onClick={closeProductPanel}
                    >
                      <CloseIcon />
                      <span>Cerrar</span>
                    </button>
                  )}
                </div>
              </div>
              )}

              <FeedbackBanner
                kind="error"
                message={detailError}
                onDismiss={() => setDetailError(null)}
              />
              <FeedbackBanner
                kind="success"
                message={detailSuccess}
                onDismiss={() => setDetailSuccess(null)}
              />

              {loadingDetail || !stockState ? (
                <div className="mj-empty-state">
                  <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
                  <p>Cargando stock e historial…</p>
                </div>
              ) : (
                <>
                  {/* RESUMEN ACTUAL DEL STOCK (sin inventar cantidad en Ilimitado o Sin configurar) */}
                  {embedded ? (
                    <div className="mj-stock-hero" aria-live="polite">
                      <div
                        className={`mj-stock-hero-value ${
                          stockState.configured && stockState.mode === 'controlled' && (stockState.units ?? 0) === 0
                            ? 'is-empty'
                            : ''
                        }`}
                      >
                        {!stockState.configured
                          ? 'Sin configurar'
                          : stockState.mode === 'unlimited'
                            ? 'Ilimitado'
                            : `${stockState.units ?? 0} ${stockState.units === 1 ? 'unidad' : 'unidades'}`}
                      </div>
                      <div className="mj-stock-hero-meta">
                        {!stockState.configured
                          ? `No se puede vender en ${activeBranch.name} hasta configurar su stock.`
                          : stockState.mode === 'unlimited'
                            ? `Se vende sin tope en ${activeBranch.name}.`
                            : (stockState.units ?? 0) === 0
                              ? `Agotado en ${activeBranch.name}: no se puede vender.`
                              : `Disponibles en ${activeBranch.name}. Se descuentan al vender.`}
                      </div>
                    </div>
                  ) : (
                  <div className="mj-detail-grid mj-inv-summary" style={{ marginTop: 0 }}>
                    <div className="mj-detail-box">
                      <div className="mj-detail-box-label">Control de stock</div>
                      <div className="mj-detail-box-value">
                        {!stockState.configured
                          ? 'Sin configurar'
                          : stockState.mode === 'unlimited'
                            ? 'Ilimitado'
                            : 'Controlado'}
                      </div>
                    </div>

                    <div className="mj-detail-box">
                      <div className="mj-detail-box-label">Disponible</div>
                      <div style={{ marginTop: 6 }}>
                        <InventoryStockBadge stock={stockState} />
                      </div>
                    </div>
                  </div>
                  )}

                  {/* OPERACIONES DE ESCRITURA (ADMINISTRACIÓN Y ALMACÉN) */}
                  {!canManageStock ? (
                    <FeedbackBanner
                      kind="info"
                      message="Solo consulta: las entradas, ajustes y conteos los registra administración o almacén."
                    />
                  ) : !stockState.configured ? (
                    /* FORMULARIO CONFIGURAR INVENTARIO INICIAL */
                    <div className="mj-form-section" style={{ marginBottom: 18 }}>
                      <h3 className="mj-form-section-title">
                        Configurar stock{embedded ? ` en ${activeBranch.name}` : ' inicial'}
                      </h3>
                      {!embedded && (
                        <p className="mj-field-hint" style={{ marginTop: 0, marginBottom: 12 }}>
                          Este producto no se puede vender en {activeBranch.name} hasta configurar su
                          stock.
                        </p>
                      )}

                      <form className="mj-form-grid" onSubmit={handleConfigureSubmit} noValidate>
                        <div className="mj-form-row-2">
                          <div className="mj-field">
                            <label className="mj-label" htmlFor="cfg-stock-mode">
                              Control de stock
                            </label>
                            <select
                              id="cfg-stock-mode"
                              className="mj-select"
                              value={cfgMode}
                              onChange={(e) => setCfgMode(e.target.value as StockMode)}
                              disabled={cfgSaving}
                            >
                              <option value="controlled">Controlado: descuenta al vender</option>
                              <option value="unlimited">Ilimitado: se vende sin tope</option>
                            </select>
                          </div>

                          {cfgMode === 'controlled' && (
                            <div className="mj-field">
                              <label className="mj-label" htmlFor="cfg-physical-units">
                                Unidades en tienda
                              </label>
                              <input
                                id="cfg-physical-units"
                                type="text"
                                inputMode="numeric"
                                autoComplete="off"
                                maxLength={10}
                                className={`mj-input ${
                                  cfgFieldErrors.physical_units ? 'has-error' : ''
                                }`}
                                value={cfgUnitsInput}
                                onChange={(e) => setCfgUnitsInput(digitsOnly(e.target.value))}
                                disabled={cfgSaving}
                                required
                              />
                              {cfgFieldErrors.physical_units?.map((m, i) => (
                                <span key={i} className="mj-field-error">
                                  {m}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="mj-field">
                          <label className="mj-label" htmlFor="cfg-reason">
                            Motivo
                          </label>
                          <input
                            id="cfg-reason"
                            type="text"
                            maxLength={MAX_REASON_LENGTH}
                            className={`mj-input ${cfgFieldErrors.reason ? 'has-error' : ''}`}
                            placeholder="Ej. Conteo de apertura"
                            value={cfgReason}
                            onChange={(e) => setCfgReason(e.target.value)}
                            disabled={cfgSaving}
                            required
                          />
                          {cfgFieldErrors.reason?.map((m, i) => (
                            <span key={i} className="mj-field-error">
                              {m}
                            </span>
                          ))}
                        </div>

                        <div>
                          <button
                            type="submit"
                            className="mj-btn mj-btn-primary"
                            disabled={cfgSaving}
                          >
                            {cfgSaving ? 'Guardando…' : 'Guardar stock inicial'}
                          </button>
                        </div>
                      </form>
                    </div>
                  ) : (
                    /* FORMULARIOS PARA STOCK YA CONFIGURADO: MOVIMIENTOS + CAMBIO DE MODALIDAD */
                    <div className={embedded ? 'mj-inv-ops' : 'mj-inventory-split'}>
                      {/* COLUMNA A: MOVIMIENTOS MANUALES (solo si es controlado) */}
                      <div className={embedded ? 'mj-inv-ops-moves' : 'mj-form-section'}>
                        <h3 className="mj-form-section-title">
                          {embedded ? '¿Qué quieres registrar?' : 'Registrar movimiento'}
                        </h3>

                        {stockState.mode === 'unlimited' ? (
                          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--mj-ink-secondary)' }}>
                            Este producto se vende sin tope, así que no lleva entradas ni conteos.
                            Para controlar su stock, cámbialo a <strong>Controlado</strong>.
                          </p>
                        ) : (
                          <form className="mj-form-grid" onSubmit={handleMovementSubmit} noValidate>
                            <div className="mj-op-type-pills" role="radiogroup" aria-label="Tipo de movimiento">
                              {(
                                [
                                  { type: 'entry', label: 'Entrada', icon: <EntryIcon /> },
                                  { type: 'adjustment', label: 'Ajuste', icon: <AdjustIcon /> },
                                  { type: 'count', label: 'Conteo', icon: <CountIcon /> },
                                ] as const
                              ).map((opt) => (
                                <button
                                  key={opt.type}
                                  type="button"
                                  role="radio"
                                  aria-checked={mvOpen && mvType === opt.type}
                                  className={`mj-op-pill ${mvOpen && mvType === opt.type ? 'is-active' : ''}`}
                                  onClick={() => {
                                    setMvType(opt.type);
                                    setMvFieldErrors({});
                                    setMvOpen(true);
                                    if (embedded) {
                                      window.requestAnimationFrame(() => document.getElementById('mv-quantity')?.focus());
                                    }
                                  }}
                                >
                                  {opt.icon}
                                  <span>{opt.label}</span>
                                </button>
                              ))}
                            </div>

                            {!mvOpen && (
                              <p className="mj-field-hint" style={{ margin: 0 }}>
                                Entrada: llegó mercadería. Ajuste: daño, pérdida o hallazgo. Conteo:
                                contaste lo que hay y quieres dejar ese número.
                              </p>
                            )}

                            {mvOpen && (<>
                            {mvType === 'adjustment' && (
                              <div className="mj-inv-sign" role="radiogroup" aria-label="Sentido del ajuste">
                                <button
                                  type="button"
                                  role="radio"
                                  aria-checked={mvSign === 1}
                                  className={`mj-btn mj-btn-sm ${mvSign === 1 ? 'mj-btn-primary' : 'mj-btn-ghost'}`}
                                  onClick={() => setMvSign(1)}
                                >
                                  <PlusIcon />
                                  <span>Sumar</span>
                                </button>
                                <button
                                  type="button"
                                  role="radio"
                                  aria-checked={mvSign === -1}
                                  className={`mj-btn mj-btn-sm ${mvSign === -1 ? 'mj-btn-primary' : 'mj-btn-ghost'}`}
                                  onClick={() => setMvSign(-1)}
                                >
                                  <MinusIcon />
                                  <span>Restar</span>
                                </button>
                              </div>
                            )}

                            <div className="mj-field">
                              <label className="mj-label" htmlFor="mv-quantity">
                                {mvType === 'entry'
                                  ? 'Unidades que entran'
                                  : mvType === 'adjustment'
                                    ? mvSign === 1
                                      ? 'Unidades a sumar'
                                      : 'Unidades a restar'
                                    : 'Unidades contadas en total'}
                              </label>
                              <input
                                id="mv-quantity"
                                type="text"
                                inputMode="numeric"
                                autoComplete="off"
                                maxLength={11}
                                className={`mj-input ${mvFieldErrors.quantity ? 'has-error' : ''}`}
                                placeholder={mvType === 'count' ? 'Ej. 25' : 'Ej. 12'}
                                value={mvQuantityInput}
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  // Si escriben un signo en un ajuste, se usa como sentido del ajuste.
                                  if (mvType === 'adjustment' && /^[+-]/.test(raw)) {
                                    setMvSign(raw.startsWith('-') ? -1 : 1);
                                  }
                                  setMvQuantityInput(digitsOnly(raw));
                                  if (mvFieldErrors.quantity) {
                                    setMvFieldErrors((prev) => ({ ...prev, quantity: [] }));
                                  }
                                }}
                                disabled={mvSaving}
                                aria-invalid={Boolean(mvFieldErrors.quantity?.length)}
                                aria-describedby="mv-quantity-hint"
                              />
                              {previewResultUnits !== null && (
                                <span
                                  id="mv-quantity-hint"
                                  className="mj-field-hint"
                                  style={{
                                    color:
                                      previewResultUnits < 0
                                        ? 'var(--mj-red)'
                                        : 'var(--cb-primary)',
                                    fontWeight: 700,
                                  }}
                                >
                                  Stock: {stockState.units} → {previewResultUnits}{' '}
                                  {previewResultUnits === 1 ? 'unidad' : 'unidades'}
                                </span>
                              )}
                              {mvFieldErrors.quantity?.map((m, i) => (
                                <span key={i} className="mj-field-error">
                                  {m}
                                </span>
                              ))}
                            </div>

                            <div className="mj-field">
                              <label className="mj-label" htmlFor="mv-reason">
                                Motivo del movimiento
                              </label>
                              <input
                                id="mv-reason"
                                type="text"
                                maxLength={MAX_REASON_LENGTH}
                                className={`mj-input ${mvFieldErrors.reason ? 'has-error' : ''}`}
                                placeholder={
                                  mvType === 'entry'
                                    ? 'Ej. Llegó pedido del proveedor'
                                    : mvType === 'adjustment'
                                      ? 'Ej. Caja dañada'
                                      : 'Ej. Conteo semanal'
                                }
                                value={mvReason}
                                onChange={(e) => setMvReason(e.target.value)}
                                disabled={mvSaving}
                                required
                              />
                              {mvFieldErrors.reason?.map((m, i) => (
                                <span key={i} className="mj-field-error">
                                  {m}
                                </span>
                              ))}
                            </div>

                            <div className="mj-inv-form-actions">
                              <button
                                type="submit"
                                className="mj-btn mj-btn-primary"
                                disabled={mvSaving}
                              >
                                {mvSaving ? 'Guardando…' : 'Guardar movimiento'}
                              </button>
                              {embedded && (
                                <button
                                  type="button"
                                  className="mj-btn mj-btn-ghost"
                                  disabled={mvSaving}
                                  onClick={() => {
                                    setMvOpen(false);
                                    setMvQuantityInput('');
                                    setMvReason('');
                                    setMvFieldErrors({});
                                    mvSlotRef.current = null;
                                  }}
                                >
                                  Cancelar
                                </button>
                              )}
                            </div>
                            </>)}
                          </form>
                        )}
                      </div>

                      {/* COLUMNA B: CAMBIAR MODALIDAD (en la ficha, opción poco frecuente y plegada) */}
                      {embedded && !chgOpen ? (
                        <div className="mj-inv-mode-line">
                          <span>
                            {stockState.mode === 'controlled'
                              ? 'Control de stock: controlado, descuenta al vender.'
                              : 'Control de stock: ilimitado, se vende sin tope.'}
                          </span>
                          <button
                            type="button"
                            className="mj-btn mj-btn-ghost mj-btn-sm"
                            onClick={() => setChgOpen(true)}
                          >
                            {stockState.mode === 'controlled' ? 'Cambiar a ilimitado…' : 'Cambiar a controlado…'}
                          </button>
                        </div>
                      ) : (
                      <div className="mj-form-section">
                        <h3 className="mj-form-section-title">Cambiar control de stock</h3>

                        <form className="mj-form-grid" onSubmit={handleChangeModeSubmit} noValidate>
                          <p className="mj-field-hint" style={{ margin: 0 }}>
                            {stockState.mode === 'controlled'
                              ? 'Con Ilimitado se puede vender sin tope; las ventas se siguen registrando.'
                              : 'Para controlar el stock, cuenta cuántas unidades hay ahora.'}
                          </p>

                          {stockState.mode === 'unlimited' && (
                            <div className="mj-field">
                              <label className="mj-label" htmlFor="chg-physical-units">
                                Unidades en tienda
                              </label>
                              <input
                                id="chg-physical-units"
                                type="text"
                                inputMode="numeric"
                                autoComplete="off"
                                maxLength={10}
                                className={`mj-input ${
                                  chgFieldErrors.physical_units ? 'has-error' : ''
                                }`}
                                value={chgUnitsInput}
                                onChange={(e) => setChgUnitsInput(digitsOnly(e.target.value))}
                                disabled={chgSaving}
                                required
                              />
                              {chgFieldErrors.physical_units?.map((m, i) => (
                                <span key={i} className="mj-field-error">
                                  {m}
                                </span>
                              ))}
                            </div>
                          )}

                          <div className="mj-field">
                            <label className="mj-label" htmlFor="chg-reason">
                              Motivo del cambio
                            </label>
                            <input
                              id="chg-reason"
                              type="text"
                              maxLength={MAX_REASON_LENGTH}
                              className={`mj-input ${chgFieldErrors.reason ? 'has-error' : ''}`}
                              placeholder={
                                stockState.mode === 'controlled'
                                  ? 'Ej. Producto de alta rotación'
                                  : 'Ej. Conteo completo en tienda'
                              }
                              value={chgReason}
                              onChange={(e) => setChgReason(e.target.value)}
                              disabled={chgSaving}
                              required
                            />
                            {chgFieldErrors.reason?.map((m, i) => (
                              <span key={i} className="mj-field-error">
                                {m}
                              </span>
                            ))}
                          </div>

                          <div className="mj-inv-form-actions">
                            <button
                              type="submit"
                              className="mj-btn mj-btn-secondary"
                              disabled={chgSaving}
                            >
                              {chgSaving
                                ? 'Guardando…'
                                : stockState.mode === 'controlled'
                                  ? 'Cambiar a Ilimitado'
                                  : 'Cambiar a Controlado'}
                            </button>
                            {embedded && (
                              <button
                                type="button"
                                className="mj-btn mj-btn-ghost"
                                disabled={chgSaving}
                                onClick={() => {
                                  setChgOpen(false);
                                  setChgReason('');
                                  setChgFieldErrors({});
                                }}
                              >
                                Cancelar
                              </button>
                            )}
                          </div>
                        </form>
                      </div>
                      )}
                    </div>
                  )}

                  {/* HISTORIAL SEPARADO EN 3 VISTAS (sin sumar dos veces cambios de modalidad) */}
                  <div className={embedded ? 'mj-inv-kardex' : undefined}>
                    <h3 className="mj-card-title" style={{ fontSize: 17, marginBottom: embedded ? 4 : 10 }}>
                      {embedded ? 'Kárdex' : `Historial en ${activeBranch.name}`}
                    </h3>
                    {embedded && (
                      <p className="mj-field-hint" style={{ margin: '0 0 12px' }}>
                        Todo lo que movió el stock en {activeBranch.name}: entradas, ajustes, conteos y ventas.
                      </p>
                    )}

                    <div className="mj-subtabs" role="tablist" aria-label="Vistas históricas">
                      <SlidingMarker />
                      <button
                        type="button"
                        role="tab"
                        aria-selected={historyTab === 'movements'}
                        className={`mj-subtab-btn ${historyTab === 'movements' ? 'is-active' : ''}`}
                        onClick={() => setHistoryTab('movements')}
                      >
                        <span>Movimientos</span>
                        <span className="mj-badge mj-badge-neutral">{movementsTotal}</span>
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={historyTab === 'sales'}
                        className={`mj-subtab-btn ${historyTab === 'sales' ? 'is-active' : ''}`}
                        onClick={() => setHistoryTab('sales')}
                      >
                        <span>Ventas</span>
                        <span className="mj-badge mj-badge-neutral">{salesTotal}</span>
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={historyTab === 'mode-changes'}
                        className={`mj-subtab-btn ${
                          historyTab === 'mode-changes' ? 'is-active' : ''
                        }`}
                        onClick={() => setHistoryTab('mode-changes')}
                      >
                        <span>Cambios de control</span>
                        <span className="mj-badge mj-badge-neutral">{modeChangesTotal}</span>
                      </button>
                    </div>

                    {loadingHistory ? (
                      <div className="mj-empty-state">
                        <div className="mj-spinner" style={{ margin: '0 auto 10px' }} />
                        <p>Cargando historial…</p>
                      </div>
                    ) : historyTab === 'movements' ? (
                      <>
                        {movements.length === 0 ? (
                          <div className="mj-empty-state" style={{ padding: '24px 16px' }}>
                            <p style={{ marginBottom: 0 }}>Todavía no hay movimientos.</p>
                          </div>
                        ) : (
                          <>
                            <div className="mj-table-wrap">
                              <table className="mj-table mj-stack-table">
                                <thead>
                                  <tr>
                                    <th>Fecha</th>
                                    <th>Movimiento</th>
                                    <th>Cantidad</th>
                                    <th>Stock</th>
                                    <th>Motivo</th>
                                    <th>Responsable</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {movements.map((m) => {
                                    const meta = movementTypeMeta(m.type);
                                    const beforeLabel = formatStockBalanceSide(
                                      m.mode_before,
                                      m.units_before,
                                    );
                                    const afterLabel = formatStockBalanceSide(
                                      m.mode_after,
                                      m.units_after,
                                    );

                                    return (
                                      <tr key={m.id}>
                                        <td data-label="Fecha" style={{ whiteSpace: 'nowrap', fontSize: 13 }}>
                                          {formatServerDateTime(m.created_at)}
                                        </td>

                                        <td data-label="Movimiento">
                                          <div>
                                          <span className={`mj-badge ${meta.badgeClass}`}>
                                            {meta.label}
                                          </span>
                                          <div
                                            style={{
                                              fontSize: 12,
                                              color: 'var(--mj-ink-muted)',
                                              marginTop: 3,
                                            }}
                                          >
                                            {meta.origin}
                                            {m.sale_id !== null && (
                                              <>
                                                {' · '}
                                                <button
                                                  type="button"
                                                  style={{
                                                    border: 0,
                                                    background: 'transparent',
                                                    padding: 0,
                                                    color: 'var(--cb-primary)',
                                                    fontWeight: 800,
                                                    cursor: 'pointer',
                                                    textDecoration: 'underline',
                                                  }}
                                                  onClick={() => {
                                                    setHighlightedSaleId(m.sale_id);
                                                    setHistoryTab('sales');
                                                  }}
                                                >
                                                  Venta #{m.sale_id}
                                                </button>
                                              </>
                                            )}
                                          </div>
                                          </div>
                                        </td>

                                        <td data-label="Cantidad">
                                          {m.delta_units !== null ? (
                                            <span
                                              className={
                                                m.delta_units > 0
                                                  ? 'mj-delta-pos'
                                                  : m.delta_units < 0
                                                    ? 'mj-delta-neg'
                                                    : undefined
                                              }
                                            >
                                              {m.delta_units > 0
                                                ? `+${m.delta_units} u.`
                                                : `${m.delta_units} u.`}
                                            </span>
                                          ) : m.type === 'sale' && m.quantity_units !== null ? (
                                            <span className="mj-delta-neg">
                                              {m.quantity_units} u. vendidas
                                            </span>
                                          ) : m.mode_after === 'unlimited' ? (
                                            <span style={{ fontWeight: 700 }}>Pasa a ilimitado</span>
                                          ) : m.quantity_units !== null ? (
                                            <span style={{ fontWeight: 700 }}>
                                              Fijado en {m.quantity_units} u.
                                            </span>
                                          ) : (
                                            '—'
                                          )}
                                        </td>

                                        <td data-label="Stock" style={{ fontSize: 13, fontWeight: 700 }}>
                                          {beforeLabel} → {afterLabel}
                                        </td>

                                        <td data-label="Motivo">{m.reason}</td>

                                        <td data-label="Responsable" style={{ fontSize: 13 }}>
                                          {resolveUserLabel(m.user_id, m.user_name)}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>

                            {movementsLastPage > 1 && (
                              <div className="mj-pagination">
                                <span>
                                  Página {movementsPage} de {movementsLastPage}
                                </span>
                                <div className="mj-pagination-controls">
                                  <button
                                    type="button"
                                    className="mj-btn mj-btn-ghost mj-btn-sm"
                                    disabled={movementsPage <= 1}
                                    onClick={() =>
                                      void loadProductHistoryPages(
                                        activeBranch.id,
                                        selectedProductMeta.productId,
                                        movementsPage - 1,
                                        salesPage,
                                        modeChangesPage,
                                      )
                                    }
                                  >
                                    Anterior
                                  </button>
                                  <button
                                    type="button"
                                    className="mj-btn mj-btn-ghost mj-btn-sm"
                                    disabled={movementsPage >= movementsLastPage}
                                    onClick={() =>
                                      void loadProductHistoryPages(
                                        activeBranch.id,
                                        selectedProductMeta.productId,
                                        movementsPage + 1,
                                        salesPage,
                                        modeChangesPage,
                                      )
                                    }
                                  >
                                    Siguiente
                                  </button>
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </>
                    ) : historyTab === 'sales' ? (
                      <>
                        {sales.length === 0 ? (
                          <div className="mj-empty-state" style={{ padding: '24px 16px' }}>
                            <p style={{ marginBottom: 0 }}>
                              Este producto todavía no tiene ventas en {activeBranch.name}.
                            </p>
                          </div>
                        ) : (
                          <>
                            <div className="mj-table-wrap">
                              <table className="mj-table mj-stack-table">
                                <thead>
                                  <tr>
                                    <th>Venta</th>
                                    <th>Caja</th>
                                    <th>Producto vendido</th>
                                    <th>Unidades</th>
                                    <th>Importe</th>
                                    <th>Vendió</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {sales.map((s) => {
                                    const isHighlighted = highlightedSaleId === s.sale_id;
                                    return (
                                      <tr
                                        key={s.sale_line_id}
                                        style={
                                          isHighlighted
                                            ? { background: 'var(--cb-blue-soft)' }
                                            : undefined
                                        }
                                      >
                                        <td data-label="Venta">
                                          <div>
                                          <span className="mj-badge mj-badge-info">
                                            Venta #{s.sale_id}
                                          </span>
                                          <div
                                            style={{
                                              fontSize: 12,
                                              color: 'var(--mj-ink-muted)',
                                              marginTop: 3,
                                            }}
                                          >
                                            {formatServerDateTime(s.created_at)}
                                          </div>
                                          </div>
                                        </td>

                                        <td data-label="Caja" style={{ fontSize: 13 }}>
                                          <div>
                                          <div style={{ fontWeight: 700 }}>
                                            {s.register_name ?? resolveRegisterLabel(s.register_id)}
                                          </div>
                                          <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                                            {s.payment_method === 'cash'
                                              ? 'Efectivo'
                                              : s.payment_method === 'card'
                                                ? 'Tarjeta'
                                                : s.payment_method === 'qr'
                                                  ? 'QR'
                                                  : s.payment_method === 'mixed'
                                                    ? 'Mixto'
                                                    : s.payment_method}
                                          </div>
                                          </div>
                                        </td>

                                        <td data-label="Producto vendido">
                                          <div>
                                          <span className="mj-sku-pill" title={s.sku}>{s.sku}</span>
                                          <div style={{ fontSize: 12.5, marginTop: 2 }}>
                                            {s.name}
                                          </div>
                                          </div>
                                        </td>

                                        <td data-label="Unidades" style={{ fontWeight: 800 }}>{s.units} u.</td>

                                        <td data-label="Importe">
                                          <div>
                                          <div style={{ fontWeight: 800 }}>
                                            {formatCentsToBolivianos(s.subtotal_cents)}
                                          </div>
                                          <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                                            {formatCentsToBolivianos(s.unit_price_cents)} c/u
                                          </div>
                                          </div>
                                        </td>

                                        <td data-label="Vendió" style={{ fontSize: 13 }}>
                                          {resolveUserLabel(s.user_id, s.user_name)}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>

                            {salesLastPage > 1 && (
                              <div className="mj-pagination">
                                <span>
                                  Página {salesPage} de {salesLastPage}
                                </span>
                                <div className="mj-pagination-controls">
                                  <button
                                    type="button"
                                    className="mj-btn mj-btn-ghost mj-btn-sm"
                                    disabled={salesPage <= 1}
                                    onClick={() =>
                                      void loadProductHistoryPages(
                                        activeBranch.id,
                                        selectedProductMeta.productId,
                                        movementsPage,
                                        salesPage - 1,
                                        modeChangesPage,
                                      )
                                    }
                                  >
                                    Anterior
                                  </button>
                                  <button
                                    type="button"
                                    className="mj-btn mj-btn-ghost mj-btn-sm"
                                    disabled={salesPage >= salesLastPage}
                                    onClick={() =>
                                      void loadProductHistoryPages(
                                        activeBranch.id,
                                        selectedProductMeta.productId,
                                        movementsPage,
                                        salesPage + 1,
                                        modeChangesPage,
                                      )
                                    }
                                  >
                                    Siguiente
                                  </button>
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </>
                    ) : (
                      /* PESTAÑA 3: BITÁCORA DE MODALIDAD (sin sumar con movements) */
                      <>
                        {modeChanges.length === 0 ? (
                          <div className="mj-empty-state" style={{ padding: '24px 16px' }}>
                            <p style={{ marginBottom: 0 }}>
                              Este producto no tiene cambios de control de stock en {activeBranch.name}.
                            </p>
                          </div>
                        ) : (
                          <>
                            <div className="mj-table-wrap">
                              <table className="mj-table mj-stack-table">
                                <thead>
                                  <tr>
                                    <th>Fecha</th>
                                    <th>Cambio</th>
                                    <th>Unidades contadas</th>
                                    <th>Responsable</th>
                                    <th>Registro</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {modeChanges.map((mc) => {
                                    const sig = `${mc.user_id}|${mc.previous_mode}|${mc.new_mode}|${mc.physical_units ?? 'null'}|${mc.created_at}`;
                                    const alsoInMovements =
                                      modeChangeSignaturesInMovements.has(sig);

                                    return (
                                      <tr key={mc.id}>
                                        <td data-label="Fecha" style={{ whiteSpace: 'nowrap', fontSize: 13 }}>
                                          {formatServerDateTime(mc.created_at)}
                                        </td>

                                        <td data-label="Cambio" style={{ fontWeight: 700 }}>
                                          {mc.previous_mode === 'controlled'
                                            ? 'Controlado'
                                            : 'Ilimitado'}{' '}
                                          →{' '}
                                          {mc.new_mode === 'controlled'
                                            ? 'Controlado'
                                            : 'Ilimitado'}
                                        </td>

                                        <td data-label="Unidades contadas">
                                          {mc.new_mode === 'unlimited' ||
                                          mc.physical_units === null ? (
                                            <span style={{ color: 'var(--mj-ink-muted)' }}>No aplica</span>
                                          ) : (
                                            <span style={{ fontWeight: 800 }}>
                                              {mc.physical_units} u.
                                            </span>
                                          )}
                                        </td>

                                        <td data-label="Responsable" style={{ fontSize: 13 }}>
                                          {resolveUserLabel(mc.user_id, mc.user_name)}
                                        </td>

                                        <td data-label="Registro">
                                          {alsoInMovements ? (
                                            <span className="mj-badge mj-badge-neutral">
                                              También en Movimientos
                                            </span>
                                          ) : (
                                            <span className="mj-badge mj-badge-info">
                                              Registro anterior
                                            </span>
                                          )}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>

                            {modeChangesLastPage > 1 && (
                              <div className="mj-pagination">
                                <span>
                                  Página {modeChangesPage} de {modeChangesLastPage}
                                </span>
                                <div className="mj-pagination-controls">
                                  <button
                                    type="button"
                                    className="mj-btn mj-btn-ghost mj-btn-sm"
                                    disabled={modeChangesPage <= 1}
                                    onClick={() =>
                                      void loadProductHistoryPages(
                                        activeBranch.id,
                                        selectedProductMeta.productId,
                                        movementsPage,
                                        salesPage,
                                        modeChangesPage - 1,
                                      )
                                    }
                                  >
                                    Anterior
                                  </button>
                                  <button
                                    type="button"
                                    className="mj-btn mj-btn-ghost mj-btn-sm"
                                    disabled={modeChangesPage >= modeChangesLastPage}
                                    onClick={() =>
                                      void loadProductHistoryPages(
                                        activeBranch.id,
                                        selectedProductMeta.productId,
                                        movementsPage,
                                        salesPage,
                                        modeChangesPage + 1,
                                      )
                                    }
                                  >
                                    Siguiente
                                  </button>
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TABLA PRINCIPAL DE INVENTARIO POR SUCURSAL.
              La cajera llega aquí desde Productos para ver un producto: la lista ya la tiene allí. */}
          {embedded || (!canManageStock && selectedProductMeta) ? null : !activeBranch ? (
            <div className="mj-card mj-empty-state">
              <BranchIcon size={28} />
              <h3>Elige una sucursal</h3>
              <p>Selecciona arriba la sucursal cuyo inventario quieres revisar.</p>
            </div>
          ) : (
          <div className="mj-card">
            <div className="mj-card-header">
              <h2 className="mj-card-title">
                Inventario en {activeBranch.name}
                <span className="mj-inv-count">
                  {total} {total === 1 ? 'producto' : 'productos'}
                </span>
              </h2>
            </div>

            <form className="mj-toolbar mj-inv-toolbar" onSubmit={handleSearchSubmit} noValidate>
              <div className="mj-toolbar-search">
                <input
                  type="search"
                  className="mj-input"
                  placeholder="Buscar por SKU o nombre"
                  aria-label="Buscar producto en inventario"
                  maxLength={255}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
              </div>


              {appliedQuery !== '' && (
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost"
                  onClick={handleClearSearch}
                  disabled={loadingInventory}
                >
                  Limpiar
                </button>
              )}

              <select
                className="mj-select"
                aria-label="Filtrar por control de stock"
                value={modeFilter}
                onChange={(e) => handleModeFilterChange(e.target.value as InventoryModeFilter)}
              >
                <option value="all">Todo el stock</option>
                <option value="controlled">Controlado</option>
                <option value="unlimited">Ilimitado</option>
                <option value="unconfigured">Sin configurar</option>
              </select>

              <select
                className="mj-select"
                aria-label="Productos por página"
                value={perPage}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setPerPage(next);
                  if (selectedBranchId !== null) {
                    void fetchInventoryPage(selectedBranchId, appliedQuery, modeFilter, 1, next);
                  }
                }}
              >
                <option value={10}>10 por página</option>
                <option value={25}>25 por página</option>
                <option value={50}>50 por página</option>
                <option value={100}>100 por página</option>
              </select>
            </form>

            {loadingInventory ? (
              <div className="mj-empty-state">
                <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
                <p>Cargando inventario…</p>
              </div>
            ) : items.length === 0 ? (
              <div className="mj-empty-state">
                <InventoryIcon size={28} />
                <h3>No hay productos con estos filtros</h3>
                <p>Cambia el filtro o limpia la búsqueda.</p>
              </div>
            ) : (
              <>
                <div className="mj-table-wrap">
                  <table className="mj-table mj-stack-table mj-inv-table">
                    <thead>
                      <tr>
                        <th style={{ width: 56 }}>
                          <span className="mj-sr-only">Foto</span>
                        </th>
                        <th>Producto</th>
                        {canManageStock && <th>Estado</th>}
                        <th>Stock</th>
                        <th style={{ textAlign: 'right' }}>
                          <span className="mj-sr-only">Acciones</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item) => {
                        const isSelected = selectedProductMeta?.productId === item.product_id;
                        const thumbUrl = (item as InventoryItemWithImages).image_urls?.[0] ?? null;
                        return (
                          <tr
                            key={item.product_id}
                            className={isSelected ? 'is-selected' : undefined}
                          >
                            <td className="mj-inv-thumb-cell" data-label="">
                              <ProductThumb url={thumbUrl} name={item.name} />
                            </td>

                            <td className="is-stack-title" data-label="">
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 800, color: 'var(--mj-ink)' }}>{item.name}</div>
                                <span className="mj-sku-pill" title={item.sku} style={{ marginTop: 3 }}>
                                  {item.sku}
                                </span>
                              </div>
                            </td>

                            {canManageStock && (
                              <td data-label="Estado">
                                <span
                                  className={`mj-badge ${
                                    item.active ? 'mj-badge-success' : 'mj-badge-neutral'
                                  }`}
                                >
                                  {item.active ? 'Activo' : 'Inactivo'}
                                </span>
                              </td>
                            )}

                            <td data-label="Stock">
                              <InventoryStockBadge stock={item} />
                            </td>

                            <td className="is-stack-actions" style={{ textAlign: 'right' }}>
                              <div className="mj-row-actions">
                                <button
                                  type="button"
                                  className={`mj-btn ${
                                    isSelected ? 'mj-btn-primary' : 'mj-btn-secondary'
                                  } mj-btn-sm`}
                                  aria-label={`Ver stock de ${item.name}`}
                                  onClick={() => {
                                    if (!activeBranch) return;
                                    if (
                                      hasUnsavedMovement &&
                                      selectedProductMeta?.productId !== item.product_id &&
                                      typeof window.confirm === 'function' &&
                                      !window.confirm('Tienes un movimiento sin guardar. ¿Descartarlo y abrir otro producto?')
                                    ) {
                                      return;
                                    }
                                    setMvQuantityInput('');
                                    setMvReason('');
                                    setCfgReason('');
                                    setChgReason('');
                                    mvSlotRef.current = null;
                                    void openProductDetail(activeBranch.id, {
                                      productId: item.product_id,
                                      sku: item.sku,
                                      name: item.name,
                                      active: item.active,
                                    });
                                    window.requestAnimationFrame(() =>
                                      panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }),
                                    );
                                  }}
                                >
                                  <InventoryIcon size={16} />
                                  <span>Ver stock</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="mj-pagination">
                  <div>
                    Página <strong>{page}</strong> de <strong>{lastPage}</strong>
                  </div>
                  <div className="mj-pagination-controls">
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm"
                      disabled={page <= 1 || loadingInventory}
                      onClick={() =>
                        selectedBranchId !== null &&
                        void fetchInventoryPage(
                          selectedBranchId,
                          appliedQuery,
                          modeFilter,
                          page - 1,
                          perPage,
                        )
                      }
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm"
                      disabled={page >= lastPage || loadingInventory}
                      onClick={() =>
                        selectedBranchId !== null &&
                        void fetchInventoryPage(
                          selectedBranchId,
                          appliedQuery,
                          modeFilter,
                          page + 1,
                          perPage,
                        )
                      }
                    >
                      Siguiente
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
          )}
        </>
      )}
    </div>
  );
}
