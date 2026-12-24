import { pendingPriceCount } from '../utils/viewMemory';
import React, { startTransition, useEffect, useLayoutEffect, useOptimistic, useRef, useState } from 'react';
import type { AppScreen, MeResponse, SelectedWorkstation } from '../types/api';
import { BrandLogo, BrandMark } from './BrandLogo';
import { confirmNavigation } from '../utils/navigationGuard';
import { navOwner } from '../utils/screens';
import { sectionForScreen, sectionsOf } from '../utils/roleSections';
import { useAdminBranch } from '../hooks/adminBranch';
import { BranchSwitcher } from './BranchSwitcher';
import { SlidingMarker } from './SlidingMarker';
import { AppNotices } from './AppNotices';
import { InstallHelpDialog, PushDialog } from './DeviceDialogs';
import { promptInstall, useInstallMode } from '../utils/install';
import { useAlertOpener } from '../hooks/useAlertOpener';
import {
  AlertIcon,
  BellIcon,
  InstallAppIcon,
  BranchIcon,
  CartIcon,
  CashIcon,
  ChevronRightIcon,
  CloseIcon,
  ChartBarIcon,
  HomeIcon,
  HistoryIcon,
  LogoutIcon,
  MoreIcon,
  PackageIcon,
  QrCodeIcon,
  RegisterIcon,
  SidebarCollapseIcon,
  TagIcon,
  UsersIcon,
  ReceiptIcon,
} from './Icons';

interface AppShellProps {
  /** Administración: el rol tiene punto de venta, o esta persona debe terminar un cobro o cerrar su caja. */
  showPos?: boolean;
  user: MeResponse;
  activeScreen: AppScreen;
  onNavigate: (screen: AppScreen) => void;
  onLogout: () => Promise<void>;
  /** Se tocó un aviso del celular: abre lo que anuncia. */
  onOpenAlert?: (path: string, branchId: number | null) => void;
  workstation: SelectedWorkstation | null;
  hasUncertainPosSale?: boolean;
  qrCheckoutEnabled?: boolean;
  qrReconciliationEnabled?: boolean;
  children: React.ReactNode;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'IC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(query).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, [query]);
  return matches;
}

/** Nombres cortos para que en la barra del celular entren en un renglón. */
const BAR_LABELS: Partial<Record<AppScreen, string>> = { pos: 'PDV', sales: 'Ventas', 'qr-payments': 'Pagos QR' };

const SIDEBAR_PREF_KEY = 'cabana:sidebar-collapsed';

function readSidebarPreference(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const saved = window.localStorage.getItem(SIDEBAR_PREF_KEY);
    if (saved === '1') return true;
    if (saved === '0') return false;
  } catch {
    // Sin acceso a localStorage: se usa el tamaño de pantalla.
  }
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(min-width: 961px) and (max-width: 1180px)').matches
  );
}

interface NavItem {
  screen: AppScreen;
  label: string;
  icon: React.ReactNode;
}

/** Menú de almacén: Productos y las vistas que su rol tenga activas. */
const CATALOG_ITEMS: NavItem[] = [
  { screen: 'admin-products', label: 'Productos', icon: <PackageIcon /> },
  { screen: 'admin-reports', label: 'Reportes', icon: <ChartBarIcon /> },
  { screen: 'admin-exchange-rates', label: 'Tipos de cambio', icon: <TagIcon /> },
  { screen: 'admin-audit-log', label: 'Bitácora', icon: <HistoryIcon /> },
];

/** Administración supervisa: Punto de venta se suma solo si se activa para el rol. */
const ADMIN_OPERATION_ITEMS: NavItem[] = [
  { screen: 'dashboard', label: 'Panel', icon: <HomeIcon /> },
  { screen: 'admin-products', label: 'Productos', icon: <PackageIcon /> },
  { screen: 'admin-reports', label: 'Reportes', icon: <ChartBarIcon /> },
];

