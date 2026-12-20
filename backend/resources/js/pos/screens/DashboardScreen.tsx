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
  PosRegister,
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
  const [branchRegisters, setBranchRegisters] = useState<
    Array<PosRegister & { branchName: string }>
  >([]);
  const [registerCounts, setRegisterCounts] = useState<{ total: number; open: number }>({
    total: 0,
    open: 0,
  });
  const [detectedSession, setDetectedSession] = useState<SelectedWorkstation | null>(null);
  const workstationRef = React.useRef(workstation);
  workstationRef.current = workstation;

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const assigned = await listAssignedBranches();
      setMyBranches(assigned);

      let activeSessionFound: SelectedWorkstation | null = null;
      let totalRegs = 0;
      let openRegs = 0;
      const collectedRegs: Array<PosRegister & { branchName: string }> = [];

      for (const b of assigned) {
        const regs = await listBranchRegisters(b.id);
        totalRegs += regs.length;
        openRegs += regs.filter((r) => r.is_open).length;
        for (const r of regs) {
          collectedRegs.push({ ...r, branchName: b.name });
        }

        if (!activeSessionFound) {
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
          }
        }
      }

      setBranchRegisters(collectedRegs);
      setRegisterCounts({ total: totalRegs, open: openRegs });
      setDetectedSession(activeSessionFound);
      if (assigned.length === 1 && activeSessionFound && !workstationRef.current) {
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
  const freeRegistersCount = Math.max(0, registerCounts.total - registerCounts.open);
  const primaryBranchName =
    currentWorkstation?.branchName ??
    (myBranches.length > 0 ? myBranches.map((b) => b.name).join(', ') : 'Sin sucursal asignada');

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">
            {isAdmin
              ? 'Administración · Importadora Cabana'
              : 'Atención en Caja · Importadora Cabana'}
          </div>
          <h1 className="mj-page-title">¡Hola, {user.name}!</h1>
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
          {currentWorkstation?.sessionId ? (
            <button
              type="button"
              className="mj-btn mj-btn-primary"
              onClick={() => onNavigate('pos')}
            >
              <CartIcon size={18} />
              <span>Ir al Punto de Venta</span>
            </button>
          ) : (
            <button
              type="button"
              className="mj-btn mj-btn-primary"
              onClick={() => onNavigate('workstation')}
            >
              <RegisterIcon size={18} />
              <span>
                {currentWorkstation ? 'Ver mi sucursal y caja' : 'Seleccionar sucursal y caja'}
              </span>
            </button>
          )}
        </div>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />

      {detectedSession && (
        <FeedbackBanner
          kind="success"
          message={`Caja abierta a tu nombre: ${detectedSession.branchName} · ${detectedSession.registerName} (Sesión #${detectedSession.sessionId}).`}
        />
      )}

      {isAdmin && !loading && myBranches.length === 0 && (
        <FeedbackBanner
          kind="info"
          message="Para operar una caja con tu cuenta, asígnate primero una sucursal en «Asignación de sucursales»."
        />
      )}

      {!isAdmin && !loading && myBranches.length === 0 && (
        <FeedbackBanner
          kind="warning"
          message="Tu cuenta aún no tiene una sucursal asignada. Solicita su habilitación al administrador."
        />
      )}

      {/* INDICADORES DE USUARIO, SUCURSAL, CAJA Y ESTADO DE SESIÓN (API REAL) */}
      <div className="mj-stats-grid">
        <div className="mj-stat-card">
          <div>
            <div className="mj-stat-label">Usuario en sesión</div>
            <div className="mj-stat-value" style={{ fontSize: 19 }}>
              {user.name}
            </div>
            <div className="mj-stat-note">
              {isAdmin ? 'Administrador' : 'Cajera'} · {user.email}
            </div>
          </div>
          <div className="mj-stat-icon">
            <UsersIcon />
          </div>
        </div>

        <div className="mj-stat-card">
          <div>
            <div className="mj-stat-label">Sucursal asignada</div>
            <div className="mj-stat-value" style={{ fontSize: 19 }}>
              {loading ? '…' : primaryBranchName}
            </div>
            <div className="mj-stat-note">
              {loading
                ? 'Consultando...'
                : myBranches.length > 0
                  ? `${registerCounts.total} cajas habilitadas en tienda`
                  : 'Pendiente de asignación'}
            </div>
          </div>
          <div className="mj-stat-icon">
            <BranchIcon />
          </div>
        </div>

        <div className="mj-stat-card">
          <div>
            <div className="mj-stat-label">Caja y estado de sesión</div>
            <div className="mj-stat-value" style={{ fontSize: 19 }}>
              {loading
                ? '…'
                : currentWorkstation
                  ? currentWorkstation.registerName
                  : 'Sin caja activa'}
            </div>
            <div className="mj-stat-note">
              {loading ? (
                'Consultando...'
              ) : currentWorkstation ? (
                currentWorkstation.sessionId ? (
                  <span style={{ color: 'var(--cb-success-ink)', fontWeight: 700 }}>
                    ● Abierta · Sesión #{currentWorkstation.sessionId}
                  </span>
                ) : (
                  'Cerrada · Lista para apertura'
                )
              ) : (
                'Selecciona una caja libre para cobrar'
              )}
            </div>
          </div>
          <div className={`mj-stat-icon ${currentWorkstation?.sessionId ? 'is-teal' : 'is-gold'}`}>
            <RegisterIcon />
          </div>
        </div>

        <div className="mj-stat-card">
          <div>
            <div className="mj-stat-label">Cajas simultáneas</div>
            <div className="mj-stat-value" style={{ fontSize: 19 }}>
              {loading
                ? '…'
                : myBranches.length === 0
                  ? 'Sin asignar'
                  : `${freeRegistersCount} libres · ${registerCounts.open} abiertas`}
            </div>
            <div className="mj-stat-note">
              {isAdmin && !loading
                ? `Personal: ${activeUsersCount} activos · ${inactiveUsersCount} inactivos (${allBranches.length} ${
                    allBranches.length === 1 ? 'sucursal' : 'sucursales'
                  })`
                : 'Inventario compartido en tiempo real'}
            </div>
          </div>
          <div className="mj-stat-icon is-teal">
            <CashIcon />
          </div>
        </div>
      </div>

      {/* ACCESOS RÁPIDOS DIRECTOS: VENTAS, PRODUCTOS, INVENTARIO Y CAJAS */}
      <div className="mj-card mj-quick-strip-card">
        <div className="mj-quick-strip-head">
          <span className="mj-quick-strip-title">Accesos rápidos</span>
          <span className="mj-quick-strip-sub">Operación directa de mostrador</span>
        </div>
        <div className="mj-quick-strip-btns">
          <button
            type="button"
            className="mj-btn mj-btn-primary"
            onClick={() => onNavigate('pos')}
          >
            <CartIcon size={17} />
            <span>Ventas (POS)</span>
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-secondary"
            onClick={() => onNavigate(isAdmin ? 'admin-products' : 'catalog-products')}
          >
            <TagIcon size={17} />
            <span>Catálogo de productos</span>
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-secondary"
            onClick={() => onNavigate('inventory')}
          >
            <InventoryIcon size={17} />
            <span>Control de inventario</span>
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-secondary"
            onClick={() =>
              onNavigate(currentWorkstation?.sessionId ? 'cash-sessions' : 'workstation')
            }
          >
            <RegisterIcon size={17} />
            <span>Cajas y turnos</span>
          </button>
        </div>
      </div>

      {/* MONITOR EN VIVO DE CAJAS SIMULTÁNEAS DE LA SUCURSAL */}
      {!loading && branchRegisters.length > 0 && (
        <div className="mj-card" style={{ padding: '14px 16px' }}>
          <div className="mj-card-header" style={{ marginBottom: 10 }}>
            <div>
              <h2 className="mj-card-title" style={{ fontSize: 15.5 }}>
                Estado de cajas en sucursal ({branchRegisters.length})
              </h2>
            </div>
            <button
              type="button"
              className="mj-btn mj-btn-ghost mj-btn-sm"
              onClick={() => onNavigate('workstation')}
            >
              Gestionar mi puesto
            </button>
          </div>
          <div className="mj-registers-live-grid">
            {branchRegisters.map((reg) => {
              const isMine = reg.my_session_id !== null;
              return (
                <div
                  key={reg.id}
                  className={`mj-register-live-tile ${
                    isMine ? 'is-mine' : reg.is_open ? 'is-busy' : 'is-free'
                  }`}
                >
                  <div className="mj-register-live-name">{reg.name}</div>
                  <div className="mj-register-live-state">
                    {isMine
                      ? `● Tu turno (#${reg.my_session_id})`
                      : reg.is_open
                        ? '● Ocupada en turno'
                        : '○ Disponible'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <h2 className="mj-card-title" style={{ marginBottom: 12 }}>
        Módulos de operación
      </h2>

      <div className="mj-quick-grid">
        <div className="mj-action-card">
          <div>
            <div className="mj-action-card-head">
              <div className="mj-stat-icon">
                <CartIcon />
              </div>
              <h3>Punto de venta</h3>
            </div>
            <p>Escaneo directo de código SKU, carrito de compras y cobro rápido en efectivo.</p>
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
            <div className="mj-action-card-head">
              <div className="mj-stat-icon is-teal">
                <RegisterIcon />
              </div>
              <h3>Sucursal y caja</h3>
            </div>
            <p>Consulta qué cajas están disponibles u ocupadas y abre o retoma tu turno.</p>
          </div>
          <button
            type="button"
            className="mj-btn mj-btn-primary mj-btn-sm"
            onClick={() => onNavigate('workstation')}
          >
            Seleccionar caja
          </button>
        </div>

        <div className="mj-action-card">
          <div>
            <div className="mj-action-card-head">
              <div className="mj-stat-icon is-gold">
                <CashIcon />
              </div>
              <h3>Movimientos y cierres</h3>
            </div>
            <p>Registra ingresos o retiros con motivo, revisa efectivo esperado y cierra tu caja.</p>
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
            <div className="mj-action-card-head">
              <div className="mj-stat-icon">
                <TagIcon />
              </div>
              <h3>Productos por sucursal</h3>
            </div>
            <p>Consulta precios al público y mayorista, presentaciones y stock disponible.</p>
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
            <div className="mj-action-card-head">
              <div className="mj-stat-icon is-gold">
                <InventoryIcon />
              </div>
              <h3>Inventario</h3>
            </div>
            <p>
              {isAdmin
                ? 'Configura modalidades de stock, registra entradas o conteos y consulta el kárdex.'
                : 'Consulta existencias actuales e historial de movimientos de productos.'}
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
            <div className="mj-action-card-head">
              <div className="mj-stat-icon is-teal">
                <ChartBarIcon />
              </div>
              <h3>Reportes</h3>
            </div>
            <p>
              {isAdmin
                ? 'Revisa ventas por fecha y caja, productos vendidos, arqueos y movimientos.'
                : 'Consulta el inventario actual y los movimientos registrados en tu sucursal.'}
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
      </div>

      {isAdmin && (
        <>
          <h2 className="mj-card-title" style={{ margin: '20px 0 12px' }}>
            Administración
          </h2>

          <div className="mj-quick-grid">
            <div className="mj-action-card">
              <div>
                <div className="mj-action-card-head">
                  <div className="mj-stat-icon">
                    <PackageIcon />
                  </div>
                  <h3>Productos</h3>
                </div>
                <p>Registra y edita productos, costos, precios público/mayorista y presentaciones.</p>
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
                <div className="mj-action-card-head">
                  <div className="mj-stat-icon is-gold">
                    <ImportReviewIcon />
                  </div>
                  <h3>Migración de catálogo</h3>
                </div>
                <p>Revisa la vista previa de conciliación y propuestas de stock por sucursal.</p>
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
                <div className="mj-action-card-head">
                  <div className="mj-stat-icon">
                    <UsersIcon />
                  </div>
                  <h3>Usuarios</h3>
                </div>
                <p>Administra cuentas de cajeras y administradores, sus datos y estado activo.</p>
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
                <div className="mj-action-card-head">
                  <div className="mj-stat-icon">
                    <LinkBranchIcon />
                  </div>
                  <h3>Asignación de sucursales</h3>
                </div>
                <p>Habilita en qué sucursales puede operar cada integrante del equipo.</p>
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
                <div className="mj-action-card-head">
                  <div className="mj-stat-icon is-teal">
                    <BranchIcon />
                  </div>
                  <h3>Sucursales</h3>
                </div>
                <p>Crea nuevas sucursales de Importadora Cabana o actualiza sus nombres.</p>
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
                <div className="mj-action-card-head">
                  <div className="mj-stat-icon is-gold">
                    <RegisterIcon />
                  </div>
                  <h3>Cajas por sucursal</h3>
                </div>
                <p>Consulta qué cajas están abiertas o cerradas, agrega cajas o renómbralas.</p>
              </div>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => onNavigate('admin-registers')}
              >
                Administrar cajas
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
