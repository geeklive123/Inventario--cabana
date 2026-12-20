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
  RegisterIcon,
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
  if (parts.length === 0) return 'MJ';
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

  return (
    <div className="mj-shell">
      <div
        className={`mj-mobile-backdrop ${mobileMenuOpen ? 'is-open' : ''}`}
        onClick={() => setMobileMenuOpen(false)}
        aria-hidden="true"
      />

      <aside
        className={`mj-sidebar ${mobileMenuOpen ? 'is-open' : ''}`}
        aria-label="Navegación principal"
      >
        <div className="mj-sidebar-top">
          <BrandLogo />
          <span className={`mj-badge ${isAdmin ? 'mj-badge-purple' : 'mj-badge-pink'}`}>
            {isAdmin ? 'Admin' : 'Cajera'}
          </span>
        </div>

        <div className="mj-workstation-pill">
          <div className="mj-workstation-pill-label">
            <RegisterIcon size={14} />
            <span>Puesto de caja</span>
          </div>
          {workstation ? (
            <div className="mj-workstation-pill-value">
              {workstation.branchName} · {workstation.registerName}
              {workstation.sessionId ? (
                <div style={{ fontSize: 11.5, color: 'var(--mj-teal-ink)', marginTop: 2 }}>
                  ● Sesión activa #{workstation.sessionId}
                </div>
              ) : (
                <div style={{ fontSize: 11.5, color: 'var(--mj-ink-secondary)', marginTop: 2 }}>
                  Caja seleccionada (cerrada)
                </div>
              )}
            </div>
          ) : (
            <div
              className="mj-workstation-pill-value"
              style={{ fontWeight: 600, color: 'var(--mj-ink-secondary)' }}
            >
              Sin sucursal/caja activa
            </div>
          )}
          {hasUncertainPosSale && (
            <button
              type="button"
              onClick={() => handleSelect('pos')}
              style={{
                marginTop: 8,
                width: '100%',
                textAlign: 'left',
                padding: '6px 8px',
                borderRadius: 8,
                border: '1px solid #F59E0B',
                background: '#FFFBEB',
                color: '#92400E',
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              ⚠ Cobro POS pendiente de verificar
            </button>
          )}
        </div>

        <nav className="mj-nav-scroll">
          <div className="mj-nav-section-label">Operación</div>
          <div className="mj-nav-list">
            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'dashboard' ? 'is-active' : ''}`}
              onClick={() => handleSelect('dashboard')}
            >
              <HomeIcon />
              <span>Panel principal</span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'pos' ? 'is-active' : ''}`}
              onClick={() => handleSelect('pos')}
            >
              <CartIcon />
              <span>Punto de venta</span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'workstation' ? 'is-active' : ''}`}
              onClick={() => handleSelect('workstation')}
            >
              <RegisterIcon />
              <span>Sucursal y caja</span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'cash-sessions' ? 'is-active' : ''}`}
              onClick={() => handleSelect('cash-sessions')}
            >
              <CashIcon />
              <span>Movimientos y cierres</span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'catalog-products' ? 'is-active' : ''}`}
              onClick={() => handleSelect('catalog-products')}
            >
              <TagIcon />
              <span>Productos por sucursal</span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'inventory' ? 'is-active' : ''}`}
              onClick={() => handleSelect('inventory')}
            >
              <InventoryIcon />
              <span>Inventario</span>
            </button>

            <button
              type="button"
              className={`mj-nav-btn ${activeScreen === 'admin-reports' ? 'is-active' : ''}`}
              onClick={() => handleSelect('admin-reports')}
            >
              <ChartBarIcon />
              <span>Reportes</span>
            </button>
          </div>

          {isAdmin && (
            <>
              <div className="mj-nav-section-label">Administración</div>
              <div className="mj-nav-list">
                <button
                  type="button"
                  className={`mj-nav-btn ${activeScreen === 'admin-products' ? 'is-active' : ''}`}
                  onClick={() => handleSelect('admin-products')}
                >
                  <PackageIcon />
                  <span>Productos</span>
                </button>

                <button
                  type="button"
                  className={`mj-nav-btn ${
                    activeScreen === 'admin-catalog-imports' ? 'is-active' : ''
                  }`}
                  onClick={() => handleSelect('admin-catalog-imports')}
                >
                  <ImportReviewIcon />
                  <span>Migración 814 productos</span>
                </button>

                <button
                  type="button"
                  className={`mj-nav-btn ${activeScreen === 'admin-users' ? 'is-active' : ''}`}
                  onClick={() => handleSelect('admin-users')}
                >
                  <UsersIcon />
                  <span>Usuarios</span>
                </button>

                <button
                  type="button"
                  className={`mj-nav-btn ${
                    activeScreen === 'admin-assignments' ? 'is-active' : ''
                  }`}
                  onClick={() => handleSelect('admin-assignments')}
                >
                  <LinkBranchIcon />
                  <span>Asignación de sucursales</span>
                </button>

                <button
                  type="button"
                  className={`mj-nav-btn ${
                    activeScreen === 'admin-branches' ? 'is-active' : ''
                  }`}
                  onClick={() => handleSelect('admin-branches')}
                >
                  <BranchIcon />
                  <span>Sucursales</span>
                </button>

                <button
                  type="button"
                  className={`mj-nav-btn ${
                    activeScreen === 'admin-registers' ? 'is-active' : ''
                  }`}
                  onClick={() => handleSelect('admin-registers')}
                >
                  <RegisterIcon />
                  <span>Cajas por sucursal</span>
                </button>
              </div>
            </>
          )}
        </nav>

        <div className="mj-sidebar-footer">
          <div className="mj-user-summary">
            <div className={`mj-avatar ${!isAdmin ? 'is-cashier' : ''}`}>
              {getInitials(user.name)}
            </div>
            <div className="mj-user-meta">
              <div className="mj-user-name" title={user.name}>
                {user.name}
              </div>
              <div className="mj-user-email" title={user.email}>
                {user.email}
              </div>
            </div>
          </div>

          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-btn-block"
            onClick={handleLogoutClick}
            disabled={loggingOut}
          >
            <LogoutIcon />
            <span>{loggingOut ? 'Cerrando sesión...' : 'Cerrar sesión'}</span>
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
