import React, { useState } from 'react';
import type { AppScreen, MeResponse, SelectedWorkstation } from '../types/api';
import { BrandLogo } from './BrandLogo';
import {
  BranchIcon,
  CartIcon,
  CashIcon,
  ChartBarIcon,
  HomeIcon,
  ImportReviewIcon,
  InventoryIcon,
  LinkBranchIcon,
  LogoutIcon,
  MenuIcon,
  PackageIcon,
  QrCodeIcon,
  RegisterIcon,
  SidebarCollapseIcon,
  TagIcon,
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
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const isAdmin = user.role === 'admin';

  function handleSelect(screen: AppScreen) {
    setMobileMenuOpen(false);
    onNavigate(screen);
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
    ? `${workstation.branchName} · ${workstation.registerName} (${
        workstation.sessionId ? `Caja abierta · Sesión #${workstation.sessionId}` : 'Caja cerrada'
      })`
    : 'Sin caja activa';

  return (
    <div className={`mj-shell ${sidebarCollapsed ? 'is-collapsed' : ''}`}>
      <div
        className={`mj-mobile-backdrop ${mobileMenuOpen ? 'is-open' : ''}`}
        onClick={() => setMobileMenuOpen(false)}
        aria-hidden="true"
      />

      <aside
        className={`mj-sidebar ${mobileMenuOpen ? 'is-open' : ''} ${
          sidebarCollapsed ? 'is-collapsed' : ''
        }`}
        aria-label="Navegación principal"
      >
        <div className="mj-sidebar-top">
          {sidebarCollapsed ? (
            <span className="mj-sidebar-monogram" title="Importadora Cabana">
              IC
            </span>
          ) : (
            <div className="mj-sidebar-brand-wrap">
              <BrandLogo inverted />
              <span className="mj-sidebar-role-badge">{isAdmin ? 'Admin' : 'Cajera'}</span>
            </div>
          )}

          <button
            type="button"
            className="mj-sidebar-collapse-btn"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={sidebarCollapsed ? 'Expandir menú lateral' : 'Plegar menú lateral'}
            title={sidebarCollapsed ? 'Expandir menú lateral' : 'Plegar menú lateral'}
          >
            <SidebarCollapseIcon size={17} collapsed={sidebarCollapsed} />
          </button>
        </div>

        <div className="mj-workstation-pill" title={workstationTooltip}>
          {sidebarCollapsed ? (
            <div className="mj-workstation-pill-compact">
              <RegisterIcon size={16} />
              <span
                className={`mj-workstation-dot ${
                  workstation?.sessionId ? 'is-open' : 'is-closed'
                }`}
              />
            </div>
          ) : (
            <>
              <div className="mj-workstation-pill-label">
                <RegisterIcon size={14} />
                <span>Puesto y sesión</span>
              </div>
              {workstation ? (
                <div className="mj-workstation-pill-value">
                  {workstation.branchName} · {workstation.registerName}
                  {workstation.sessionId ? (
                    <div className="mj-workstation-pill-status is-open">
                      ● Caja abierta · Sesión #{workstation.sessionId}
                    </div>
                  ) : (
                    <div className="mj-workstation-pill-status">Caja cerrada</div>
                  )}
                </div>
              ) : (
                <div className="mj-workstation-pill-value is-empty">Sin caja activa</div>
              )}
            </>
          )}

          {hasUncertainPosSale && (
            <button
              type="button"
              className="mj-sidebar-alert-btn"
              onClick={() => handleSelect('pos')}
              title="Cobro POS pendiente de verificar"
            >
              {sidebarCollapsed ? (
                <>
                  <span aria-hidden="true">⚠</span>
                  <span className="mj-sr-only">Cobro POS pendiente de verificar</span>
                </>
              ) : (
                '⚠ Cobro POS pendiente de verificar'
              )}
            </button>
          )}
        </div>

        <nav className="mj-nav-scroll">
          {!sidebarCollapsed && <div className="mj-nav-section-label">Operación</div>}
          <div className="mj-nav-list">
            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'dashboard' ? 'is-active' : ''}`}
              onClick={() => handleSelect('dashboard')}
              title="Panel principal"
            >
              <HomeIcon />
              <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>Panel principal</span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'pos' ? 'is-active' : ''}`}
              onClick={() => handleSelect('pos')}
              title="Punto de venta"
            >
              <CartIcon />
              <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>Punto de venta</span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'qr-payments' ? 'is-active' : ''}`}
              onClick={() => handleSelect('qr-payments')}
              title="Pagos QR de caja"
            >
              <QrCodeIcon />
              <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>Pagos QR de caja</span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'workstation' ? 'is-active' : ''}`}
              onClick={() => handleSelect('workstation')}
              title="Sucursal y caja"
            >
              <RegisterIcon />
              <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>Sucursal y caja</span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'cash-sessions' ? 'is-active' : ''}`}
              onClick={() => handleSelect('cash-sessions')}
              title="Movimientos y cierres"
            >
              <CashIcon />
              <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>
                Movimientos y cierres
              </span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'catalog-products' ? 'is-active' : ''}`}
              onClick={() => handleSelect('catalog-products')}
              title="Productos por sucursal"
            >
              <TagIcon />
              <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>
                Productos por sucursal
              </span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'inventory' ? 'is-active' : ''}`}
              onClick={() => handleSelect('inventory')}
              title="Inventario"
            >
              <InventoryIcon />
              <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>Inventario</span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'admin-reports' ? 'is-active' : ''}`}
              onClick={() => handleSelect('admin-reports')}
              title="Reportes"
            >
              <ChartBarIcon />
              <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>Reportes</span>
            </button>
          </div>

          {isAdmin && (
            <>
              {!sidebarCollapsed && <div className="mj-nav-section-label">Administración</div>}
              {sidebarCollapsed && <div className="mj-nav-divider" aria-hidden="true" />}
              <div className="mj-nav-list">
                <button
                  type="button"
                  className={`mj-nav-btn ${activeScreen === 'admin-products' ? 'is-active' : ''}`}
                  onClick={() => handleSelect('admin-products')}
                  title="Productos"
                >
                  <PackageIcon />
                  <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>Productos</span>
                </button>

                <button
                  type="button"
                  className={`mj-nav-btn ${
                    activeScreen === 'admin-catalog-imports' ? 'is-active' : ''
                  }`}
                  onClick={() => handleSelect('admin-catalog-imports')}
                  title="Migración 814 productos"
                >
                  <ImportReviewIcon />
                  <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>
                    Migración 814 productos
                  </span>
                </button>

                <button
                  type="button"
                  className={`mj-nav-btn ${
                    activeScreen === 'admin-qr-incidents' ? 'is-active' : ''
                  }`}
                  onClick={() => handleSelect('admin-qr-incidents')}
                  title="Incidencias QR"
                >
                  <QrCodeIcon />
                  <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>
                    Incidencias QR
                  </span>
                </button>

                {user.can_manage_bank_settings && (
                <button type="button" className={`mj-nav-btn ${activeScreen === 'admin-bank-settings' ? 'is-active' : ''}`}
                  onClick={() => handleSelect('admin-bank-settings')} title="Configuración de pagos QR">
                  <QrCodeIcon /><span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>Configuración · Pagos QR</span>
                </button>
                )}
                <button
                  type="button"
                  className={`mj-nav-btn ${activeScreen === 'admin-users' ? 'is-active' : ''}`}
                  onClick={() => handleSelect('admin-users')}
                  title="Usuarios"
                >
                  <UsersIcon />
                  <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>Usuarios</span>
                </button>

                <button
                  type="button"
                  className={`mj-nav-btn ${
                    activeScreen === 'admin-assignments' ? 'is-active' : ''
                  }`}
                  onClick={() => handleSelect('admin-assignments')}
                  title="Asignación de sucursales"
                >
                  <LinkBranchIcon />
                  <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>
                    Asignación de sucursales
                  </span>
                </button>

                <button
                  type="button"
                  className={`mj-nav-btn ${
                    activeScreen === 'admin-branches' ? 'is-active' : ''
                  }`}
                  onClick={() => handleSelect('admin-branches')}
                  title="Sucursales"
                >
                  <BranchIcon />
                  <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>Sucursales</span>
                </button>

                <button
                  type="button"
                  className={`mj-nav-btn ${
                    activeScreen === 'admin-registers' ? 'is-active' : ''
                  }`}
                  onClick={() => handleSelect('admin-registers')}
                  title="Cajas por sucursal"
                >
                  <RegisterIcon />
                  <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>
                    Cajas por sucursal
                  </span>
                </button>
              </div>
            </>
          )}
        </nav>

        <div className="mj-sidebar-footer">
          <div className="mj-user-summary" title={`${user.name} (${user.email})`}>
            <div className={`mj-avatar ${!isAdmin ? 'is-cashier' : ''}`}>
              {getInitials(user.name)}
            </div>
            {!sidebarCollapsed && (
              <div className="mj-user-meta">
                <div className="mj-user-name" title={user.name}>
                  {user.name}
                </div>
                <div className="mj-user-email" title={user.email}>
                  {user.email}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-btn-block"
            onClick={handleLogoutClick}
            disabled={loggingOut}
            title="Cerrar sesión"
          >
            <LogoutIcon />
            <span className={sidebarCollapsed ? 'mj-sr-only' : undefined}>
              {loggingOut ? 'Cerrando sesión...' : 'Cerrar sesión'}
            </span>
          </button>
        </div>
      </aside>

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
          <span className={`mj-badge ${isAdmin ? 'mj-badge-purple' : 'mj-badge-pink'}`}>
            {isAdmin ? 'Admin' : 'Cajera'}
          </span>
        </header>

        <main className="mj-main">{children}</main>
      </div>
    </div>
  );
}