/** Breve descripción de cada sección en la hoja "Más" del móvil. */
const MORE_HINTS: Partial<Record<AppScreen, string>> = {
  sales: 'Buscar una venta, anularla, devolver o cambiar productos',
  'admin-exchange-rates': 'Tipos de cambio Compra, Público y Mayorista',
  'admin-qr-incidents': 'Cobros por revisar, por turno y conexión del banco',
  'admin-print': 'Dispositivos y trabajos de impresión',
  'admin-users': 'Cuentas del personal y qué ve cada rol',
  'admin-branches': 'Sucursales, cajas y asignaciones',
  'admin-audit-log': 'Quién cambió qué y cuándo',
};

const ADMIN_ITEMS: NavItem[] = [
  { screen: 'sales', label: 'Ventas y devoluciones', icon: <ReceiptIcon /> },
  { screen: 'admin-exchange-rates', label: 'Tipos de cambio', icon: <TagIcon /> },
  { screen: 'admin-qr-incidents', label: 'Cobros QR', icon: <QrCodeIcon /> },
  { screen: 'admin-users', label: 'Usuarios y roles', icon: <UsersIcon /> },
  {
    screen: 'admin-branches',
    label: 'Sucursales y cajas',
    icon: <BranchIcon />,
  },
  { screen: 'admin-print', label: 'Cabana Print', icon: <RegisterIcon /> },
  { screen: 'admin-audit-log', label: 'Bitácora', icon: <HistoryIcon /> },
];

interface RailTip {
  text: string;
  top: number;
  left: number;
}

