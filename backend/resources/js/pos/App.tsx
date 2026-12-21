import { clearLastScreen, readLastScreen, saveLastScreen } from './utils/lastScreen';
import { useCallback, useEffect, useState } from 'react';
import {
  checkCurrentSession,
  getCurrentRegisterSession,
  getPosCapabilities,
  listAssignedBranches,
  loginWithCredentials,
  logoutSession,
  setUnauthorizedListener,
} from './api/client';
import { ApiError } from './api/errors';
import { AppShell } from './components/AppShell';
import { BrandLogo } from './components/BrandLogo';
import { FeedbackBanner } from './components/FeedbackBanner';
import { AdminBranchesScreen } from './screens/AdminBranchesScreen';
import { AdminProductsScreen } from './screens/AdminProductsScreen';
import { AdminReceiptsScreen } from './screens/AdminReceiptsScreen';
import { QrPaymentsScreen } from './screens/QrPaymentsScreen';
import { AdminRegistersScreen } from './screens/AdminRegistersScreen';
import { AdminUsersScreen } from './screens/AdminUsersScreen';
import { BranchCatalogScreen } from './screens/BranchCatalogScreen';
import { CashSessionsScreen } from './screens/CashSessionsScreen';
import { DashboardScreen } from './screens/DashboardScreen';
import { InventoryScreen, type InitialInventoryTarget } from './screens/InventoryScreen';
import { LoginScreen } from './screens/LoginScreen';
import { PosDesignPreviewScreen } from './screens/PosDesignPreviewScreen';
import { PosScreen, type UncertainPosSaleState } from './screens/PosScreen';
import { ReportsPreviewScreen } from './screens/ReportsPreviewScreen';
import { AuditLogScreen } from './screens/AuditLogScreen';
import { WorkstationScreen } from './screens/WorkstationScreen';
import type { AppScreen, BranchCatalogProduct, MeResponse, SelectedWorkstation } from './types/api';
import { isDevelopmentEnvironment, isLocalPosDesignPreviewRequested } from './utils/env';
import { readPendingSale } from './utils/pendingSale';
import { AdminBranchProvider } from './hooks/adminBranch';
import { normalizeScreen } from './utils/screens';

const ADMIN_ONLY_SCREENS: ReadonlySet<AppScreen> = new Set([
  'admin-products',
  'admin-receipts',
  'admin-qr-incidents',
  'admin-bank-settings',
  'admin-users',
  'admin-assignments',
  'admin-branches',
  'admin-registers',
  'admin-audit-log',
]);

function readPendingSaleSafe(userId: number): boolean {
  try {
    return readPendingSale(userId) !== null;
  } catch {
    return true;
  }
}

