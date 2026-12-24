import { clearLastScreen, readLastScreen, saveLastScreen } from './utils/lastScreen';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { AdminBulkPricesScreen } from './screens/AdminBulkPricesScreen';
import { AdminExchangeRatesScreen } from './screens/AdminExchangeRatesScreen';
import { AdminProductsScreen } from './screens/AdminProductsScreen';
import { ProductLabelsScreen } from './screens/ProductLabelsScreen';
import { AdminPrintScreen } from './screens/AdminPrintScreen';
import { QrPaymentsScreen } from './screens/QrPaymentsScreen';
import { AdminRegistersScreen } from './screens/AdminRegistersScreen';
import { AdminUsersScreen } from './screens/AdminUsersScreen';
import { BranchCatalogScreen } from './screens/BranchCatalogScreen';
import { CashSessionsScreen } from './screens/CashSessionsScreen';
import { CashierQrPaymentsScreen } from './screens/CashierQrPaymentsScreen';
import { DashboardScreen, type AttentionTarget } from './screens/DashboardScreen';
import { InventoryScreen, type InitialInventoryTarget } from './screens/InventoryScreen';
import { LoginScreen } from './screens/LoginScreen';
import { PosDesignPreviewScreen } from './screens/PosDesignPreviewScreen';
import { PosScreen, type UncertainPosSaleState } from './screens/PosScreen';
import { ReportsPreviewScreen } from './screens/ReportsPreviewScreen';
import { SalesScreen } from './screens/SalesScreen';
import { AuditLogScreen } from './screens/AuditLogScreen';
import { WorkstationScreen } from './screens/WorkstationScreen';
import type { AppScreen, BranchCatalogProduct, MeResponse, SelectedWorkstation } from './types/api';
import { isDevelopmentEnvironment, isLocalPosDesignPreviewRequested } from './utils/env';
import { readPendingSale } from './utils/pendingSale';
import { AdminBranchProvider } from './hooks/adminBranch';
import { confirmNavigation } from './utils/navigationGuard';
import { hashToRoute, routeToHash } from './utils/route';
import { SectionsContext, sectionForScreen, sectionsOf } from './utils/roleSections';
import { navOwner, normalizeScreen } from './utils/screens';
import { claimViews, forgetViews, peekView, pendingPriceCount, rememberView } from './utils/viewMemory';
import { useScrollMemory } from './hooks/useScrollMemory';
import { leavePush, syncPush } from './utils/push';

/** Lo que recuerda cada sección, para empezarla de cero al llegar desde un acceso del Panel. */
const SCREEN_VIEWS: Partial<Record<AppScreen, string>> = {
  'admin-products': 'products.',
  'admin-reports': 'reports.',
  'admin-qr-incidents': 'qr.',
  'admin-users': 'users.',
};

/** Vista de una sección que tiene varias (Productos, Sucursales y cajas) donde quedó la persona. */
interface SectionSpot {
  screen: AppScreen;
  productId: number | null;
  branchId: number | null;
}

const STRICT_ADMIN_ONLY_SCREENS: ReadonlySet<AppScreen> = new Set([
  'admin-exchange-rates',
  'admin-catalog-imports',
  'admin-qr-incidents',
  'admin-print',
  'admin-bank-settings',
  'admin-users',
  'admin-assignments',
  'admin-branches',
  'admin-registers',
  'admin-audit-log',
]);

