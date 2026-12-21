import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getBranchProductsReport,
  getBranchSalesReport,
  listAdminRegisters,
  listAdminUsers,
  listAssignedBranches,
  listBranchRegisters,
} from '../api/client';
import { ApiError } from '../api/errors';
import { useAdminBranch } from '../hooks/adminBranch';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { ChevronRightIcon, RefreshIcon } from '../components/Icons';
import type {
  AdminRegister,
  AppScreen,
  Branch,
  BranchProductsReportRow,
  MeResponse,
  SelectedWorkstation,
} from '../types/api';
import { formatBusinessTodayLong, formatServerTime, getBusinessTodayYmd } from '../utils/datetime';
import { formatCentsToBolivianos } from '../utils/money';

interface DashboardScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  onSelectWorkstation: (ws: SelectedWorkstation) => void;
  onNavigate: (screen: AppScreen) => void;
}

interface RegisterRow extends AdminRegister {
  branchName: string;
}

interface TodaySummary {
  salesCount: number;
  totalCents: number;
  units: number;
  topProducts: BranchProductsReportRow[];
}

const EMPTY_TODAY: TodaySummary = {
  salesCount: 0,
  totalCents: 0,
  units: 0,
  topProducts: [],
};

/**
 * Panel de administración: lo que pasa hoy en las sucursales asignadas.
 * Ventas del día, cajas abiertas con quién las usa y lo más vendido.
 * La navegación vive en el menú lateral; aquí no se repite.
 */
