import React, { useEffect, useState } from 'react';
import type { AppScreen, MeResponse, SelectedWorkstation } from '../types/api';
import { BrandLogo, BrandMark } from './BrandLogo';
import { confirmNavigation } from '../utils/navigationGuard';
import { navOwner } from '../utils/screens';
import {
  AlertIcon,
  BranchIcon,
  CartIcon,
  CashIcon,
  ChartBarIcon,
  HomeIcon,
  ImportReviewIcon,
  InventoryIcon,
  LogoutIcon,
  MenuIcon,
  MoreIcon,
  PackageIcon,
  QrCodeIcon,
  RegisterIcon,
  SidebarCollapseIcon,
  UsersIcon,
} from './Icons';

interface AppShellProps {
  user: MeResponse;
  activeScreen: AppScreen;
  onNavigate: (screen: AppScreen) => void;
  onLogout: () => Promise<void>;
  workstation: SelectedWorkstation | null;
  hasUncertainPosSale?: boolean;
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
}

/** Menú de la cajera: vender, cuidar su turno y consultar productos. */
const CASHIER_ITEMS: NavItem[] = [
  { screen: 'pos', label: 'Vender', icon: <CartIcon /> },
  { screen: 'cash-sessions', label: 'Mi turno', icon: <CashIcon /> },
  { screen: 'catalog-products', label: 'Productos', icon: <PackageIcon /> },
];

/** Administración supervisa: no vende ni tiene turno de caja propio. */
const ADMIN_OPERATION_ITEMS: NavItem[] = [
  { screen: 'dashboard', label: 'Panel', icon: <HomeIcon /> },
  { screen: 'inventory', label: 'Inventario', icon: <InventoryIcon /> },
  { screen: 'admin-reports', label: 'Reportes', icon: <ChartBarIcon /> },
];

const ADMIN_ITEMS: NavItem[] = [
  { screen: 'admin-products', label: 'Productos', icon: <PackageIcon /> },
  {
    screen: 'admin-catalog-imports',
    label: 'Migración de catálogo',
    icon: <ImportReviewIcon />,
  },
  {
    screen: 'admin-qr-incidents',
    label: 'Incidencias QR',
    icon: <QrCodeIcon />,
  },
  { screen: 'admin-users', label: 'Usuarios', icon: <UsersIcon /> },
  {
    screen: 'admin-branches',
    label: 'Sucursales y cajas',
    icon: <BranchIcon />,
  },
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
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarPreference);
  const [railTip, setRailTip] = useState<RailTip | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const isNarrow = useMediaQuery('(max-width: 960px)');
  // En pantallas angostas el menú es un panel deslizable: siempre completo.
  const compact = sidebarCollapsed && !isNarrow;

  const isAdmin = user.role === 'admin';

  const currentNav = navOwner(activeScreen, isAdmin);

  const quickItems: {
    screen: AppScreen;
    label: string;
    icon: React.ReactNode;
  }[] = isAdmin
    ? [
        { screen: 'dashboard', label: 'Panel', icon: <HomeIcon /> },
        {
          screen: 'inventory',
          label: 'Inventario',
          icon: <InventoryIcon />,
        },
        {
          screen: 'admin-reports',
          label: 'Reportes',
          icon: <ChartBarIcon />,
        },
        {
          screen: 'admin-products',
          label: 'Productos',
          icon: <PackageIcon />,
        },
      ]
    : CASHIER_ITEMS.map(({ screen, label, icon }) => ({
        screen,
        label,
        icon,
      }));

  function handleSelect(screen: AppScreen) {
    if (screen !== activeScreen && !confirmNavigation()) return;
    setMobileMenuOpen(false);
    onNavigate(screen);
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
      <div
        className={`mj-mobile-backdrop ${mobileMenuOpen ? 'is-open' : ''}`}
        onClick={() => setMobileMenuOpen(false)}
        aria-hidden="true"
      />

      <aside
        className={`mj-sidebar ${mobileMenuOpen ? 'is-open' : ''} ${compact ? 'is-collapsed' : ''}`}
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

        {/* Solo la cajera tiene caja propia: administración ve las cajas en el Panel. */}
        {!isAdmin &&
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
              <div className="mj-nav-list">{ADMIN_OPERATION_ITEMS.map(renderNavItem)}</div>
              {compact ? (
                <div className="mj-nav-divider" aria-hidden="true" />
              ) : (
                <div className="mj-nav-section-label">Administración</div>
              )}
              <div className="mj-nav-list">{ADMIN_ITEMS.map(renderNavItem)}</div>
            </>
          ) : (
            <div className="mj-nav-list is-first">{CASHIER_ITEMS.map(renderNavItem)}</div>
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
            data-tip={`${user.name} · ${isAdmin ? 'Administrador' : 'Cajera'}`}
          >
            <div className={`mj-avatar ${!isAdmin ? 'is-cashier' : ''}`} aria-hidden={!compact}>
              {getInitials(user.name)}
            </div>
            {compact ? (
              <span className="mj-sr-only">{user.name}</span>
            ) : (
              <div className="mj-user-meta">
                <div className="mj-user-name" title={user.name}>
                  {user.name}
                </div>
                <div className="mj-user-email" title={user.email}>
                  {user.email}
                </div>
                <span className="mj-sidebar-role-badge">{isAdmin ? 'Admin' : 'Cajera'}</span>
              </div>
            )}
          </div>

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
        <header className="mj-mobile-topbar">
          <button
            type="button"
            className="mj-icon-btn"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Abrir menú de navegación"
          >
            <MenuIcon />
          </button>
          <BrandLogo />
          {!isAdmin && (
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
        </header>

        <main className="mj-main">{children}</main>
      </div>

      <nav className="mj-bottom-nav" aria-label="Acceso rápido">
        {quickItems.map((item) => {
          const isActive = currentNav === item.screen;
          return (
            <button
              key={item.screen}
              type="button"
              className={`mj-bottom-nav-btn ${isActive ? 'is-active' : ''}`}
              data-label={item.label}
              aria-label={`Ir a ${item.label}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => handleSelect(item.screen)}
            >
              {item.icon}
            </button>
          );
        })}
        {isAdmin && (
          <button
            type="button"
            className="mj-bottom-nav-btn"
            data-label="Más"
            aria-label="Abrir menú completo"
            onClick={() => setMobileMenuOpen(true)}
          >
            <MoreIcon />
          </button>
        )}
      </nav>
    </div>
  );
}