const CATALOG_AND_ADMIN_SCREENS: ReadonlySet<AppScreen> = new Set([
  'admin-products',
  'admin-bulk-prices',
  'admin-product-labels',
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
  // Dirección con la que se abrió la página; vale solo para la primera entrada.
  const entryHashRef = useRef(window.location.hash);
  const [user, setUser] = useState<MeResponse | null>(null);
  const [qrCheckoutEnabled, setQrCheckoutEnabled] = useState(false);
  const [qrReconciliationEnabled, setQrReconciliationEnabled] = useState(false);
  const [qrSimulated, setQrSimulated] = useState(false);
  const [posQuickPriceGlobalEnabled, setPosQuickPriceGlobalEnabled] = useState(false);
  const refreshPosCapabilities = useCallback(() => {
    if (!user) {
      setQrCheckoutEnabled(false);
      setQrReconciliationEnabled(false);
      setQrSimulated(false);
      setPosQuickPriceGlobalEnabled(false);
      return;
    }
    void getPosCapabilities()
      .then((capabilities) => {
        setQrCheckoutEnabled(capabilities.qr_checkout_enabled === true);
        setQrReconciliationEnabled(capabilities.qr_reconciliation_enabled === true);
        setQrSimulated(capabilities.qr_simulated === true);
        setPosQuickPriceGlobalEnabled(capabilities.pos_quick_price_enabled === true);
      })
      .catch(() => {
        setQrCheckoutEnabled(false);
        setQrReconciliationEnabled(false);
        setPosQuickPriceGlobalEnabled(false);
      });
  }, [user]);
  useEffect(() => {
    let live = true;
    setQrCheckoutEnabled(false);
    setQrReconciliationEnabled(false);
    setQrSimulated(false);
    setPosQuickPriceGlobalEnabled(false);
    if (user) {
      void getPosCapabilities()
        .then((capabilities) => {
          if (live) {
            setQrCheckoutEnabled(capabilities.qr_checkout_enabled === true);
            setQrReconciliationEnabled(capabilities.qr_reconciliation_enabled === true);
            setQrSimulated(capabilities.qr_simulated === true);
            setPosQuickPriceGlobalEnabled(capabilities.pos_quick_price_enabled === true);
          }
        })
        .catch(() => {
          if (live) {
            setQrCheckoutEnabled(false);
            setQrReconciliationEnabled(false);
            setPosQuickPriceGlobalEnabled(false);
          }
        });
    }
    return () => {
      live = false;
    };
  }, [user?.id]);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const [activeScreen, setActiveScreen] = useState<AppScreen>('dashboard');
  const [workstation, setWorkstation] = useState<SelectedWorkstation | null>(null);
  const [hasOpenRegister, setHasOpenRegister] = useState(false);
  // Al abrir o cerrar su caja cambia si debe poder volver a Vender.
  const selectWorkstation = useCallback((next: SelectedWorkstation | null) => {
    setWorkstation(next);
    if (next === null || next.sessionId) setHasOpenRegister(next !== null);
  }, []);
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
  const [openProductId, setOpenProductId] = useState<number | null>(null);
  // Qué mostrar al llegar desde «Por atender» del Panel.
  const [attentionTarget, setAttentionTarget] = useState<AttentionTarget | null>(null);
  const [targetInventoryItem, setTargetInventoryItem] = useState<InitialInventoryTarget | null>(
    null,
  );

  useEffect(() => {
    setUnauthorizedListener((message) => {
      setUser(null);
      setWorkstation(null);
      setUncertainPosSale(null);
      setOpenProductId(null);
      setAttentionTarget(null);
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

  const sections = useMemo(() => (user ? sectionsOf(user) : []), [user]);
  const mustFinishSale = uncertainPosSale !== null || hasOpenRegister;

  // Cada pantalla tiene su dirección, para que funcionen Atrás, Adelante y los enlaces guardados.
  const currentHash = routeToHash({ screen: activeScreen, productId: openProductId });
  const historyReadyRef = useRef(false);
  const replaceNextRef = useRef(false);
  const signedIn = user !== null && !booting;

  useEffect(() => {
    if (!signedIn) {
      historyReadyRef.current = false;
      return;
    }
    // La primera dirección tras entrar, y las que se corrigen solas, no agregan un paso atrás.
    const replace = !historyReadyRef.current || replaceNextRef.current;
    historyReadyRef.current = true;
    replaceNextRef.current = false;
    if (window.location.hash === currentHash) return;
    if (replace) window.history.replaceState(null, '', currentHash);
    else window.history.pushState(null, '', currentHash);
  }, [signedIn, currentHash]);

  useEffect(() => {
    if (!user || booting) return;
    const role = user.role;
    const handlePopState = () => {
      if (window.location.hash === currentHash) return;
      const route = hashToRoute(window.location.hash, role);
      if (!route) {
        window.history.replaceState(null, '', currentHash);
        return;
      }
      if (!confirmNavigation()) {
        window.history.pushState(null, '', currentHash);
        return;
      }
      const screen = normalizeScreen(route.screen, role, mustFinishSale, sections);
      const productId = screen === 'admin-products' ? route.productId : null;
      // Si nada cambia de pantalla, la dirección se corrige aquí porque no habrá otro render.
      if (routeToHash({ screen, productId }) === currentHash) {
        window.history.replaceState(null, '', currentHash);
        return;
      }
      replaceNextRef.current = true;
      setTargetBranchIdForRegisters(null);
      setTargetProductIdForEdit(null);
      setTargetInventoryItem(null);
      setAttentionTarget(null);
      setOpenProductId(productId);
      setActiveScreen(screen);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [user, booting, currentHash, mustFinishSale, sections]);

  useScrollMemory(signedIn ? currentHash : null);

  useEffect(() => {
    if (!user || user.role === 'cashier') return;
    const spot: SectionSpot = { screen: activeScreen, productId: openProductId, branchId: targetBranchIdForRegisters };
    rememberView(`spot.${navOwner(activeScreen, true)}`, spot);
  }, [user, activeScreen, openProductId, targetBranchIdForRegisters]);

  // Los precios sin guardar sobreviven al cambio de sección, pero no a recargar la página.
  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (pendingPriceCount() === 0) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  useEffect(() => {
    if (user) saveLastScreen(user.id, activeScreen, workstation);
  }, [user, activeScreen, workstation]);

  const userId = user?.id;
  const isAdminUser = user?.role === 'admin';
  useEffect(() => {
    if (userId !== undefined) void syncPush(isAdminUser).catch(() => undefined);
  }, [userId, isAdminUser]);

  const verifySessionOnLoad = useCallback(async () => {
    setBooting(true);
    setBootError(null);
    try {
      const currentUser = await checkCurrentSession();
      if (currentUser) {
        claimViews(currentUser.id);
        entryHashRef.current = '';
      }
      setUser(currentUser);
      if (currentUser) {
        restoreSale(currentUser.id);
        // Tras recargar (F5), volver a la pantalla y caja en las que estaba.
        setHasOpenRegister(currentUser.has_open_register === true);
        const last = readLastScreen(currentUser.id);
        const route = hashToRoute(window.location.hash, currentUser.role);
        if (last) setWorkstation(last.workstation);
        const screen = normalizeScreen(
          route?.screen ?? last?.screen ?? 'dashboard',
          currentUser.role,
          readPendingSaleSafe(currentUser.id) || currentUser.has_open_register === true,
          sectionsOf(currentUser),
        );
        setOpenProductId(screen === 'admin-products' ? (route?.productId ?? null) : null);
        setActiveScreen(screen);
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

  /** Vuelve a leer la cuenta: si cambió su propio rol, el menú se actualiza sin recargar. */
  function refreshUser() {
    void checkCurrentSession()
      .then((fresh) => {
        if (fresh) setUser(fresh);
      })
      .catch(() => {});
  }

  async function handleLogin(email: string, password: string) {
    const loggedUser = await loginWithCredentials(email, password);
    const landing =
      loggedUser.role === 'cashier'
        ? await resolveCashierLanding()
        : loggedUser.role === 'warehouse'
          ? { screen: 'admin-products' as AppScreen, ws: null }
          : { screen: 'dashboard' as AppScreen, ws: null };
    // Se entró por un acceso directo de la app instalada (Reportes, Productos…): se respeta el destino.
    const entry = hashToRoute(entryHashRef.current, loggedUser.role);
    entryHashRef.current = '';
    claimViews(loggedUser.id);
    setUser(loggedUser);
    setHasOpenRegister(loggedUser.has_open_register === true);
    setWorkstation(landing.ws);
    restoreSale(loggedUser.id);
    setSessionNotice(null);
    setActiveScreen(
      entry
        ? normalizeScreen(
            entry.screen,
            loggedUser.role,
            readPendingSaleSafe(loggedUser.id) || loggedUser.has_open_register === true,
            sectionsOf(loggedUser),
          )
        : landing.screen,
    );
  }

  async function handleLogout() {
    const unsaved = pendingPriceCount();
    if (
      unsaved > 0 &&
      !window.confirm(
        `Tienes ${unsaved} ${unsaved === 1 ? 'producto con el precio cambiado' : 'productos con el precio cambiado'} sin guardar en Edición masiva. ¿Cerrar sesión y descartarlo?`,
      )
    ) {
      return;
    }
    if (user) clearLastScreen(user.id);
    if (isAdminUser) await leavePush();
    await logoutSession();
    forgetViews();
    setUser(null);
    setWorkstation(null);
    setUncertainPosSale(null);
    setTargetBranchIdForRegisters(null);
    setTargetProductIdForEdit(null);
    setOpenProductId(null);
    setAttentionTarget(null);
    setTargetInventoryItem(null);
    setActiveScreen('dashboard');
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function handleNavigate(screen: AppScreen) {
    // Volver a la lista desde la ficha también descarta lo que esté a medio escribir.
    if (screen === activeScreen && openProductId !== null && !confirmNavigation()) return;
    setOpenProductId(null);
    setAttentionTarget(null);
    if (screen !== 'admin-registers') {
      setTargetBranchIdForRegisters(null);
    }
    if (screen !== 'admin-products') {
      setTargetProductIdForEdit(null);
    }
    if (screen !== 'inventory') {
      setTargetInventoryItem(null);
    }
    setActiveScreen(
      user
        ? normalizeScreen(
            screen,
            user.role,
            mustFinishSale,
            sections,
          )
        : screen,
    );
  }

  /** Desde el menú se vuelve a la vista donde se dejó la sección; tocarla otra vez lleva a su inicio. */
  function handleMenuNavigate(screen: AppScreen) {
    const spot = peekView<SectionSpot>(`spot.${screen}`);
    if (
      !user ||
      !spot ||
      (screen !== 'admin-products' && screen !== 'admin-branches') ||
      user.role === 'cashier' ||
      navOwner(activeScreen, true) === screen ||
      navOwner(spot.screen, true) !== screen ||
      normalizeScreen(spot.screen, user.role, mustFinishSale, sections) !== spot.screen
    ) {
      handleNavigate(screen);
      return;
    }
    handleNavigate(spot.screen);
    if (spot.screen === 'admin-products') setOpenProductId(spot.productId);
    if (spot.screen === 'admin-registers') {
      setTargetBranchIdForRegisters(peekView<number>('registers.branch') ?? spot.branchId);
    }
  }

  /** Los accesos del Panel muestran lo que anuncian, sin filtros de una visita anterior. */
  function handleOpenFromDashboard(screen: AppScreen) {
    const views = SCREEN_VIEWS[screen];
    if (views) forgetViews(views);
    handleNavigate(screen);
  }

  function handleOpenRegistersForBranch(branchId: number) {
    rememberView('registers.branch', branchId);
    setTargetBranchIdForRegisters(branchId);
    setActiveScreen('admin-registers');
  }

  function handleOpenAttention(target: AttentionTarget, branchId: number) {
    if (target === 'stale-sessions') {
      handleOpenRegistersForBranch(branchId);
      return;
    }
    handleOpenFromDashboard(
      target === 'qr' ? 'admin-qr-incidents' : target === 'out-of-stock' ? 'admin-products' : 'admin-reports',
    );
    setAttentionTarget(target);
  }

  /** Destino de un aviso del celular (ver PushAlerts.php). */
  function handleOpenAlert(path: string, branchId: number | null) {
    const route = hashToRoute(`#/${path}`, 'admin');
    if (!route || branchId === null) return;
    if (route.screen === 'admin-qr-incidents') handleOpenAttention('qr', branchId);
    else if (route.screen === 'admin-reports') handleOpenAttention('cash-differences', branchId);
    else if (route.productId === null) handleOpenAttention('out-of-stock', branchId);
    else {
      handleNavigate('admin-products');
      setOpenProductId(route.productId);
    }
  }

  function handleOpenEditProduct(productId: number) {
    setTargetProductIdForEdit(productId);
    setActiveScreen('admin-products');
  }

  function handleOpenProductInventory(branchId: number, product: BranchCatalogProduct) {
    if (user?.role === 'admin' || user?.role === 'warehouse') {
      // Productos e Inventario son una sola vista: se abre la ficha del producto.
      setOpenProductId(product.id);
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

  const handleOpenProductChange = useCallback((productId: number | null, replace = false) => {
    if (replace) replaceNextRef.current = true;
    setOpenProductId(productId);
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

  const isForbiddenScreen =
    (user.role === 'cashier' &&
      (STRICT_ADMIN_ONLY_SCREENS.has(activeScreen) || CATALOG_AND_ADMIN_SCREENS.has(activeScreen)) &&
      !sections.includes(sectionForScreen(activeScreen, 'cashier') ?? '')) ||
    (activeScreen !== 'pos' &&
      user.role !== 'cashier' &&
      normalizeScreen(activeScreen, user.role, mustFinishSale, sections) !== activeScreen &&
      (user.role !== 'admin' || sectionForScreen(activeScreen, 'admin') !== null));

  const shell = (
    <AppShell
      user={user}
      activeScreen={activeScreen}
      onNavigate={handleMenuNavigate}
      onLogout={handleLogout}
      onOpenAlert={handleOpenAlert}
      workstation={workstation}
      hasUncertainPosSale={uncertainPosSale !== null}
      showPos={sections.includes('pos') || mustFinishSale}
      qrCheckoutEnabled={qrCheckoutEnabled}
      qrReconciliationEnabled={qrReconciliationEnabled}
    >
      {qrSimulated && <div role="status" className="mj-card">PRUEBA LOCAL: banco QR simulado. No genera cobros reales ni impresión física.</div>}
      {isForbiddenScreen ? (
        <div className="mj-card mj-empty-state">
          <h3>Esta sección es solo para administración</h3>
          <p>
            {user.role === 'warehouse'
              ? 'Tu rol no tiene acceso aquí. Vuelve a Productos para seguir trabajando.'
              : 'Tu cuenta de cajera no tiene acceso aquí. Vuelve a tu caja para seguir trabajando.'}
          </p>
          <button
            type="button"
            className="mj-btn mj-btn-primary"
            onClick={() => handleNavigate(user.role === 'cashier' ? 'pos' : 'admin-products')}
          >
            {user.role === 'cashier' ? 'Ir a vender' : 'Ir a Productos'}
          </button>
        </div>
      ) : (
        <>
          {activeScreen === 'dashboard' && (
            <DashboardScreen
              user={user}
              workstation={workstation}
              onSelectWorkstation={selectWorkstation}
              onNavigate={handleOpenFromDashboard}
              onOpenAttention={handleOpenAttention}
            />
          )}

          {activeScreen === 'pos' &&
            (workstation?.sessionId || uncertainPosSale ? (
              <PosScreen
                user={user}
                workstation={workstation}
                onSelectWorkstation={selectWorkstation}
                onNavigate={handleNavigate}
                uncertainSale={uncertainPosSale}
                onChangeUncertainSale={setUncertainPosSale}
                recoveryError={recoveryError}
                qrCheckoutEnabled={qrCheckoutEnabled}
                qrReconciliationEnabled={qrReconciliationEnabled}
                qrSimulated={qrSimulated}
                posQuickPriceGlobalEnabled={posQuickPriceGlobalEnabled}
              />
            ) : (
              <WorkstationScreen
                user={user}
                workstation={workstation}
                onSelectWorkstation={selectWorkstation}
                onNavigate={handleNavigate}
              />
            ))}

          {activeScreen === 'qr-payments' && user.role !== 'admin' && (
            <CashierQrPaymentsScreen
              user={user}
              workstation={workstation}
              qrCheckoutEnabled={qrCheckoutEnabled}
              qrReconciliationEnabled={qrReconciliationEnabled}
              onNavigate={handleNavigate}
            />
          )}

          {activeScreen === 'cash-sessions' && (
            <CashSessionsScreen
              user={user}
              workstation={workstation}
              onSelectWorkstation={selectWorkstation}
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
              initialStockFilter={attentionTarget === 'out-of-stock' ? 'out' : 'all'}
              routeProductId={openProductId}
              onOpenProductChange={handleOpenProductChange}
            />
          )}

          {activeScreen === 'admin-exchange-rates' && (
            <AdminExchangeRatesScreen onNavigate={handleNavigate} />
          )}

          {activeScreen === 'admin-bulk-prices' && (
            <AdminBulkPricesScreen onNavigate={handleNavigate} />
          )}

          {activeScreen === 'admin-product-labels' && <ProductLabelsScreen onNavigate={handleNavigate} />}

          {activeScreen === 'admin-print' && <AdminPrintScreen />}

          {(activeScreen === 'admin-qr-incidents' ||
            activeScreen === 'admin-bank-settings' ||
            (activeScreen === 'qr-payments' && user.role === 'admin')) && (
            <QrPaymentsScreen
              key={activeScreen}
              user={user}
              workstation={workstation}
              initialTab={
                activeScreen === 'admin-bank-settings' ? 'bank' : activeScreen === 'qr-payments' ? 'authorized' : 'review'
              }
              simulatedBank={qrSimulated}
              onCapabilitiesChanged={refreshPosCapabilities}
              qrCheckoutEnabled={qrCheckoutEnabled}
              qrReconciliationEnabled={qrReconciliationEnabled}
              onNavigate={handleNavigate}
            />
          )}

          {activeScreen === 'sales' && <SalesScreen user={user} workstation={workstation} />}

          {activeScreen === 'admin-reports' && (
            <ReportsPreviewScreen
              user={user}
              workstation={workstation}
              onNavigate={handleNavigate}
              showClosings={attentionTarget === 'cash-differences'}
            />
          )}

          {activeScreen === 'admin-users' && (
            <AdminUsersScreen
              currentUser={user}
              onRoleSectionsChanged={refreshUser}
              onCapabilitiesChanged={refreshPosCapabilities}
            />
          )}

          {activeScreen === 'admin-audit-log' && (
            <AuditLogScreen
              onOpenProduct={
                // La ficha completa del producto es de administración y almacén.
                user.role !== 'cashier'
                  ? (productId) => {
                      setOpenProductId(productId);
                      setActiveScreen('admin-products');
                    }
                  : undefined
              }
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

  // Administración y almacén trabajan sobre una sucursal activa elegida en el menú.
  return (
    <SectionsContext.Provider value={sections}>
      {user.role !== 'cashier' ? (
        <AdminBranchProvider key={user.id} userId={user.id}>
          {shell}
        </AdminBranchProvider>
      ) : (
        shell
      )}
    </SectionsContext.Provider>
  );
}