export function App() {
  const posPreviewRequested = isLocalPosDesignPreviewRequested();
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [user, setUser] = useState<MeResponse | null>(null);
  const [qrCheckoutEnabled, setQrCheckoutEnabled] = useState(false);
  const [qrSimulated, setQrSimulated] = useState(false);
  useEffect(() => {
    let live = true;
    setQrCheckoutEnabled(false);
    setQrSimulated(false);
    if (user)
      void getPosCapabilities()
        .then((capabilities) => {
          if (!live) return;
          setQrCheckoutEnabled(capabilities.qr_checkout_enabled === true);
          setQrSimulated(capabilities.qr_simulated === true);
        })
        .catch(() => {
          if (live) setQrCheckoutEnabled(false);
        });
    return () => {
      live = false;
    };
  }, [user?.id]);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const [activeScreen, setActiveScreen] = useState<AppScreen>('dashboard');
  const [workstation, setWorkstation] = useState<SelectedWorkstation | null>(null);
  const [uncertainPosSale, setUncertainPosSale] = useState<UncertainPosSaleState | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  function restoreSale(userId: number) {
    try {
      setUncertainPosSale(readPendingSale(userId));
      setRecoveryError(null);
    } catch {
      setUncertainPosSale(null);
      setRecoveryError(
        'No se puede verificar el cobro guardado en este navegador. No registres otra venta; solicita revisión.',
      );
    }
  }

  // Parámetros de navegación cruzada entre pantallas
  const [targetBranchIdForRegisters, setTargetBranchIdForRegisters] = useState<number | null>(null);
  const [targetProductIdForEdit, setTargetProductIdForEdit] = useState<number | null>(null);
  // Administración: ficha unificada (datos, precios, stock y kárdex) de un producto.
  const [targetProductIdForOpen, setTargetProductIdForOpen] = useState<number | null>(null);
  const [targetInventoryItem, setTargetInventoryItem] = useState<InitialInventoryTarget | null>(
    null,
  );

  useEffect(() => {
    setUnauthorizedListener((message) => {
      setUser(null);
      setWorkstation(null);
      setUncertainPosSale(null);
      setActiveScreen('dashboard');
      setSessionNotice(message);
    });
    return () => setUnauthorizedListener(null);
  }, []);

  useEffect(() => {
    if (!uncertainPosSale) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [uncertainPosSale]);

  useEffect(() => {
    if (user) saveLastScreen(user.id, activeScreen, workstation);
  }, [user, activeScreen, workstation]);

  const verifySessionOnLoad = useCallback(async () => {
    setBooting(true);
    setBootError(null);
    try {
      const currentUser = await checkCurrentSession();
      setUser(currentUser);
      if (currentUser) {
        restoreSale(currentUser.id);
        // Tras recargar (F5), volver a la pantalla y caja en las que estaba.
        const last = readLastScreen(currentUser.id);
        if (last) {
          setWorkstation(last.workstation);
          setActiveScreen(
            normalizeScreen(last.screen, currentUser.role, readPendingSaleSafe(currentUser.id)),
          );
        } else {
          setActiveScreen(normalizeScreen('dashboard', currentUser.role));
        }
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setBootError(err.message);
      } else {
        setBootError('No fue posible verificar la sesión inicial con el servidor.');
      }
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    if (posPreviewRequested) {
      setBooting(false);
      return;
    }
    void verifySessionOnLoad();
  }, [posPreviewRequested, verifySessionOnLoad]);

  /**
   * Pantalla inicial de la cajera: siempre Vender. Si ya tiene su caja abierta entra directo al
   * cobro; si no, Vender le muestra las cajas para abrir una.
   */
  async function resolveCashierLanding(): Promise<{
    screen: AppScreen;
    ws: SelectedWorkstation | null;
  }> {
    try {
      const branches = await listAssignedBranches();
      if (branches.length !== 1) return { screen: 'pos', ws: null };
      const branch = branches[0];
      const session = await getCurrentRegisterSession(branch.id);
      if (!session) return { screen: 'pos', ws: null };
      return {
        screen: 'pos',
        ws: {
          branchId: branch.id,
          branchName: branch.name,
          registerId: session.register_id,
          registerName: session.register_name,
          sessionId: session.id,
          isOpen: true,
        },
      };
    } catch {
      return { screen: 'pos', ws: null };
    }
  }

  async function handleLogin(email: string, password: string) {
    const loggedUser = await loginWithCredentials(email, password);
    const landing =
      loggedUser.role === 'cashier'
        ? await resolveCashierLanding()
        : { screen: 'dashboard' as AppScreen, ws: null };
    setUser(loggedUser);
    setWorkstation(landing.ws);
    restoreSale(loggedUser.id);
    setSessionNotice(null);
    setActiveScreen(landing.screen);
  }

  async function handleLogout() {
    if (user) clearLastScreen(user.id);
    await logoutSession();
    setUser(null);
    setWorkstation(null);
    setUncertainPosSale(null);
    setTargetBranchIdForRegisters(null);
    setTargetProductIdForEdit(null);
    setTargetProductIdForOpen(null);
    setTargetInventoryItem(null);
    setActiveScreen('dashboard');
  }

  function handleNavigate(screen: AppScreen) {
    if (screen !== 'admin-registers') {
      setTargetBranchIdForRegisters(null);
    }
    if (screen !== 'admin-products') {
      setTargetProductIdForEdit(null);
      setTargetProductIdForOpen(null);
    }
    if (screen !== 'inventory') {
      setTargetInventoryItem(null);
    }
    setActiveScreen(user ? normalizeScreen(screen, user.role, uncertainPosSale !== null) : screen);
  }

  function handleOpenRegistersForBranch(branchId: number) {
    setTargetBranchIdForRegisters(branchId);
    setActiveScreen('admin-registers');
  }

  function handleOpenEditProduct(productId: number) {
    setTargetProductIdForEdit(productId);
    setActiveScreen('admin-products');
  }

  function handleOpenProductInventory(branchId: number, product: BranchCatalogProduct) {
    if (user?.role === 'admin') {
      // Productos e Inventario son una sola vista: se abre la ficha del producto.
      setTargetProductIdForOpen(product.id);
      setActiveScreen('admin-products');
      return;
    }
    setTargetInventoryItem({
      branchId,
      productId: product.id,
      sku: product.sku,
      name: product.name,
      active: product.active ?? true,
    });
    setActiveScreen('inventory');
  }

  const clearTargetEditProduct = useCallback(() => {
    setTargetProductIdForEdit(null);
  }, []);

  const clearTargetOpenProduct = useCallback(() => {
    setTargetProductIdForOpen(null);
  }, []);

  const clearTargetInventoryItem = useCallback(() => {
    setTargetInventoryItem(null);
  }, []);

  if (posPreviewRequested) {
    return <PosDesignPreviewScreen />;
  }

  if (booting) {
    return (
      <div className="mj-boot-screen">
        <BrandLogo />
        <div className="mj-spinner" role="status" aria-label="Cargando aplicación" />
        <span
          style={{
            color: 'var(--mj-ink-secondary)',
            fontWeight: 600,
            fontSize: 14,
          }}
        >
          Conectando con Importadora Cabana...
        </span>
      </div>
    );
  }

  const isDevEnv = isDevelopmentEnvironment();

  if (!user) {
    return (
      <>
        {bootError && (
          <div
            style={{
              maxWidth: 760,
              margin: '16px auto 0',
              padding: '0 16px',
            }}
          >
            <FeedbackBanner kind="error" message={bootError} onDismiss={() => setBootError(null)} />
            {isDevEnv && (
              <div className="mj-sim-banner" style={{ marginTop: 10 }}>
                <div className="mj-sim-banner-title">
                  ENTORNO DE DESARROLLO — Servidor temporal / base de datos no conectada
                </div>
                <div style={{ fontSize: 13 }}>
                  Inicia el servidor local y vuelve a cargar la página para iniciar sesión.
                </div>
              </div>
            )}
          </div>
        )}
        <LoginScreen
          onLogin={handleLogin}
          sessionNotice={sessionNotice}
          onClearNotice={() => setSessionNotice(null)}
        />
      </>
    );
  }

  const isForbiddenScreen = user.role !== 'admin' && ADMIN_ONLY_SCREENS.has(activeScreen);

  const shell = (
    <AppShell
      user={user}
      activeScreen={activeScreen}
      onNavigate={handleNavigate}
      onLogout={handleLogout}
      workstation={workstation}
      hasUncertainPosSale={uncertainPosSale !== null}
    >
      {qrSimulated && <div role="status" className="mj-card">PRUEBA LOCAL: banco QR simulado. No genera cobros reales ni impresión física.</div>}
      {isForbiddenScreen ? (
        <div className="mj-card mj-empty-state">
          <h3>Esta sección es solo para administración</h3>
          <p>Tu cuenta de cajera no tiene acceso aquí. Vuelve a tu caja para seguir trabajando.</p>
          <button
            type="button"
            className="mj-btn mj-btn-primary"
            onClick={() => handleNavigate('pos')}
          >
            Ir a vender
          </button>
        </div>
      ) : (
        <>
          {activeScreen === 'dashboard' && (
            <DashboardScreen
              user={user}
              workstation={workstation}
              onSelectWorkstation={setWorkstation}
              onNavigate={handleNavigate}
            />
          )}

          {activeScreen === 'pos' &&
            (workstation?.sessionId || uncertainPosSale ? (
              <PosScreen
                user={user}
                workstation={workstation}
                onSelectWorkstation={setWorkstation}
                onNavigate={handleNavigate}
                uncertainSale={uncertainPosSale}
                onChangeUncertainSale={setUncertainPosSale}
                recoveryError={recoveryError}
                qrCheckoutEnabled={qrCheckoutEnabled}
                qrSimulated={qrSimulated}
              />
            ) : (
              <WorkstationScreen
                user={user}
                workstation={workstation}
                onSelectWorkstation={setWorkstation}
                onNavigate={handleNavigate}
              />
            ))}

          {activeScreen === 'cash-sessions' && (
            <CashSessionsScreen
              user={user}
              workstation={workstation}
              onSelectWorkstation={setWorkstation}
              onNavigate={handleNavigate}
            />
          )}

          {activeScreen === 'catalog-products' && (
            <BranchCatalogScreen
              user={user}
              workstation={workstation}
              onNavigate={handleNavigate}
              onAdminEditProduct={user.role === 'admin' ? handleOpenEditProduct : undefined}
              onOpenProductInventory={handleOpenProductInventory}
            />
          )}

          {activeScreen === 'inventory' && (
            <InventoryScreen
              user={user}
              workstation={workstation}
              initialTarget={targetInventoryItem}
              onConsumeInitialTarget={clearTargetInventoryItem}
              onNavigate={handleNavigate}
            />
          )}

          {activeScreen === 'admin-products' && (
            <AdminProductsScreen
              initialEditProductId={targetProductIdForEdit}
              onConsumeInitialEdit={clearTargetEditProduct}
              onNavigate={handleNavigate}
              user={user}
              workstation={workstation}
              initialOpenProductId={targetProductIdForOpen}
              onConsumeInitialOpen={clearTargetOpenProduct}
            />
          )}

          {activeScreen === 'admin-receipts' && <AdminReceiptsScreen />}

          {(activeScreen === 'admin-qr-incidents' || activeScreen === 'admin-bank-settings') && (
            <QrPaymentsScreen
              key={activeScreen}
              user={user}
              initialTab={activeScreen === 'admin-bank-settings' ? 'bank' : 'review'}
              simulatedBank={qrSimulated}
            />
          )}

          {activeScreen === 'admin-reports' && (
            <ReportsPreviewScreen
              user={user}
              workstation={workstation}
              onNavigate={handleNavigate}
            />
          )}

          {activeScreen === 'admin-users' && (
            <AdminUsersScreen
              currentUser={user}
            />
          )}

          {activeScreen === 'admin-audit-log' && (
            <AuditLogScreen
              onOpenProduct={(productId) => {
                setTargetProductIdForOpen(productId);
                setActiveScreen('admin-products');
              }}
            />
          )}

          {activeScreen === 'admin-branches' && (
            <AdminBranchesScreen onManageBranchRegisters={handleOpenRegistersForBranch} />
          )}

          {activeScreen === 'admin-registers' && (
            <AdminRegistersScreen
              initialBranchId={targetBranchIdForRegisters}
              onBack={() => handleNavigate('admin-branches')}
            />
          )}
        </>
      )}
    </AppShell>
  );

  // Administración trabaja sobre una sucursal activa elegida en el menú.
  return user.role === 'admin' ? (
    <AdminBranchProvider key={user.id} userId={user.id}>
      {shell}
    </AdminBranchProvider>
  ) : (
    shell
  );
}
