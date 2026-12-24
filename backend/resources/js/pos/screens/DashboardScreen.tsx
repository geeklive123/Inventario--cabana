import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  getBranchAttention,
  getBranchProductsReport,
  getBranchSalesReport,
  listAdminRegisters,
  listAdminUsers,
  listAssignedBranches,
  listBranchRegisters,
} from '../api/client';
import { ApiError } from '../api/errors';
import { useAdminBranch } from '../hooks/adminBranch';
import { useHasSection } from '../utils/roleSections';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  ArrowUpRightIcon,
  CashIcon,
  ChevronRightIcon,
  ClockIcon,
  PackageIcon,
  RefreshIcon,
  RegisterIcon,
  UsersIcon,
} from '../components/Icons';
import type {
  AdminRegister,
  AppScreen,
  Branch,
  BranchAttention,
  BranchProductsReportRow,
  MeResponse,
  SelectedWorkstation,
} from '../types/api';
import { formatBusinessTodayLong, formatServerTime, getBusinessTodayYmd } from '../utils/datetime';
import { formatCentsToBolivianos, formatUnits } from '../utils/money';

interface DashboardScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  onSelectWorkstation: (ws: SelectedWorkstation) => void;
  onNavigate: (screen: AppScreen) => void;
  /** Abre lo pendiente ya filtrado (agotados, cierres con diferencia, cajas de la sucursal). */
  onOpenAttention?: (target: AttentionTarget, branchId: number) => void;
}

export type AttentionTarget = 'qr' | 'out-of-stock' | 'cash-differences' | 'stale-sessions';

interface RegisterRow extends AdminRegister {
  branchName: string;
}

interface TodaySummary {
  salesCount: number;
  totalCents: number;
  returnedCents: number;
  units: number;
  topProducts: BranchProductsReportRow[];
}

