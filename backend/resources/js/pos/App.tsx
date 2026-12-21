import { useCallback, useEffect, useState } from 'react';
import {
  checkCurrentSession,
  getPosCapabilities,
  loginWithCredentials,
  logoutSession,
  setUnauthorizedListener,
} from './api/client';
import { ApiError } from './api/errors';
import { AppShell } from './components/AppShell';
import { BrandLogo } from './components/BrandLogo';
import { FeedbackBanner } from './components/FeedbackBanner';
import { AdminAssignmentsScreen } from './screens/AdminAssignmentsScreen';
import { AdminBranchesScreen } from './screens/AdminBranchesScreen';
import { AdminCatalogImportScreen } from './screens/AdminCatalogImportScreen';
import { AdminProductsScreen } from './screens/AdminProductsScreen';
import { AdminQrIncidentsScreen } from './screens/AdminQrIncidentsScreen';
import { BankSettingsScreen } from './screens/BankSettingsScreen';
import { AdminRegistersScreen } from './screens/AdminRegistersScreen';
import { AdminUsersScreen } from './screens/AdminUsersScreen';
import { BranchCatalogScreen } from './screens/BranchCatalogScreen';
import { CashSessionsScreen } from './screens/CashSessionsScreen';
import { CashierQrPaymentsScreen } from './screens/CashierQrPaymentsScreen';
import { DashboardScreen } from './screens/DashboardScreen';
import { InventoryScreen, type InitialInventoryTarget } from './screens/InventoryScreen';
import { LoginScreen } from './screens/LoginScreen';
import { PosDesignPreviewScreen } from './screens/PosDesignPreviewScreen';
import { PosScreen, type UncertainPosSaleState } from './screens/PosScreen';
import { ReportsPreviewScreen } from './screens/ReportsPreviewScreen';
import { WorkstationScreen } from './screens/WorkstationScreen';
import type {
  AppScreen,
  BranchCatalogProduct,
  MeResponse,
  SelectedWorkstation,
} from './types/api';
import { isDevelopmentEnvironment, isLocalPosDesignPreviewRequested } from './utils/env';
import { readPendingSale } from './utils/pendingSale';

const ADMIN_ONLY_SCREENS: ReadonlySet<AppScreen> = new Set([
  'admin-products',
  'admin-catalog-imports',
  'admin-qr-incidents',
  'admin-bank-settings',
  'admin-users',
  'admin-assignments',
  'admin-branches',
  'admin-registers',
]);

const OFFLINE_SIMULATED_ADMIN: MeResponse = {
  id: 1,
  name: 'Administrador (Simulación Offline)',
  email: 'simulacion.offline@mundo-juguete.local',
  role: 'admin',
};

