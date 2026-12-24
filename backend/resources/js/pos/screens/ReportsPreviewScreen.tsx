import { useRemembered } from '../utils/viewMemory';
import { SlidingMarker } from '../components/SlidingMarker';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  getAdminExchangeRates,
  getBranchCashReport,
  getBranchInventoryMovementsReport,
  getBranchProductsReport,
  getBranchStagnantProducts,
  getBranchSalesReport,
  listAdminUsers,
  listAssignedBranches,
  listBranchInventory,
  listBranchRegisters,
} from '../api/client';
import { ApiError } from '../api/errors';
import { useAdminBranch } from '../hooks/adminBranch';
import { DateField } from '../components/DateField';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { InventoryStockBadge } from '../components/ProductBadges';
import {
  BranchIcon,
  DownloadIcon,
  CashIcon,
  ChartBarIcon,
  InventoryIcon,
  PackageIcon,
  RefreshIcon,
} from '../components/Icons';
import type {
  AdminUser,
  AppScreen,
  Branch,
  BranchCashReportResponse,
  BranchInventoryItem,
  BranchInventoryMovementsReportResponse,
  BranchProductsReportResponse,
  BranchSalesReportResponse,
  CashReportBucketSummary,
  CashReportClosingSummary,
  CashReportEventType,
  InventoryModeFilter,
  InventoryMovementType,
  MeResponse,
  PaginatedResponse,
  PosRegister,
  SelectedWorkstation,
  StockMode,
} from '../types/api';
import { formatCentsToBolivianos, formatUnits } from '../utils/money';
import { useLiveSearch } from '../hooks/useLiveSearch';
import { bsCentsToUsdCents, formatBsAsUsd } from '../utils/reportCurrency';
import { StagnantProducts } from '../components/StagnantProducts';
import { formatServerDate, formatServerDateTime } from '../utils/datetime';
import { downloadXlsx, type SheetColumn } from '../utils/xlsx';
import {
  getTodayUtcDateString,
  getUtcDateDaysAgo,
  validateUtcReportPeriod,
} from '../utils/reportDates';

/** Valida el período con mensajes de negocio: sin fechas futuras, desde ≤ hasta, máximo un año. */
function validatePeriod(from: string, to: string, today: string): string | null {
  if (!from || !to) return 'Elige las dos fechas del período.';
  if (from > today || to > today) return 'No se pueden elegir fechas futuras.';
  if (from > to) return 'La fecha «Desde» debe ser anterior o igual a «Hasta».';
  const check = validateUtcReportPeriod(from, to);
  if (!check.valid) {
    if (check.inclusiveDays !== null && check.inclusiveDays > 366) {
      return 'Elige un período de hasta un año (366 días).';
    }
    return 'Revisa las fechas del período.';
  }
  return null;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** 20,000 filas por archivo: alcanza para un año y no bloquea el equipo. */
const EXPORT_MAX_PAGES = 200;

type ReportTab = 'sales' | 'products' | 'cash' | 'inventory' | 'inventory-movements';

interface ReportsPreviewScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  onNavigate: (screen: AppScreen) => void;
  /** Abre directo en los cierres de caja (desde «Por atender» del Panel). */
  showClosings?: boolean;
}

const CASH_EVENT_LABELS: Record<CashReportEventType, string> = {
  opening: 'Apertura de caja',
  cash_sale: 'Venta en efectivo',
  card_sale: 'Venta con tarjeta',
  qr_sale: 'Venta por QR',
  in: 'Ingreso de efectivo',
  out: 'Egreso de efectivo',
  closing: 'Cierre de caja',
};

const INVENTORY_MOVEMENT_LABELS: Record<InventoryMovementType, string> = {
  initial: 'Configuración inicial',
  mode_change: 'Cambio de control',
  entry: 'Entrada',
  adjustment: 'Ajuste',
  count: 'Conteo',
  sale: 'Venta',
  sale_return: 'Devolución',
  transfer_in: 'Traslado recibido',
  transfer_out: 'Traslado enviado',
};

const MOVEMENT_BADGE: Record<InventoryMovementType, string> = {
  initial: 'mj-badge-neutral',
  mode_change: 'mj-badge-neutral',
  entry: 'mj-badge-success',
  adjustment: 'mj-badge-warning',
  count: 'mj-badge-info',
  sale: 'mj-badge-info',
  sale_return: 'mj-badge-success',
  transfer_in: 'mj-badge-success',
  transfer_out: 'mj-badge-warning',
};

const CASH_EVENT_BADGE: Record<CashReportEventType, string> = {
  opening: 'mj-badge-info',
  cash_sale: 'mj-badge-success',
  card_sale: 'mj-badge-info',
  qr_sale: 'mj-badge-info',
  in: 'mj-badge-success',
  out: 'mj-badge-warning',
  closing: 'mj-badge-neutral',
};

function formatModeLabel(mode: StockMode | null): string {
  if (mode === 'controlled') return 'Controlado';
  if (mode === 'unlimited') return 'Ilimitado';
  return 'Sin configurar';
}

function formatStockSnapshot(mode: StockMode | null, units: number | null): string {
  if (mode === 'unlimited') return 'Ilimitado';
  if (mode === null && units === null) return 'Sin configurar';
  if (units === null) return 'No disponible';
  return `${units} u.`;
}

function summarizeCashBucket(bucket: CashReportBucketSummary, money: (cents: number) => string): {
  valueText: string;
  noteText: string;
  isPartialOrUnknown: boolean;
} {
  if (bucket.count === 0) {
    return {
      valueText: money(0),
      noteText: 'Sin eventos en el período',
      isPartialOrUnknown: false,
    };
  }
  if (bucket.unknown_amount_count >= bucket.count) {
    return {
      valueText: 'No disponible',
      noteText: `${plural(bucket.count, 'evento', 'eventos')} sin importe registrado`,
      isPartialOrUnknown: true,
    };
  }
  if (bucket.unknown_amount_count > 0) {
    return {
      valueText: `${money(bucket.known_amount_cents)} (parcial)`,
      noteText: `${plural(bucket.count, 'evento', 'eventos')} · ${bucket.unknown_amount_count} sin importe registrado`,
      isPartialOrUnknown: true,
    };
  }
  return {
    valueText: money(bucket.known_amount_cents),
    noteText: plural(bucket.count, 'evento', 'eventos'),
    isPartialOrUnknown: false,
  };
}

function summarizeClosingDifference(closing: CashReportClosingSummary, money: (cents: number) => string): {
  valueText: string;
  noteText: string;
  color: string;
} {
  if (closing.count === 0) {
    return {
      valueText: money(0),
      noteText: 'Sin cierres en el período',
      color: 'var(--mj-ink)',
    };
  }
  if (closing.unknown_difference_count >= closing.count) {
    return {
      valueText: 'No disponible',
      noteText: `${plural(closing.unknown_difference_count, 'cierre antiguo', 'cierres antiguos')} sin diferencia registrada`,
      color: 'var(--mj-ink-muted)',
    };
  }
  const color =
    closing.known_difference_cents < 0
      ? 'var(--mj-red)'
      : closing.known_difference_cents > 0
        ? 'var(--cb-success-ink)'
        : 'var(--mj-ink)';
  if (closing.unknown_difference_count > 0 || closing.unknown_expected_count > 0) {
    return {
      valueText: `${money(closing.known_difference_cents)} (parcial)`,
      noteText: 'Algunos cierres antiguos no tienen todos los datos',
      color,
    };
  }
  return {
    valueText: money(closing.known_difference_cents),
    noteText: plural(closing.count, 'cierre', 'cierres'),
    color,
  };
}