const EMPTY_TODAY: TodaySummary = {
  salesCount: 0,
  totalCents: 0,
  returnedCents: 0,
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
  onOpenAttention,
}: DashboardScreenProps) {
  const hasSection = useHasSection();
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
  const [attention, setAttention] = useState<BranchAttention | null>(null);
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
        returnedCents: 0,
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
          summary.returnedCents += sales.value.summary.returned_cents ?? 0;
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

  // Los pendientes son de la sucursal activa. Si fallan, el resto del panel sigue igual.
  useEffect(() => {
    if (scopedBranchId === null || loading) return;
    let cancelled = false;
    getBranchAttention(scopedBranchId)
      .then((res) => {
        if (!cancelled) setAttention(res ?? null);
      })
      .catch(() => {
        if (!cancelled) setAttention(null);
      });
    return () => {
      cancelled = true;
    };
  }, [scopedBranchId, loading]);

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
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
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
          message="Para ver ventas y cajas, asígnate una sucursal desde «Usuarios y roles»."
        />
      )}

      <div className="mj-fl-stats">
        <StatTile
          tone="is-yellow"
          icon={<CashIcon size={18} />}
          label="Vendido hoy"
          value={loading ? '…' : formatCentsToBolivianos(today.totalCents)}
          note={
            loading
              ? 'Consultando…'
              : `${today.salesCount} ${today.salesCount === 1 ? 'venta' : 'ventas'}${
                  today.returnedCents > 0 ? ` · Devuelto ${formatCentsToBolivianos(today.returnedCents)}` : ''
                }`
          }
          goLabel="Ver ventas en Reportes"
          onGo={hasSection('reports') ? () => onNavigate('admin-reports') : undefined}
        />
        <StatTile
          tone="is-sky"
          icon={<PackageIcon size={18} />}
          label="Unidades vendidas"
          value={loading ? '…' : formatUnits(today.units)}
          note={
            loading || today.salesCount === 0
              ? 'Desde las 00:00'
              : `${(today.units / today.salesCount).toFixed(1)} por venta`
          }
          goLabel="Ver productos y stock"
          onGo={() => onNavigate('admin-products')}
        />
        <StatTile
          tone="is-blue"
          icon={<RegisterIcon size={18} />}
          label="Cajas abiertas"
          value={loading ? '…' : String(openRegisters.length)}
          of={loading ? undefined : registers.length}
          ariaValue={loading ? undefined : `${openRegisters.length} de ${registers.length}`}
          note={
            loading
              ? 'Consultando…'
              : openRegisters.length === 0
                ? 'Ninguna en uso'
                : `${openRegisters.length === 1 ? 'Una persona' : `${openRegisters.length} personas`} atendiendo`
          }
          ticks={loading ? undefined : { on: openRegisters.length, total: registers.length }}
          goLabel="Administrar cajas"
          onGo={hasSection('branches') ? () => onNavigate('admin-branches') : undefined}
        />
        <StatTile
          tone="is-ink"
          icon={<UsersIcon size={18} />}
          label="Personal activo"
          value={loading ? '…' : String(activeStaff.active)}
          of={loading ? undefined : activeStaff.total}
          note={
            loading
              ? 'Consultando…'
              : activeStaff.total > activeStaff.active
                ? `${activeStaff.total - activeStaff.active} ${activeStaff.total - activeStaff.active === 1 ? 'cuenta inactiva' : 'cuentas inactivas'}`
                : 'Todas las cuentas activas'
          }
          ticks={loading ? undefined : { on: activeStaff.active, total: activeStaff.total }}
          goLabel="Ver usuarios"
          onGo={hasSection('users') ? () => onNavigate('admin-users') : undefined}
        />
      </div>

      {attention && scopedBranchId !== null && onOpenAttention && (
        <AttentionList attention={attention} onOpen={(target) => onOpenAttention(target, scopedBranchId)} />
      )}

      <div className="mj-fl-split">
        <section className="mj-fl-group" aria-labelledby="dash-registers-title">
          <div className="mj-fl-group-head">
            <h2 id="dash-registers-title" className="mj-fl-group-title">
              <span className="mj-fl-dot is-live" aria-hidden="true" />
              Cajas
            </h2>
            <div className="mj-fl-group-meta">
              {!loading && registers.length > 0 && (
                <span>
                  {openRegisters.length} en uso · {registers.length - openRegisters.length} libres
                </span>
              )}
              <button
                type="button"
                className="mj-btn mj-btn-ghost mj-btn-sm"
                onClick={() => onNavigate('admin-branches')}
              >
                <span>Administrar</span>
                <ChevronRightIcon size={16} />
              </button>
            </div>
          </div>

          {loading ? (
            <p className="mj-fl-empty">Consultando cajas…</p>
          ) : registers.length === 0 ? (
            <p className="mj-fl-empty">Todavía no hay cajas en tus sucursales.</p>
          ) : (
            <ul className="mj-fl-rows">
              {registers.map((reg) => {
                const isMine =
                  reg.is_open &&
                  reg.open_session_id != null &&
                  reg.open_session_id === (workstation?.sessionId ?? mySession?.sessionId);
                const who = isMine ? 'Tú' : (reg.open_session_user_name ?? 'En uso');
                return (
                  <li key={reg.id} className="mj-fl-row">
                    <div className="mj-fl-row-main">
                      <div className="mj-fl-row-title">
                        {multiBranch ? `${reg.branchName} · ${reg.name}` : reg.name}
                      </div>
                      <div className="mj-fl-row-sub">{reg.is_open ? 'Abierta' : 'Libre'}</div>
                    </div>
                    <span className="mj-fl-sep" aria-hidden="true" />
                    {reg.is_open ? (
                      <span className="mj-fl-chip">
                        <span className="mj-fl-chip-avatar" aria-hidden="true">
                          {initials(who)}
                        </span>
                        {who}
                      </span>
                    ) : (
                      <span className="mj-fl-chip is-empty">Sin asignar</span>
                    )}
                    <span className="mj-fl-time">
                      {reg.is_open && reg.open_session_opened_at ? (
                        <>
                          <ClockIcon size={15} />
                          desde {formatServerTime(reg.open_session_opened_at)}
                        </>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="mj-fl-group" aria-labelledby="dash-top-title">
          <div className="mj-fl-group-head">
            <h2 id="dash-top-title" className="mj-fl-group-title">
              <span className="mj-fl-dot is-brand" aria-hidden="true" />
              Más vendido hoy
            </h2>
            <div className="mj-fl-group-meta">
              <button
                type="button"
                className="mj-btn mj-btn-ghost mj-btn-sm"
                onClick={() => onNavigate('admin-reports')}
              >
                <span>Reportes</span>
                <ChevronRightIcon size={16} />
              </button>
            </div>
          </div>

          {loading ? (
            <p className="mj-fl-empty">Consultando ventas…</p>
          ) : today.topProducts.length === 0 ? (
            <p className="mj-fl-empty">Todavía no hay ventas hoy.</p>
          ) : (
            <ol className="mj-fl-rows">
              {today.topProducts.map((p, index) => (
                <li key={p.sku} className="mj-fl-row">
                  <span className="mj-fl-rank" aria-hidden="true">
                    {index + 1}
                  </span>
                  <div className="mj-fl-row-main">
                    <div className="mj-fl-row-title mj-dash-top-name">{p.name || p.sku}</div>
                    <div className="mj-fl-row-sub">
                      {p.name ? `${p.sku} · ` : ''}
                      {formatUnits(p.units)} u.
                    </div>
                  </div>
                  <span className="mj-fl-row-bar" aria-hidden="true">
                    <span
                      style={{
                        width: `${maxUnits ? Math.max(6, (p.units / maxUnits) * 100) : 0}%`,
                      }}
                    />
                  </span>
                  <span className="mj-fl-amount">{formatCentsToBolivianos(p.total_cents)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}

function AttentionList({
  attention,
  onOpen,
}: {
  attention: BranchAttention;
  onOpen: (target: AttentionTarget) => void;
}) {
  const diff = attention.cash_differences;
  const items: Array<{ target: AttentionTarget; count: number; title: string; detail: string }> = [
    {
      target: 'qr' as const,
      count: attention.qr_to_review,
      title: attention.qr_to_review === 1 ? 'cobro QR por revisar' : 'cobros QR por revisar',
      detail: 'Confirma si el dinero entró al banco',
    },
    {
      target: 'stale-sessions' as const,
      count: attention.stale_open_sessions,
      title: attention.stale_open_sessions === 1 ? 'caja sin cerrar' : 'cajas sin cerrar',
      detail: 'Abiertas desde un día anterior',
    },
    {
      target: 'cash-differences' as const,
      count: diff.count,
      title: diff.count === 1 ? 'cierre con diferencia' : 'cierres con diferencia',
      detail: `${diff.total_cents < 0 ? 'Faltan' : 'Sobran'} ${formatCentsToBolivianos(Math.abs(diff.total_cents))} en total, últimos 7 días`,
    },
    {
      target: 'out-of-stock' as const,
      count: attention.out_of_stock,
      title: attention.out_of_stock === 1 ? 'producto agotado' : 'productos agotados',
      detail:
        attention.out_of_stock_selling > 0
          ? `${formatUnits(attention.out_of_stock_selling)} se vendieron este último mes`
          : 'Ninguno se vendió este último mes',
    },
  ].filter((item) => item.count > 0);

  return (
    <section className="mj-fl-group mj-attention" aria-labelledby="dash-attention-title">
      <div className="mj-fl-group-head">
        <h2 id="dash-attention-title" className="mj-fl-group-title">
          Por atender
        </h2>
      </div>
      {items.length === 0 ? (
        <p className="mj-fl-empty">Todo al día en esta sucursal.</p>
      ) : (
        <ul className="mj-attention-list">
          {items.map((item) => (
            <li key={item.target}>
              <button type="button" onClick={() => onOpen(item.target)}>
                <strong>{formatUnits(item.count)}</strong>
                <span className="mj-attention-text">
                  <span>{item.title}</span>
                  <small>{item.detail}</small>
                </span>
                <ChevronRightIcon size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '·';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? (/^\d+$/.test(parts[parts.length - 1]) ? parts[parts.length - 1] : parts[parts.length - 1][0]) : '';
  return (first + last).toUpperCase().slice(0, 2);
}

interface StatTileProps {
  tone: 'is-yellow' | 'is-sky' | 'is-blue' | 'is-ink';
  icon: React.ReactNode;
  label: string;
  value: string;
  of?: number;
  ariaValue?: string;
  note: string;
  ticks?: { on: number; total: number };
  goLabel: string;
  /** Sin él no se muestra el acceso: el rol no tiene esa vista. */
  onGo?: () => void;
}

/** Tarjeta de cifra en color: ícono, acceso directo, número y, si aplica, una marca por elemento. */
function StatTile({ tone, icon, label, value, of, ariaValue, note, ticks, goLabel, onGo }: StatTileProps) {
  const total = ticks ? Math.min(ticks.total, 24) : 0;
  const on = ticks ? Math.min(ticks.on, total) : 0;
  return (
    <div className={`mj-fl-stat ${tone}`}>
      <div className="mj-fl-stat-top">
        <span className="mj-fl-stat-icon" aria-hidden="true">
          {icon}
        </span>
        {onGo && (
          <button type="button" className="mj-fl-stat-go" onClick={onGo} aria-label={goLabel} title={goLabel}>
            <ArrowUpRightIcon size={16} />
          </button>
        )}
      </div>
      <div>
        <div className="mj-fl-stat-label">{label}</div>
        <div className="mj-fl-stat-bottom">
          <div className="mj-fl-stat-value" aria-label={ariaValue}>
            {value}
            {of !== undefined && <span className="mj-fl-stat-of">de {of}</span>}
          </div>
          {ticks && total > 0 && (
            <span className="mj-fl-ticks" aria-hidden="true">
              {Array.from({ length: total }, (_, i) => (
                <span key={i} className={i < on ? 'is-on' : ''} />
              ))}
            </span>
          )}
        </div>
        <div className="mj-fl-stat-note">{note}</div>
      </div>
    </div>
  );
}
