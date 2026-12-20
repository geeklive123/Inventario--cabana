import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  getBranchCashReport,
  getBranchInventoryMovementsReport,
  getBranchProductsReport,
  getBranchSalesReport,
  listAdminUsers,
  listAssignedBranches,
  listBranchInventory,
  listBranchRegisters,
} from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  AlertIcon,
  BranchIcon,
  CashIcon,
  ChartBarIcon,
  InventoryIcon,
  LockIcon,
  PackageIcon,
  RefreshIcon,
  SearchIcon,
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
import { formatCentsToBolivianos, formatNullableCents } from '../utils/money';
import {
  describeUtcFilterWindow,
  formatServerUtcTimestamp,
  getTodayUtcDateString,
  getUtcDateDaysAgo,
  validateUtcReportPeriod,
} from '../utils/reportDates';

type ReportTab = 'sales' | 'products' | 'cash' | 'inventory' | 'inventory-movements';

interface ReportsPreviewScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  onNavigate: (screen: AppScreen) => void;
}

const CASH_EVENT_LABELS: Record<CashReportEventType, string> = {
  opening: 'Apertura de caja',
  cash_sale: 'Venta en efectivo',
  in: 'Ingreso de efectivo',
  out: 'Egreso de efectivo',
  closing: 'Cierre físico',
};