export function DashboardScreen({
  workstation,
  onSelectWorkstation,
  onNavigate,
}: DashboardScreenProps) {
  const [loading, setLoading] = useState(true);
  // El panel muestra la sucursal activa del menú.
  const branchScope = useAdminBranch();
  const scopeLoading = branchScope?.loading ?? false;
  const scopedBranchId = branchScope?.branchId ?? null;
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [registers, setRegisters] = useState<RegisterRow[]>([]);
  const [today, setToday] = useState<TodaySummary>(EMPTY_TODAY);
  const [activeStaff, setActiveStaff] = useState<{
    active: number;
    total: number;
  }>({
    active: 0,
    total: 0,
  });
  const [mySession, setMySession] = useState<SelectedWorkstation | null>(null);
  const workstationRef = useRef(workstation);
  workstationRef.current = workstation;

  // Cada carga tiene un número: si el usuario sale del panel o vuelve a cargar,
  // la respuesta vieja se descarta y ya no toca el estado ni la caja elegida.
  const loadIdRef = useRef(0);

  const loadSummary = useCallback(async () => {
    const loadId = ++loadIdRef.current;
    const isCurrent = () => loadIdRef.current === loadId;
    setLoading(true);
    setErrorMsg(null);
    if (scopeLoading) return;
    try {
      const allAssigned = await listAssignedBranches();
      const assigned =
        scopedBranchId !== null ? allAssigned.filter((b) => b.id === scopedBranchId) : allAssigned;
      if (!isCurrent()) return;
      setBranches(assigned);

      const todayYmd = getBusinessTodayYmd();
      const rows: RegisterRow[] = [];
      const summary: TodaySummary = {
        salesCount: 0,
        totalCents: 0,
        units: 0,
        topProducts: [],
      };
      const productTotals = new Map<string, BranchProductsReportRow>();
      let detected: SelectedWorkstation | null = null;
      let partialFailure = false;

      // Las sucursales se consultan a la vez; si una consulta falla, el resto del panel se muestra igual.
      const perBranch = await Promise.all(
        assigned.map(async (b) => {
          const [adminRegs, myRegs, sales, products] = await Promise.allSettled([
            listAdminRegisters(b.id),
            listBranchRegisters(b.id),
            getBranchSalesReport({
              branchId: b.id,
              from: todayYmd,
              to: todayYmd,
              perPage: 1,
            }),
            getBranchProductsReport({
              branchId: b.id,
              from: todayYmd,
              to: todayYmd,
              perPage: 5,
            }),
          ]);
          return { b, adminRegs, myRegs, sales, products };
        }),
      );
      if (!isCurrent()) return;

      for (const { b, adminRegs, myRegs, sales, products } of perBranch) {
        if (adminRegs.status === 'fulfilled') {
          rows.push(
            ...adminRegs.value.map((r) => ({
              ...r,
              branchName: b.name,
            })),
          );
        } else partialFailure = true;
        if (sales.status === 'fulfilled') {
          summary.salesCount += sales.value.summary.sales_count;
          summary.totalCents += sales.value.summary.total_cents;
        } else partialFailure = true;
        if (products.status === 'fulfilled') {
          summary.units += products.value.summary.units;
          for (const row of products.value.details.data) {
            const prev = productTotals.get(row.sku);
            productTotals.set(
              row.sku,
              prev
                ? {
                    ...prev,
                    units: prev.units + row.units,
                    total_cents: prev.total_cents + row.total_cents,
                  }
                : { ...row },
            );
          }
        } else partialFailure = true;
        if (myRegs.status === 'fulfilled' && !detected) {
          const mine = myRegs.value.find((r) => r.my_session_id !== null);
          if (mine) {
            detected = {
              branchId: b.id,
              branchName: b.name,
              registerId: mine.id,
              registerName: mine.name,
              sessionId: mine.my_session_id,
              isOpen: mine.is_open,
            };
          }
        }
      }

      summary.topProducts = [...productTotals.values()]
        .sort((a, b) => b.units - a.units || b.total_cents - a.total_cents)
        .slice(0, 5);

      setRegisters(rows);
      setToday(summary);
      setMySession(detected);
      if (detected && !workstationRef.current?.sessionId) {
        onSelectWorkstation(detected);
      }

      try {
        const users = await listAdminUsers();
        if (!isCurrent()) return;
        setActiveStaff({
          active: users.filter((u) => u.active).length,
          total: users.length,
        });
      } catch {
        partialFailure = true;
      }

      if (partialFailure && isCurrent()) {
        setErrorMsg(
          'Parte del panel no se pudo cargar. Pulsa «Actualizar» para intentarlo de nuevo.',
        );
      }
    } catch (err) {
      if (!isCurrent()) return;
      setErrorMsg(err instanceof ApiError ? err.message : 'No se pudo cargar el panel.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [onSelectWorkstation, scopeLoading, scopedBranchId]);

  useEffect(() => {
    void loadSummary();
    return () => {
      // Al salir del panel, invalida la carga en curso.
      loadIdRef.current += 1;
    };
  }, [loadSummary]);

  const openRegisters = registers.filter((r) => r.is_open);
  const multiBranch = branches.length > 1;
  const branchLabel =
    branches.length === 0
      ? 'Sin sucursal asignada'
      : multiBranch
        ? `${branches.length} sucursales`
        : branches[0].name;
  const maxUnits = today.topProducts.reduce((max, p) => Math.max(max, p.units), 0);

  return (
    <div className="mj-dashboard">
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Panel</h1>
          <p className="mj-page-subtitle mj-dashboard-date">
            {branchLabel} · {formatBusinessTodayLong()}
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            onClick={() => void loadSummary()}
            disabled={loading}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />

      {!loading && branches.length === 0 && (
        <FeedbackBanner
          kind="info"
          message="Para ver ventas y cajas, asígnate una sucursal desde «Usuarios»."
        />
      )}

      <div className="mj-stats-grid mj-dash-stats">
        <div className="mj-stat-card">
          <div>
            <div className="mj-stat-label">Vendido hoy</div>
            <div className="mj-stat-value">
              {loading ? '…' : formatCentsToBolivianos(today.totalCents)}
            </div>
            <div className="mj-stat-note">
              {loading
                ? 'Consultando…'
                : `${today.salesCount} ${today.salesCount === 1 ? 'venta' : 'ventas'}`}
            </div>
          </div>
        </div>
        <div className="mj-stat-card">
          <div>
            <div className="mj-stat-label">Unidades vendidas</div>
            <div className="mj-stat-value">{loading ? '…' : today.units}</div>
            <div className="mj-stat-note">
              {loading || today.salesCount === 0
                ? 'Desde las 00:00'
                : `${(today.units / today.salesCount).toFixed(1)} por venta`}
            </div>
          </div>
        </div>
        <div className="mj-stat-card">
          <div>
            <div className="mj-stat-label">Cajas abiertas</div>
            <div className="mj-stat-value">
              {loading ? '…' : `${openRegisters.length} de ${registers.length}`}
            </div>
            <div className="mj-stat-note">
              {loading
                ? 'Consultando…'
                : openRegisters.length === 0
                  ? 'Ninguna en uso'
                  : `${openRegisters.length === 1 ? 'Una persona' : `${openRegisters.length} personas`} atendiendo`}
            </div>
          </div>
        </div>
        <div className="mj-stat-card">
          <div>
            <div className="mj-stat-label">Personal activo</div>
            <div className="mj-stat-value">{loading ? '…' : activeStaff.active}</div>
            <div className="mj-stat-note">
              {loading
                ? 'Consultando…'
                : activeStaff.total > activeStaff.active
                  ? `${activeStaff.total - activeStaff.active} ${activeStaff.total - activeStaff.active === 1 ? 'cuenta inactiva' : 'cuentas inactivas'}`
                  : 'Todas las cuentas activas'}
            </div>
          </div>
        </div>
      </div>

      <div className="mj-dash-split">
        <section className="mj-card mj-dash-panel" aria-labelledby="dash-registers-title">
          <div className="mj-card-header">
            <h2 id="dash-registers-title" className="mj-card-title">
              Cajas
            </h2>
            <button
              type="button"
              className="mj-btn mj-btn-ghost mj-btn-sm"
              onClick={() => onNavigate('admin-branches')}
            >
              <span>Administrar</span>
              <ChevronRightIcon size={16} />
            </button>
          </div>

          {loading ? (
            <p className="mj-dash-empty">Consultando cajas…</p>
          ) : registers.length === 0 ? (
            <p className="mj-dash-empty">Todavía no hay cajas en tus sucursales.</p>
          ) : (
            <ul className="mj-dash-register-list">
              {registers.map((reg) => {
                const isMine =
                  reg.is_open &&
                  reg.open_session_id != null &&
                  reg.open_session_id === (workstation?.sessionId ?? mySession?.sessionId);
                return (
                  <li key={reg.id} className={`mj-dash-register ${reg.is_open ? 'is-open' : ''}`}>
                    <span className="mj-dash-register-name">
                      {multiBranch ? `${reg.branchName} · ${reg.name}` : reg.name}
                    </span>
                    {reg.is_open ? (
                      <span className="mj-dash-register-who">
                        <span className="mj-dot is-ok" aria-hidden="true" />
                        {isMine ? 'Tú' : (reg.open_session_user_name ?? 'En uso')}
                        {reg.open_session_opened_at && (
                          <span className="mj-dash-register-since">
                            desde {formatServerTime(reg.open_session_opened_at)}
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="mj-dash-register-who is-free">
                        <span className="mj-dot is-hollow" aria-hidden="true" />
                        Libre
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="mj-card mj-dash-panel" aria-labelledby="dash-top-title">
          <div className="mj-card-header">
            <h2 id="dash-top-title" className="mj-card-title">
              Más vendido hoy
            </h2>
            <button
              type="button"
              className="mj-btn mj-btn-ghost mj-btn-sm"
              onClick={() => onNavigate('admin-reports')}
            >
              <span>Reportes</span>
              <ChevronRightIcon size={16} />
            </button>
          </div>

          {loading ? (
            <p className="mj-dash-empty">Consultando ventas…</p>
          ) : today.topProducts.length === 0 ? (
            <p className="mj-dash-empty">Todavía no hay ventas hoy.</p>
          ) : (
            <ol className="mj-dash-top-list">
              {today.topProducts.map((p) => (
                <li key={p.sku} className="mj-dash-top-row">
                  <span className="mj-dash-top-sku">{p.sku}</span>
                  <span className="mj-dash-top-bar" aria-hidden="true">
                    <span
                      style={{
                        width: `${maxUnits ? Math.max(6, (p.units / maxUnits) * 100) : 0}%`,
                      }}
                    />
                  </span>
                  <span className="mj-dash-top-units">{p.units} u.</span>
                  <span className="mj-dash-top-total">
                    {formatCentsToBolivianos(p.total_cents)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
