import React, { useEffect, useRef, useState } from 'react';
import type { AppScreen, MeResponse, SelectedWorkstation } from '../types/api';
import { BrandLogo, BrandMark } from './BrandLogo';
import { confirmNavigation } from '../utils/navigationGuard';
import { navOwner } from '../utils/screens';
import { useAdminBranch } from '../hooks/adminBranch';
import { BranchSwitcher } from './BranchSwitcher';
import {
  AlertIcon,
  BranchIcon,
  CartIcon,
  CashIcon,
  ChevronRightIcon,
  CloseIcon,
  ChartBarIcon,
  ClipboardCheckIcon,
  HomeIcon,
  HistoryIcon,
  InventoryIcon,
  ReceiptIcon,
  LogoutIcon,
  MoreIcon,
  PackageIcon,
  QrCodeIcon,
  RegisterIcon,
  SettingsIcon,
  SidebarCollapseIcon,
  TagIcon,
  TransferIcon,
  UsersIcon,
} from './Icons';

interface AppShellProps {
  user: MeResponse;
  activeScreen: AppScreen;
  onNavigate: (screen: AppScreen) => void;
  onLogout: () => Promise<void>;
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
  /** Nombre corto dentro de un grupo desplegable. */
  subLabel?: string;
}

/** Menú de encargada de inventario: catálogo, precios USD y mercadería sin banco ni usuarios. */
const INVENTORY_CATALOG_ITEMS: NavItem[] = [
  { screen: 'admin-products', label: 'Productos', icon: <PackageIcon /> },
  { screen: 'admin-bulk-prices', label: 'Edición masiva de precios', icon: <InventoryIcon /> },
];

/** Administración supervisa: no vende ni tiene turno de caja propio. */
const ADMIN_OPERATION_ITEMS: NavItem[] = [
  { screen: 'dashboard', label: 'Panel', icon: <HomeIcon /> },
  { screen: 'admin-products', label: 'Productos', icon: <PackageIcon /> },
  { screen: 'admin-reports', label: 'Reportes', icon: <ChartBarIcon /> },
];

/** Todo lo que mueve unidades fuera de una venta. */
const ADMIN_STOCK_ITEMS: NavItem[] = [
  { screen: 'admin-receipts', label: 'Recepciones', icon: <ReceiptIcon /> },
  { screen: 'admin-stock-count', label: 'Conteo físico', icon: <ClipboardCheckIcon size={20} /> },
  { screen: 'admin-transfers', label: 'Traslados', icon: <TransferIcon /> },
];

/** Breve descripción de cada sección en la hoja "Más" del móvil. */
const MORE_HINTS: Partial<Record<AppScreen, string>> = {
  'admin-exchange-rates': 'Tipos de cambio Compra, Público y Mayorista',
  'admin-bulk-prices': 'Edición masiva e importación Excel de precios USD',
  'admin-receipts': 'Mercadería que llega por contenedor',
  'admin-stock-count': 'Contar lo que hay y corregir el stock',
  'admin-transfers': 'Enviar mercadería a otra sucursal',
  'qr-payments': 'Ver si un QR ya fue pagado',
  'admin-qr-incidents': 'Cobros que quedaron por revisar',
  'admin-bank-settings': 'Conexión con Banco Económico',
  'admin-print': 'Dispositivos y trabajos de impresión',
  'admin-users': 'Cuentas del personal',
  'admin-branches': 'Sucursales, cajas y asignaciones',
  'admin-audit-log': 'Quién cambió qué y cuándo',
};