export function App() {
  const posPreviewRequested = isLocalPosDesignPreviewRequested();
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [user, setUser] = useState<MeResponse | null>(null);
  const [qrCheckoutEnabled, setQrCheckoutEnabled] = useState(false);
  const [qrSimulated, setQrSimulated] = useState(false);
  const refreshPosCapabilities = useCallback(() => {
    if (!user) {
      setQrCheckoutEnabled(false);
      setQrSimulated(false);
      return;
    }
    void getPosCapabilities()
      .then((capabilities) => {
        setQrCheckoutEnabled(capabilities.qr_checkout_enabled === true);
        setQrSimulated(capabilities.qr_simulated === true);
      })
      .catch(() => {
        setQrCheckoutEnabled(false);
      });
  }, [user]);
  useEffect(() => {
    let live = true;
    setQrCheckoutEnabled(false); setQrSimulated(false);
    if (user) void getPosCapabilities().then((capabilities) => {
      if (live) { setQrCheckoutEnabled(capabilities.qr_checkout_enabled === true); setQrSimulated(capabilities.qr_simulated === true); }
    }).catch(() => { if (live) setQrCheckoutEnabled(false); });
    return () => { live = false; };
  }, [user?.id]);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [offlineImportPreview, setOfflineImportPreview] = useState(false);

  const [activeScreen, setActiveScreen] = useState<AppScreen>('dashboard');
  const [workstation, setWorkstation] = useState<SelectedWorkstation | null>(null);
  const [uncertainPosSale, setUncertainPosSale] = useState<UncertainPosSaleState | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  function restoreSale(userId: number) {
    try { setUncertainPosSale(readPendingSale(userId)); setRecoveryError(null); }
    catch { setUncertainPosSale(null); setRecoveryError('No se puede verificar el cobro guardado en este navegador. No registres otra venta; solicita revisión.'); }
  }

  // Parámetros de navegación cruzada entre pantallas
  const [targetUserIdForAssignment, setTargetUserIdForAssignment] = useState<number | null>(null);
  const [targetBranchIdForRegisters, setTargetBranchIdForRegisters] = useState<number | null>(null);
  const [targetProductIdForEdit, setTargetProductIdForEdit] = useState<number | null>(null);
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

  const verifySessionOnLoad = useCallback(async () => {
    setBooting(true);
    setBootError(null);
    try {
      const currentUser = await checkCurrentSession();
      setUser(currentUser);
      if (currentUser) restoreSale(currentUser.id);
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

  async function handleLogin(email: string, password: string) {
    const loggedUser = await loginWithCredentials(email, password);
    setOfflineImportPreview(false);
    setUser(loggedUser);
    setWorkstation(null);
    restoreSale(loggedUser.id);
    setSessionNotice(null);
    setActiveScreen(loggedUser.role === 'cashier' ? 'workstation' : 'dashboard');
  }

  async function handleLogout() {
    await logoutSession();
    setUser(null);
    setWorkstation(null);
    setUncertainPosSale(null);
    setTargetUserIdForAssignment(null);
    setTargetBranchIdForRegisters(null);
    setTargetProductIdForEdit(null);
    setTargetInventoryItem(null);
    setActiveScreen('dashboard');
  }

  function handleNavigate(screen: AppScreen) {
    if (screen !== 'admin-assignments') {
      setTargetUserIdForAssignment(null);
    }
    if (screen !== 'admin-registers') {
      setTargetBranchIdForRegisters(null);
    }
    if (screen !== 'admin-products') {
      setTargetProductIdForEdit(null);
    }
    if (screen !== 'inventory') {
      setTargetInventoryItem(null);
    }
    setActiveScreen(screen);
  }

  function handleOpenAssignmentsForUser(userId: number) {
    setTargetUserIdForAssignment(userId);
    setActiveScreen('admin-assignments');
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
        <span style={{ color: 'var(--mj-ink-secondary)', fontWeight: 600, fontSize: 14 }}>
          Conectando con Importadora Cabana...
        </span>
      </div>
    );
  }

  const isDevEnv = isDevelopmentEnvironment();

  // Modo especial de previsualización offline claramente identificada, limitado estrictamente a entorno de desarrollo
  if (!user && isDevEnv && offlineImportPreview) {
    return (
      <main className="mj-main">
        <AdminCatalogImportScreen
          user={OFFLINE_SIMULATED_ADMIN}
          forceSimulationOnly={true}
          onExitOfflinePreview={() => setOfflineImportPreview(false)}
        />
      </main>
    );
  }

  if (!user) {
    return (
      <>
        {bootError && (
          <div style={{ maxWidth: 760, margin: '16px auto 0', padding: '0 16px' }}>
            <FeedbackBanner
              kind="error"
              message={bootError}
              onDismiss={() => setBootError(null)}
            />
            {isDevEnv && (
              <div className="mj-sim-banner" style={{ marginTop: 10 }}>
                <div className="mj-sim-banner-title">
                  ENTORNO DE DESARROLLO — Servidor temporal / base de datos no conectada
                </div>
                <div style={{ fontSize: 13, marginBottom: 10 }}>
                  Solo en entorno de desarrollo local (`DEV`): si el servidor temporal está
                  detenido, puedes revisar la vista previa administrativa del Sprint 05 con datos
                  simulados claramente identificados. Este acceso sin sesión no existe en
                  compilaciones de producción:
                </div>
                <button
                  type="button"
                  className="mj-btn mj-btn-secondary mj-btn-sm"
                  onClick={() => setOfflineImportPreview(true)}
                >
                  Abrir vista previa simulada — Sprint 05 (Sin conexión) · Solo desarrollo
                </button>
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

  return (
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
          <h3>Acceso restringido a administración (403)</h3>
          <p>
            Tu cuenta tiene rol de Cajera y no dispone de permisos para acceder a módulos
            administrativos. La autorización definitiva también es validada por el servidor.
          </p>
          <button
            type="button"
            className="mj-btn mj-btn-primary"
            onClick={() => handleNavigate('workstation')}
          >
            Ir a selección de sucursal y caja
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

          {activeScreen === 'pos' && (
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
          )}

          {activeScreen === 'qr-payments' && (
            <CashierQrPaymentsScreen
              user={user}
              workstation={workstation}
              qrCheckoutEnabled={qrCheckoutEnabled}
              onNavigate={handleNavigate}
            />
          )}

          {activeScreen === 'workstation' && (
            <WorkstationScreen
              user={user}
              workstation={workstation}
              onSelectWorkstation={setWorkstation}
              onNavigate={handleNavigate}
            />
          )}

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
            />
          )}

          {activeScreen === 'admin-catalog-imports' && (
            <AdminCatalogImportScreen user={user} />
          )}

          {activeScreen === 'admin-qr-incidents' && (
            <AdminQrIncidentsScreen user={user} />
          )}

          {activeScreen === 'admin-bank-settings' && (
            <BankSettingsScreen
              simulatedBank={qrSimulated}
              onCapabilitiesChanged={refreshPosCapabilities}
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
              onAssignBranchesForUser={handleOpenAssignmentsForUser}
            />
          )}

          {activeScreen === 'admin-assignments' && (
            <AdminAssignmentsScreen initialUserId={targetUserIdForAssignment} />
          )}

          {activeScreen === 'admin-branches' && (
            <AdminBranchesScreen onManageBranchRegisters={handleOpenRegistersForBranch} />
          )}

          {activeScreen === 'admin-registers' && (
            <AdminRegistersScreen initialBranchId={targetBranchIdForRegisters} />
          )}
        </>
      )}
    </AppShell>
  );
}