export function ReportsPreviewScreen({
  user,
  workstation,
  onNavigate,
  showClosings = false,
}: ReportsPreviewScreenProps) {
  // Almacén solo llega aquí si su rol tiene activos los reportes, y entonces los ve todos.
  const isAdmin = user.role === 'admin' || user.role === 'warehouse';
  // Administración usa la sucursal activa del menú.
  const branchScope = useAdminBranch();
  const scopedBranchId = branchScope?.branchId ?? null;
  const scopedBranchRef = useRef(scopedBranchId);
  scopedBranchRef.current = scopedBranchId;

  const [activeTab, setActiveTab] = useRemembered<ReportTab>(
    'reports.tab',
    isAdmin ? (showClosings ? 'cash' : 'sales') : 'inventory',
  );

  // Ver los montos en dólares: conversión de solo lectura con el tipo de cambio público vigente.
  const [currency, setCurrency] = useRemembered<'BOB' | 'USD'>('reports.currency', 'BOB');
  const [usdRate, setUsdRate] = useState<string | null>(null);
  useEffect(() => {
    if (!isAdmin) return;
    let alive = true;
    void (async () => {
      try {
        const overview = await getAdminExchangeRates(1, 1);
        if (alive) setUsdRate(overview.rates.retail.rate_decimal);
      } catch {
        // Sin tipo de cambio no se ofrece la vista en dólares.
      }
    })();
    return () => {
      alive = false;
    };
  }, [isAdmin]);
  const inUsd = currency === 'USD' && usdRate !== null;
  const money = (cents: number) => (inUsd ? formatBsAsUsd(cents, usdRate) : formatCentsToBolivianos(cents));
  const nullableMoney = (cents: number | null | undefined, empty: string) =>
    cents === null || cents === undefined ? empty : money(cents);

  // Dentro de «Productos vendidos»: los que más salen o los que no se mueven.
  const [productsView, setProductsView] = useRemembered<'top' | 'stagnant'>('reports.productsView', 'top');
  const stagnantView = activeTab === 'products' && productsView === 'stagnant';

  // Sucursales autorizadas y catálogos auxiliares de filtros
  const [loadingBranches, setLoadingBranches] = useState(true);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(null);
  const [branchRegisters, setBranchRegisters] = useState<PosRegister[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);

  // Período en fechas de Bolivia (por defecto, últimos 30 días)
  // Se recuerda por día: con la página abierta desde ayer, el período vuelve a llegar hasta hoy.
  const [openedOn] = useState(getTodayUtcDateString);
  const [dateFrom, setDateFrom] = useRemembered<string>(`reports.from.${openedOn}`, () => getUtcDateDaysAgo(29));
  const [dateTo, setDateTo] = useRemembered<string>(`reports.to.${openedOn}`, () => getTodayUtcDateString());
  const [perPage, setPerPage] = useRemembered<number>('reports.perPage', 25);
  const [page, setPage] = useRemembered<number>('reports.page', 1);

  // Filtros opcionales según endpoint
  const [registerIdFilter, setRegisterIdFilter] = useRemembered<string>('reports.register', '');
  const [cashierIdFilter, setCashierIdFilter] = useRemembered<string>('reports.cashier', '');
  const [cashEventTypeFilter, setCashEventTypeFilter] = useRemembered<CashReportEventType | ''>(
    'reports.cashEvent',
    showClosings ? 'closing' : '',
  );

  const [inventoryModeFilter, setInventoryModeFilter] = useRemembered<InventoryModeFilter>('reports.stockMode', 'all');
  const [appliedInventorySearch, setAppliedInventorySearch] = useRemembered<string>('reports.stockQuery', '');
  const [inventorySearchInput, setInventorySearchInput] = useState<string>(appliedInventorySearch);

  const [movementTypeFilter, setMovementTypeFilter] = useRemembered<InventoryMovementType | ''>('reports.movementType', '');
  const [movementUserIdFilter, setMovementUserIdFilter] = useRemembered<string>('reports.movementUser', '');
  const [movementProductIdFilter] = useState<string>('');

  // Estados de consulta y respuestas
  const [loadingReport, setLoadingReport] = useState(false);
  // Solo «Actualizar» cambia el botón; cambiar de pestaña o filtro carga sin animarlo.
  const [manualRefresh, setManualRefresh] = useState(false);
  useEffect(() => {
    if (!loadingReport) setManualRefresh(false);
  }, [loadingReport]);
  const [exporting, setExporting] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  const [salesReport, setSalesReport] = useState<BranchSalesReportResponse | null>(null);
  const [productsReport, setProductsReport] = useState<BranchProductsReportResponse | null>(null);
  const [cashReport, setCashReport] = useState<BranchCashReportResponse | null>(null);
  const [inventoryReport, setInventoryReport] =
    useState<PaginatedResponse<BranchInventoryItem> | null>(null);
  const [movementsReport, setMovementsReport] =
    useState<BranchInventoryMovementsReportResponse | null>(null);

  const workstationRef = useRef(workstation);
  workstationRef.current = workstation;
  const requestSeqRef = useRef(0);
  // Al escribir en el buscador, la tabla queda a la vista mientras llega la nueva.
  const quietRef = useRef(false);

  // Si cambia el rol a cajera, asegurar pestaña autorizada
  useEffect(() => {
    if (!isAdmin && (activeTab === 'sales' || activeTab === 'products' || activeTab === 'cash')) {
      setActiveTab('inventory');
      setPage(1);
    }
  }, [isAdmin, activeTab]);

  // Carga inicial de sucursales asignadas (y lista de usuarios para filtros admin)
  const loadInitialContext = useCallback(async () => {
    setLoadingBranches(true);
    setReportError(null);
    try {
      const assigned = await listAssignedBranches();
      setBranches(assigned);

      if (isAdmin) {
        try {
          const usersData = await listAdminUsers();
          setAdminUsers(usersData);
        } catch {
          setAdminUsers([]);
        }
      }

      if (assigned.length === 0) {
        setSelectedBranchId(null);
        return;
      }

      const scoped = scopedBranchRef.current;
      if (scoped !== null && assigned.some((b) => b.id === scoped)) {
        setSelectedBranchId(scoped);
        return;
      }

      if (assigned.length > 1) {
        setSelectedBranchId(null);
        return;
      }

      const ws = workstationRef.current;
      const initialBranch =
        (ws && assigned.find((b) => b.id === ws.branchId)) ?? assigned[0];
      setSelectedBranchId(initialBranch.id);
    } catch (err) {
      if (err instanceof ApiError) {
        setReportError(err.message);
      } else {
        setReportError('No se pudieron cargar tus sucursales asignadas.');
      }
    } finally {
      setLoadingBranches(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadInitialContext();
  }, [loadInitialContext]);

  // Cargar cajas de la sucursal seleccionada para el filtro opcional register_id
  useEffect(() => {
    if (selectedBranchId === null) {
      setBranchRegisters([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const regs = await listBranchRegisters(selectedBranchId);
        if (!cancelled) {
          setBranchRegisters(regs);
        }
      } catch {
        if (!cancelled) {
          setBranchRegisters([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedBranchId]);

  const isPeriodTab = activeTab !== 'inventory';
  const today = getTodayUtcDateString();
  const periodError = isPeriodTab ? validatePeriod(dateFrom, dateTo, today) : null;

  // Con un período inválido no se muestran resultados de otro período.
  useEffect(() => {
    if (!periodError) return;
    requestSeqRef.current += 1;
    setLoadingReport(false);
    setSalesReport(null);
    setProductsReport(null);
    setCashReport(null);
    setMovementsReport(null);
  }, [periodError]);

  const fetchActiveReport = useCallback(async () => {
    if (selectedBranchId === null) return;

    if (!isAdmin && (activeTab === 'sales' || activeTab === 'products' || activeTab === 'cash')) {
      return;
    }

    if (activeTab !== 'inventory' && periodError) {
      return;
    }

    const parsedRegisterId =
      registerIdFilter.trim() !== '' ? Number(registerIdFilter) : undefined;
    const parsedCashierId =
      cashierIdFilter.trim() !== '' ? Number(cashierIdFilter) : undefined;
    const parsedMovUserId =
      movementUserIdFilter.trim() !== '' ? Number(movementUserIdFilter) : undefined;
    const parsedMovProductId =
      movementProductIdFilter.trim() !== '' ? Number(movementProductIdFilter) : undefined;


    // La página en la que estaba ya no existe (hay menos filas): va a la última.
    const pageIsGone = (meta?: { last_page: number }) => {
      if (!meta || page <= 1 || meta.last_page >= page) return false;
      setPage(Math.max(1, meta.last_page));
      return true;
    };

    const seq = ++requestSeqRef.current;
    if (!quietRef.current) setLoadingReport(true);
    quietRef.current = false;
    setReportError(null);

    try {
      if (activeTab === 'sales') {
        const res = await getBranchSalesReport({
          branchId: selectedBranchId,
          from: dateFrom,
          to: dateTo,
          registerId: parsedRegisterId,
          cashierId: parsedCashierId,
          page,
          perPage,
        });
        if (seq !== requestSeqRef.current) return;
        if (pageIsGone(res.details)) return;
        setSalesReport(res);
      } else if (activeTab === 'products') {
        const res = await getBranchProductsReport({
          branchId: selectedBranchId,
          from: dateFrom,
          to: dateTo,
          registerId: parsedRegisterId,
          cashierId: parsedCashierId,
          page,
          perPage,
        });
        if (seq !== requestSeqRef.current) return;
        if (pageIsGone(res.details)) return;
        setProductsReport(res);
      } else if (activeTab === 'cash') {
        const res = await getBranchCashReport({
          branchId: selectedBranchId,
          from: dateFrom,
          to: dateTo,
          registerId: parsedRegisterId,
          cashierId: parsedCashierId,
          type: cashEventTypeFilter || undefined,
          page,
          perPage,
        });
        if (seq !== requestSeqRef.current) return;
        if (pageIsGone(res.events)) return;
        setCashReport(res);
      } else if (activeTab === 'inventory') {
        const res = await listBranchInventory({
          branchId: selectedBranchId,
          mode: inventoryModeFilter === 'all' ? undefined : inventoryModeFilter,
          q: appliedInventorySearch || undefined,
          page,
          perPage,
        });
        if (seq !== requestSeqRef.current) return;
        if (pageIsGone(res)) return;
        setInventoryReport(res);
      } else if (activeTab === 'inventory-movements') {
        const res = await getBranchInventoryMovementsReport({
          branchId: selectedBranchId,
          from: dateFrom,
          to: dateTo,
          type: movementTypeFilter || undefined,
          userId: parsedMovUserId,
          productId: parsedMovProductId,
          page,
          perPage,
        });
        if (seq !== requestSeqRef.current) return;
        if (pageIsGone(res.movements)) return;
        setMovementsReport(res);
      }
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      if (err instanceof ApiError) {
        setReportError(err.message);
      } else {
        setReportError('No se pudo obtener el reporte del servidor.');
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setLoadingReport(false);
      }
    }
  }, [
    selectedBranchId,
    isAdmin,
    activeTab,
    periodError,
    dateFrom,
    dateTo,
    registerIdFilter,
    cashierIdFilter,
    cashEventTypeFilter,
    inventoryModeFilter,
    appliedInventorySearch,
    movementTypeFilter,
    movementUserIdFilter,
    movementProductIdFilter,
    page,
    perPage,
  ]);

  useEffect(() => {
    void fetchActiveReport();
  }, [fetchActiveReport]);

  function handleSelectBranch(nextId: number) {
    setSelectedBranchId(nextId);
    setRegisterIdFilter('');
    setPage(1);
  }

  useEffect(() => {
    if (scopedBranchId === null || loadingBranches) return;
    if (scopedBranchId !== selectedBranchId && branches.some((b) => b.id === scopedBranchId)) {
      handleSelectBranch(scopedBranchId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedBranchId, loadingBranches]);

  function handleSelectTab(nextTab: ReportTab) {
    if (!isAdmin && (nextTab === 'sales' || nextTab === 'products' || nextTab === 'cash')) {
      return;
    }
    setActiveTab(nextTab);
    setPage(1);
  }

  // Solo cuentan los filtros que se ven en la pestaña abierta.
  const defaultPeriod = dateFrom === getUtcDateDaysAgo(29) && dateTo === today;
  const hasFilters =
    activeTab === 'inventory'
      ? inventoryModeFilter !== 'all' || appliedInventorySearch !== ''
      : !defaultPeriod ||
        (activeTab === 'inventory-movements'
          ? movementTypeFilter !== '' || movementUserIdFilter !== ''
          : !stagnantView &&
            (registerIdFilter !== '' ||
              cashierIdFilter !== '' ||
              (activeTab === 'cash' && cashEventTypeFilter !== '')));

  function handleClearFilters() {
    setPage(1);
    if (activeTab === 'inventory') {
      setInventoryModeFilter('all');
      setInventorySearchInput('');
      setAppliedInventorySearch('');
      return;
    }
    setDateFrom(getUtcDateDaysAgo(29));
    setDateTo(today);
    if (activeTab === 'inventory-movements') {
      setMovementTypeFilter('');
      setMovementUserIdFilter('');
      return;
    }
    setRegisterIdFilter('');
    setCashierIdFilter('');
    setCashEventTypeFilter('');
  }

  useLiveSearch(inventorySearchInput.trim(), appliedInventorySearch, () => {
    quietRef.current = true;
    setPage(1);
    setAppliedInventorySearch(inventorySearchInput.trim());
  });

  function handleApplyInventorySearch(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    const trimmed = inventorySearchInput.trim();
    if (trimmed === appliedInventorySearch) {
      void fetchActiveReport();
    } else {
      setAppliedInventorySearch(trimmed);
    }
  }

  const activeBranch = branches.find((b) => b.id === selectedBranchId) ?? null;

  /** Descarga todas las filas con los filtros en pantalla, no solo la página visible. */
  async function exportToExcel() {
    if (selectedBranchId === null || periodError || exporting) return;
    const branchId = selectedBranchId;
    const period = { branchId, from: dateFrom, to: dateTo };
    const people = {
      registerId: registerIdFilter ? Number(registerIdFilter) : undefined,
      cashierId: cashierIdFilter ? Number(cashierIdFilter) : undefined,
    };
    const name = (title: string) =>
      [title, activeBranch?.name ?? '', ...(isPeriodTab ? [dateFrom, 'a', dateTo] : [today])]
        .join(' ')
        .normalize('NFD')
        .replace(/[^\w\s-]/g, '')
        .trim()
        .replace(/\s+/g, '-')
        .toLowerCase();

    async function save<T>(
      title: string,
      fetchPage: (page: number) => Promise<PaginatedResponse<T>>,
      columns: Array<SheetColumn<T>>,
    ) {
      const rows: T[] = [];
      let last = 1;
      for (let p = 1; p <= last && p <= EXPORT_MAX_PAGES; p += 1) {
        const res = await fetchPage(p);
        rows.push(...res.data);
        last = res.last_page;
      }
      if (rows.length === 0) {
        setReportError('No hay filas para exportar con estos filtros.');
        return;
      }
      const shown = inUsd
        ? columns.map((column) =>
            column.kind === 'money'
              ? {
                  ...column,
                  title: column.title.replace(/ Bs$/, ' USD'),
                  value: (row: T) => {
                    const cents = column.value(row);
                    return typeof cents === 'number' ? bsCentsToUsdCents(cents, usdRate) : cents;
                  },
                }
              : column,
          )
        : columns;
      downloadXlsx(name(inUsd ? `${title} USD` : title), title, shown, rows);
      if (last > EXPORT_MAX_PAGES) {
        setReportError(
          `El archivo tiene las primeras ${formatUnits(rows.length)} filas. Elige un período más corto para exportar el resto.`,
        );
      }
    }

    setExporting(true);
    setReportError(null);
    try {
      if (activeTab === 'sales') {
        await save(
          'Ventas',
          async (p) => (await getBranchSalesReport({ ...period, ...people, page: p, perPage: 100 })).details,
          [
            { title: 'Fecha', width: 12, value: (r) => r.sale_date },
            { title: 'Caja', width: 18, value: (r) => r.register_name },
            { title: 'Cajera', width: 26, value: (r) => r.cashier_name },
            { title: 'Ventas', width: 10, kind: 'integer', value: (r) => r.sales_count },
            { title: 'Descuentos Bs', width: 14, kind: 'money', value: (r) => r.discount_cents ?? 0 },
            { title: 'Total Bs', width: 14, kind: 'money', value: (r) => r.total_cents },
            { title: 'Devuelto Bs', width: 14, kind: 'money', value: (r) => r.returned_cents ?? 0 },
          ],
        );
      } else if (stagnantView) {
        await save(
          'Productos sin ventas',
          async (p) => (await getBranchStagnantProducts(branchId, dateFrom, dateTo, p, 100)).details,
          [
            { title: 'SKU', width: 18, value: (r) => r.sku },
            { title: 'Producto', width: 44, value: (r) => r.name },
            { title: 'Categoría', width: 24, value: (r) => r.category },
            { title: 'Stock', width: 11, kind: 'integer', value: (r) => r.units },
            { title: 'Precio público Bs', width: 17, kind: 'money', value: (r) => r.retail_cents },
            { title: 'Última venta', width: 18, value: (r) => (r.last_sale_at ? formatServerDateTime(r.last_sale_at) : 'Nunca') },
          ],
        );
      } else if (activeTab === 'products') {
        await save(
          'Productos vendidos',
          async (p) => (await getBranchProductsReport({ ...period, ...people, page: p, perPage: 100 })).details,
          [
            { title: 'SKU', width: 18, value: (r) => r.sku },
            { title: 'Producto', width: 44, value: (r) => r.name },
            { title: 'Unidades', width: 11, kind: 'integer', value: (r) => r.units },
            { title: 'Descuento Bs', width: 14, kind: 'money', value: (r) => r.discount_cents ?? 0 },
            { title: 'Total Bs', width: 14, kind: 'money', value: (r) => r.total_cents },
            { title: 'Unidades devueltas', width: 18, kind: 'integer', value: (r) => r.returned_units ?? 0 },
            { title: 'Devuelto Bs', width: 14, kind: 'money', value: (r) => r.returned_cents ?? 0 },
          ],
        );
      } else if (activeTab === 'cash') {
        await save(
          'Caja',
          async (p) =>
            (
              await getBranchCashReport({
                ...period,
                ...people,
                type: cashEventTypeFilter || undefined,
                page: p,
                perPage: 100,
              })
            ).events,
          [
            { title: 'Fecha y hora', width: 18, value: (r) => formatServerDateTime(r.occurred_at) },
            { title: 'Evento', width: 22, value: (r) => CASH_EVENT_LABELS[r.event_type] },
            { title: 'Caja', width: 18, value: (r) => r.register_name },
            { title: 'Persona', width: 26, value: (r) => r.actor_name },
            { title: 'Importe Bs', width: 14, kind: 'money', value: (r) => r.amount_cents },
            { title: 'Esperado Bs', width: 14, kind: 'money', value: (r) => r.expected_cents },
            { title: 'Diferencia Bs', width: 14, kind: 'money', value: (r) => r.difference_cents },
            { title: 'Motivo', width: 36, value: (r) => r.reason },
          ],
        );
      } else if (activeTab === 'inventory') {
        await save(
          'Inventario',
          (p) =>
            listBranchInventory({
              branchId,
              mode: inventoryModeFilter === 'all' ? undefined : inventoryModeFilter,
              q: appliedInventorySearch || undefined,
              page: p,
              perPage: 100,
            }),
          [
            { title: 'SKU', width: 18, value: (r) => r.sku },
            { title: 'Producto', width: 44, value: (r) => r.name },
            { title: 'Control', width: 16, value: (r) => formatModeLabel(r.mode) },
            { title: 'Unidades', width: 11, kind: 'integer', value: (r) => r.units },
          ],
        );
      } else {
        await save(
          'Movimientos',
          async (p) =>
            (
              await getBranchInventoryMovementsReport({
                ...period,
                type: movementTypeFilter || undefined,
                userId: movementUserIdFilter ? Number(movementUserIdFilter) : undefined,
                page: p,
                perPage: 100,
              })
            ).movements,
          [
            { title: 'Fecha y hora', width: 18, value: (r) => formatServerDateTime(r.created_at) },
            { title: 'SKU', width: 18, value: (r) => r.sku },
            { title: 'Producto', width: 44, value: (r) => r.product_name },
            { title: 'Tipo', width: 20, value: (r) => INVENTORY_MOVEMENT_LABELS[r.type] },
            { title: 'Cambio', width: 10, kind: 'integer', value: (r) => r.delta_units },
            { title: 'Stock antes', width: 12, kind: 'integer', value: (r) => r.units_before },
            { title: 'Stock después', width: 13, kind: 'integer', value: (r) => r.units_after },
            { title: 'Persona', width: 26, value: (r) => r.user_name },
            { title: 'Motivo', width: 36, value: (r) => r.reason },
          ],
        );
      }
    } catch (err) {
      setReportError(err instanceof ApiError ? err.message : 'No se pudo preparar el archivo. Intenta de nuevo.');
    } finally {
      setExporting(false);
    }
  }

  function renderPagination(meta: {
    current_page: number;
    last_page: number;
    total: number;
  }) {
    const safeLastPage = Math.max(1, meta.last_page);
    return (
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginTop: 14,
          paddingTop: 12,
          borderTop: '1px solid var(--mj-border)',
          fontSize: 13,
          color: 'var(--mj-ink-secondary)',
        }}
      >
        <div>
          Página <strong>{meta.current_page}</strong> de <strong>{safeLastPage}</strong> ·{' '}
          {plural(meta.total, 'fila', 'filas')}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            disabled={loadingReport || meta.current_page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Anterior
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            disabled={loadingReport || meta.current_page >= safeLastPage}
            onClick={() => setPage((p) => p + 1)}
          >
            Siguiente
          </button>
        </div>
      </div>
    );
  }

  const isStockTab = activeTab === 'inventory' || activeTab === 'inventory-movements';

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Reportes</h1>
          <p className="mj-page-subtitle">
            {isAdmin
              ? 'Ventas, productos vendidos, caja e inventario de cada sucursal.'
              : 'Inventario actual y movimientos de inventario de tu sucursal.'}
          </p>
        </div>

        <div className="mj-page-actions">
          {/* El inventario no tiene importes: se oculta sin soltar su lugar, para que nada se mueva. */}
          {isAdmin && usdRate !== null && (
            <div
              className="mj-subtabs"
              role="group"
              aria-label="Moneda del reporte"
              style={{ visibility: isStockTab ? 'hidden' : undefined }}
            >
              <SlidingMarker />
              {(['BOB', 'USD'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`mj-subtab-btn ${currency === option ? 'is-active' : ''}`}
                  aria-pressed={currency === option}
                  onClick={() => setCurrency(option)}
                >
                  {option === 'BOB' ? 'Bs' : 'USD'}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
            onClick={() => {
              if (loadingReport) return;
              setManualRefresh(true);
              void fetchActiveReport();
            }}
            disabled={loadingBranches || selectedBranchId === null}
            aria-busy={manualRefresh}
          >
            <RefreshIcon />
            <span>{manualRefresh ? 'Consultando…' : 'Actualizar'}</span>
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-secondary mj-btn-sm"
            onClick={() => void exportToExcel()}
            disabled={exporting || loadingBranches || selectedBranchId === null || Boolean(periodError)}
          >
            <DownloadIcon size={16} />
            <span>{exporting ? 'Preparando…' : 'Exportar a Excel'}</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={reportError} onDismiss={() => setReportError(null)} />
      {loadingBranches ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" role="status" aria-label="Cargando sucursales" />
          <p style={{ marginTop: 10 }}>Cargando tus sucursales…</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <h3>No tienes sucursales asignadas</h3>
          <p>
            {isAdmin
              ? 'Asígnate al menos una sucursal para ver sus reportes.'
              : 'Pide a administración que te asigne una sucursal.'}
          </p>
          {user.role === 'admin' && (
            <button
              type="button"
              className="mj-btn mj-btn-primary"
              onClick={() => onNavigate('admin-assignments')}
            >
              Ir a asignación de sucursales
            </button>
          )}
        </div>
      ) : (
        <>
          {/* PESTAÑAS, CONTEXTO Y FILTROS EN UNA SOLA TARJETA */}
          <div className="mj-card mj-report-card">
            <div className="mj-report-head">
              <div
                className="mj-subtabs"
                role="tablist"
                aria-label="Tipo de reporte"
              >
                <SlidingMarker />
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'sales'}
                      className={`mj-subtab-btn ${activeTab === 'sales' ? 'is-active' : ''}`}
                      onClick={() => handleSelectTab('sales')}
                    >
                      <ChartBarIcon size={16} />
                      <span>Ventas</span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'products'}
                      className={`mj-subtab-btn ${activeTab === 'products' ? 'is-active' : ''}`}
                      onClick={() => handleSelectTab('products')}
                    >
                      <PackageIcon size={16} />
                      <span>Productos vendidos</span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'cash'}
                      className={`mj-subtab-btn ${activeTab === 'cash' ? 'is-active' : ''}`}
                      onClick={() => handleSelectTab('cash')}
                    >
                      <CashIcon size={16} />
                      <span>Caja</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'inventory'}
                  className={`mj-subtab-btn ${activeTab === 'inventory' ? 'is-active' : ''}`}
                  onClick={() => handleSelectTab('inventory')}
                >
                  <InventoryIcon size={16} />
                  <span>Inventario actual</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'inventory-movements'}
                  className={`mj-subtab-btn ${
                    activeTab === 'inventory-movements' ? 'is-active' : ''
                  }`}
                  onClick={() => handleSelectTab('inventory-movements')}
                >
                  <BranchIcon size={16} />
                  <span>Movimientos de inventario</span>
                </button>
              </div>
              <p className="mj-report-context">
                {activeBranch?.name}
                {isPeriodTab ? '' : ' · stock de hoy'}
              </p>
            </div>
            {inUsd && !isStockTab && (
              <p className="mj-report-usd-note" role="note">
                Montos convertidos al tipo de cambio público de hoy: {Number(usdRate).toFixed(2)} Bs por dólar. Las ventas se cobraron en bolivianos.
              </p>
            )}

            <div className="mj-report-filters">
              <div className="mj-field" style={{ display: branchScope || branches.length === 1 ? 'none' : undefined, flex: '1 1 210px' }}>
                <label className="mj-label" htmlFor="rep-branch-select">
                  Sucursal autorizada
                </label>
                <select
                  id="rep-branch-select"
                  className="mj-select"
                  value={selectedBranchId ?? ''}
                  onChange={(e) => { if (e.target.value !== '') handleSelectBranch(Number(e.target.value)); }}
                >
                  <option value="">Selecciona una sucursal</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              {isPeriodTab && (
                <>
                  <div className="mj-field" style={{ minWidth: 160 }}>
                    <label className="mj-label" htmlFor="rep-date-from">
                      Desde
                    </label>
                    <DateField
                      id="rep-date-from"
                      max={today}
                      invalid={Boolean(periodError)}
                      aria-describedby={periodError ? 'rep-period-error' : undefined}
                      rangeWith={dateTo}
                      value={dateFrom}
                      onChange={(ymd) => {
                        setDateFrom(ymd);
                        // Si las fechas se cruzan, la otra acompaña: nunca queda un período al revés.
                        if (dateTo && ymd > dateTo) setDateTo(ymd);
                        setPage(1);
                      }}
                    />
                  </div>

                  <div className="mj-field" style={{ minWidth: 160 }}>
                    <label className="mj-label" htmlFor="rep-date-to">
                      Hasta
                    </label>
                    <DateField
                      id="rep-date-to"
                      max={today}
                      invalid={Boolean(periodError)}
                      aria-describedby={periodError ? 'rep-period-error' : undefined}
                      rangeWith={dateFrom}
                      value={dateTo}
                      onChange={(ymd) => {
                        setDateTo(ymd);
                        if (dateFrom && ymd < dateFrom) setDateFrom(ymd);
                        setPage(1);
                      }}
                    />
                  </div>
                </>
              )}

              {(activeTab === 'sales' || activeTab === 'products' || activeTab === 'cash') && isAdmin && !stagnantView && (
                <>
                  <div className="mj-field" style={{ minWidth: 180 }}>
                    <label className="mj-label" htmlFor="rep-register-filter">
                      Caja
                    </label>
                    <select
                      id="rep-register-filter"
                      className="mj-select"
                      value={registerIdFilter}
                      onChange={(e) => {
                        setRegisterIdFilter(e.target.value);
                        setPage(1);
                      }}
                    >
                      <option value="">Todas las cajas</option>
                      {branchRegisters.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="mj-field" style={{ minWidth: 200 }}>
                    <label className="mj-label" htmlFor="rep-cashier-filter">
                      Cajera
                    </label>
                    <select
                      id="rep-cashier-filter"
                      className="mj-select"
                      value={cashierIdFilter}
                      onChange={(e) => {
                        setCashierIdFilter(e.target.value);
                        setPage(1);
                      }}
                    >
                      <option value="">Todas las personas</option>
                      {adminUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {activeTab === 'cash' && (
                    <div className="mj-field" style={{ minWidth: 210 }}>
                      <label className="mj-label" htmlFor="rep-cash-type-filter">
                        Tipo de evento
                      </label>
                      <select
                        id="rep-cash-type-filter"
                        className="mj-select"
                        value={cashEventTypeFilter}
                        onChange={(e) => {
                          setCashEventTypeFilter(e.target.value as CashReportEventType | '');
                          setPage(1);
                        }}
                      >
                        <option value="">Todos los eventos</option>
                        <option value="opening">Aperturas</option>
                        <option value="cash_sale">Ventas en efectivo</option>
                        <option value="card_sale">Ventas con tarjeta</option>
                        <option value="qr_sale">Ventas por QR</option>
                        <option value="in">Ingresos</option>
                        <option value="out">Egresos</option>
                        <option value="closing">Cierres</option>
                      </select>
                    </div>
                  )}
                </>
              )}

              {activeTab === 'inventory' && (
                <>
                  <div className="mj-field" style={{ minWidth: 200 }}>
                    <label className="mj-label" htmlFor="rep-inv-mode-filter">
                      Control de stock
                    </label>
                    <select
                      id="rep-inv-mode-filter"
                      className="mj-select"
                      value={inventoryModeFilter}
                      onChange={(e) => {
                        setInventoryModeFilter(e.target.value as InventoryModeFilter);
                        setPage(1);
                      }}
                    >
                      <option value="all">Todos</option>
                      <option value="controlled">Controlado</option>
                      <option value="unlimited">Ilimitado</option>
                      <option value="unconfigured">Sin configurar</option>
                    </select>
                  </div>
                  <form className="mj-field mj-report-search" onSubmit={handleApplyInventorySearch}>
                    <label className="mj-label" htmlFor="rep-inv-search">
                      Buscar por SKU o nombre
                    </label>
                    <div className="mj-report-search-row">
                      <input
                        id="rep-inv-search"
                        type="search"
                        className="mj-input"
                        placeholder="SKU o nombre del producto"
                        maxLength={255}
                        value={inventorySearchInput}
                        onChange={(e) => setInventorySearchInput(e.target.value)}
                      />
                    </div>
                  </form>
                </>
              )}

              {activeTab === 'inventory-movements' && (
                <>
                  <div className="mj-field" style={{ minWidth: 200 }}>
                    <label className="mj-label" htmlFor="rep-mov-type-filter">
                      Tipo de movimiento
                    </label>
                    <select
                      id="rep-mov-type-filter"
                      className="mj-select"
                      value={movementTypeFilter}
                      onChange={(e) => {
                        setMovementTypeFilter(e.target.value as InventoryMovementType | '');
                        setPage(1);
                      }}
                    >
                      <option value="">Todos los tipos</option>
                      <option value="initial">Configuración inicial</option>
                      <option value="mode_change">Cambio de control</option>
                      <option value="entry">Entrada</option>
                      <option value="adjustment">Ajuste</option>
                      <option value="count">Conteo</option>
                      <option value="sale">Venta</option>
                      <option value="sale_return">Devolución</option>
                      <option value="transfer_in">Traslado recibido</option>
                      <option value="transfer_out">Traslado enviado</option>
                    </select>
                  </div>

                  {isAdmin && adminUsers.length > 0 ? (
                    <div className="mj-field" style={{ minWidth: 200 }}>
                      <label className="mj-label" htmlFor="rep-mov-user-filter">
                        Responsable
                      </label>
                      <select
                        id="rep-mov-user-filter"
                        className="mj-select"
                        value={movementUserIdFilter}
                        onChange={(e) => {
                          setMovementUserIdFilter(e.target.value);
                          setPage(1);
                        }}
                      >
                        <option value="">Todas las personas</option>
                        {adminUsers.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                </>
              )}

              <div className="mj-field mj-report-perpage">
                <label className="mj-label" htmlFor="rep-per-page">
                  Filas por página
                </label>
                <select
                  id="rep-per-page"
                  className="mj-select"
                  value={perPage}
                  onChange={(e) => {
                    setPerPage(Number(e.target.value));
                    setPage(1);
                  }}
                >
                  <option value={10}>10 filas</option>
                  <option value={25}>25 filas</option>
                  <option value={50}>50 filas</option>
                  <option value={100}>100 filas</option>
                </select>
              </div>

              {hasFilters && (
                <button type="button" className="mj-btn mj-btn-ghost mj-report-clear" onClick={handleClearFilters}>
                  Limpiar filtros
                </button>
              )}
            </div>

            {isPeriodTab && periodError && (
              <div id="rep-period-error" className="mj-field-error" role="alert" style={{ marginBottom: 12 }}>
                {periodError}
              </div>
            )}

            {/* CONTENIDO DE CADA REPORTE */}
            {loadingReport ? (
              <div className="mj-empty-state" style={{ padding: '28px 16px' }}>
                <div className="mj-spinner" role="status" aria-label="Consultando reporte" />
                <p style={{ marginTop: 10 }}>Consultando…</p>
              </div>
            ) : (
              <>
                {/* 1) VENTAS POR FECHA, CAJA Y CAJERA */}
                {activeTab === 'sales' && isAdmin && salesReport && (
                  <div>
                    <div className="mj-stats-grid mj-report-stats">
                      <div className="mj-stat-card">
                        <div>
                          <div className="mj-stat-label">Ventas en el período</div>
                          <div className="mj-stat-value" style={{ fontSize: 23 }}>
                            {salesReport.summary.sales_count}
                          </div>
                          <div className="mj-stat-note">
                            Del {formatServerDate(salesReport.from)} al {formatServerDate(salesReport.to)}
                          </div>
                        </div>
                        <div className="mj-stat-icon">
                          <ChartBarIcon />
                        </div>
                      </div>

                      <div className="mj-stat-card">
                        <div>
                          <div className="mj-stat-label">Importe total vendido</div>
                          <div className="mj-stat-value" style={{ fontSize: 23 }}>
                            {money(salesReport.summary.total_cents)}
                          </div>
                          <div className="mj-stat-note">
                            Con los filtros elegidos
                          </div>
                        </div>
                        <div className="mj-stat-icon">
                          <CashIcon />
                        </div>
                      </div>

                      {(salesReport.summary.returns_count ?? 0) > 0 && (
                        <div className="mj-stat-card">
                          <div>
                            <div className="mj-stat-label">Devoluciones y anulaciones</div>
                            <div className="mj-stat-value" style={{ fontSize: 23 }}>
                              −{money(salesReport.summary.returned_cents ?? 0)}
                            </div>
                            <div className="mj-stat-note">
                              Venta neta: {money(salesReport.summary.net_cents ?? 0)}
                            </div>
                          </div>
                        </div>
                      )}

                      {typeof salesReport.summary.cash_cents === 'number' && (
                        <div className="mj-stat-card">
                          <div>
                            <div className="mj-stat-label">Recaudado en efectivo</div>
                            <div className="mj-stat-value" style={{ fontSize: 23 }}>
                              {money(salesReport.summary.cash_cents)}
                            </div>
                            <div className="mj-stat-note">
                              Incluye porción efectivo de pagos mixtos
                            </div>
                          </div>
                        </div>
                      )}

                      {typeof salesReport.summary.card_cents === 'number' && (
                        <div className="mj-stat-card">
                          <div>
                            <div className="mj-stat-label">Recaudado con tarjeta</div>
                            <div className="mj-stat-value" style={{ fontSize: 23 }}>
                              {money(salesReport.summary.card_cents)}
                            </div>
                            <div className="mj-stat-note">
                              Terminal bancario físico externo
                            </div>
                          </div>
                        </div>
                      )}

                      {typeof salesReport.summary.qr_cents === 'number' && (
                        <div className="mj-stat-card">
                          <div>
                            <div className="mj-stat-label">Recaudado por QR</div>
                            <div className="mj-stat-value" style={{ fontSize: 23 }}>
                              {money(salesReport.summary.qr_cents)}
                            </div>
                            <div className="mj-stat-note">
                              Incluye saldo QR de pagos mixtos
                            </div>
                          </div>
                        </div>
                      )}

                      {typeof salesReport.summary.discount_cents === 'number' && (
                        <div className="mj-stat-card">
                          <div>
                            <div className="mj-stat-label">Descuentos 10% aplicados</div>
                            <div className="mj-stat-value" style={{ fontSize: 23 }}>
                              {money(salesReport.summary.discount_cents)}
                            </div>
                            <div className="mj-stat-note">
                              Descuento individual registrado
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {salesReport.details.data.length === 0 ? (
                      <div className="mj-empty-state">
                        <h3>Sin ventas registradas en este período</h3>
                        <p>
                          No hay ventas en {activeBranch?.name} con estos filtros.
                        </p>
                      </div>
                    ) : (
                      <div className="mj-table-wrap">
                        <table className="mj-table mj-stack-table mj-report-table">
                          <thead>
                            <tr>
                              <th>Fecha</th>
                              <th>Caja</th>
                              <th>Cajera</th>
                              <th className="is-num">Ventas</th>
                              <th className="is-num">Descuentos</th>
                              <th className="is-num">Total vendido</th>
                              <th className="is-num">Devuelto</th>
                            </tr>
                          </thead>
                          <tbody>
                            {salesReport.details.data.map((row) => (
                              <tr
                                key={`${row.sale_date}-${row.register_id}-${row.cashier_id}`}
                              >
                                <td className="is-stack-title" style={{ fontWeight: 700 }}>
                                  {formatServerDate(row.sale_date)}
                                </td>
                                <td data-label="Caja">
                                  <strong>{row.register_name}</strong>
                                </td>
                                <td data-label="Cajera">{row.cashier_name}</td>
                                <td data-label="Ventas" className="is-num">{row.sales_count}</td>
                                <td data-label="Descuentos" className="is-num">
                                  {money(row.discount_cents ?? 0)}
                                </td>
                                <td data-label="Total vendido" className="is-num" style={{ fontWeight: 800 }}>
                                  {money(row.total_cents)}
                                </td>
                                <td data-label="Devuelto" className="is-num">
                                  {money(row.returned_cents ?? 0)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {renderPagination(salesReport.details)}
                  </div>
                )}

                {/* 2) PRODUCTOS VENDIDOS POR SKU HISTÓRICO */}
                {activeTab === 'products' && isAdmin && (
                  <div className="mj-subtabs mj-report-subview" role="group" aria-label="Qué productos ver">
                    <SlidingMarker />
                    {([['top', 'Más vendidos'], ['stagnant', 'Sin ventas']] as const).map(([view, label]) => (
                      <button
                        key={view}
                        type="button"
                        className={`mj-subtab-btn ${productsView === view ? 'is-active' : ''}`}
                        aria-pressed={productsView === view}
                        onClick={() => setProductsView(view)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}

                {stagnantView && isAdmin && selectedBranchId !== null && !periodError && (
                  <StagnantProducts branchId={selectedBranchId} from={dateFrom} to={dateTo} money={money} />
                )}

                {activeTab === 'products' && !stagnantView && isAdmin && productsReport && (
                  <div>
                    <div className="mj-stats-grid mj-report-stats">
                      <div className="mj-stat-card">
                        <div>
                          <div className="mj-stat-label">Unidades totales vendidas</div>
                          <div className="mj-stat-value" style={{ fontSize: 23 }}>
                            {productsReport.summary.units} u.
                          </div>
                          <div className="mj-stat-note">
                            En el período elegido
                          </div>
                        </div>
                        <div className="mj-stat-icon">
                          <PackageIcon />
                        </div>
                      </div>

                      <div className="mj-stat-card">
                        <div>
                          <div className="mj-stat-label">Importe vendido</div>
                          <div className="mj-stat-value" style={{ fontSize: 23 }}>
                            {money(productsReport.summary.total_cents)}
                          </div>
                          <div className="mj-stat-note">
                            Con los precios del momento de la venta
                          </div>
                        </div>
                        <div className="mj-stat-icon">
                          <CashIcon />
                        </div>
                      </div>

                      {typeof productsReport.summary.discount_cents === 'number' && (
                        <div className="mj-stat-card">
                          <div>
                            <div className="mj-stat-label">Descuentos por producto</div>
                            <div className="mj-stat-value" style={{ fontSize: 23 }}>
                              {money(productsReport.summary.discount_cents)}
                            </div>
                            <div className="mj-stat-note">
                              Acumulado de líneas con −10%
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {productsReport.details.data.length === 0 ? (
                      <div className="mj-empty-state">
                        <h3>Sin productos vendidos en este período</h3>
                        <p>
                          No hay productos vendidos en {activeBranch?.name} en estas fechas.
                        </p>
                      </div>
                    ) : (
                      <div className="mj-table-wrap">
                        <table className="mj-table mj-stack-table mj-report-table">
                          <thead>
                            <tr>
                              <th>SKU</th>
                              <th>Producto</th>
                              <th className="is-num">Unidades vendidas</th>
                              <th className="is-num">Descuento</th>
                              <th className="is-num">Importe</th>
                            </tr>
                          </thead>
                          <tbody>
                            {productsReport.details.data.map((row) => (
                              <tr key={row.sku}>
                                <td className="is-stack-title">
                                  <span className="mj-sku-pill" title={row.sku}>
                                    {row.sku}
                                  </span>
                                </td>
                                <td data-label="Producto">{row.name || '—'}</td>
                                <td data-label="Unidades vendidas" className="is-num" style={{ fontWeight: 700 }}>
                                  {row.units} u.
                                  {(row.returned_units ?? 0) > 0 && (
                                    <div className="cb-muted-sm">{row.returned_units} u. devueltas</div>
                                  )}
                                </td>
                                <td data-label="Descuento" className="is-num">
                                  {money(row.discount_cents ?? 0)}
                                </td>
                                <td data-label="Importe" className="is-num" style={{ fontWeight: 800 }}>
                                  {money(row.total_cents)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {renderPagination(productsReport.details)}
                  </div>
                )}

                {/* 3) MOVIMIENTOS Y CIERRES DE CAJA */}
                {activeTab === 'cash' && isAdmin && cashReport && (
                  <div>
                    <p className="mj-report-note">
                      Los cierres son conteos del efectivo, no se suman a los ingresos.
                    </p>

                    <div className="mj-stats-grid mj-report-stats">
                      {(
                        [
                          ['opening', 'Aperturas de caja', cashReport.summary.opening],
                          ['cash_sale', 'Ventas en efectivo', cashReport.summary.cash_sale],
                          ...(cashReport.summary.card_sale
                            ? ([['card_sale', 'Ventas con tarjeta (terminal)', cashReport.summary.card_sale]] as const)
                            : []),
                          ...(cashReport.summary.qr_sale
                            ? ([['qr_sale', 'Ventas por QR (banco)', cashReport.summary.qr_sale]] as const)
                            : []),
                          ['in', 'Ingresos manuales', cashReport.summary.in],
                          ['out', 'Retiros y devoluciones en efectivo', cashReport.summary.out],
                          ['closing', 'Efectivo contado en cierres', cashReport.summary.closing],
                        ] as const
                      ).map(([key, label, bucket]) => {
                        const info = summarizeCashBucket(bucket, money);
                        return (
                          <div key={key} className="mj-stat-card">
                            <div>
                              <div className="mj-stat-label">{label}</div>
                              <div className="mj-stat-value" style={{ fontSize: 19 }}>
                                {info.valueText}
                              </div>
                              <div className="mj-stat-note">{info.noteText}</div>
                            </div>
                          </div>
                        );
                      })}

                      {(() => {
                        const diffInfo = summarizeClosingDifference(cashReport.summary.closing, money);
                        return (
                          <div className="mj-stat-card">
                            <div>
                              <div className="mj-stat-label">Diferencia en cierres</div>
                              <div
                                className="mj-stat-value"
                                style={{ fontSize: 19, color: diffInfo.color }}
                              >
                                {diffInfo.valueText}
                              </div>
                              <div className="mj-stat-note">{diffInfo.noteText}</div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {cashReport.events.data.length === 0 ? (
                      <div className="mj-empty-state">
                        <h3>Sin eventos de caja en este período</h3>
                        <p>
                          No hay movimientos de caja con estos filtros.
                        </p>
                      </div>
                    ) : (
                      <div className="mj-table-wrap">
                        <table className="mj-table mj-stack-table mj-report-table">
                          <thead>
                            <tr>
                              <th>Evento</th>
                              <th>Caja</th>
                              <th>Persona</th>
                              <th>Importe</th>
                              <th>Efectivo esperado</th>
                              <th>Diferencia</th>
                              <th>Motivo</th>
                            </tr>
                          </thead>
                          <tbody>
                            {cashReport.events.data.map((ev) => (
                              <tr key={`${ev.event_type}-${ev.event_id}-${ev.session_id}`}>
                                <td className="is-stack-title">
                                  <span className={`mj-badge ${CASH_EVENT_BADGE[ev.event_type]}`}>
                                    {CASH_EVENT_LABELS[ev.event_type]}
                                  </span>
                                  <div
                                    style={{
                                      fontSize: 12,
                                      color: 'var(--mj-ink-muted)',
                                      marginTop: 3,
                                    }}
                                  >
                                    {formatServerDateTime(ev.occurred_at)}
                                  </div>
                                </td>
                                <td data-label="Caja" style={{ fontSize: 13 }}>
                                  <strong>{ev.register_name}</strong>
                                </td>
                                <td data-label="Persona" style={{ fontSize: 13 }}>
                                  <div>{ev.actor_name}</div>
                                  {ev.actor_id !== ev.cashier_id && (
                                    <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)' }}>
                                      Sesión de: {ev.cashier_name}
                                    </div>
                                  )}
                                </td>
                                <td data-label="Importe" style={{ fontWeight: 700 }}>
                                  {nullableMoney(ev.amount_cents, 'No disponible')}
                                </td>
                                <td
                                  data-label="Efectivo esperado"
                                  className={ev.event_type !== 'closing' ? 'is-stack-hide' : undefined}
                                  style={{ fontWeight: 700 }}
                                >
                                  {ev.event_type === 'closing'
                                    ? nullableMoney(ev.expected_cents, 'No disponible')
                                    : '—'}
                                </td>
                                <td
                                  data-label="Diferencia"
                                  className={ev.event_type !== 'closing' ? 'is-stack-hide' : undefined}
                                  style={{
                                    fontWeight: 800,
                                    color:
                                      ev.event_type !== 'closing' || ev.difference_cents === null
                                        ? 'var(--mj-ink-muted)'
                                        : ev.difference_cents < 0
                                          ? 'var(--mj-red)'
                                          : ev.difference_cents > 0
                                            ? 'var(--cb-success-ink)'
                                            : 'var(--mj-ink)',
                                  }}
                                >
                                  {ev.event_type === 'closing'
                                    ? nullableMoney(ev.difference_cents, 'No disponible')
                                    : '—'}
                                </td>
                                <td
                                  data-label="Motivo"
                                  className={ev.reason ? undefined : 'is-stack-hide'}
                                  style={{ fontSize: 12.5 }}
                                >
                                  {ev.reason ?? '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {renderPagination(cashReport.events)}
                  </div>
                )}

                {/* 4) INVENTARIO ACTUAL DE LA SUCURSAL */}
                {activeTab === 'inventory' && inventoryReport && (
                  <div>
                    {inventoryReport.data.length === 0 ? (
                      <div className="mj-empty-state">
                        <h3>Sin productos para los filtros seleccionados</h3>
                        <p>
                          No hay productos en {activeBranch?.name} con estos filtros.
                        </p>
                      </div>
                    ) : (
                      <div className="mj-table-wrap">
                        <table className="mj-table mj-stack-table mj-report-table">
                          <thead>
                            <tr>
                              <th>Producto</th>
                              <th>SKU</th>
                              {isAdmin && <th>Estado</th>}
                              <th>Stock</th>
                            </tr>
                          </thead>
                          <tbody>
                            {inventoryReport.data.map((item) => (
                              <tr key={item.product_id}>
                                <td className="is-stack-title" style={{ fontWeight: 700 }}>
                                  {item.name}
                                </td>
                                <td data-label="SKU">
                                  <span className="mj-sku-pill" title={item.sku}>
                                    {item.sku}
                                  </span>
                                </td>
                                {isAdmin && (
                                  <td data-label="Estado">
                                    <span
                                      className={`mj-badge ${
                                        item.active ? 'mj-badge-success' : 'mj-badge-neutral'
                                      }`}
                                    >
                                      <span
                                        className={`mj-dot ${item.active ? '' : 'is-hollow'}`}
                                        aria-hidden="true"
                                      />
                                      {item.active ? 'Activo' : 'Inactivo'}
                                    </span>
                                  </td>
                                )}
                                <td data-label="Stock">
                                  <InventoryStockBadge stock={item} />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {renderPagination(inventoryReport)}
                  </div>
                )}

                {/* 5) MOVIMIENTOS DE INVENTARIO EN EL PERÍODO */}
                {activeTab === 'inventory-movements' && movementsReport && (
                  <div>
                    {movementsReport.movements.data.length === 0 ? (
                      <div className="mj-empty-state">
                        <h3>Sin movimientos de inventario en este período</h3>
                        <p>
                          No hay movimientos en {activeBranch?.name} con estos filtros.
                        </p>
                      </div>
                    ) : (
                      <div className="mj-table-wrap">
                        <table className="mj-table mj-stack-table mj-report-table">
                          <thead>
                            <tr>
                              <th>Producto</th>
                              <th>Fecha</th>
                              <th>Tipo</th>
                              <th>Cantidad</th>
                              <th>Stock</th>
                              <th>Responsable</th>
                            </tr>
                          </thead>
                          <tbody>
                            {movementsReport.movements.data.map((mv) => {
                              const beforeText = formatStockSnapshot(
                                mv.mode_before,
                                mv.units_before,
                              );
                              const afterText = formatStockSnapshot(mv.mode_after, mv.units_after);

                              let qtyText = '—';
                              if (mv.delta_units !== null) {
                                qtyText = `${mv.delta_units > 0 ? `+${mv.delta_units}` : mv.delta_units} u.`;
                              } else if (mv.quantity_units !== null) {
                                qtyText =
                                  mv.type === 'sale' && mv.mode_after === 'unlimited'
                                    ? `${mv.quantity_units} u. vendidas (ilimitado)`
                                    : `${mv.quantity_units} u.`;
                              }

                              return (
                                <tr key={mv.id}>
                                  <td className="is-stack-title">
                                    <div>
                                      <div style={{ fontWeight: 700 }}>{mv.product_name}</div>
                                      <span className="mj-sku-pill" title={mv.sku}>
                                        {mv.sku}
                                      </span>
                                    </div>
                                  </td>
                                  <td data-label="Fecha" style={{ fontSize: 12.5 }}>
                                    {formatServerDateTime(mv.created_at)}
                                  </td>
                                  <td data-label="Tipo">
                                    <div className="mj-chip-list">
                                      <span className={`mj-badge ${MOVEMENT_BADGE[mv.type]}`}>
                                        {INVENTORY_MOVEMENT_LABELS[mv.type]}
                                      </span>
                                      {mv.sale_id !== null && (
                                        <span className="mj-badge mj-badge-neutral">
                                          Venta #{mv.sale_id}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td data-label="Cantidad" style={{ fontWeight: 800 }}>
                                    {qtyText}
                                  </td>
                                  <td data-label="Stock" style={{ fontSize: 12.5 }}>
                                    <div>
                                      {beforeText} → <strong>{afterText}</strong>
                                    </div>
                                    {mv.mode_before !== mv.mode_after && (
                                      <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)' }}>
                                        {formatModeLabel(mv.mode_before)} → {formatModeLabel(mv.mode_after)}
                                      </div>
                                    )}
                                  </td>
                                  <td data-label="Responsable" style={{ fontSize: 12.5 }}>
                                    <div>
                                      <strong>{mv.user_name}</strong>
                                      {mv.reason && (
                                        <div style={{ color: 'var(--mj-ink-secondary)', marginTop: 2 }}>
                                          {mv.reason}
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {renderPagination(movementsReport.movements)}
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
