import React, { useCallback, useEffect, useState } from 'react';
import {
  listAdminBranches,
  listAdminUsers,
  listAssignedBranches,
  listBranchRegisters,
} from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BranchIcon,
  CartIcon,
  CashIcon,
  ChartBarIcon,
  ImportReviewIcon,
  InventoryIcon,
  LinkBranchIcon,
  PackageIcon,
  RefreshIcon,
  RegisterIcon,
  TagIcon,
  UsersIcon,
} from '../components/Icons';
import type {
  AdminUser,
  AppScreen,
  Branch,
  MeResponse,
  SelectedWorkstation,
} from '../types/api';

interface DashboardScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  onSelectWorkstation: (ws: SelectedWorkstation) => void;
  onNavigate: (screen: AppScreen) => void;
}

export function DashboardScreen({
  user,
  workstation,
  onSelectWorkstation,
  onNavigate,
}: DashboardScreenProps) {
  const isAdmin = user.role === 'admin';

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [myBranches, setMyBranches] = useState<Branch[]>([]);
  const [allBranches, setAllBranches] = useState<Branch[]>([]);
  const [allUsers, setAllUsers] = useState<AdminUser[]>([]);
  const [detectedSession, setDetectedSession] = useState<SelectedWorkstation | null>(null);
  const workstationRef = React.useRef(workstation);
  workstationRef.current = workstation;

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const assigned = await listAssignedBranches();
      setMyBranches(assigned);

      // Revisar si el usuario ya tiene una caja abierta en alguna de sus sucursales asignadas
      let activeSessionFound: SelectedWorkstation | null = null;
      for (const b of assigned) {
        const regs = await listBranchRegisters(b.id);
        const mine = regs.find((r) => r.my_session_id !== null);
        if (mine) {
          activeSessionFound = {
            branchId: b.id,
            branchName: b.name,
            registerId: mine.id,
            registerName: mine.name,
            sessionId: mine.my_session_id,
            isOpen: mine.is_open,
          };
          break;
        }
      }
      setDetectedSession(activeSessionFound);
      if (activeSessionFound && !workstationRef.current) {
        onSelectWorkstation(activeSessionFound);
      }

      if (isAdmin) {
        const [usersData, branchesData] = await Promise.all([
          listAdminUsers(),
          listAdminBranches(),
        ]);
        setAllUsers(usersData);
        setAllBranches(branchesData);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudo cargar el resumen inicial.');
      }
    } finally {
      setLoading(false);
    }
  }, [isAdmin, onSelectWorkstation]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const activeUsersCount = allUsers.filter((u) => u.active).length;
  const inactiveUsersCount = allUsers.length - activeUsersCount;
  const currentWorkstation = workstation ?? detectedSession;

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">
            {isAdmin ? 'Panel de Administración' : 'Panel de Cajera'}
          </div>
          <h1 className="mj-page-title">¡Hola, {user.name}!</h1>
          <p className="mj-page-subtitle">
            {isAdmin
              ? 'Gestiona las cuentas del personal, asigna sucursales, administra cajas o selecciona tu puesto operativo.'
              : 'Consulta tus sucursales habilitadas y selecciona tu caja para operar tu turno.'}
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
          <button
            type="button"
            className="mj-btn mj-btn-primary"
            onClick={() => onNavigate('workstation')}
          >
            <RegisterIcon size={18} />
            <span>{currentWorkstation ? 'Ver mi sucursal y caja' : 'Seleccionar sucursal y caja'}</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />

      {detectedSession && (
        <FeedbackBanner
          kind="success"
          message={`Tienes una sesión de caja abierta en ${detectedSession.branchName} · ${detectedSession.registerName} (Sesión #${detectedSession.sessionId}). Se ha conservado intacta.`}
        />
      )}

      {isAdmin && !loading && myBranches.length === 0 && (
        <FeedbackBanner
          kind="info"
          message="Nota del Sprint 01: Como administrador gestionas todas las sucursales del sistema, pero si deseas abrir u operar una caja también debes asignarte explícitamente esa sucursal en «Asignación de sucursales»."
        />
      )}

      {!isAdmin && !loading && myBranches.length === 0 && (
        <FeedbackBanner
          kind="warning"
          message="Tu cuenta aún no tiene sucursales asignadas. Solicita a un administrador que habilite tu sucursal de trabajo."
        />
      )}

      <div className="mj-stats-grid">
        <div className="mj-stat-card">
          <div>
            <div className="mj-stat-label">Rol de tu cuenta</div>
            <div className="mj-stat-value" style={{ fontSize: 23 }}>
              {isAdmin ? 'Administrador' : 'Cajera'}
            </div>
            <div className="mj-stat-note">{user.email}</div>
          </div>
          <div className={`mj-stat-icon ${isAdmin ? '' : 'is-pink'}`}>
            <UsersIcon />
          </div>
        </div>

        <div className="mj-stat-card">
          <div>
            <div className="mj-stat-label">Tus sucursales para caja</div>
            <div className="mj-stat-value">{loading ? '…' : myBranches.length}</div>
            <div className="mj-stat-note">
              {myBranches.length > 0
                ? myBranches.map((b) => b.name).join(', ')
                : 'Sin asignación operativa'}
            </div>
          </div>
          <div className="mj-stat-icon is-teal">
            <BranchIcon />
          </div>
        </div>

        <div className="mj-stat-card">
          <div>
            <div className="mj-stat-label">Estado de tu caja</div>
            <div className="mj-stat-value" style={{ fontSize: 21 }}>
              {loading
                ? '…'
                : currentWorkstation
                  ? currentWorkstation.registerName
                  : 'Sin seleccionar'}
            </div>
            <div className="mj-stat-note">
              {currentWorkstation
                ? `${currentWorkstation.branchName} ${
                    currentWorkstation.sessionId
                      ? `· Sesión #${currentWorkstation.sessionId}`
                      : '· Cerrada'
                  }`
                : 'Elige sucursal y caja para iniciar'}
            </div>
          </div>
          <div className="mj-stat-icon is-gold">
            <RegisterIcon />
          </div>
        </div>

        {isAdmin && (
          <>
            <div className="mj-stat-card">
              <div>
                <div className="mj-stat-label">Usuarios registrados</div>
                <div className="mj-stat-value">{loading ? '…' : allUsers.length}</div>
                <div className="mj-stat-note">
                  {loading
                    ? 'Consultando...'
                    : `${activeUsersCount} activos · ${inactiveUsersCount} inactivos`}
                </div>
              </div>
              <div className="mj-stat-icon">
                <UsersIcon />
              </div>
            </div>

            <div className="mj-stat-card">
              <div>
                <div className="mj-stat-label">Sucursales del sistema</div>
                <div className="mj-stat-value">{loading ? '…' : allBranches.length}</div>
                <div className="mj-stat-note">Catálogo general de tiendas</div>
              </div>
              <div className="mj-stat-icon is-pink">
                <BranchIcon />
              </div>
            </div>
          </>
        )}
      </div>

      <h2 className="mj-card-title" style={{ marginBottom: 14 }}>
        Accesos disponibles para tu rol
      </h2>

      <div className="mj-quick-grid">
        <div className="mj-action-card">
          <div>
            <div className="mj-stat-icon">
              <CartIcon />
            </div>
            <h3>Punto de Venta (POS)</h3>
            <p>
              Escanea códigos SKU exactos, cotiza con precios al público o mayorista desde el
              servidor y cobra en efectivo con cálculo automático de cambio.
            </p>
          </div>
          <button
            type="button"
            className="mj-btn mj-btn-primary mj-btn-sm"
            onClick={() => onNavigate('pos')}
          >
            Abrir Punto de Venta
          </button>
        </div>

        <div className="mj-action-card">
          <div>
            <div className="mj-stat-icon is-teal">
              <RegisterIcon />
            </div>
            <h3>Selección de sucursal y caja</h3>
            <p>
              Elige una de tus sucursales habilitadas, revisa qué cajas están libres u ocupadas y
              abre o retoma tu sesión de caja.
            </p>
          </div>
          <button
            type="button"
            className="mj-btn mj-btn-primary mj-btn-sm"
            onClick={() => onNavigate('workstation')}
          >
            Ir a selección de caja
          </button>
        </div>

        <div className="mj-action-card">
          <div>
            <div className="mj-stat-icon is-gold">
              <CashIcon />
            </div>
            <h3>Movimientos y cierres de caja</h3>
            <p>
              Consulta el efectivo esperado de tu sesión activa, registra ingresos o egresos con
              motivo, realiza tu arqueo de cierre y revisa cierres históricos.
            </p>
          </div>
          <button
            type="button"
            className="mj-btn mj-btn-primary mj-btn-sm"
            onClick={() => onNavigate('cash-sessions')}
          >
            Ver movimientos y cierres
          </button>
        </div>

        <div className="mj-action-card">
          <div>
            <div className="mj-stat-icon is-pink">
              <TagIcon />
            </div>
            <h3>Productos por sucursal</h3>
            <p>
              Busca juguetes por nombre, SKU, código de fábrica, categoría o marca y consulta
              precios, presentaciones y disponibilidad en tienda.
            </p>
          </div>
          <button
            type="button"
            className="mj-btn mj-btn-primary mj-btn-sm"
            onClick={() => onNavigate('catalog-products')}
          >
            Consultar catálogo
          </button>
        </div>

        <div className="mj-action-card">
          <div>
            <div className="mj-stat-icon is-gold">
              <InventoryIcon />
            </div>
            <h3>Inventario y Kárdex</h3>
            <p>
              {isAdmin
                ? 'Configura stock controlado o ilimitado por tienda, registra entradas, ajustes o conteos con motivo y revisa el historial.'
                : 'Consulta existencias por producto y audita el historial de movimientos y ventas en tus sucursales.'}
            </p>
          </div>
          <button
            type="button"
            className="mj-btn mj-btn-primary mj-btn-sm"
            onClick={() => onNavigate('inventory')}
          >
            Ir a inventario
          </button>
        </div>

        <div className="mj-action-card">
          <div>
            <div className="mj-stat-icon is-teal">
              <ChartBarIcon />
            </div>
            <h3>Reportes por sucursal</h3>
            <p>
              {isAdmin
                ? 'Consulta ventas por fecha, caja y cajera, productos por SKU histórico, eventos y cierres de caja, e inventario y movimientos en UTC.'
                : 'Consulta reportes de inventario actual y movimientos de inventario en tus sucursales asignadas.'}
            </p>
          </div>
          <button
            type="button"
            className="mj-btn mj-btn-primary mj-btn-sm"
            onClick={() => onNavigate('admin-reports')}
          >
            Abrir reportes
          </button>
        </div>

        {isAdmin && (
          <>
            <div className="mj-action-card">
              <div>
                <div className="mj-stat-icon">
                  <PackageIcon />
                </div>
                <h3>Administración de productos</h3>
                <p>
                  Da de alta y edita juguetes, precios al público y mayorista, costo confidencial,
                  presentaciones y referencias de imágenes.
                </p>
              </div>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => onNavigate('admin-products')}
              >
                Administrar productos
              </button>
            </div>

            <div className="mj-action-card">
              <div>
                <div className="mj-stat-icon is-gold">
                  <ImportReviewIcon />
                </div>
                <h3>Migración y conciliación (814)</h3>
                <p>
                  Revisa la vista previa del catálogo maestro: nuevos, coincidencias, conflictos e
                  incidencias de stock por sucursal (confirmación bloqueada).
                </p>
              </div>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => onNavigate('admin-catalog-imports')}
              >
                Revisar migración
              </button>
            </div>

            <div className="mj-action-card">
              <div>
                <div className="mj-stat-icon">
                  <UsersIcon />
                </div>
                <h3>Gestión de usuarios</h3>
                <p>
                  Consulta el personal activo e inactivo, registra nuevas cajeras o administradores y
                  actualiza sus datos o estado.
                </p>
              </div>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => onNavigate('admin-users')}
              >
                Administrar usuarios
              </button>
            </div>

            <div className="mj-action-card">
              <div>
                <div className="mj-stat-icon is-pink">
                  <LinkBranchIcon />
                </div>
                <h3>Asignación de sucursales</h3>
                <p>
                  Define en qué sucursales puede operar cada persona. Protege automáticamente
                  sucursales con cajas abiertas.
                </p>
              </div>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => onNavigate('admin-assignments')}
              >
                Asignar sucursales
              </button>
            </div>

            <div className="mj-action-card">
              <div>
                <div className="mj-stat-icon is-teal">
                  <BranchIcon />
                </div>
                <h3>Sucursales</h3>
                <p>
                  Crea nuevas sucursales de Mundo Juguete o actualiza sus nombres conservando todo el
                  historial operativo.
                </p>
              </div>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => onNavigate('admin-branches')}
              >
                Administrar sucursales
              </button>
            </div>

            <div className="mj-action-card">
              <div>
                <div className="mj-stat-icon is-gold">
                  <RegisterIcon />
                </div>
                <h3>Cajas por sucursal</h3>
                <p>
                  Consulta el estado en tiempo real (abierta/cerrada), agrega nuevas cajas por tienda
                  o renómbralas.
                </p>
              </div>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => onNavigate('admin-registers')}
              >
                Administrar cajas
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