const ADMIN_ITEMS: NavItem[] = [
  { screen: 'admin-bulk-prices', label: 'Edición masiva de precios', icon: <InventoryIcon /> },
  { screen: 'admin-exchange-rates', label: 'Tipos de cambio', icon: <TagIcon /> },
  { screen: 'admin-users', label: 'Usuarios', icon: <UsersIcon /> },
  {
    screen: 'admin-branches',
    label: 'Sucursales y cajas',
    icon: <BranchIcon />,
  },
  { screen: 'admin-audit-log', label: 'Bitácora', icon: <HistoryIcon /> },
  { screen: 'admin-print', label: 'Cabana Print', icon: <RegisterIcon /> },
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
  workstation,
  hasUncertainPosSale = false,
  qrCheckoutEnabled = false,
  qrReconciliationEnabled = false,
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

  const isNarrow = useMediaQuery('(max-width: 960px)');
  // En pantallas angostas el menú lateral no se muestra: navegan la barra inferior y la hoja "Más".
  const compact = sidebarCollapsed && !isNarrow;

  const isAdmin = user.role === 'admin';
  const isInventory = user.role === 'inventory';
  const usesBranchScope = isAdmin || isInventory;
  const roleLabel = isAdmin
    ? 'Administrador'
    : isInventory
      ? 'Encargada de inventario'
      : 'Cajera';

  const cashierNavItems: NavItem[] = qrCheckoutEnabled || qrReconciliationEnabled
    ? [
        { screen: 'pos', label: 'Caja', icon: <CartIcon /> },
        { screen: 'qr-payments', label: 'Cobros QR', icon: <QrCodeIcon /> },
        { screen: 'cash-sessions', label: 'Mi turno', icon: <CashIcon /> },
        { screen: 'catalog-products', label: 'Productos', icon: <PackageIcon /> },
      ]
    : [
        { screen: 'pos', label: 'Caja', icon: <CartIcon /> },
        { screen: 'cash-sessions', label: 'Mi turno', icon: <CashIcon /> },
        { screen: 'catalog-products', label: 'Productos', icon: <PackageIcon /> },
      ];

  const adminOperationNavItems: NavItem[] = user.can_manage_bank_settings
    ? [ADMIN_OPERATION_ITEMS[0], { screen: 'pos', label: 'Caja', icon: <CartIcon /> }, ...ADMIN_OPERATION_ITEMS.slice(1)]
    : ADMIN_OPERATION_ITEMS;

  // Todo lo del QR de Banco Económico va junto, en un grupo desplegable.
  const qrItems: NavItem[] = [
    { screen: 'qr-payments', label: 'Cobros QR por turno', subLabel: 'Cobros por turno', icon: <QrCodeIcon /> },
    { screen: 'admin-qr-incidents', label: 'Incidencias QR', subLabel: 'Incidencias', icon: <AlertIcon size={20} /> },
    ...(user.can_manage_bank_settings
      ? [{ screen: 'admin-bank-settings' as const, label: 'Configuración QR', subLabel: 'Configuración', icon: <SettingsIcon /> }]
      : []),
  ];

  const currentNav = navOwner(activeScreen, usesBranchScope);
  const qrGroupActive = qrItems.some((item) => item.screen === currentNav);
  const [qrOpen, setQrOpen] = useState<boolean | null>(null);
  const qrExpanded = qrOpen ?? qrGroupActive;

  const quickItems: {
    screen: AppScreen;
    label: string;
    icon: React.ReactNode;
  }[] = isAdmin
    ? [
        { screen: 'dashboard', label: 'Panel', icon: <HomeIcon /> },
        {
          screen: 'admin-products',
          label: 'Productos',
          icon: <PackageIcon />,
        },
        {
          screen: 'admin-receipts',
          label: 'Recepciones',
          icon: <ReceiptIcon />,
        },
        {
          screen: 'admin-reports',
          label: 'Reportes',
          icon: <ChartBarIcon />,
        },
      ]
    : isInventory
      ? [
          { screen: 'admin-products', label: 'Productos', icon: <PackageIcon /> },
          { screen: 'admin-bulk-prices', label: 'Precios USD', icon: <InventoryIcon /> },
          { screen: 'admin-receipts', label: 'Recepciones', icon: <ReceiptIcon /> },
          { screen: 'admin-stock-count', label: 'Conteo', icon: <ClipboardCheckIcon size={20} /> },
        ]
      : cashierNavItems.map(({ screen, label, icon }) => ({
          screen,
          label,
          icon,
        }));

  // Secciones que no caben en la barra inferior.
  const moreItems = isAdmin
    ? [...adminOperationNavItems, ...ADMIN_STOCK_ITEMS, ...ADMIN_ITEMS.slice(0, 2), ...qrItems, ...ADMIN_ITEMS.slice(2)].filter(
        (item) => !quickItems.some((quick) => quick.screen === item.screen),
      )
    : isInventory
      ? [...INVENTORY_CATALOG_ITEMS, ...ADMIN_STOCK_ITEMS].filter(
          (item) => !quickItems.some((quick) => quick.screen === item.screen),
        )
      : [];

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
    onNavigate(screen);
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
        {!usesBranchScope &&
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

        {hasUncertainPosSale && (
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
          {isAdmin ? (
            <>
              {!compact && <div className="mj-nav-section-label">Operación</div>}
              <div className="mj-nav-list">{adminOperationNavItems.map(renderNavItem)}</div>
              {compact ? (
                <div className="mj-nav-divider" aria-hidden="true" />
              ) : (
                <div className="mj-nav-section-label">Mercadería</div>
              )}
              <div className="mj-nav-list">{ADMIN_STOCK_ITEMS.map(renderNavItem)}</div>
              {compact ? (
                <div className="mj-nav-divider" aria-hidden="true" />
              ) : (
                <div className="mj-nav-section-label">Administración</div>
              )}
              <div className="mj-nav-list">
                {ADMIN_ITEMS.slice(0, 2).map(renderNavItem)}
                {compact ? (
                  qrItems.map(renderNavItem)
                ) : (
                  <>
                    <button
                      type="button"
                      className={`mj-nav-btn mj-nav-group ${qrGroupActive && !qrExpanded ? 'is-active' : ''}`}
                      aria-expanded={qrExpanded}
                      onClick={() => setQrOpen(!qrExpanded)}
                    >
                      <QrCodeIcon />
                      <span>QR Económico</span>
                      <ChevronRightIcon size={16} />
                    </button>
                    {qrExpanded && (
                      <div className="mj-nav-sub">
                        {qrItems.map((item) => renderNavItem({ ...item, label: item.subLabel ?? item.label }))}
                      </div>
                    )}
                  </>
                )}
                {ADMIN_ITEMS.slice(2).map(renderNavItem)}
              </div>
            </>
          ) : isInventory ? (
            <>
              {!compact && <div className="mj-nav-section-label">Catálogo y precios</div>}
              <div className="mj-nav-list">{INVENTORY_CATALOG_ITEMS.map(renderNavItem)}</div>
              {compact ? (
                <div className="mj-nav-divider" aria-hidden="true" />
              ) : (
                <div className="mj-nav-section-label">Mercadería</div>
              )}
              <div className="mj-nav-list">{ADMIN_STOCK_ITEMS.map(renderNavItem)}</div>
            </>
          ) : (
            <div className="mj-nav-list is-first">{cashierNavItems.map(renderNavItem)}</div>
          )}
        </nav>

        <div className="mj-sidebar-footer">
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
            <div className={`mj-avatar ${!usesBranchScope ? 'is-cashier' : ''}`} aria-hidden={!compact}>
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
          {!usesBranchScope && (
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
              className={`mj-account-btn ${!usesBranchScope ? 'is-cashier' : ''}`}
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
                    <div className={`mj-avatar ${!usesBranchScope ? 'is-cashier' : ''}`} aria-hidden="true">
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

        <main className="mj-main">{children}</main>
      </div>

      <nav className="mj-bottom-nav" aria-label="Acceso rápido">
        {quickItems.map((item) => {
          const isActive = !moreOpen && currentNav === item.screen;
          const alert = item.screen === 'pos' && hasUncertainPosSale;
          return (
            <button
              key={item.screen}
              type="button"
              className={`mj-bottom-nav-btn ${isActive ? 'is-active' : ''}`}
              data-label={item.label}
              aria-label={
                alert ? `Ir a ${item.label}, hay un cobro sin verificar` : `Ir a ${item.label}`
              }
              aria-current={currentNav === item.screen ? 'page' : undefined}
              onClick={() => handleSelect(item.screen)}
            >
              <span className="mj-bottom-nav-icon">
                {item.icon}
                {alert && <span className="mj-bottom-nav-alert" aria-hidden="true" />}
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