export function AppShell({
  user,
  activeScreen,
  onNavigate,
  onLogout,
  onOpenAlert,
  workstation,
  hasUncertainPosSale = false,
  showPos = false,
  children,
}: AppShellProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const moreSheetRef = useRef<HTMLDivElement>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarPreference);
  const [railTip, setRailTip] = useState<RailTip | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const branchScope = useAdminBranch();
  const installMode = useInstallMode();
  const [deviceDialog, setDeviceDialog] = useState<'install' | 'push' | null>(null);
  useAlertOpener(branchScope, onOpenAlert);

  const isNarrow = useMediaQuery('(max-width: 960px)');
  // En pantallas angostas el menú lateral no se muestra: navegan la barra inferior y la hoja "Más".
  const compact = sidebarCollapsed && !isNarrow;

  const isAdmin = user.role === 'admin';
  const isWarehouse = user.role === 'warehouse';
  const isCashier = !isAdmin && !isWarehouse;
  const usesBranchScope = isAdmin || isWarehouse;
  const roleLabel = user.role_name || (isAdmin ? 'Administrador' : isWarehouse ? 'Almacén' : 'Cajera');

  // Solo las secciones que el rol tiene activas en «Usuarios y roles».
  const sections = sectionsOf(user);
  const allowed = (item: NavItem) => {
    const section = sectionForScreen(item.screen, user.role);
    return section === null || sections.includes(section);
  };
  const adminItems = ADMIN_ITEMS.filter(allowed);
  const catalogItems = CATALOG_ITEMS.filter(allowed);
  const cashierItems: NavItem[] = [
    { screen: 'pos', label: 'Punto de venta', icon: <CartIcon /> },
    { screen: 'qr-payments', label: 'Pagos QR de caja', icon: <QrCodeIcon /> },
    { screen: 'cash-sessions', label: 'Mi turno', icon: <CashIcon /> },
    { screen: 'sales', label: 'Ventas y devoluciones', icon: <ReceiptIcon /> },
    { screen: 'catalog-products', label: 'Productos', icon: <PackageIcon /> },
    { screen: 'admin-exchange-rates', label: 'Tipos de cambio', icon: <TagIcon /> },
    { screen: 'admin-audit-log', label: 'Bitácora', icon: <HistoryIcon /> },
  ];
  const cashierNavItems = cashierItems.filter(allowed);

  const operationItems = ADMIN_OPERATION_ITEMS.filter(allowed);
  const hasDashboard = operationItems[0].screen === 'dashboard';
  const adminOperationNavItems: NavItem[] = showPos
    ? [
        ...operationItems.slice(0, hasDashboard ? 1 : 0),
        // Los pagos QR de las cajas están en «Cobros QR», no se repiten aquí.
        { screen: 'pos', label: 'Punto de venta', icon: <CartIcon /> },
        ...operationItems.slice(hasDashboard ? 1 : 0),
      ]
    : operationItems;

  // El menú responde al instante aunque la pantalla nueva tarde en dibujarse. Si al final no se
  // cambia de pantalla, vuelve solo a la que está abierta.
  const [shownScreen, showScreen] = useOptimistic(activeScreen);
  const currentNav = navOwner(shownScreen, !isCashier);

  // La sección nueva aparece con un fundido corto. Solo opacidad: no mueve lo que está fijo.
  const mainRef = useRef<HTMLElement>(null);
  const openNav = navOwner(activeScreen, !isCashier);
  const lastNavRef = useRef(openNav);
  useLayoutEffect(() => {
    if (lastNavRef.current === openNav) return;
    lastNavRef.current = openNav;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    mainRef.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  }, [openNav]);

  const menuItems = isAdmin ? [...adminOperationNavItems, ...adminItems] : isCashier ? cashierNavItems : catalogItems;
  // Barra inferior del móvil: lo de cada día. El resto queda en «Más».
  const quickItems = isAdmin ? operationItems : menuItems.slice(0, isCashier ? 4 : 1);
  const moreItems = menuItems.filter((item) => !quickItems.some((quick) => quick.screen === item.screen));

  useEffect(() => {
    if (!moreOpen && !accountOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (moreOpen) moreButtonRef.current?.focus();
        setMoreOpen(false);
        setAccountOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moreOpen, accountOpen]);

  useEffect(() => {
    if (moreOpen) moreSheetRef.current?.focus();
  }, [moreOpen]);

  // Si la pantalla se agranda con la hoja abierta, se cierra sola.
  useEffect(() => {
    if (!isNarrow) setMoreOpen(false);
  }, [isNarrow]);

  function handleSelect(screen: AppScreen) {
    if (screen !== activeScreen && !confirmNavigation()) return;
    setMoreOpen(false);
    startTransition(() => {
      showScreen(screen);
      onNavigate(screen);
    });
  }

  function closeMore() {
    setMoreOpen(false);
    moreButtonRef.current?.focus();
  }

  function toggleSidebar() {
    setRailTip(null);
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_PREF_KEY, next ? '1' : '0');
      } catch {
        // Preferencia no guardada; el menú igual cambia.
      }
      return next;
    });
  }

  // Etiqueta flotante del riel compacto: se posiciona fuera del área con scroll para que no se recorte.
  function showRailTip(event: React.SyntheticEvent<HTMLElement>) {
    if (!compact) return;
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-tip]');
    if (!target) return;
    const rect = target.getBoundingClientRect();
    setRailTip({
      text: target.dataset.tip ?? '',
      top: rect.top + rect.height / 2,
      left: rect.right + 10,
    });
  }

  function hideRailTip() {
    setRailTip(null);
  }

  // Lo propio de este equipo: instalar la app y, para administración, recibir avisos.
  const deviceActions = [
    ...(installMode
      ? [
          {
            label: 'Instalar app',
            icon: <InstallAppIcon size={18} />,
            run: () => (installMode === 'ios' ? setDeviceDialog('install') : void promptInstall()),
          },
        ]
      : []),
    ...(isAdmin ? [{ label: 'Avisos', icon: <BellIcon size={18} />, run: () => setDeviceDialog('push') }] : []),
  ];

  async function handleLogoutClick() {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  }

  const workstationTooltip = workstation
    ? `${workstation.branchName} · ${workstation.registerName} · ${
        workstation.sessionId ? `Caja abierta, sesión #${workstation.sessionId}` : 'Caja cerrada'
      }`
    : 'Sin caja abierta';

  const labelClass = compact ? 'mj-sr-only' : undefined;

  // Contraído conserva su alto (con una línea en lugar del texto) para que los iconos no salten.
  function renderSectionLabel(text: string) {
    return (
      <div className="mj-nav-section-label">
        <span className={labelClass}>{text}</span>
      </div>
    );
  }

  // Estando en Productos lo avisa su pestaña.
  const hasUnsaved = (screen: AppScreen) =>
    screen === 'admin-products' && currentNav !== screen && pendingPriceCount() > 0;

  function renderNavItem(item: NavItem) {
    const isActive = currentNav === item.screen;
    return (
      <button
        key={item.screen}
        type="button"
        className={`mj-nav-btn ${isActive ? 'is-active' : ''}`}
        onClick={() => handleSelect(item.screen)}
        aria-current={isActive ? 'page' : undefined}
        data-tip={item.label}
      >
        {item.icon}
        <span className={labelClass}>{item.label}</span>
        {hasUnsaved(item.screen) && (
          <span className="mj-unsaved-dot" title="Tienes precios sin guardar en Edición masiva">
            <span className="mj-sr-only">, con precios sin guardar</span>
          </span>
        )}
      </button>
    );
  }

  return (
    <div className={`mj-shell ${compact ? 'is-collapsed' : ''}`}>
      <aside
        className={`mj-sidebar ${compact ? 'is-collapsed' : ''}`}
        aria-label="Navegación principal"
        onMouseOver={showRailTip}
        onFocus={showRailTip}
        onMouseLeave={hideRailTip}
        onBlur={hideRailTip}
      >
        <div className="mj-sidebar-top">
          {compact ? (
            <span className="mj-sidebar-monogram" data-tip="Importadora Cabana">
              <BrandMark size={36} />
            </span>
          ) : (
            <div className="mj-sidebar-brand-wrap">
              <BrandLogo inverted />
            </div>
          )}
        </div>

        {/* Solo la cajera tiene caja propia: administración e inventario trabajan por sucursal. */}
        {isCashier &&
          (compact ? (
            <button
              type="button"
              className="mj-workstation-pill mj-workstation-pill-compact"
              onClick={() => handleSelect(workstation?.sessionId ? 'cash-sessions' : 'pos')}
              aria-label={`Puesto actual: ${workstationTooltip}. ${
                workstation?.sessionId ? 'Ver mi turno' : 'Elegir caja'
              }`}
              data-tip={workstationTooltip}
            >
              <RegisterIcon size={18} />
              <span
                className={`mj-workstation-dot ${workstation?.sessionId ? 'is-open' : 'is-closed'}`}
              />
            </button>
          ) : (
            <button
              type="button"
              className="mj-workstation-pill is-link"
              onClick={() => handleSelect(workstation?.sessionId ? 'cash-sessions' : 'pos')}
              aria-label={`Puesto actual: ${workstationTooltip}. ${
                workstation?.sessionId ? 'Ver mi turno' : 'Elegir caja'
              }`}
            >
              <div className="mj-workstation-pill-label">
                <RegisterIcon size={14} />
                <span>Puesto y sesión</span>
              </div>
              {workstation ? (
                <div className="mj-workstation-pill-value">
                  {workstation.branchName} · {workstation.registerName}
                  {workstation.sessionId ? (
                    <div className="mj-workstation-pill-status is-open">
                      <span className="mj-workstation-dot is-open" aria-hidden="true" />
                      Caja abierta · Sesión #{workstation.sessionId}
                    </div>
                  ) : (
                    <div className="mj-workstation-pill-status">Caja cerrada</div>
                  )}
                </div>
              ) : (
                <div className="mj-workstation-pill-value is-empty">Sin caja abierta</div>
              )}
            </button>
          ))}

        {hasUncertainPosSale && !isWarehouse && (
          <button
            type="button"
            className="mj-sidebar-alert-btn"
            onClick={() => handleSelect('pos')}
            data-tip="Cobro pendiente de verificar"
          >
            <AlertIcon size={16} />
            <span className={labelClass}>Cobro pendiente de verificar</span>
          </button>
        )}

        <nav className="mj-nav-scroll" onScroll={hideRailTip}>
          <SlidingMarker />
          {isAdmin ? (
            <>
              {renderSectionLabel('Operación')}
              <div className="mj-nav-list">{adminOperationNavItems.map(renderNavItem)}</div>
              {renderSectionLabel('Administración')}
              <div className="mj-nav-list">
                {adminItems.map(renderNavItem)}
              </div>
            </>
          ) : isWarehouse ? (
            <>
              {renderSectionLabel('Catálogo y stock')}
              <div className="mj-nav-list">{catalogItems.map(renderNavItem)}</div>
            </>
          ) : (
            <div className="mj-nav-list is-first">{menuItems.map(renderNavItem)}</div>
          )}
        </nav>

        <div className="mj-sidebar-footer">
          {deviceActions.map((action) => (
            <button
              key={action.label}
              type="button"
              className="mj-sidebar-toggle is-device"
              onClick={action.run}
              data-tip={action.label}
            >
              {action.icon}
              <span className={labelClass}>{action.label}</span>
            </button>
          ))}
          <button
            type="button"
            className="mj-sidebar-toggle"
            onClick={toggleSidebar}
            aria-expanded={!compact}
            data-tip="Expandir menú"
          >
            <SidebarCollapseIcon size={18} collapsed={compact} />
            <span className={labelClass}>{compact ? 'Expandir menú' : 'Contraer menú'}</span>
          </button>

          <div
            className="mj-user-summary"
            data-tip={`${user.name} · ${roleLabel}`}
          >
            <div className={`mj-avatar ${isCashier ? 'is-cashier' : ''}`} aria-hidden={!compact}>
              {getInitials(user.name)}
            </div>
            {compact ? (
              <span className="mj-sr-only">{user.name}</span>
            ) : (
              <div className="mj-user-meta">
                <div className="mj-user-name" title={`${user.name} · ${user.email}`}>
                  {user.name}
                </div>
                <div className="mj-user-email" title={user.email}>
                  {roleLabel}
                </div>
              </div>
            )}
          </div>

          {usesBranchScope &&
            (compact ? (
              <button
                type="button"
                className="mj-branch-rail"
                onClick={toggleSidebar}
                data-tip={`Sucursal: ${branchScope?.branch?.name ?? 'sin asignar'}`}
                aria-label={`Sucursal activa: ${branchScope?.branch?.name ?? 'sin asignar'}. Expandir menú para cambiarla`}
              >
                <BranchIcon size={18} />
              </button>
            ) : (
              <BranchSwitcher tone="dark" />
            ))}

          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-btn-block"
            onClick={handleLogoutClick}
            disabled={loggingOut}
            data-tip="Cerrar sesión"
          >
            <LogoutIcon />
            <span className={labelClass}>
              {loggingOut ? 'Cerrando sesión...' : 'Cerrar sesión'}
            </span>
          </button>
        </div>
      </aside>

      {compact && railTip && (
        <div
          className="mj-rail-tip"
          role="tooltip"
          style={{ top: railTip.top, left: railTip.left }}
        >
          {railTip.text}
        </div>
      )}

      <div className="mj-main-wrapper">
        <header className={`mj-mobile-topbar ${accountOpen ? 'is-account-open' : ''}`}>
          <BrandLogo />
          {isCashier && (
            <button
              type="button"
              className="mj-topbar-status"
              data-label={workstation ? workstation.registerName : 'Sin caja'}
              aria-label={`Puesto actual: ${workstationTooltip}`}
              onClick={() => handleSelect(workstation?.sessionId ? 'cash-sessions' : 'pos')}
            >
              <span
                className={`mj-workstation-dot ${workstation?.sessionId ? 'is-open' : 'is-closed'}`}
              />
            </button>
          )}
          <div className="mj-account">
            <button
              type="button"
              className={`mj-account-btn ${isCashier ? 'is-cashier' : ''}`}
              onClick={() => setAccountOpen((v) => !v)}
              aria-expanded={accountOpen}
              aria-haspopup="dialog"
              aria-label={`Cuenta de ${user.name}`}
            >
              {getInitials(user.name)}
            </button>
            {accountOpen && (
              <>
                <div
                  className="mj-account-backdrop"
                  onClick={() => setAccountOpen(false)}
                  aria-hidden="true"
                />
                <div className="mj-account-pop" role="dialog" aria-label="Tu cuenta">
                  <div className="mj-account-head">
                    <div className={`mj-avatar ${isCashier ? 'is-cashier' : ''}`} aria-hidden="true">
                      {getInitials(user.name)}
                    </div>
                    <div className="mj-account-meta">
                      <div className="mj-account-name">{user.name}</div>
                      <div className="mj-account-role">
                        {roleLabel} · {user.email}
                      </div>
                    </div>
                  </div>
                  {usesBranchScope && <BranchSwitcher tone="light" />}
                  <div className="mj-account-divider" aria-hidden="true" />
                  <div className="mj-account-actions">
                    {deviceActions.map((action) => (
                      <button
                        key={action.label}
                        type="button"
                        className="mj-account-action"
                        onClick={() => {
                          setAccountOpen(false);
                          action.run();
                        }}
                      >
                        {action.icon}
                        <span>{action.label}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      className="mj-account-action is-danger"
                      onClick={() => {
                        setAccountOpen(false);
                        void handleLogoutClick();
                      }}
                      disabled={loggingOut}
                    >
                      <LogoutIcon />
                      <span>{loggingOut ? 'Cerrando sesión...' : 'Cerrar sesión'}</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </header>

        <AppNotices />
        <main ref={mainRef} className="mj-main">{children}</main>
      </div>

      <nav className="mj-bottom-nav" aria-label="Acceso rápido">
        <SlidingMarker />
        {quickItems.map((item) => {
          const isActive = !moreOpen && currentNav === item.screen;
          const alert = item.screen === 'pos' && hasUncertainPosSale;
          return (
            <button
              key={item.screen}
              type="button"
              className={`mj-bottom-nav-btn ${isActive ? 'is-active' : ''}`}
              data-label={BAR_LABELS[item.screen] ?? item.label}
              aria-label={
                alert
                  ? `Ir a ${item.label}, hay un cobro sin verificar`
                  : hasUnsaved(item.screen)
                    ? `Ir a ${item.label}, hay precios sin guardar`
                    : `Ir a ${item.label}`
              }
              aria-current={currentNav === item.screen ? 'page' : undefined}
              onClick={() => handleSelect(item.screen)}
            >
              <span className="mj-bottom-nav-icon">
                {item.icon}
                {(alert || hasUnsaved(item.screen)) && <span className="mj-bottom-nav-alert" aria-hidden="true" />}
              </span>
            </button>
          );
        })}
        {moreItems.length > 0 && (
          <button
            ref={moreButtonRef}
            type="button"
            className={`mj-bottom-nav-btn ${
              moreOpen || moreItems.some((item) => item.screen === currentNav) ? 'is-active' : ''
            }`}
            data-label="Más"
            aria-label="Más secciones"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            onClick={() => (moreOpen ? closeMore() : setMoreOpen(true))}
          >
            <span className="mj-bottom-nav-icon">
              <MoreIcon />
            </span>
          </button>
        )}
      </nav>

      {deviceDialog === 'install' && <InstallHelpDialog onClose={() => setDeviceDialog(null)} />}
      {deviceDialog === 'push' && <PushDialog onClose={() => setDeviceDialog(null)} />}

      {moreOpen && (
        <>
          <div className="mj-more-backdrop" onClick={closeMore} aria-hidden="true" />
          <div
            ref={moreSheetRef}
            className="mj-more-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mj-more-title"
            tabIndex={-1}
          >
            <div className="mj-more-grabber" aria-hidden="true" />
            <div className="mj-more-head">
              <h2 id="mj-more-title" className="mj-more-title">
                Más secciones
              </h2>
              <button
                type="button"
                className="mj-more-close"
                onClick={closeMore}
                aria-label="Cerrar"
              >
                <CloseIcon size={18} />
              </button>
            </div>
            <ul className="mj-more-list">
              {moreItems.map((item) => {
                const isActive = currentNav === item.screen;
                return (
                  <li key={item.screen}>
                    <button
                      type="button"
                      className={`mj-more-item ${isActive ? 'is-active' : ''}`}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => handleSelect(item.screen)}
                    >
                      <span className="mj-more-item-icon" aria-hidden="true">
                        {item.icon}
                      </span>
                      <span className="mj-more-item-text">
                        <span className="mj-more-item-label">{item.label}</span>
                        {MORE_HINTS[item.screen] && (
                          <span className="mj-more-item-hint">{MORE_HINTS[item.screen]}</span>
                        )}
                      </span>
                      <ChevronRightIcon size={18} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
