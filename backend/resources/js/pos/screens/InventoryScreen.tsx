import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  changeProductBranchStockMode,
  configureProductBranchStock,
  createProductInventoryMovement,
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
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BranchIcon,
  InventoryIcon,
  LinkBranchIcon,
  RefreshIcon,
  SearchIcon,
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
import { formatCentsToBolivianos } from '../utils/money';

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
}

type HistoryTab = 'movements' | 'sales' | 'mode-changes';

function parseStrictInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function formatDateTime(isoOrSql: string): string {
  if (!isoOrSql) return '—';
  const normalized = isoOrSql.includes('T') ? isoOrSql : isoOrSql.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return isoOrSql;
  return d.toLocaleString('es-BO', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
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
        label: 'Configuración inicial',
        origin: 'Apertura de inventario',
        badgeClass: 'mj-badge-purple',
      };
    case 'entry':
      return {
        label: 'Entrada',
        origin: 'Ingreso manual',
        badgeClass: 'mj-badge-teal',
      };
    case 'adjustment':
      return {
        label: 'Ajuste',
        origin: 'Ajuste manual',
        badgeClass: 'mj-badge-gold',
      };
    case 'count':
      return {
        label: 'Conteo físico',
        origin: 'Arqueo de estantería',
        badgeClass: 'mj-badge-purple',
      };
    case 'mode_change':
      return {
        label: 'Cambio de modalidad',
        origin: 'Configuración de modalidad',
        badgeClass: 'mj-badge-pink',
      };
    case 'sale':
      return {
        label: 'Venta',
        origin: 'Punto de venta (POS)',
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
}: InventoryScreenProps) {
  const isAdmin = user.role === 'admin';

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
  const [mvReason, setMvReason] = useState('');
  const [mvSaving, setMvSaving] = useState(false);
  const [mvFieldErrors, setMvFieldErrors] = useState<Record<string, string[]>>({});

  // Formulario 3: Cambiar modalidad (PUT /mode)
  const [chgUnitsInput, setChgUnitsInput] = useState('0');
  const [chgReason, setChgReason] = useState('');
  const [chgSaving, setChgSaving] = useState(false);
  const [chgFieldErrors, setChgFieldErrors] = useState<Record<string, string[]>>({});

  const resolveUserLabel = useCallback(
    (userId: number): string => {
      if (userId === user.id) {
        return `${user.name} (Tú · #${userId})`;
      }
      const found = userNamesById.get(userId);
      return found ? `${found} (#${userId})` : `Usuario #${userId}`;
    },
    [user.id, user.name, userNamesById],
  );

  const resolveRegisterLabel = useCallback(
    (registerId: number): string => {
      const found = registerNamesById.get(registerId);
      return found ? `${found} (#${registerId})` : `Caja #${registerId}`;
    },
    [registerNamesById],
  );

  const loadBranchRegistersLookup = useCallback(async (branchId: number) => {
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
  }, []);

  const fetchInventoryPage = useCallback(
    async (
      branchId: number,
      q: string,
      filter: InventoryModeFilter,
      targetPage: number,
      targetPerPage: number,
    ) => {
      setLoadingInventory(true);
      setPageError(null);
      try {
        const res = await listBranchInventory({
          branchId,
          q,
          mode: filter === 'all' ? undefined : filter,
          page: targetPage,
          perPage: targetPerPage,
        });
        setItems(res.data);
        setPage(res.current_page);
        setTotal(res.total);
        setLastPage(Math.max(1, res.last_page));
      } catch (err) {
        setItems([]);
        if (err instanceof ApiError) {
          setPageError(err.message);
        } else {
          setPageError('No fue posible consultar el inventario de la sucursal.');
        }
      } finally {
        setLoadingInventory(false);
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

      if (isAdmin) {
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

      if (assigned.length > 1) {
        setSelectedBranchId(null);
        setItems([]);
        setPageError('Hay varias sucursales asignadas; selecciona una y solicita su revisión al administrador.');
        return;
      }

      const ws = workstationRef.current;
      const chosenBranchId =
        (initialTarget && assigned.some((b) => b.id === initialTarget.branchId)
          ? initialTarget.branchId
          : null) ??
        (ws && assigned.some((b) => b.id === ws.branchId) ? ws.branchId : null) ??
        assigned[0].id;

      setSelectedBranchId(chosenBranchId);
      await Promise.all([
        fetchInventoryPage(chosenBranchId, '', 'all', 1, 25),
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
    fetchInventoryPage,
    initialTarget,
    isAdmin,
    loadBranchRegistersLookup,
    onConsumeInitialTarget,
    openProductDetail,
  ]);

  useEffect(() => {
    void loadInitialContext();
  }, [loadInitialContext]);

  const activeBranch = branches.find((b) => b.id === selectedBranchId) ?? null;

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

  function handleSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (selectedBranchId === null) return;
    setAppliedQuery(searchInput);
    setPage(1);
    void fetchInventoryPage(selectedBranchId, searchInput, modeFilter, 1, perPage);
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
    setDetailSuccess(message);
    setPageSuccess(message);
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
      localErrors.reason = ['El motivo de la configuración inicial es obligatorio.'];
    } else if (trimmedReason.length > 255) {
      localErrors.reason = ['El motivo no debe superar los 255 caracteres.'];
    }

    let parsedUnits = 0;
    if (cfgMode === 'controlled') {
      const val = parseStrictInt(cfgUnitsInput);
      if (val === null || val < 0 || val > MAX_INVENTORY_UNITS) {
        localErrors.physical_units = [
          `Ingresa un conteo físico entero entre 0 y ${MAX_INVENTORY_UNITS.toLocaleString('es-BO')}.`,
        ];
      } else {
        parsedUnits = val;
      }
    }

    if (Object.keys(localErrors).length > 0) {
      setCfgFieldErrors(localErrors);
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
          ? `Inventario inicial configurado como Controlado con ${parsedUnits} unidades.`
          : 'Inventario inicial configurado en modalidad Ilimitado.',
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
      localErrors.reason = ['Indica el motivo del movimiento para auditoría.'];
    } else if (trimmedReason.length > 255) {
      localErrors.reason = ['El motivo no debe superar los 255 caracteres.'];
    }

    const qty = parseStrictInt(mvQuantityInput);
    const currentUnits = stockState.units ?? 0;

    if (qty === null) {
      localErrors.quantity = ['Ingresa un número entero exacto de unidades.'];
    } else if (mvType === 'entry' && (qty < 1 || qty > MAX_INVENTORY_UNITS)) {
      localErrors.quantity = ['La entrada debe ser un entero positivo mayor o igual a 1.'];
    } else if (mvType === 'adjustment' && (qty === 0 || Math.abs(qty) > MAX_INVENTORY_UNITS)) {
      localErrors.quantity = [
        'El ajuste debe ser un entero distinto de cero (ej. +3 o -2).',
      ];
    } else if (mvType === 'adjustment' && currentUnits + qty < 0) {
      localErrors.quantity = [
        `El ajuste dejaría el stock en negativo (${currentUnits + qty}). Saldo actual: ${currentUnits} u.`,
      ];
    } else if (mvType === 'count' && (qty < 0 || qty > MAX_INVENTORY_UNITS)) {
      localErrors.quantity = ['El conteo físico debe ser un entero mayor o igual a 0.'];
    }

    if (Object.keys(localErrors).length > 0 || qty === null) {
      setMvFieldErrors(localErrors);
      return;
    }

    setMvSaving(true);
    try {
      await createProductInventoryMovement(selectedBranchId, selectedProductMeta.productId, {
        type: mvType,
        quantity: qty,
        reason: trimmedReason,
      });
      setMvQuantityInput('');
      setMvReason('');
      const actionLabel =
        mvType === 'entry'
          ? `Entrada de +${qty} unidades registrada`
          : mvType === 'adjustment'
            ? `Ajuste de ${qty > 0 ? `+${qty}` : qty} unidades registrado`
            : `Conteo físico establecido en ${qty} unidades`;
      await refreshAfterMutation(`${actionLabel}.`);
    } catch (err) {
      if (err instanceof ApiError) {
        setDetailError(err.message);
        setMvFieldErrors(err.fieldErrors);
      } else {
        setDetailError('No fue posible registrar el movimiento de inventario.');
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
      localErrors.reason = ['El motivo del cambio de modalidad es obligatorio.'];
    } else if (trimmedReason.length > 255) {
      localErrors.reason = ['El motivo no debe superar los 255 caracteres.'];
    }

    let parsedUnits = 0;
    if (nextMode === 'controlled') {
      const val = parseStrictInt(chgUnitsInput);
      if (val === null || val < 0 || val > MAX_INVENTORY_UNITS) {
        localErrors.physical_units = [
          'Para pasar a Controlado es obligatorio indicar el conteo físico actual (>= 0).',
        ];
      } else {
        parsedUnits = val;
      }
    }

    if (Object.keys(localErrors).length > 0) {
      setChgFieldErrors(localErrors);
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
      await refreshAfterMutation(
        nextMode === 'controlled'
          ? `Modalidad cambiada a Controlado con conteo físico de ${parsedUnits} unidades.`
          : 'Modalidad cambiada a Ilimitado.',
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setDetailError(err.message);
        setChgFieldErrors(err.fieldErrors);
      } else {
        setDetailError('No fue posible cambiar la modalidad de inventario.');
      }
    } finally {
      setChgSaving(false);
    }
  }

  // Vista previa de unidades resultantes en formulario de movimiento controlado
  const previewResultUnits = useMemo(() => {
    if (!stockState?.configured || stockState.mode !== 'controlled') return null;
    const qty = parseStrictInt(mvQuantityInput);
    if (qty === null) return null;
    const curr = stockState.units ?? 0;
    if (mvType === 'count') return qty;
    return curr + qty;
  }, [mvQuantityInput, mvType, stockState]);

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">Operación · Control de Existencias</div>
          <h1 className="mj-page-title">Inventario por sucursal</h1>
          <p className="mj-page-subtitle">
            {isAdmin
              ? 'Consulta existencias por tienda, configura productos nuevos, registra entradas, ajustes o conteos físicos con motivo y audita el historial.'
              : 'Consulta el estado de inventario (Controlado, Ilimitado o Sin configurar) y el historial de movimientos y ventas en tus sucursales asignadas.'}
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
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
        </div>
      </div>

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
          <h3>Sin sucursales asignadas para consultar inventario</h3>
          {isAdmin ? (
            <>
              <p>
                Todas las rutas de inventario por sucursal requieren que el usuario —incluido el
                administrador— esté asignado explícitamente a la sucursal.
              </p>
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
              Solicita al administrador que asigne tu cuenta a tu sucursal de trabajo para consultar
              el inventario.
            </p>
          )}
        </div>
      ) : (
        <>
          {/* SELECTOR DE SUCURSAL */}
          <div className="mj-branch-tabs" role="tablist" aria-label="Sucursales asignadas" style={{ display: branches.length === 1 ? 'none' : undefined }}>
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
              className="mj-card"
              style={{
                marginBottom: 22,
                borderColor: 'var(--mj-purple)',
                boxShadow: 'var(--mj-shadow-md)',
              }}
              aria-label={`Inventario de ${selectedProductMeta.name}`}
            >
              <div className="mj-card-header">
                <div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <span className="mj-sku-pill">SKU: {selectedProductMeta.sku}</span>
                    <span className="mj-badge mj-badge-purple">
                      Sucursal: {activeBranch.name}
                    </span>
                    {!selectedProductMeta.active && (
                      <span className="mj-badge mj-badge-red">Producto inactivo</span>
                    )}
                  </div>
                  <h2 className="mj-card-title" style={{ fontSize: 21, marginTop: 8 }}>
                    {selectedProductMeta.name}
                  </h2>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className="mj-btn mj-btn-ghost mj-btn-sm"
                    onClick={() =>
                      void openProductDetail(activeBranch.id, selectedProductMeta, false)
                    }
                    disabled={loadingDetail || loadingHistory}
                  >
                    <RefreshIcon />
                    <span>Refrescar estado</span>
                  </button>
                  <button
                    type="button"
                    className="mj-btn mj-btn-ghost mj-btn-sm"
                    onClick={() => {
                      setSelectedProductMeta(null);
                      setStockState(null);
                    }}
                  >
                    Cerrar panel ✕
                  </button>
                </div>
              </div>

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
                  <p>Consultando estado actual e historial...</p>
                </div>
              ) : (
                <>
                  {/* RESUMEN ACTUAL DEL STOCK (sin inventar cantidad en Ilimitado o Sin configurar) */}
                  <div className="mj-detail-grid" style={{ marginTop: 0 }}>
                    <div className="mj-detail-box">
                      <div className="mj-detail-box-label">Estado de configuración</div>
                      <div className="mj-detail-box-value">
                        {stockState.configured ? 'Configurado en sucursal' : 'Sin configurar'}
                      </div>
                    </div>

                    <div className="mj-detail-box">
                      <div className="mj-detail-box-label">Modalidad actual</div>
                      <div className="mj-detail-box-value">
                        {!stockState.configured
                          ? 'Sin modalidad asignada'
                          : stockState.mode === 'unlimited'
                            ? 'Ilimitado'
                            : 'Stock controlado'}
                      </div>
                    </div>

                    <div className="mj-detail-box">
                      <div className="mj-detail-box-label">Disponibilidad actual</div>
                      <div style={{ marginTop: 6 }}>
                        <InventoryStockBadge stock={stockState} showHint />
                      </div>
                    </div>
                  </div>

                  {/* OPERACIONES DE ESCRITURA (SOLO ADMIN ASIGNADO) */}
                  {!isAdmin ? (
                    <FeedbackBanner
                      kind="info"
                      message="Modo de consulta: como Cajera puedes verificar la disponibilidad y auditar los movimientos y ventas históricas. La configuración, entradas, ajustes y conteos están reservados a administradores asignados a la sucursal."
                    />
                  ) : !stockState.configured ? (
                    /* FORMULARIO CONFIGURAR INVENTARIO INICIAL */
                    <div className="mj-form-section" style={{ marginBottom: 18 }}>
                      <h3 className="mj-form-section-title">
                        Configurar inventario inicial en {activeBranch.name}
                      </h3>
                      <p className="mj-field-hint" style={{ marginTop: 0, marginBottom: 12 }}>
                        Este producto aún no tiene inventario configurado en esta sucursal y no se
                        puede vender hasta elegir su modalidad inicial.
                      </p>

                      <form className="mj-form-grid" onSubmit={handleConfigureSubmit} noValidate>
                        <div className="mj-form-row-2">
                          <div className="mj-field">
                            <label className="mj-label" htmlFor="cfg-stock-mode">
                              Modalidad inicial *
                            </label>
                            <select
                              id="cfg-stock-mode"
                              className="mj-select"
                              value={cfgMode}
                              onChange={(e) => setCfgMode(e.target.value as StockMode)}
                              disabled={cfgSaving}
                            >
                              <option value="controlled">
                                Stock controlado (descuenta unidades al vender)
                              </option>
                              <option value="unlimited">
                                Ilimitado (sin tope físico de unidades)
                              </option>
                            </select>
                          </div>

                          {cfgMode === 'controlled' && (
                            <div className="mj-field">
                              <label className="mj-label" htmlFor="cfg-physical-units">
                                Conteo físico inicial (unidades) *
                              </label>
                              <input
                                id="cfg-physical-units"
                                type="number"
                                min={0}
                                step={1}
                                className={`mj-input ${
                                  cfgFieldErrors.physical_units ? 'has-error' : ''
                                }`}
                                value={cfgUnitsInput}
                                onChange={(e) => setCfgUnitsInput(e.target.value)}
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
                            Motivo de configuración *
                          </label>
                          <input
                            id="cfg-reason"
                            type="text"
                            className={`mj-input ${cfgFieldErrors.reason ? 'has-error' : ''}`}
                            placeholder="Ej. Conteo inicial de apertura en sucursal"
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
                            {cfgSaving ? 'Configurando...' : 'Confirmar configuración inicial'}
                          </button>
                        </div>
                      </form>
                    </div>
                  ) : (
                    /* FORMULARIOS PARA STOCK YA CONFIGURADO: MOVIMIENTOS + CAMBIO DE MODALIDAD */
                    <div className="mj-inventory-split">
                      {/* COLUMNA A: MOVIMIENTOS MANUALES (solo si es controlado) */}
                      <div className="mj-form-section">
                        <h3 className="mj-form-section-title">
                          Registrar entrada, ajuste o conteo físico
                        </h3>

                        {stockState.mode === 'unlimited' ? (
                          <div style={{ fontSize: 13.5, color: 'var(--mj-ink-secondary)' }}>
                            <p style={{ marginTop: 0 }}>
                              El producto está en modalidad <strong>Ilimitado</strong>. Mientras
                              permanezca ilimitado no tiene saldo numérico y el servidor no admite
                              entradas, ajustes ni conteos.
                            </p>
                            <p style={{ marginBottom: 0 }}>
                              Si deseas controlar existencias físicas, utiliza el panel contiguo
                              para cambiar a <strong>Stock controlado</strong> indicando el conteo
                              físico actual.
                            </p>
                          </div>
                        ) : (
                          <form className="mj-form-grid" onSubmit={handleMovementSubmit} noValidate>
                            <div className="mj-op-type-pills" role="radiogroup" aria-label="Tipo de movimiento">
                              <button
                                type="button"
                                className={`mj-op-pill ${mvType === 'entry' ? 'is-active' : ''}`}
                                onClick={() => {
                                  setMvType('entry');
                                  setMvFieldErrors({});
                                }}
                              >
                                + Entrada
                              </button>
                              <button
                                type="button"
                                className={`mj-op-pill ${
                                  mvType === 'adjustment' ? 'is-active' : ''
                                }`}
                                onClick={() => {
                                  setMvType('adjustment');
                                  setMvFieldErrors({});
                                }}
                              >
                                ± Ajuste
                              </button>
                              <button
                                type="button"
                                className={`mj-op-pill ${mvType === 'count' ? 'is-active' : ''}`}
                                onClick={() => {
                                  setMvType('count');
                                  setMvFieldErrors({});
                                }}
                              >
                                = Conteo físico
                              </button>
                            </div>

                            <div className="mj-field">
                              <label className="mj-label" htmlFor="mv-quantity">
                                {mvType === 'entry'
                                  ? 'Unidades que ingresan (entero >= 1) *'
                                  : mvType === 'adjustment'
                                    ? 'Diferencia firmada (ej. -2 por rotura o +3 por hallazgo) *'
                                    : 'Conteo físico total contado en estantería (>= 0) *'}
                              </label>
                              <input
                                id="mv-quantity"
                                type="number"
                                step={1}
                                className={`mj-input ${mvFieldErrors.quantity ? 'has-error' : ''}`}
                                placeholder={
                                  mvType === 'entry'
                                    ? 'Ej. 12'
                                    : mvType === 'adjustment'
                                      ? 'Ej. -2'
                                      : 'Ej. 25'
                                }
                                value={mvQuantityInput}
                                onChange={(e) => setMvQuantityInput(e.target.value)}
                                disabled={mvSaving}
                                required
                              />
                              {previewResultUnits !== null && (
                                <span
                                  className="mj-field-hint"
                                  style={{
                                    color:
                                      previewResultUnits < 0
                                        ? 'var(--mj-red)'
                                        : 'var(--mj-purple)',
                                    fontWeight: 700,
                                  }}
                                >
                                  Saldo actual: {stockState.units} u. → Saldo resultante estimado:{' '}
                                  {previewResultUnits} u.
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
                                Motivo del movimiento *
                              </label>
                              <input
                                id="mv-reason"
                                type="text"
                                className={`mj-input ${mvFieldErrors.reason ? 'has-error' : ''}`}
                                placeholder={
                                  mvType === 'entry'
                                    ? 'Ej. Recepción de mercadería proveedor'
                                    : mvType === 'adjustment'
                                      ? 'Ej. Baja por caja dañada'
                                      : 'Ej. Recuento físico semanal'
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

                            <div>
                              <button
                                type="submit"
                                className="mj-btn mj-btn-primary"
                                disabled={mvSaving}
                              >
                                {mvSaving ? 'Registrando...' : 'Guardar movimiento'}
                              </button>
                            </div>
                          </form>
                        )}
                      </div>

                      {/* COLUMNA B: CAMBIAR MODALIDAD */}
                      <div className="mj-form-section">
                        <h3 className="mj-form-section-title">
                          Cambiar modalidad (actual:{' '}
                          {stockState.mode === 'controlled' ? 'Controlado' : 'Ilimitado'})
                        </h3>

                        <form className="mj-form-grid" onSubmit={handleChangeModeSubmit} noValidate>
                          <p className="mj-field-hint" style={{ margin: 0 }}>
                            {stockState.mode === 'controlled'
                              ? 'Pasar a Ilimitado permitirá vender sin descontar un tope numérico de unidades (las unidades vendidas seguirán registrándose).'
                              : 'Pasar a Stock controlado exige registrar el conteo físico actual en tienda (puede ser 0 o más unidades).'}
                          </p>

                          {stockState.mode === 'unlimited' && (
                            <div className="mj-field">
                              <label className="mj-label" htmlFor="chg-physical-units">
                                Conteo físico obligatorio para activar Controlado *
                              </label>
                              <input
                                id="chg-physical-units"
                                type="number"
                                min={0}
                                step={1}
                                className={`mj-input ${
                                  chgFieldErrors.physical_units ? 'has-error' : ''
                                }`}
                                value={chgUnitsInput}
                                onChange={(e) => setChgUnitsInput(e.target.value)}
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
                              Motivo del cambio de modalidad *
                            </label>
                            <input
                              id="chg-reason"
                              type="text"
                              className={`mj-input ${chgFieldErrors.reason ? 'has-error' : ''}`}
                              placeholder={
                                stockState.mode === 'controlled'
                                  ? 'Ej. Mercadería de alta rotación sin control físico temporal'
                                  : 'Ej. Conteo físico completado en estantería'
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

                          <div>
                            <button
                              type="submit"
                              className="mj-btn mj-btn-secondary"
                              disabled={chgSaving}
                            >
                              {chgSaving
                                ? 'Cambiando modalidad...'
                                : stockState.mode === 'controlled'
                                  ? 'Cambiar a Ilimitado'
                                  : 'Cambiar a Stock controlado'}
                            </button>
                          </div>
                        </form>
                      </div>
                    </div>
                  )}

                  {/* HISTORIAL SEPARADO EN 3 VISTAS (sin sumar dos veces cambios de modalidad) */}
                  <div>
                    <h3 className="mj-card-title" style={{ fontSize: 17, marginBottom: 10 }}>
                      Historial y trazabilidad en {activeBranch.name}
                    </h3>

                    <div className="mj-subtabs" role="tablist" aria-label="Vistas históricas">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={historyTab === 'movements'}
                        className={`mj-subtab-btn ${historyTab === 'movements' ? 'is-active' : ''}`}
                        onClick={() => setHistoryTab('movements')}
                      >
                        <span>Movimientos / Kárdex</span>
                        <span className="mj-badge mj-badge-purple">{movementsTotal}</span>
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={historyTab === 'sales'}
                        className={`mj-subtab-btn ${historyTab === 'sales' ? 'is-active' : ''}`}
                        onClick={() => setHistoryTab('sales')}
                      >
                        <span>Ventas históricas</span>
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
                        <span>Bitácora de modalidad</span>
                        <span className="mj-badge mj-badge-neutral">{modeChangesTotal}</span>
                      </button>
                    </div>

                    {loadingHistory ? (
                      <div className="mj-empty-state">
                        <div className="mj-spinner" style={{ margin: '0 auto 10px' }} />
                        <p>Cargando registros históricos...</p>
                      </div>
                    ) : historyTab === 'movements' ? (
                      <>
                        {movements.length === 0 ? (
                          <div className="mj-empty-state" style={{ padding: '24px 16px' }}>
                            <p style={{ marginBottom: 0 }}>
                              No hay movimientos registrados desde la activación del módulo de
                              inventario. Si el producto tuvo ventas o cambios de modalidad en
                              etapas anteriores, consúltalos en las pestañas contiguas.
                            </p>
                          </div>
                        ) : (
                          <>
                            <div className="mj-table-wrap">
                              <table className="mj-table">
                                <thead>
                                  <tr>
                                    <th>Fecha</th>
                                    <th>Movimiento / Origen</th>
                                    <th>Variación / Cantidad</th>
                                    <th>Saldo (Antes → Después)</th>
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
                                        <td style={{ whiteSpace: 'nowrap', fontSize: 13 }}>
                                          {formatDateTime(m.created_at)}
                                        </td>

                                        <td>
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
                                            Origen: {meta.origin}
                                            {m.sale_id !== null && (
                                              <>
                                                {' · '}
                                                <button
                                                  type="button"
                                                  style={{
                                                    border: 0,
                                                    background: 'transparent',
                                                    padding: 0,
                                                    color: 'var(--mj-purple)',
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
                                        </td>

                                        <td>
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
                                            <span style={{ color: 'var(--mj-teal-ink)', fontWeight: 700 }}>
                                              Modalidad Ilimitado
                                            </span>
                                          ) : m.quantity_units !== null ? (
                                            <span style={{ fontWeight: 700 }}>
                                              Fijado en {m.quantity_units} u.
                                            </span>
                                          ) : (
                                            '—'
                                          )}
                                        </td>

                                        <td style={{ fontSize: 13, fontWeight: 700 }}>
                                          {beforeLabel} → {afterLabel}
                                        </td>

                                        <td>{m.reason}</td>

                                        <td style={{ fontSize: 13 }}>
                                          {resolveUserLabel(m.user_id)}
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
                              No se registran ventas históricas de este producto en{' '}
                              {activeBranch.name}.
                            </p>
                          </div>
                        ) : (
                          <>
                            <div className="mj-table-wrap">
                              <table className="mj-table">
                                <thead>
                                  <tr>
                                    <th>Venta / Fecha</th>
                                    <th>Caja y Sesión</th>
                                    <th>SKU / Nombre histórico</th>
                                    <th>Unidades</th>
                                    <th>Precio / Subtotal</th>
                                    <th>Responsable</th>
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
                                            ? { background: 'var(--mj-purple-soft)' }
                                            : undefined
                                        }
                                      >
                                        <td>
                                          <span className="mj-badge mj-badge-purple">
                                            Venta #{s.sale_id}
                                          </span>
                                          <div
                                            style={{
                                              fontSize: 12,
                                              color: 'var(--mj-ink-muted)',
                                              marginTop: 3,
                                            }}
                                          >
                                            {formatDateTime(s.created_at)}
                                          </div>
                                        </td>

                                        <td style={{ fontSize: 13 }}>
                                          <div style={{ fontWeight: 700 }}>
                                            {resolveRegisterLabel(s.register_id)}
                                          </div>
                                          <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                                            Sesión #{s.register_session_id} ·{' '}
                                            {s.payment_method === 'cash'
                                              ? 'Efectivo'
                                              : s.payment_method}
                                          </div>
                                        </td>

                                        <td>
                                          <span className="mj-sku-pill">{s.sku}</span>
                                          <div style={{ fontSize: 12.5, marginTop: 2 }}>
                                            {s.name}
                                          </div>
                                        </td>

                                        <td style={{ fontWeight: 800 }}>{s.units} u.</td>

                                        <td>
                                          <div style={{ fontWeight: 800 }}>
                                            {formatCentsToBolivianos(s.subtotal_cents)}
                                          </div>
                                          <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                                            Unit: {formatCentsToBolivianos(s.unit_price_cents)}
                                          </div>
                                        </td>

                                        <td style={{ fontSize: 13 }}>
                                          {resolveUserLabel(s.user_id)}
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
                        <FeedbackBanner
                          kind="info"
                          message="Nota de auditoría: esta pestaña consulta la tabla histórica de cambios de modalidad (incluidos registros previos al Sprint 03). Los cambios nuevos aparecen también en «Movimientos / Kárdex» como el mismo evento; por ello se consultan por separado y nunca se suman entre sí."
                        />

                        {modeChanges.length === 0 ? (
                          <div className="mj-empty-state" style={{ padding: '24px 16px' }}>
                            <p style={{ marginBottom: 0 }}>
                              No existen cambios de modalidad registrados para este producto en{' '}
                              {activeBranch.name}.
                            </p>
                          </div>
                        ) : (
                          <>
                            <div className="mj-table-wrap">
                              <table className="mj-table">
                                <thead>
                                  <tr>
                                    <th>Fecha</th>
                                    <th>Transición de modalidad</th>
                                    <th>Conteo físico registrado</th>
                                    <th>Responsable</th>
                                    <th>Correspondencia</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {modeChanges.map((mc) => {
                                    const sig = `${mc.user_id}|${mc.previous_mode}|${mc.new_mode}|${mc.physical_units ?? 'null'}|${mc.created_at}`;
                                    const alsoInMovements =
                                      modeChangeSignaturesInMovements.has(sig);

                                    return (
                                      <tr key={mc.id}>
                                        <td style={{ whiteSpace: 'nowrap', fontSize: 13 }}>
                                          {formatDateTime(mc.created_at)}
                                        </td>

                                        <td style={{ fontWeight: 700 }}>
                                          {mc.previous_mode === 'controlled'
                                            ? 'Controlado'
                                            : 'Ilimitado'}{' '}
                                          →{' '}
                                          {mc.new_mode === 'controlled'
                                            ? 'Controlado'
                                            : 'Ilimitado'}
                                        </td>

                                        <td>
                                          {mc.new_mode === 'unlimited' ||
                                          mc.physical_units === null ? (
                                            <span style={{ color: 'var(--mj-teal-ink)', fontWeight: 700 }}>
                                              Ilimitado (sin conteo numérico)
                                            </span>
                                          ) : (
                                            <span style={{ fontWeight: 800 }}>
                                              {mc.physical_units} u.
                                            </span>
                                          )}
                                        </td>

                                        <td style={{ fontSize: 13 }}>
                                          {resolveUserLabel(mc.user_id)}
                                        </td>

                                        <td>
                                          {alsoInMovements ? (
                                            <span className="mj-badge mj-badge-neutral">
                                              Mismo evento ya visible en Kárdex
                                            </span>
                                          ) : (
                                            <span className="mj-badge mj-badge-gold">
                                              Registro histórico previo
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

          {/* TABLA PRINCIPAL DE INVENTARIO POR SUCURSAL */}
          <div className="mj-card">
            <div className="mj-card-header">
              <h2 className="mj-card-title">
                Inventario en {activeBranch?.name ?? 'sucursal'} ({total})
              </h2>
            </div>

            <form className="mj-toolbar" onSubmit={handleSearchSubmit} noValidate>
              <div className="mj-toolbar-search">
                <input
                  type="search"
                  className="mj-input"
                  placeholder="Buscar por SKU o nombre del producto..."
                  aria-label="Buscar producto en inventario"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
              </div>

              <button type="submit" className="mj-btn mj-btn-primary" disabled={loadingInventory}>
                <SearchIcon />
                <span>Buscar</span>
              </button>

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
                style={{ width: 'auto', minWidth: 185 }}
                aria-label="Filtrar por modalidad de inventario"
                value={modeFilter}
                onChange={(e) => handleModeFilterChange(e.target.value as InventoryModeFilter)}
              >
                <option value="all">Todas las modalidades</option>
                <option value="controlled">Stock controlado</option>
                <option value="unlimited">Ilimitado</option>
                <option value="unconfigured">Sin configurar</option>
              </select>

              <select
                className="mj-select"
                style={{ width: 'auto', minWidth: 135 }}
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
                <p>Cargando inventario de {activeBranch?.name}...</p>
              </div>
            ) : items.length === 0 ? (
              <div className="mj-empty-state">
                <InventoryIcon size={28} />
                <h3>No se encontraron productos con estos filtros</h3>
                <p>Prueba cambiando la modalidad seleccionada o limpiando el texto buscado.</p>
              </div>
            ) : (
              <>
                <div className="mj-table-wrap">
                  <table className="mj-table">
                    <thead>
                      <tr>
                        <th>SKU</th>
                        <th>Producto</th>
                        {isAdmin && <th>Catálogo</th>}
                        <th>Modalidad</th>
                        <th>Existencias / Disponibilidad</th>
                        <th style={{ textAlign: 'right' }}>Gestión e historial</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item) => {
                        const isSelected = selectedProductMeta?.productId === item.product_id;
                        return (
                          <tr
                            key={item.product_id}
                            style={
                              isSelected ? { background: 'var(--mj-purple-soft)' } : undefined
                            }
                          >
                            <td>
                              <span className="mj-sku-pill">{item.sku}</span>
                            </td>

                            <td style={{ fontWeight: 800, color: 'var(--mj-ink)' }}>{item.name}</td>

                            {isAdmin && (
                              <td>
                                <span
                                  className={`mj-badge ${
                                    item.active ? 'mj-badge-teal' : 'mj-badge-red'
                                  }`}
                                >
                                  {item.active ? 'Activo' : 'Inactivo'}
                                </span>
                              </td>
                            )}

                            <td>
                              {!item.configured ? (
                                <span style={{ fontSize: 13, color: 'var(--mj-ink-muted)' }}>
                                  Sin configurar
                                </span>
                              ) : item.mode === 'unlimited' ? (
                                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--mj-teal-ink)' }}>
                                  Ilimitado
                                </span>
                              ) : (
                                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--mj-purple)' }}>
                                  Controlado
                                </span>
                              )}
                            </td>

                            <td>
                              <InventoryStockBadge stock={item} />
                            </td>

                            <td>
                              <div className="mj-row-actions">
                                <button
                                  type="button"
                                  className={`mj-btn ${
                                    isSelected ? 'mj-btn-primary' : 'mj-btn-secondary'
                                  } mj-btn-sm`}
                                  onClick={() =>
                                    activeBranch &&
                                    void openProductDetail(activeBranch.id, {
                                      productId: item.product_id,
                                      sku: item.sku,
                                      name: item.name,
                                      active: item.active,
                                    })
                                  }
                                >
                                  {isAdmin
                                    ? !item.configured
                                      ? 'Configurar / Kárdex'
                                      : 'Gestionar / Kárdex'
                                    : 'Ver Kárdex'}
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
                    Mostrando página <strong>{page}</strong> de <strong>{lastPage}</strong> ({total}{' '}
                    {total === 1 ? 'producto' : 'productos'})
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
        </>
      )}
    </div>
  );
}