const INVENTORY_MOVEMENT_LABELS: Record<InventoryMovementType, string> = {
  initial: 'Configuración inicial',
  mode_change: 'Cambio de modalidad',
  entry: 'Entrada',
  adjustment: 'Ajuste',
  count: 'Conteo físico',
  sale: 'Venta',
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

function summarizeCashBucket(bucket: CashReportBucketSummary): {
  valueText: string;
  noteText: string;
  isPartialOrUnknown: boolean;
} {
  if (bucket.count === 0) {
    return {
      valueText: formatCentsToBolivianos(0),
      noteText: '0 eventos en el período',
      isPartialOrUnknown: false,
    };
  }
  if (bucket.unknown_amount_count >= bucket.count) {
    return {
      valueText: 'No disponible',
      noteText: `${bucket.count} evento(s) con importe histórico null`,
      isPartialOrUnknown: true,
    };
  }
  if (bucket.unknown_amount_count > 0) {
    return {
      valueText: `${formatCentsToBolivianos(bucket.known_amount_cents)} (parcial)`,
      noteText: `${bucket.count} evento(s) · ${bucket.unknown_amount_count} sin dato (null)`,
      isPartialOrUnknown: true,
    };
  }
  return {
    valueText: formatCentsToBolivianos(bucket.known_amount_cents),
    noteText: `${bucket.count} evento(s) con importe conocido`,
    isPartialOrUnknown: false,
  };
}

function summarizeClosingDifference(closing: CashReportClosingSummary): {
  valueText: string;
  noteText: string;
  color: string;
} {
  if (closing.count === 0) {
    return {
      valueText: formatCentsToBolivianos(0),
      noteText: '0 cierres en el período',
      color: 'var(--mj-ink)',
    };
  }
  if (closing.unknown_difference_count >= closing.count) {
    return {
      valueText: 'No disponible',
      noteText: `${closing.unknown_difference_count} cierre(s) histórico(s) sin diferencia (null)`,
      color: 'var(--mj-ink-muted)',
    };
  }
  const color =
    closing.known_difference_cents < 0
      ? 'var(--mj-red)'
      : closing.known_difference_cents > 0
        ? 'var(--mj-teal-ink)'
        : 'var(--mj-ink)';
  if (closing.unknown_difference_count > 0 || closing.unknown_expected_count > 0) {
    return {
      valueText: `${formatCentsToBolivianos(closing.known_difference_cents)} (parcial)`,
      noteText: `${closing.unknown_difference_count} diferencia(s) null · ${closing.unknown_expected_count} esperado(s) null`,
      color,
    };
  }
  return {
    valueText: formatCentsToBolivianos(closing.known_difference_cents),
    noteText: `${closing.count} cierre(s) con arqueo completo`,
    color,
  };
}

export function ReportsPreviewScreen({
  user,
  workstation,
  onNavigate,
}: ReportsPreviewScreenProps) {
  const isAdmin = user.role === 'admin';

  const [activeTab, setActiveTab] = useState<ReportTab>(isAdmin ? 'sales' : 'inventory');

  // Sucursales autorizadas y catálogos auxiliares de filtros
  const [loadingBranches, setLoadingBranches] = useState(true);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(null);
  const [branchRegisters, setBranchRegisters] = useState<PosRegister[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);

  // Período UTC (por defecto últimos 30 días en reloj UTC del backend)
  const [dateFrom, setDateFrom] = useState<string>(() => getUtcDateDaysAgo(29));
  const [dateTo, setDateTo] = useState<string>(() => getTodayUtcDateString());
  const [perPage, setPerPage] = useState<number>(25);
  const [page, setPage] = useState<number>(1);

  // Filtros opcionales según endpoint
  const [registerIdFilter, setRegisterIdFilter] = useState<string>('');
  const [cashierIdFilter, setCashierIdFilter] = useState<string>('');
  const [cashEventTypeFilter, setCashEventTypeFilter] = useState<CashReportEventType | ''>('');

  const [inventoryModeFilter, setInventoryModeFilter] = useState<InventoryModeFilter>('all');
  const [inventorySearchInput, setInventorySearchInput] = useState<string>('');
  const [appliedInventorySearch, setAppliedInventorySearch] = useState<string>('');

  const [movementTypeFilter, setMovementTypeFilter] = useState<InventoryMovementType | ''>('');
  const [movementUserIdFilter, setMovementUserIdFilter] = useState<string>('');
  const [movementProductIdFilter, setMovementProductIdFilter] = useState<string>('');

  // Estados de consulta y respuestas
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [serverTimezone, setServerTimezone] = useState<string>('UTC');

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
  const periodValidation = validateUtcReportPeriod(dateFrom, dateTo);
  const utcWindowInfo = describeUtcFilterWindow(dateFrom, dateTo);

  const fetchActiveReport = useCallback(async () => {
    if (selectedBranchId === null) return;

    if (!isAdmin && (activeTab === 'sales' || activeTab === 'products' || activeTab === 'cash')) {
      return;
    }

    if (activeTab !== 'inventory') {
      const check = validateUtcReportPeriod(dateFrom, dateTo);
      if (!check.valid) {
        setReportError(check.error);
        return;
      }
    }

    const parsedRegisterId =
      registerIdFilter.trim() !== '' ? Number(registerIdFilter) : undefined;
    const parsedCashierId =
      cashierIdFilter.trim() !== '' ? Number(cashierIdFilter) : undefined;
    const parsedMovUserId =
      movementUserIdFilter.trim() !== '' ? Number(movementUserIdFilter) : undefined;
    const parsedMovProductId =
      movementProductIdFilter.trim() !== '' ? Number(movementProductIdFilter) : undefined;

    if (
      activeTab === 'inventory-movements' &&
      parsedMovProductId !== undefined &&
      (!Number.isInteger(parsedMovProductId) || parsedMovProductId < 1)
    ) {
      setReportError('El filtro de ID de producto debe ser un número entero mayor o igual a 1.');
      return;
    }

    if (
      activeTab === 'inventory-movements' &&
      parsedMovUserId !== undefined &&
      (!Number.isInteger(parsedMovUserId) || parsedMovUserId < 1)
    ) {
      setReportError('El filtro de ID de usuario debe ser un número entero mayor o igual a 1.');
      return;
    }

    const seq = ++requestSeqRef.current;
    setLoadingReport(true);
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
        setSalesReport(res);
        setServerTimezone(res.timezone || 'UTC');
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
        setProductsReport(res);
        setServerTimezone(res.timezone || 'UTC');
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
        setCashReport(res);
        setServerTimezone(res.timezone || 'UTC');
      } else if (activeTab === 'inventory') {
        const res = await listBranchInventory({
          branchId: selectedBranchId,
          mode: inventoryModeFilter === 'all' ? undefined : inventoryModeFilter,
          q: appliedInventorySearch || undefined,
          page,
          perPage,
        });
        if (seq !== requestSeqRef.current) return;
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
        setMovementsReport(res);
        setServerTimezone(res.timezone || 'UTC');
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

  function handleSelectTab(nextTab: ReportTab) {
    if (!isAdmin && (nextTab === 'sales' || nextTab === 'products' || nextTab === 'cash')) {
      return;
    }
    setActiveTab(nextTab);
    setPage(1);
  }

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
          Página <strong>{meta.current_page}</strong> de <strong>{safeLastPage}</strong> · Total:{' '}
          <strong>{meta.total}</strong> registro(s)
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

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">
            {isAdmin ? 'Administración y Operación · Sprint 06' : 'Consulta por Sucursal · Sprint 06'}
          </div>
          <h1 className="mj-page-title">Reportes por sucursal</h1>
          <p className="mj-page-subtitle">
            {isAdmin
              ? 'Ventas por fecha, caja y cajera; productos por SKU histórico; eventos y arqueos de caja; e inventario actual y movimientos (sin consolidado multi-sucursal ni utilidad/valorización).'
              : 'Consulta el inventario actual y los movimientos de inventario de tus sucursales asignadas.'}
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-primary mj-btn-sm"
            onClick={() => void fetchActiveReport()}
            disabled={loadingBranches || loadingReport || selectedBranchId === null}
          >
            <RefreshIcon />
            <span>{loadingReport ? 'Consultando...' : 'Actualizar reporte'}</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={reportError} onDismiss={() => setReportError(null)} />

      {!isAdmin && (
        <FeedbackBanner
          kind="info"
          message="Permisos provisionales del Sprint 06: como cajera puedes consultar el inventario actual y los movimientos de inventario de tus sucursales asignadas (excluyendo productos inactivos). Los reportes financieros de toda la sucursal (ventas, productos vendidos y caja) requieren rol de administrador; tus propias sesiones siguen disponibles en «Movimientos y cierres»."
        />
      )}

      {loadingBranches ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" role="status" aria-label="Cargando sucursales autorizadas" />
          <p style={{ marginTop: 10 }}>Verificando tus sucursales asignadas...</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <h3>Sin sucursales asignadas para consultar reportes</h3>
          <p>
            El contrato del Sprint 06 exige asignación activa a la sucursal consultada (incluso para
            administradores). Sin sucursales asignadas el servidor rechaza las consultas con 403.
          </p>
          {isAdmin && (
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
          {/* BARRA PRINCIPAL DE SUCURSAL, PERÍODO UTC Y PAGINACIÓN */}
          <div className="mj-card" style={{ marginBottom: 16 }}>
            <div className="mj-toolbar" style={{ marginBottom: 12 }}>
              <div className="mj-field" style={{ flex: '1 1 210px' }}>
                <label className="mj-label" htmlFor="rep-branch-select">
                  Sucursal autorizada
                </label>
                <select
                  id="rep-branch-select"
                  className="mj-select"
                  value={selectedBranchId ?? ''}
                  onChange={(e) => handleSelectBranch(Number(e.target.value))}
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              {isPeriodTab ? (
                <>
                  <div className="mj-field" style={{ minWidth: 160 }}>
                    <label className="mj-label" htmlFor="rep-date-from">
                      Desde (fecha UTC)
                    </label>
                    <input
                      id="rep-date-from"
                      type="date"
                      className="mj-input"
                      value={dateFrom}
                      onChange={(e) => {
                        setDateFrom(e.target.value);
                        setPage(1);
                      }}
                    />
                  </div>

                  <div className="mj-field" style={{ minWidth: 160 }}>
                    <label className="mj-label" htmlFor="rep-date-to">
                      Hasta (fecha UTC, máx. 366 días)
                    </label>
                    <input
                      id="rep-date-to"
                      type="date"
                      className="mj-input"
                      value={dateTo}
                      onChange={(e) => {
                        setDateTo(e.target.value);
                        setPage(1);
                      }}
                    />
                  </div>
                </>
              ) : (
                <div
                  className="mj-field"
                  style={{
                    flex: '2 1 280px',
                    justifyContent: 'center',
                    fontSize: 13,
                    color: 'var(--mj-ink-secondary)',
                  }}
                >
                  <strong>Consulta de inventario actual (sin rango de fechas):</strong> muestra el
                  estado vigente en <strong>{activeBranch?.name}</strong> sin valorización.
                </div>
              )}

              <div className="mj-field" style={{ width: 140 }}>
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
            </div>

            {/* DOCUMENTACIÓN EXPLÍCITA DE CONVERSIÓN DE HORARIO UTC VS. BOLIVIA PENDIENTE */}
            {isPeriodTab && (
              <div
                role="note"
                aria-label="Conversión de horario UTC del filtro"
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--mj-surface-muted, #F8FAFC)',
                  border: '1px solid var(--mj-border)',
                  fontSize: 12.5,
                  color: 'var(--mj-ink-secondary)',
                  lineHeight: 1.5,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: 'var(--mj-ink)' }}>
                  <AlertIcon size={16} />
                  <span>
                    Horario del filtro en <code>{serverTimezone}</code> — La zona comercial de
                    Bolivia aún debe confirmarse (no asumir que UTC es hora local)
                  </span>
                </div>
                <div style={{ marginTop: 4 }}>
                  Las fechas <code>from</code> y <code>to</code> se envían sin desplazamiento local y
                  el backend incluye desde el inicio de <code>from</code> hasta antes del día
                  posterior a <code>to</code> en <strong>UTC</strong>
                  {periodValidation.inclusiveDays !== null && periodValidation.inclusiveDays > 0
                    ? ` (${periodValidation.inclusiveDays} día(s) inclusivo(s))`
                    : ''}
                  .
                  {utcWindowInfo && (
                    <>
                      {' '}
                      Ventana exacta consultada: <code>{utcWindowInfo.utcStartInclusive}</code> a{' '}
                      <code>&lt; {utcWindowInfo.utcEndExclusive}</code>. Como referencia en{' '}
                      <code>UTC−04:00</code> (hora de Bolivia sin horario de verano, pendiente de
                      definición comercial), ese corte equivale a{' '}
                      <strong>
                        {utcWindowInfo.boliviaRefStartInclusive} hasta{' '}
                        {utcWindowInfo.boliviaRefEndInclusive}
                      </strong>
                      : las operaciones posteriores a las <code>20:00</code> en{' '}
                      <code>UTC−04:00</code> ya figuran en la fecha UTC siguiente.
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* PESTAÑAS DE REPORTES */}
          <div className="mj-card">
            <div
              className="mj-subtabs"
              role="tablist"
              aria-label="Secciones de reportes por sucursal"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'sales'}
                disabled={!isAdmin}
                className={`mj-subtab-btn ${activeTab === 'sales' ? 'is-active' : ''}`}
                onClick={() => handleSelectTab('sales')}
                title={!isAdmin ? 'Disponible solo para administradores asignados' : undefined}
              >
                {isAdmin ? <ChartBarIcon size={16} /> : <LockIcon size={15} />}
                <span>Ventas por fecha y caja</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'products'}
                disabled={!isAdmin}
                className={`mj-subtab-btn ${activeTab === 'products' ? 'is-active' : ''}`}
                onClick={() => handleSelectTab('products')}
                title={!isAdmin ? 'Disponible solo para administradores asignados' : undefined}
              >
                {isAdmin ? <PackageIcon size={16} /> : <LockIcon size={15} />}
                <span>Productos vendidos (SKU)</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'cash'}
                disabled={!isAdmin}
                className={`mj-subtab-btn ${activeTab === 'cash' ? 'is-active' : ''}`}
                onClick={() => handleSelectTab('cash')}
                title={!isAdmin ? 'Disponible solo para administradores asignados' : undefined}
              >
                {isAdmin ? <CashIcon size={16} /> : <LockIcon size={15} />}
                <span>Movimientos y cierres de caja</span>
              </button>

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

            {/* FILTROS SECUNDARIOS SEGÚN PESTAÑA */}
            {(activeTab === 'sales' || activeTab === 'products' || activeTab === 'cash') &&
              isAdmin && (
                <div className="mj-toolbar" style={{ marginBottom: 16 }}>
                  <div className="mj-field" style={{ minWidth: 180 }}>
                    <label className="mj-label" htmlFor="rep-register-filter">
                      Filtrar por caja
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
                      <option value="">Todas las cajas de la sucursal</option>
                      {branchRegisters.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} (#{r.id})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="mj-field" style={{ minWidth: 200 }}>
                    <label className="mj-label" htmlFor="rep-cashier-filter">
                      Filtrar por responsable de sesión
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
                          {u.name} ({u.role === 'admin' ? 'Admin' : 'Cajera'})
                        </option>
                      ))}
                    </select>
                  </div>

                  {activeTab === 'cash' && (
                    <div className="mj-field" style={{ minWidth: 210 }}>
                      <label className="mj-label" htmlFor="rep-cash-type-filter">
                        Tipo de evento (filtra tabla, no resumen)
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
                        <option value="opening">Aperturas (opening)</option>
                        <option value="cash_sale">Ventas en efectivo (cash_sale)</option>
                        <option value="in">Ingresos (in)</option>
                        <option value="out">Egresos (out)</option>
                        <option value="closing">Cierres físicos (closing)</option>
                      </select>
                    </div>
                  )}
                </div>
              )}

            {activeTab === 'inventory' && (
              <form
                onSubmit={handleApplyInventorySearch}
                className="mj-toolbar"
                style={{ marginBottom: 16 }}
              >
                <div className="mj-field" style={{ minWidth: 200 }}>
                  <label className="mj-label" htmlFor="rep-inv-mode-filter">
                    Modalidad de stock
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
                    <option value="all">Todas las modalidades</option>
                    <option value="controlled">Controlado</option>
                    <option value="unlimited">Ilimitado</option>
                    <option value="unconfigured">Sin configurar</option>
                  </select>
                </div>

                <div className="mj-field" style={{ flex: '1 1 240px' }}>
                  <label className="mj-label" htmlFor="rep-inv-search">
                    Buscar por SKU o nombre
                  </label>
                  <input
                    id="rep-inv-search"
                    type="text"
                    className="mj-input"
                    placeholder="Ej. DEMO-001 o Peluche..."
                    value={inventorySearchInput}
                    onChange={(e) => setInventorySearchInput(e.target.value)}
                  />
                </div>

                <div className="mj-field" style={{ justifyContent: 'flex-end' }}>
                  <span className="mj-label" aria-hidden="true">
                    &nbsp;
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="submit" className="mj-btn mj-btn-secondary mj-btn-sm">
                      <SearchIcon size={15} />
                      <span>Buscar</span>
                    </button>
                    {appliedInventorySearch !== '' && (
                      <button
                        type="button"
                        className="mj-btn mj-btn-ghost mj-btn-sm"
                        onClick={() => {
                          setInventorySearchInput('');
                          setAppliedInventorySearch('');
                          setPage(1);
                        }}
                      >
                        Limpiar
                      </button>
                    )}
                  </div>
                </div>
              </form>
            )}

            {activeTab === 'inventory-movements' && (
              <div className="mj-toolbar" style={{ marginBottom: 16 }}>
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
                    <option value="mode_change">Cambio de modalidad</option>
                    <option value="entry">Entrada</option>
                    <option value="adjustment">Ajuste</option>
                    <option value="count">Conteo físico</option>
                    <option value="sale">Venta</option>
                  </select>
                </div>

                {isAdmin && adminUsers.length > 0 ? (
                  <div className="mj-field" style={{ minWidth: 200 }}>
                    <label className="mj-label" htmlFor="rep-mov-user-filter">
                      Filtrar por responsable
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
                          {u.name} (#{u.id})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="mj-field" style={{ width: 170 }}>
                    <label className="mj-label" htmlFor="rep-mov-user-filter">
                      ID usuario (opcional)
                    </label>
                    <input
                      id="rep-mov-user-filter"
                      type="number"
                      min={1}
                      step={1}
                      className="mj-input"
                      placeholder="Todos"
                      value={movementUserIdFilter}
                      onChange={(e) => {
                        setMovementUserIdFilter(e.target.value);
                        setPage(1);
                      }}
                    />
                  </div>
                )}

                <div className="mj-field" style={{ width: 180 }}>
                  <label className="mj-label" htmlFor="rep-mov-product-filter">
                    ID producto (opcional)
                  </label>
                  <input
                    id="rep-mov-product-filter"
                    type="number"
                    min={1}
                    step={1}
                    className="mj-input"
                    placeholder="Todos"
                    value={movementProductIdFilter}
                    onChange={(e) => {
                      setMovementProductIdFilter(e.target.value);
                      setPage(1);
                    }}
                  />
                </div>
              </div>
            )}

            {/* CONTENIDO DE CADA REPORTE */}
            {loadingReport ? (
              <div className="mj-empty-state" style={{ padding: '28px 16px' }}>
                <div className="mj-spinner" role="status" aria-label="Consultando reporte" />
                <p style={{ marginTop: 10 }}>Consultando datos del servidor...</p>
              </div>
            ) : (
              <>
                {/* 1) VENTAS POR FECHA, CAJA Y CAJERA */}
                {activeTab === 'sales' && isAdmin && salesReport && (
                  <div>
                    <div className="mj-stats-grid" style={{ marginBottom: 16 }}>
                      <div className="mj-stat-card">
                        <div>
                          <div className="mj-stat-label">Ventas en el período filtrado</div>
                          <div className="mj-stat-value" style={{ fontSize: 23 }}>
                            {salesReport.summary.sales_count}
                          </div>
                          <div className="mj-stat-note">
                            Total de operaciones ({salesReport.from} a {salesReport.to} UTC)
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
                            {formatCentsToBolivianos(salesReport.summary.total_cents)}
                          </div>
                          <div className="mj-stat-note">
                            Cubre todo el período y filtros (nombres actuales de caja y persona)
                          </div>
                        </div>
                        <div className="mj-stat-icon is-teal">
                          <CashIcon />
                        </div>
                      </div>
                    </div>

                    {salesReport.details.data.length === 0 ? (
                      <div className="mj-empty-state">
                        <h3>Sin ventas registradas en este período</h3>
                        <p>
                          No existen ventas para {activeBranch?.name} con los filtros y fechas UTC
                          indicados.
                        </p>
                      </div>
                    ) : (
                      <div className="mj-table-wrap">
                        <table className="mj-table">
                          <thead>
                            <tr>
                              <th>Fecha (UTC)</th>
                              <th>Caja</th>
                              <th>Cajera responsable</th>
                              <th>Cantidad de ventas</th>
                              <th>Total vendido</th>
                            </tr>
                          </thead>
                          <tbody>
                            {salesReport.details.data.map((row) => (
                              <tr
                                key={`${row.sale_date}-${row.register_id}-${row.cashier_id}`}
                              >
                                <td style={{ fontWeight: 700 }}>{row.sale_date}</td>
                                <td>
                                  <strong>{row.register_name}</strong>{' '}
                                  <span style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                                    (#{row.register_id})
                                  </span>
                                </td>
                                <td>
                                  {row.cashier_name}{' '}
                                  <span style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                                    (#{row.cashier_id})
                                  </span>
                                </td>
                                <td>{row.sales_count}</td>
                                <td style={{ fontWeight: 800 }}>
                                  {formatCentsToBolivianos(row.total_cents)}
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
                {activeTab === 'products' && isAdmin && productsReport && (
                  <div>
                    <div className="mj-stats-grid" style={{ marginBottom: 16 }}>
                      <div className="mj-stat-card">
                        <div>
                          <div className="mj-stat-label">Unidades totales vendidas</div>
                          <div className="mj-stat-value" style={{ fontSize: 23 }}>
                            {productsReport.summary.units} u.
                          </div>
                          <div className="mj-stat-note">
                            Suma de unidades históricas en líneas de venta
                          </div>
                        </div>
                        <div className="mj-stat-icon">
                          <PackageIcon />
                        </div>
                      </div>

                      <div className="mj-stat-card">
                        <div>
                          <div className="mj-stat-label">Importe histórico de líneas</div>
                          <div className="mj-stat-value" style={{ fontSize: 23 }}>
                            {formatCentsToBolivianos(productsReport.summary.total_cents)}
                          </div>
                          <div className="mj-stat-note">
                            Subtotales guardados al vender (sin recalcular precios actuales ni
                            utilidad)
                          </div>
                        </div>
                        <div className="mj-stat-icon is-teal">
                          <CashIcon />
                        </div>
                      </div>
                    </div>

                    {productsReport.details.data.length === 0 ? (
                      <div className="mj-empty-state">
                        <h3>Sin productos vendidos en este período</h3>
                        <p>
                          No se registraron líneas de venta en {activeBranch?.name} para el rango
                          UTC seleccionado.
                        </p>
                      </div>
                    ) : (
                      <div className="mj-table-wrap">
                        <table className="mj-table">
                          <thead>
                            <tr>
                              <th>SKU histórico</th>
                              <th>Productos distintos bajo este SKU</th>
                              <th>Unidades vendidas</th>
                              <th>Subtotal histórico</th>
                            </tr>
                          </thead>
                          <tbody>
                            {productsReport.details.data.map((row) => (
                              <tr key={row.sku}>
                                <td>
                                  <span className="mj-sku-pill" style={{ whiteSpace: 'pre' }}>
                                    {row.sku}
                                  </span>
                                </td>
                                <td>{row.product_count}</td>
                                <td style={{ fontWeight: 700 }}>{row.units} u.</td>
                                <td style={{ fontWeight: 800 }}>
                                  {formatCentsToBolivianos(row.total_cents)}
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
                    <p
                      style={{
                        fontSize: 12.5,
                        color: 'var(--mj-ink-secondary)',
                        marginTop: 0,
                        marginBottom: 12,
                      }}
                    >
                      <strong>Regla del contrato:</strong> cada evento se incluye por su propia
                      fecha UTC aunque la sesión abarque otros días. Los conteos de cierre son
                      arqueos físicos (no ingresos adicionales), por lo que{' '}
                      <strong>no se suman los eventos para fabricar un saldo del período</strong>.
                      Cuando existen registros históricos con <code>null</code>, las sumas conocidas
                      son parciales.
                    </p>

                    <div className="mj-stats-grid" style={{ marginBottom: 16 }}>
                      {(
                        [
                          ['opening', 'Aperturas de caja', cashReport.summary.opening],
                          ['cash_sale', 'Ventas en efectivo', cashReport.summary.cash_sale],
                          ['in', 'Ingresos manuales', cashReport.summary.in],
                          ['out', 'Egresos manuales', cashReport.summary.out],
                          ['closing', 'Conteos físicos en cierres', cashReport.summary.closing],
                        ] as const
                      ).map(([key, label, bucket]) => {
                        const info = summarizeCashBucket(bucket);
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
                        const diffInfo = summarizeClosingDifference(cashReport.summary.closing);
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
                          No se registraron aperturas, ventas en efectivo, ingresos, egresos ni
                          cierres con los filtros seleccionados.
                        </p>
                      </div>
                    ) : (
                      <div className="mj-table-wrap">
                        <table className="mj-table">
                          <thead>
                            <tr>
                              <th>Evento / Fecha (UTC)</th>
                              <th>Sesión y Caja</th>
                              <th>Cajera / Actor</th>
                              <th>Importe o Conteo</th>
                              <th>Efectivo esperado</th>
                              <th>Diferencia</th>
                              <th>Motivo</th>
                            </tr>
                          </thead>
                          <tbody>
                            {cashReport.events.data.map((ev) => (
                              <tr key={`${ev.event_type}-${ev.event_id}-${ev.session_id}`}>
                                <td>
                                  <span
                                    className={`mj-badge ${
                                      ev.event_type === 'closing'
                                        ? 'mj-badge-purple'
                                        : ev.event_type === 'out'
                                          ? 'mj-badge-pink'
                                          : ev.event_type === 'in' || ev.event_type === 'cash_sale'
                                            ? 'mj-badge-teal'
                                            : 'mj-badge-gold'
                                    }`}
                                  >
                                    {CASH_EVENT_LABELS[ev.event_type]}
                                  </span>
                                  <div
                                    style={{
                                      fontSize: 12,
                                      color: 'var(--mj-ink-muted)',
                                      marginTop: 3,
                                    }}
                                  >
                                    {formatServerUtcTimestamp(ev.occurred_at)}
                                  </div>
                                </td>
                                <td style={{ fontSize: 13 }}>
                                  <strong>{ev.register_name}</strong>
                                  <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                                    Sesión #{ev.session_id} · Evento #{ev.event_id}
                                  </div>
                                </td>
                                <td style={{ fontSize: 13 }}>
                                  <div>{ev.actor_name}</div>
                                  {ev.actor_id !== ev.cashier_id && (
                                    <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)' }}>
                                      Sesión de: {ev.cashier_name}
                                    </div>
                                  )}
                                </td>
                                <td style={{ fontWeight: 700 }}>
                                  {formatNullableCents(ev.amount_cents, 'No disponible')}
                                </td>
                                <td style={{ fontWeight: 700 }}>
                                  {ev.event_type === 'closing'
                                    ? formatNullableCents(ev.expected_cents, 'No disponible')
                                    : '—'}
                                </td>
                                <td
                                  style={{
                                    fontWeight: 800,
                                    color:
                                      ev.event_type !== 'closing' || ev.difference_cents === null
                                        ? 'var(--mj-ink-muted)'
                                        : ev.difference_cents < 0
                                          ? 'var(--mj-red)'
                                          : ev.difference_cents > 0
                                            ? 'var(--mj-teal-ink)'
                                            : 'var(--mj-ink)',
                                  }}
                                >
                                  {ev.event_type === 'closing'
                                    ? formatNullableCents(ev.difference_cents, 'No disponible')
                                    : '—'}
                                </td>
                                <td style={{ fontSize: 12.5 }}>{ev.reason ?? '—'}</td>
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
                          No se encontraron registros de inventario actual en {activeBranch?.name}.
                        </p>
                      </div>
                    ) : (
                      <div className="mj-table-wrap">
                        <table className="mj-table">
                          <thead>
                            <tr>
                              <th>SKU</th>
                              <th>Producto</th>
                              {isAdmin && <th>Estado catálogo</th>}
                              <th>Modalidad</th>
                              <th>Disponibilidad actual</th>
                            </tr>
                          </thead>
                          <tbody>
                            {inventoryReport.data.map((item) => (
                              <tr key={item.product_id}>
                                <td>
                                  <span className="mj-sku-pill" style={{ whiteSpace: 'pre' }}>
                                    {item.sku}
                                  </span>
                                </td>
                                <td style={{ fontWeight: 700 }}>{item.name}</td>
                                {isAdmin && (
                                  <td>
                                    <span
                                      className={`mj-badge ${
                                        item.active ? 'mj-badge-teal' : 'mj-badge-gray'
                                      }`}
                                    >
                                      {item.active ? 'Activo' : 'Inactivo'}
                                    </span>
                                  </td>
                                )}
                                <td>
                                  {!item.configured ? (
                                    <span className="mj-badge mj-badge-gray">Sin configurar</span>
                                  ) : item.mode === 'unlimited' ? (
                                    <span className="mj-badge mj-badge-teal">∞ Ilimitado</span>
                                  ) : (
                                    <span className="mj-badge mj-badge-purple">● Controlado</span>
                                  )}
                                </td>
                                <td style={{ fontWeight: 800 }}>
                                  {!item.configured
                                    ? 'Sin configurar'
                                    : item.mode === 'unlimited'
                                      ? 'Ilimitado'
                                      : `${item.units ?? 0} unidades`}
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
                    <p
                      style={{
                        fontSize: 12.5,
                        color: 'var(--mj-ink-secondary)',
                        marginTop: 0,
                        marginBottom: 12,
                      }}
                    >
                      Trazabilidad histórica desde la implementación del módulo de movimientos (no
                      reconstruye cambios previos). En ventas sobre stock <code>Ilimitado</code> se
                      registran las unidades vendidas mientras las existencias anterior y posterior
                      permanecen sin saldo numérico ficticio.
                    </p>

                    {movementsReport.movements.data.length === 0 ? (
                      <div className="mj-empty-state">
                        <h3>Sin movimientos de inventario en este período</h3>
                        <p>
                          No existen movimientos registrados en {activeBranch?.name} para los
                          filtros y fechas UTC indicados.
                        </p>
                      </div>
                    ) : (
                      <div className="mj-table-wrap">
                        <table className="mj-table">
                          <thead>
                            <tr>
                              <th>Fecha (UTC)</th>
                              <th>SKU / Producto</th>
                              <th>Tipo y Venta</th>
                              <th>Variación / Unidades</th>
                              <th>Antes → Después</th>
                              <th>Responsable y Motivo</th>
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
                                  <td style={{ fontSize: 12.5 }}>
                                    {formatServerUtcTimestamp(mv.created_at)}
                                    <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)' }}>
                                      Mov. #{mv.id}
                                    </div>
                                  </td>
                                  <td>
                                    <span className="mj-sku-pill" style={{ whiteSpace: 'pre' }}>
                                      {mv.sku}
                                    </span>
                                    <div style={{ fontWeight: 700, marginTop: 3 }}>
                                      {mv.product_name}{' '}
                                      <span
                                        style={{
                                          fontWeight: 500,
                                          fontSize: 11.5,
                                          color: 'var(--mj-ink-muted)',
                                        }}
                                      >
                                        (#{mv.product_id})
                                      </span>
                                    </div>
                                  </td>
                                  <td>
                                    <span className="mj-badge mj-badge-purple">
                                      {INVENTORY_MOVEMENT_LABELS[mv.type]}
                                    </span>
                                    {mv.sale_id !== null && (
                                      <div style={{ marginTop: 4 }}>
                                        <span className="mj-badge mj-badge-teal">
                                          Venta #{mv.sale_id}
                                        </span>
                                      </div>
                                    )}
                                  </td>
                                  <td style={{ fontWeight: 800 }}>{qtyText}</td>
                                  <td style={{ fontSize: 12.5 }}>
                                    <div>
                                      {beforeText} → <strong>{afterText}</strong>
                                    </div>
                                    <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)' }}>
                                      {formatModeLabel(mv.mode_before)} →{' '}
                                      {formatModeLabel(mv.mode_after)}
                                    </div>
                                  </td>
                                  <td style={{ fontSize: 12.5 }}>
                                    <strong>{mv.user_name}</strong>{' '}
                                    <span style={{ color: 'var(--mj-ink-muted)' }}>
                                      (#{mv.user_id})
                                    </span>
                                    <div style={{ color: 'var(--mj-ink-secondary)', marginTop: 2 }}>
                                      {mv.reason}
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
