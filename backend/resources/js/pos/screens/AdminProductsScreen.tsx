import { useRemembered } from '../utils/viewMemory';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createAdminProduct,
  getAdminExchangeRates,
  getAdminProduct,
  getAdminProductStocks,
  listProductAuditLogs,
  listProductCategories,
  listProductLabels,
  listAdminProducts,
  updateAdminProduct,
  uploadAdminProductImage,
} from '../api/client';
import { ApiError } from '../api/errors';
import { AdminDialog } from '../components/AdminDialog';
import { CameraIcon, EditIcon, LinkIcon, TableIcon, WarningIcon } from '../components/AdminIcons';
import { AuditTimeline } from '../components/AuditTimeline';
import { BsPriceInput } from '../components/BsPriceInput';
import { addBarcode, BarcodesField } from '../components/BarcodesField';
import { BulkProductSheet } from '../components/BulkProductSheet';
import { useHasSection } from '../utils/roleSections';
import { ProductTabs } from '../components/ProductTabs';
import { CategoryField } from '../components/CategoryField';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  ChevronLeftIcon,
  ImageIcon,
  InventoryIcon,
  PackageIcon,
  PlusIcon,
  RefreshIcon,
  TrashIcon,
} from '../components/Icons';
import { stockQuantityError } from '../utils/stockQuantity';
import { QuickStockDialog } from '../components/QuickStockDialog';
import { InventoryStockBadge, ProductPresentationsBadges } from '../components/ProductBadges';
import { ProductDetailModal } from '../components/ProductDetailModal';
import { ScanButton, type ScanResult } from '../components/ScanButton';
import { useAdminBranch } from '../hooks/adminBranch';
import { InventoryScreen, type InitialInventoryTarget } from './InventoryScreen';
import {
  DEFAULT_BRAND,
  type AdminProduct,
  type AdminProductPayload,
  type AppScreen,
  type AuditLogEntry,
  type ExchangeRatesMap,
  type MeResponse,
  type ProductBranchStockRow,
  type ProductCategory,
  type ProductSort,
  type ProductStockFilter,
  type SelectedWorkstation,
} from '../types/api';
import {
  EMPTY_PRICE_TEXTS,
  FALLBACK_RATES,
  hasMixedBases,
  NO_KEPT_BS,
  PRICE_KEYS,
  productPricing,
  resolvePrices,
  toPricePayload,
  unitTextOf,
  withUnitText,
  type KeptBs,
  type PriceKey,
  type PriceTexts,
} from '../utils/unitPricing';
import { precheckImageFile, resolveImageUrl } from '../utils/imageUrl';
import {
  formatCentsToBolivianos,
  formatNullableCents,
  formatUnits,
  getUtf8ByteLength,
} from '../utils/money';
import { useLiveSearch } from '../hooks/useLiveSearch';
import { hasNavigationGuards, setNavigationGuard } from '../utils/navigationGuard';
import { findScannedAdminProductId, notFoundMessage } from '../utils/scanLookup';
import {
  DEFAULT_MIN_WHOLESALE_MARGIN_CENTS,
  formatUsdCents,
  priceStatusBadgeClass,
  priceStatusLabel,
} from '../utils/usdPricing';

interface AdminProductsScreenProps {
  initialEditProductId: number | null;
  onConsumeInitialEdit: () => void;
  onNavigate: (screen: AppScreen) => void;
  /** Para mostrar el stock y el kárdex dentro de la ficha del producto. */
  user?: MeResponse;
  workstation?: SelectedWorkstation | null;
  /** Abre directamente la ficha de un producto (por ejemplo desde Ver en sucursales). */
  initialOpenProductId?: number | null;
  onConsumeInitialOpen?: () => void;
  /** Filtro con el que se abre la lista (por ejemplo «Agotados» desde el Panel). */
  initialStockFilter?: ProductStockFilter;
  /** Producto que pide la dirección del navegador; null muestra la lista. */
  routeProductId?: number | null;
  /** Avisa qué ficha está abierta. `replace`: no dejar rastro en el historial (no se pudo abrir). */
  onOpenProductChange?: (productId: number | null, replace?: boolean) => void;
}

const SORT_OPTIONS: Array<[ProductSort, string]> = [
  ['name', 'Nombre (A-Z)'],
  ['newest', 'Más nuevos'],
  ['stock_desc', 'Más stock'],
  ['stock_asc', 'Menos stock'],
  ['price_asc', 'Precio más bajo'],
  ['price_desc', 'Precio más alto'],
];

const STOCK_FILTERS: Array<[ProductStockFilter, string]> = [
  ['all', 'Todo el stock'],
  ['out', 'Agotados'],
  ['controlled', 'Controlado'],
  ['unlimited', 'Ilimitado'],
  ['unconfigured', 'Sin configurar'],
];

const noop = () => {};

interface ProductFormState extends PriceTexts {
  sku: string;
  barcodes: string[];
  newBarcode: string;
  factoryCode: string;
  name: string;
  category: string;
  brand: string;
  description: string;
  wholesaleMinUnits: string;
  pricingVersion: number;
  keptBs: KeptBs;
  sellUnit: boolean;
  sellDozen: boolean;
  sellBox: boolean;
  unitsPerBox: string;
  imageUrls: string[];
  newImageUrl: string;
  active: boolean;
  /** Solo al crear; vacío deja el producto sin stock configurado. */
  initialStock: string;
}

const EMPTY_FORM: ProductFormState = {
  sku: '',
  barcodes: [],
  newBarcode: '',
  factoryCode: '',
  name: '',
  category: '',
  brand: DEFAULT_BRAND,
  description: '',
  ...EMPTY_PRICE_TEXTS,
  wholesaleMinUnits: '3',
  pricingVersion: 1,
  keptBs: NO_KEPT_BS,
  sellUnit: true,
  sellDozen: false,
  sellBox: false,
  unitsPerBox: '1',
  imageUrls: [],
  newImageUrl: '',
  active: true,
  initialStock: '',
};

const PRICE_FIELDS: Array<{ key: PriceKey; label: string; rate: 'purchase' | 'wholesale' | 'retail' }> = [
  { key: 'cost', label: 'Compra Bs', rate: 'purchase' },
  { key: 'wholesale', label: 'Mayorista Bs', rate: 'wholesale' },
  { key: 'retail', label: 'Unidad Bs', rate: 'retail' },
];

const TEXT_MAX = 255;
const MAX_IMAGES = 10;

/** Orden de los campos en el formulario: el foco va al primero con error. */
const FIELD_ORDER: Array<[string, string]> = [
  ['sku', 'prod-sku'],
  ['barcodes', 'prod-barcodes'],
  ['factory_code', 'prod-factory-code'],
  ['name', 'prod-name'],
  ['category', 'prod-category'],
  ['brand', 'prod-brand'],
  ['active', 'prod-active'],
  ['description', 'prod-description'],
  ['cost_usd_cents', 'prod-unit-usd'],
  ['retail_usd_cents', 'prod-unit-usd'],
  ['wholesale_usd_cents', 'prod-unit-usd'],
  ['cost_fixed_cents', 'prod-cost-bs'],
  ['wholesale_fixed_cents', 'prod-wholesale-bs'],
  ['retail_fixed_cents', 'prod-retail-bs'],
  ['wholesale_min_units', 'prod-wholesale-min'],
  ['presentations', 'prod-sell-unit'],
  ['sell_unit', 'prod-sell-unit'],
  ['units_per_box', 'prod-units-per-box'],
  ['initial_stock.units', 'prod-initial-stock'],
  ['image_urls', 'prod-photo-upload'],
];

const NAV_GUARD_KEY = 'admin-products-form';

function productToFormState(p: AdminProduct): ProductFormState {
  const pricing = productPricing(p);
  return {
    sku: p.sku,
    barcodes: [...(p.barcodes ?? [])],
    newBarcode: '',
    factoryCode: p.factory_code ?? '',
    name: p.name,
    category: p.category ?? '',
    brand: p.brand ?? '',
    description: p.description ?? '',
    ...pricing.texts,
    wholesaleMinUnits: String(p.wholesale_min_units ?? 3),
    pricingVersion: p.pricing_version ?? 1,
    keptBs: pricing.kept,
    sellUnit: p.sell_unit,
    sellDozen: p.sell_dozen,
    sellBox: p.sell_box,
    unitsPerBox: p.units_per_box !== null ? String(p.units_per_box) : '1',
    imageUrls: [...(p.image_urls ?? [])],
    newImageUrl: '',
    active: p.active,
    initialStock: '',
  };
}

function sameForm(a: ProductFormState, b: ProductFormState): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function focusFirstInvalid(errors: Record<string, string[]>) {
  const target = FIELD_ORDER.find(([key]) => errors[key]?.length);
  if (!target) return;
  window.setTimeout(() => {
    const el = document.getElementById(target[1]);
    if (el) {
      el.focus();
      el.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    }
  }, 0);
}

function FieldErrors({ messages }: { messages?: string[] }) {
  if (!messages?.length) return null;
  return (
    <>
      {messages.map((m, i) => (
        <span key={i} className="mj-field-error" role="alert">
          {m}
        </span>
      ))}
    </>
  );
}

function ProductThumb({ url, onError }: { url: string | null; onError: () => void }) {
  return (
    <div className="mj-row-thumb is-lg">
      {url ? <img src={url} alt="" loading="lazy" onError={onError} /> : <ImageIcon size={22} />}
    </div>
  );
}

export function AdminProductsScreen({
  onNavigate,
  initialEditProductId,
  onConsumeInitialEdit,
  user,
  workstation = null,
  initialOpenProductId = null,
  onConsumeInitialOpen,
  initialStockFilter = 'all',
  routeProductId = null,
  onOpenProductChange,
}: AdminProductsScreenProps) {
  // Sucursal activa del menú: su stock se muestra junto a cada producto.
  const canEditPrices = useHasSection()('edit-prices');
  const branchScope = useAdminBranch();
  const branchId = branchScope?.branchId ?? null;
  const branchName = branchScope?.branch?.name ?? null;
  const [stockFilter, setStockFilter] = useRemembered<ProductStockFilter>('products.stock', initialStockFilter);
  const [category, setCategory] = useRemembered('products.category', '');
  const [sort, setSort] = useRemembered<ProductSort>('products.sort', 'name');
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [brands, setBrands] = useState<ProductCategory[]>([]);
  const usedCategories = categories.filter((c) => c.products > 0);
  // Ficha unificada: datos, precios, stock y kárdex de un producto.
  const [openProduct, setOpenProduct] = useState<AdminProduct | null>(null);
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [stockProduct, setStockProduct] = useState<AdminProduct | null>(null);
  const [exchangeRates, setExchangeRates] = useState<ExchangeRatesMap | null>(null);
  const [minWholesaleMarginCents, setMinWholesaleMarginCents] = useState<number>(
    DEFAULT_MIN_WHOLESALE_MARGIN_CENTS,
  );
  const [appliedQuery, setAppliedQuery] = useRemembered('products.query', '');
  const [searchInput, setSearchInput] = useState(appliedQuery);
  const [page, setPage] = useRemembered('products.page', 1);
  const [perPage, setPerPage] = useRemembered('products.perPage', 25);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);

  const appliedQueryRef = useRef('');
  appliedQueryRef.current = appliedQuery;
  const perPageRef = useRef(perPage);
  perPageRef.current = perPage;
  const pageRef = useRef(page);
  pageRef.current = page;

  const [loading, setLoading] = useState(true);
  const [loadingModalProduct, setLoadingModalProduct] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<number, boolean>>({});

  const [detailProduct, setDetailProduct] = useState<AdminProduct | null>(null);

  const [viewMode, setViewMode] = useState<'catalog' | 'bulk-excel'>('catalog');
  const [formMode, setFormMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingId, setEditingId] = useState<number | null>(null);
  // Costo y precios guardados, para mostrarlos a quien no puede cambiarlos.
  const [editingProduct, setEditingProduct] = useState<AdminProduct | null>(null);
  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM);
  const [initialForm, setInitialForm] = useState<ProductFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [uploadingModalPhoto, setUploadingModalPhoto] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [brokenFormThumbs, setBrokenFormThumbs] = useState<Record<string, boolean>>({});
  const modalPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const formDirty = formMode !== 'closed' && !sameForm(form, initialForm);

  useEffect(() => {
    setNavigationGuard(
      NAV_GUARD_KEY,
      formDirty ? 'Tienes un producto sin guardar. ¿Salir y descartarlo?' : null,
    );
    return () => setNavigationGuard(NAV_GUARD_KEY, null);
  }, [formDirty]);

  const loadExchangeRates = useCallback(async () => {
    try {
      const res = await getAdminExchangeRates(1, 1);
      setExchangeRates(res.rates);
      if (res.min_wholesale_margin) {
        setMinWholesaleMarginCents(res.min_wholesale_margin.margin_cents);
      }
    } catch {
      // Si en pruebas aisladas no está simulado el endpoint, se conserva la vista previa base; Laravel calcula los definitivos.
    }
  }, []);

  const scopeRef = useRef({ branchId, stockFilter, category, sort });
  scopeRef.current = { branchId, stockFilter, category, sort };

  // Solo vale la última consulta: una respuesta lenta no pisa a la más nueva.
  const productsSeqRef = useRef(0);
  /** `quiet`: deja la lista a la vista mientras llega la nueva (al escribir en el buscador). */
  const loadProducts = useCallback(
    async (
      q: string,
      targetPage: number,
      targetPerPage: number,
      change: Partial<{ stockFilter: ProductStockFilter; category: string; sort: ProductSort }> = {},
      quiet = false,
    ) => {
      const seq = ++productsSeqRef.current;
      const scope = { ...scopeRef.current, ...change };
      if (!quiet) setLoading(true);
      setPageError(null);
      try {
        const res = await listAdminProducts({
          q,
          page: targetPage,
          perPage: targetPerPage,
          branchId: scope.branchId,
          stock: scope.stockFilter,
          category: scope.category || undefined,
          sort: scope.sort,
        });
        if (seq !== productsSeqRef.current) return;
        // La página en la que estaba ya no existe (hay menos productos): va a la última.
        if (res.data.length === 0 && targetPage > 1 && res.last_page < targetPage) {
          await loadProducts(q, Math.max(1, res.last_page), targetPerPage, change, quiet);
          return;
        }
        setProducts(res.data);
        setPage(res.current_page);
        setTotal(res.total);
        setLastPage(Math.max(1, res.last_page));
        setBrokenThumbs({});
      } catch (err) {
        if (seq !== productsSeqRef.current) return;
        setPageError(err instanceof ApiError ? err.message : 'No se pudo cargar la lista de productos.');
      } finally {
        if (seq === productsSeqRef.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadExchangeRates();
  }, [loadExchangeRates]);

  const loadedBranchRef = useRef<number | null | undefined>(undefined);
  // Carga inicial y al cambiar la sucursal activa (el stock mostrado es el de esa sucursal).
  useEffect(() => {
    if (branchScope?.loading) return;
    const sameBranch = loadedBranchRef.current === undefined || loadedBranchRef.current === branchId;
    loadedBranchRef.current = branchId;
    void loadProducts(appliedQueryRef.current, sameBranch ? pageRef.current : 1, perPageRef.current);
  }, [loadProducts, branchId, branchScope?.loading]);

  useEffect(() => {
    listProductCategories()
      .then((list) => setCategories(Array.isArray(list) ? list : []))
      .catch(() => setCategories([]));
    listProductLabels('brand')
      .then((list) => setBrands(Array.isArray(list) ? list : []))
      .catch(() => setBrands([]));
    // Al abrir o cerrar el formulario se refrescan, por si se guardó una nueva.
  }, [formMode]);

  // Ficha abierta o en camino: sincroniza la pantalla con la dirección del navegador.
  const openIdRef = useRef<number | null>(null);
  const onOpenProductChangeRef = useRef(onOpenProductChange);
  onOpenProductChangeRef.current = onOpenProductChange;

  const openProductById = useCallback(async (productId: number) => {
    openIdRef.current = productId;
    setLoadingModalProduct(true);
    setPageError(null);
    try {
      const product = await getAdminProduct(productId);
      if (openIdRef.current !== productId) return;
      setOpenProduct(product);
      onOpenProductChangeRef.current?.(productId);
      document.documentElement.scrollTop = 0;
    } catch (err) {
      if (openIdRef.current !== productId) return;
      openIdRef.current = null;
      onOpenProductChangeRef.current?.(null, true);
      setPageError(err instanceof ApiError ? err.message : 'No se pudo abrir el producto.');
    } finally {
      setLoadingModalProduct(false);
    }
  }, []);

  useEffect(() => {
    if (initialOpenProductId !== null) {
      const id = initialOpenProductId;
      onConsumeInitialOpen?.();
      void openProductById(id);
    }
  }, [initialOpenProductId, onConsumeInitialOpen, openProductById]);

  /** Cámara del celular: abre la ficha, donde se ve y se corrige el stock. */
  const handleCameraCode = async (code: string): Promise<ScanResult> => {
    const id = await findScannedAdminProductId(branchId, code);
    if (id === null) return { ok: false, message: notFoundMessage(code) };
    if (user && branchId !== null) void openProductById(id);
    else void handleViewDetail(id);
    return { close: true };
  };

  function closeOpenProduct() {
    openIdRef.current = null;
    setOpenProduct(null);
    onOpenProductChange?.(null);
    // El stock pudo cambiar en la ficha: se refresca la lista.
    void loadProducts(appliedQuery, page, perPage);
  }

  // Atrás y Adelante del navegador abren o cierran la ficha.
  useEffect(() => {
    if (!onOpenProductChangeRef.current || routeProductId === openIdRef.current) return;
    if (routeProductId === null) {
      openIdRef.current = null;
      setOpenProduct(null);
      void loadProducts(appliedQueryRef.current, pageRef.current, perPageRef.current);
    } else {
      void openProductById(routeProductId);
    }
  }, [routeProductId, loadProducts, openProductById]);

  const openEditById = useCallback(async (productId: number) => {
    setLoadingModalProduct(true);
    setPageError(null);
    try {
      const fresh = await getAdminProduct(productId);
      const state = productToFormState(fresh);
      setEditingId(fresh.id);
      setEditingProduct(fresh);
      setForm(state);
      setInitialForm(state);
      setFormError(null);
      setFieldErrors({});
      setBrokenFormThumbs({});
      setFormMode('edit');
    } catch (err) {
      setPageError(err instanceof ApiError ? err.message : 'No se pudo abrir el producto.');
    } finally {
      setLoadingModalProduct(false);
    }
  }, []);

  useEffect(() => {
    if (initialEditProductId !== null) {
      const id = initialEditProductId;
      onConsumeInitialEdit();
      void openEditById(id);
    }
  }, [initialEditProductId, onConsumeInitialEdit, openEditById]);

  async function handleViewDetail(productId: number) {
    setLoadingModalProduct(true);
    setPageError(null);
    try {
      const fresh = await getAdminProduct(productId);
      setDetailProduct(fresh);
    } catch (err) {
      setPageError(err instanceof ApiError ? err.message : 'No se pudo abrir la ficha del producto.');
    } finally {
      setLoadingModalProduct(false);
    }
  }

  function applySearch() {
    const q = searchInput.trim();
    setAppliedQuery(q);
    setPage(1);
    void loadProducts(q, 1, perPage, {}, true);
  }
  useLiveSearch(searchInput.trim(), appliedQuery, applySearch);

  function handleSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    applySearch();
  }

  function handleClearSearch() {
    setSearchInput('');
    setAppliedQuery('');
    setStockFilter('all');
    setCategory('');
    setPage(1);
    void loadProducts('', 1, perPage, { stockFilter: 'all', category: '' });
  }

  // La categoría filtrada se renombró o eliminó mientras tanto: el filtro ya no vale.
  const categoryGone = category !== '' && categories.length > 0 && !usedCategories.some((c) => c.name === category);
  useEffect(() => {
    if (!categoryGone) return;
    setCategory('');
    void loadProducts(appliedQueryRef.current, 1, perPageRef.current, { category: '' });
  }, [categoryGone, loadProducts, setCategory]);

  function openCreateModal() {
    setEditingId(null);
    setEditingProduct(null);
    setForm(EMPTY_FORM);
    setInitialForm(EMPTY_FORM);
    setFormError(null);
    setFieldErrors({});
    setBrokenFormThumbs({});
    setFormMode('create');
  }

  function closeFormModal() {
    if (saving) return;
    setFormMode('closed');
    setEditingId(null);
  }

  function clearFieldError(key: string) {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function updateField<K extends keyof ProductFormState>(key: K, value: ProductFormState[K], errorKey?: string) {
    setForm((f) => ({ ...f, [key]: value }));
    if (errorKey) clearFieldError(errorKey);
  }

  function handleAddImageUrl() {
    const candidate = form.newImageUrl.trim();
    if (!candidate) return;
    clearFieldError('image_urls');

    if (form.imageUrls.length >= MAX_IMAGES) {
      setFieldErrors((prev) => ({ ...prev, image_urls: ['Puedes guardar hasta 10 fotos por producto.'] }));
      return;
    }
    if (!/^https?:\/\/\S+$/i.test(candidate)) {
      setFieldErrors((prev) => ({
        ...prev,
        image_urls: ['El enlace debe empezar con http:// o https:// y no tener espacios.'],
      }));
      return;
    }
    setForm((prev) => ({ ...prev, imageUrls: [...prev.imageUrls, candidate], newImageUrl: '' }));
  }

  function handleRemoveImageUrl(index: number) {
    setForm((prev) => ({ ...prev, imageUrls: prev.imageUrls.filter((_, idx) => idx !== index) }));
  }

  async function handleModalPhotoFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    clearFieldError('image_urls');

    if (form.imageUrls.length >= MAX_IMAGES) {
      setFieldErrors((prev) => ({ ...prev, image_urls: ['Puedes guardar hasta 10 fotos por producto.'] }));
      return;
    }
    const precheck = precheckImageFile(file);
    if (precheck) {
      setFieldErrors((prev) => ({ ...prev, image_urls: [precheck] }));
      return;
    }

    setUploadingModalPhoto(true);
    try {
      const uploaded = await uploadAdminProductImage(file);
      setForm((prev) => ({ ...prev, imageUrls: [...prev.imageUrls, uploaded.url] }));
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'No se pudo subir la foto. Inténtalo de nuevo.';
      setFieldErrors((prev) => ({ ...prev, image_urls: [msg] }));
    } finally {
      setUploadingModalPhoto(false);
    }
  }

  const activeRates = {
    purchase: exchangeRates?.purchase ?? FALLBACK_RATES.purchase,
    retail: exchangeRates?.retail ?? FALLBACK_RATES.retail,
    wholesale: exchangeRates?.wholesale ?? FALLBACK_RATES.wholesale,
  };

  const prices = resolvePrices(form, activeRates, minWholesaleMarginCents, form.keptBs);
  const mixedBases = hasMixedBases(form);
  const unitErrors = fieldErrors.retail_usd_cents ?? fieldErrors.wholesale_usd_cents ?? fieldErrors.cost_usd_cents;
  const keepsBs = PRICE_KEYS.some((key) => prices[key].source === 'kept');
  const belowCost =
    prices.cost.bsCents !== null &&
    [prices.retail.bsCents, prices.wholesale.bsCents].some((bs) => bs !== null && bs < (prices.cost.bsCents ?? 0));

  async function handleFormSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setFormError(null);
    setSuccessMsg(null);

    const localErrors: Record<string, string[]> = {};

    const sku = form.sku.trim();
    if (!sku) {
      localErrors.sku = ['Escribe el SKU del producto.'];
    } else if (sku.length > TEXT_MAX) {
      localErrors.sku = ['El SKU no puede pasar de 255 caracteres.'];
    }

    // Un código escrito pero sin agregar también se guarda.
    const barcodes = addBarcode(form.barcodes, form.newBarcode, sku);
    if (barcodes.error) {
      localErrors.barcodes = [barcodes.error];
    } else if (barcodes.codes.some((code) => code.toLowerCase() === sku.toLowerCase())) {
      localErrors.barcodes = [`${sku} ya es el SKU de este producto. Quítalo de la lista.`];
    }

    const trimmedName = form.name.trim();
    if (!trimmedName) {
      localErrors.name = ['Escribe el nombre del producto.'];
    }

    if (form.description && getUtf8ByteLength(form.description) > 65535) {
      localErrors.description = ['La descripción es demasiado larga.'];
    }

    if (canEditPrices) {
      if (prices.unitError) localErrors.retail_usd_cents = [prices.unitError];
      for (const key of PRICE_KEYS) {
        const { error } = prices[key];
        if (error) localErrors[`${key}_fixed_cents`] = [error];
      }
    }

    if (form.active && !form.sellUnit && !form.sellDozen && !form.sellBox) {
      localErrors.presentations = ['Marca al menos una forma de venta.'];
    }

    let unitsPerBox: number | null = null;
    const unitsText = form.unitsPerBox.trim();
    if (form.sellBox || unitsText !== '') {
      if (!/^\d+$/.test(unitsText)) {
        localErrors.units_per_box = [
          unitsText === '' ? 'Indica cuántas unidades trae la caja.' : 'Usa solo números enteros, por ejemplo 24.',
        ];
      } else {
        const parsedUnits = Number.parseInt(unitsText, 10);
        if (parsedUnits < 1 || parsedUnits > 100000) {
          localErrors.units_per_box = ['La caja debe traer entre 1 y 100.000 unidades.'];
        } else {
          unitsPerBox = parsedUnits;
        }
      }
    }

    const stockText = formMode === 'create' && branchId !== null ? form.initialStock.trim() : '';
    const stockError = stockText === '' ? null : stockQuantityError(stockText);
    if (stockError) localErrors['initial_stock.units'] = [`${stockError}.`];

    const finalImageUrls = [...form.imageUrls];
    const pendingUrl = form.newImageUrl.trim();
    if (pendingUrl) {
      if (finalImageUrls.length >= MAX_IMAGES) {
        localErrors.image_urls = ['Puedes guardar hasta 10 fotos por producto.'];
      } else if (!/^https?:\/\/\S+$/i.test(pendingUrl)) {
        localErrors.image_urls = ['El enlace debe empezar con http:// o https:// y no tener espacios.'];
      } else {
        finalImageUrls.push(pendingUrl);
      }
    }

    const wholesaleMinUnits = Number(form.wholesaleMinUnits.trim());
    if (canEditPrices && (!/^\d+$/.test(form.wholesaleMinUnits.trim()) || wholesaleMinUnits < 1 || wholesaleMinUnits > 100000)) {
      localErrors.wholesale_min_units = ['Escribe desde cuántas unidades se cobra mayorista (1 o más).'];
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      focusFirstInvalid(localErrors);
      return;
    }
    setFieldErrors({});

    if (canEditPrices && belowCost) {
      const ok = window.confirm(
        `Hay un precio de venta menor que el de compra (${formatCentsToBolivianos(prices.cost.bsCents ?? 0)}). Se venderá con pérdida. ¿Guardar de todos modos?`,
      );
      if (!ok) {
        window.setTimeout(() => document.getElementById('prod-cost-bs')?.focus(), 0);
        return;
      }
    }

    const optional = (value: string) => (value.trim() ? value.trim() : null);

    const catalogData = {
      sku,
      barcodes: barcodes.codes,
      factory_code: optional(form.factoryCode),
      name: trimmedName,
      description: optional(form.description),
      category: optional(form.category),
      brand: optional(form.brand) ?? (formMode === 'create' ? DEFAULT_BRAND : null),
      image_urls: finalImageUrls,
      sell_unit: form.sellUnit,
      sell_dozen: form.sellDozen,
      sell_box: form.sellBox,
      units_per_box: form.sellBox ? unitsPerBox : null,
      active: form.active,
    };
    // Sin permiso no se envían costo ni precios: el servidor conserva los que tenga el producto.
    const payload: AdminProductPayload = !canEditPrices
      ? catalogData
      : {
          ...catalogData,
          pricing_mode: 'usd',
          pricing_version: formMode === 'edit' ? form.pricingVersion : undefined,
          ...toPricePayload(prices),
          wholesale_min_units: wholesaleMinUnits,
        };

    setSaving(true);
    try {
      if (formMode === 'create') {
        const initialStock = stockText !== '' && branchId !== null ? { branch_id: branchId, units: Number(stockText) } : undefined;
        const created = await createAdminProduct(initialStock ? { ...payload, initial_stock: initialStock } : payload);
        setFormMode('closed');
        await loadProducts(appliedQuery, 1, perPage);
        if (user && branchId !== null) {
          // Se abre su ficha, donde se ve o se configura su stock.
          openIdRef.current = created.id;
          setOpenProduct(created);
          onOpenProductChange?.(created.id);
          setSuccessMsg(
            initialStock
              ? `Producto «${created.name}» creado con ${formatUnits(initialStock.units)} ${initialStock.units === 1 ? 'unidad' : 'unidades'}${branchName ? ` en ${branchName}` : ''}.`
              : `Producto «${created.name}» creado. Configura su stock en cada sucursal.`,
          );
        } else {
          setSuccessMsg(`Producto «${created.name}» creado.`);
        }
      } else if (formMode === 'edit' && editingId !== null) {
        const updated = await updateAdminProduct(editingId, payload);
        setFormMode('closed');
        setEditingId(null);
        setProducts((prev) =>
          prev.map((item) => (item.id === updated.id ? { ...updated, stock: item.stock } : item)),
        );
        setOpenProduct((current) => (current?.id === updated.id ? { ...updated, stock: current.stock } : current));
        setSuccessMsg(`Producto «${updated.name}» actualizado.`);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        const known = Object.keys(err.fieldErrors).some((key) => FIELD_ORDER.some(([k]) => k === key));
        setFieldErrors(err.fieldErrors);
        if (known) {
          focusFirstInvalid(err.fieldErrors);
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError('No se pudo guardar el producto. Inténtalo de nuevo.');
      }
    } finally {
      setSaving(false);
    }
  }

  if (viewMode === 'bulk-excel') {
    return (
      <BulkProductSheet
        quantityOnly={!canEditPrices}
        onBackToCatalog={(createdAny) => {
          setViewMode('catalog');
          if (createdAny) {
            void loadProducts(appliedQuery, 1, perPage);
          }
        }}
      />
    );
  }

  const skuHasInnerSpace = /\S\s+\S/.test(form.sku.trim());
  const busyForm = saving || uploadingModalPhoto;

  return (
    <div className="mj-admin-products">
      {openProduct ? (
        <ProductWorkspace
          key={openProduct.id}
          product={openProduct}
          user={user}
          workstation={workstation}
          branchId={branchId}
          busy={loadingModalProduct}
          onBack={closeOpenProduct}
          onScan={handleCameraCode}
          onEdit={() => void openEditById(openProduct.id)}
          onViewPhotos={() => setDetailProduct(openProduct)}
          error={pageError}
          success={successMsg}
          onDismissError={() => setPageError(null)}
          onDismissSuccess={() => setSuccessMsg(null)}
        />
      ) : (
      <>
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Productos</h1>
          <p className="mj-page-subtitle">
            {branchName
              ? `Precios y stock en ${branchName}. Abre un producto para ver su kárdex.`
              : 'Crea y edita productos, precios USD/Bs, fotos y formas de venta.'}
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
            onClick={() => void loadProducts(appliedQuery, page, perPage)}
            disabled={loading || loadingModalProduct}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
          <button type="button" className="mj-btn mj-btn-secondary" onClick={() => setViewMode('bulk-excel')}>
            <TableIcon />
            <span>Agregar varios</span>
          </button>
          <button type="button" className="mj-btn mj-btn-primary" onClick={openCreateModal}>
            <PlusIcon />
            <span>Nuevo producto</span>
          </button>
        </div>
      </div>

      <ProductTabs active="admin-products" onNavigate={onNavigate} />

      <FeedbackBanner kind="error" message={pageError} onDismiss={() => setPageError(null)} />
      <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />

      <div className="mj-card">
        <form className="mj-toolbar" onSubmit={handleSearchSubmit} noValidate>
          <div className="mj-toolbar-search mj-scan-field">
            <input
              type="search"
              className="mj-input"
              placeholder="Buscar por SKU, nombre, código de fábrica, categoría o marca"
              aria-label="Buscar productos"
              value={searchInput}
              maxLength={TEXT_MAX}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            <ScanButton title="Escanear un producto" onCode={handleCameraCode} />
          </div>


          {branchId !== null && (
            <select
              className="mj-select"
              style={{ width: 'auto', minWidth: 150 }}
              aria-label="Filtrar por stock"
              value={stockFilter}
              onChange={(e) => {
                const next = e.target.value as ProductStockFilter;
                setStockFilter(next);
                void loadProducts(appliedQuery, 1, perPage, { stockFilter: next });
              }}
            >
              {STOCK_FILTERS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}

          {usedCategories.length > 0 && (
            <select
              className="mj-select"
              style={{ width: 'auto', minWidth: 150 }}
              aria-label="Filtrar por categoría"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                void loadProducts(appliedQuery, 1, perPage, { category: e.target.value });
              }}
            >
              <option value="">Todas las categorías</option>
              {usedCategories.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} ({formatUnits(c.products)})
                </option>
              ))}
            </select>
          )}

          <select
            className="mj-select"
            style={{ width: 'auto', minWidth: 150 }}
            aria-label="Ordenar productos"
            value={sort}
            onChange={(e) => {
              const next = e.target.value as ProductSort;
              setSort(next);
              void loadProducts(appliedQuery, 1, perPage, { sort: next });
            }}
          >
            {SORT_OPTIONS.filter(([value]) => branchId !== null || !value.startsWith('stock_')).map(([value, label]) => (
              <option key={value} value={value}>
                {value === 'name' && appliedQuery !== '' ? 'Más parecidos' : label}
              </option>
            ))}
          </select>

          {(appliedQuery !== '' || stockFilter !== 'all' || category !== '') && (
            <button type="button" className="mj-btn mj-btn-ghost" onClick={handleClearSearch} disabled={loading}>
              Limpiar filtros
            </button>
          )}
        </form>

        {loading ? (
          <div className="mj-empty-state">
            <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
            <p>Cargando productos…</p>
          </div>
        ) : products.length === 0 ? (
          <div className="mj-empty-state">
            <PackageIcon size={28} />
            <h3>No se encontraron productos</h3>
            <p>
              {appliedQuery
                ? `Sin resultados para «${appliedQuery}».`
                : stockFilter !== 'all' || category
                  ? 'Ningún producto coincide con estos filtros.'
                  : 'Registra el primer producto con «Nuevo producto».'}
            </p>
          </div>
        ) : (
          <>
            <div className="mj-table-wrap">
              <table className="mj-table mj-stack-table mj-products-table">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th>SKU</th>
                    <th>Se vende por</th>
                    <th>Precios y costo</th>
                    {branchId !== null && <th>Stock</th>}
                    <th style={{ textAlign: 'right' }}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => {
                    const thumbUrl = brokenThumbs[p.id] ? null : resolveImageUrl(p.image_urls?.[0]);
                    const pStatus =
                      p.price_status ??
                      (p.retail_cents === null && p.wholesale_cents === null && p.cost_cents === null
                        ? 'unpriced'
                        : p.retail_cents !== null && p.wholesale_cents !== null && p.cost_cents !== null
                          ? 'configured'
                          : 'incomplete');
                    const wholesaleAbove =
                      p.retail_cents !== null &&
                      p.wholesale_cents !== null &&
                      p.wholesale_cents > p.retail_cents;
                    const belowCost =
                      p.cost_cents !== null &&
                      p.cost_cents > 0 &&
                      ((p.wholesale_cents !== null && p.cost_cents > p.wholesale_cents) ||
                        (p.retail_cents !== null && p.cost_cents > p.retail_cents));
                    const zeroPrice =
                      (p.retail_cents !== null && p.retail_cents <= 0) ||
                      (p.wholesale_cents !== null && p.wholesale_cents <= 0);
                    const openRow = () =>
                      user && branchId !== null ? void openProductById(p.id) : void handleViewDetail(p.id);
                    return (
                      <tr
                        key={p.id}
                        className="is-clickable"
                        onClick={(e) => {
                          // Los botones de la fila hacen lo suyo; el resto de la fila abre el producto.
                          if ((e.target as HTMLElement).closest('button, a, input, select, label')) return;
                          if (loadingModalProduct) return;
                          openRow();
                        }}
                      >
                        <td className="is-stack-title">
                          <div className="mj-product-cell">
                            <ProductThumb
                              url={thumbUrl}
                              onError={() => setBrokenThumbs((prev) => ({ ...prev, [p.id]: true }))}
                            />
                            <div style={{ minWidth: 0 }}>
                              <button
                                type="button"
                                className="mj-product-cell-name mj-product-open-link"
                                onClick={openRow}
                                disabled={loadingModalProduct}
                                aria-label={`Abrir ${p.name}`}
                              >
                                {p.name}
                              </button>
                              <div className="mj-product-cell-meta">
                                {[p.category, p.brand].filter(Boolean).join(' · ') || 'Sin categoría'}
                              </div>
                              {!p.active && (
                                <span className="mj-badge mj-badge-neutral" style={{ marginTop: 4 }}>
                                  <span className="mj-dot is-hollow" aria-hidden="true" />
                                  Inactivo
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        <td data-label="SKU">
                          <div>
                            <span className="mj-sku-pill" title={p.sku}>
                              {p.sku}
                            </span>
                            {(p.barcodes?.length ?? 0) > 0 && (
                              <div className="mj-barcodes-more" title={p.barcodes?.join(', ')}>
                                + {p.barcodes?.length} {p.barcodes?.length === 1 ? 'código' : 'códigos'}
                              </div>
                            )}
                            {p.factory_code && (
                              <div className="mj-product-cell-meta" title={p.factory_code}>
                                Fábrica: {p.factory_code}
                              </div>
                            )}
                          </div>
                        </td>

                        <td data-label="Se vende por">
                          <ProductPresentationsBadges product={p} />
                        </td>

                        <td data-label="Precios y costo" className="is-stack-prices">
                          <div className="mj-price-cell">
                            <dl className="mj-price-ladder">
                              <dt>Público</dt>
                              <dd className="is-retail">
                                {formatNullableCents(p.retail_cents, 'Pendiente')}
                              </dd>
                              <dd className="mj-price-ladder-note">
                                {p.retail_usd_cents != null ? formatUsdCents(p.retail_usd_cents) : ''}
                              </dd>

                              <dt>Mayor</dt>
                              <dd>{formatNullableCents(p.wholesale_cents, 'Pendiente')}</dd>
                              <dd className="mj-price-ladder-note">
                                desde {p.wholesale_min_units ?? 3} u.
                                {p.wholesale_usd_cents != null
                                  ? ` · ${formatUsdCents(p.wholesale_usd_cents)}`
                                  : ''}
                                {p.retail_cents !== null &&
                                  p.wholesale_cents !== null &&
                                  p.retail_cents > 0 &&
                                  p.wholesale_cents > 0 &&
                                  p.wholesale_cents < p.retail_cents && (
                                    <span className="mj-price-ladder-off">
                                      −{Math.round((1 - p.wholesale_cents / p.retail_cents) * 100)}%
                                    </span>
                                  )}
                              </dd>

                              <dt>Costo</dt>
                              <dd className="is-cost">
                                {p.cost_cents !== null ? formatCentsToBolivianos(p.cost_cents) : '—'}
                              </dd>
                              <dd className="mj-price-ladder-note">
                                {p.cost_usd_cents != null ? formatUsdCents(p.cost_usd_cents) : ''}
                              </dd>
                            </dl>
                            {pStatus !== 'configured' && (
                              <span className={priceStatusBadgeClass(pStatus)}>
                                {priceStatusLabel(pStatus)}
                              </span>
                            )}
                            {zeroPrice && (
                              <span className="mj-badge mj-badge-danger">
                                <WarningIcon />
                                Precio en 0
                              </span>
                            )}

                            {wholesaleAbove && (
                              <span className="mj-badge mj-badge-danger">
                                <WarningIcon />
                                Mayorista mayor al público
                              </span>
                            )}
                            {belowCost && (
                              <span className="mj-badge mj-badge-warning">
                                <WarningIcon />
                                Precio menor al costo
                              </span>
                            )}
                          </div>
                        </td>

                        {branchId !== null && (
                          <td data-label="Stock">
                            {p.stock ? (
                              <button
                                type="button"
                                className="mj-stock-edit"
                                onClick={() => setStockProduct(p)}
                                title="Editar stock"
                                aria-label={`Editar stock de ${p.name}`}
                              >
                                <InventoryStockBadge stock={p.stock} />
                              </button>
                            ) : null}
                          </td>
                        )}

                        <td className="is-stack-actions">
                          <div className="mj-row-actions">
                            <button
                              type="button"
                              className="mj-btn mj-btn-secondary mj-btn-sm"
                              onClick={() => void openEditById(p.id)}
                              disabled={loadingModalProduct}
                              aria-label={`Editar ${p.name}`}
                            >
                              <EditIcon />
                              <span>Editar</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mj-pagination">
              <div>
                Página <strong>{page}</strong> de <strong>{lastPage}</strong> · {formatUnits(total)}{' '}
                {total === 1 ? 'producto' : 'productos'}
              </div>
                <select
                  className="mj-select"
                  aria-label="Productos por página"
                  value={perPage}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setPerPage(next);
                    void loadProducts(appliedQuery, 1, next);
                  }}
                >
                  <option value={10}>10 por página</option>
                  <option value={25}>25 por página</option>
                  <option value={50}>50 por página</option>
                  <option value={100}>100 por página</option>
                </select>
              <div className="mj-pagination-controls">
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost mj-btn-sm"
                  disabled={page <= 1 || loading}
                  onClick={() => void loadProducts(appliedQuery, page - 1, perPage)}
                >
                  Anterior
                </button>
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost mj-btn-sm"
                  disabled={page >= lastPage || loading}
                  onClick={() => void loadProducts(appliedQuery, page + 1, perPage)}
                >
                  Siguiente
                </button>
              </div>
            </div>
          </>
        )}
      </div>
      </>
      )}

      <ProductDetailModal
        product={detailProduct}
        isAdminView={true}
        onClose={() => setDetailProduct(null)}
        onEditProduct={(id) => void openEditById(id)}
      />

      {stockProduct && branchId !== null && (
        <QuickStockDialog
          key={`${branchId}-${stockProduct.id}`}
          product={stockProduct}
          branchId={branchId}
          branchName={branchName}
          onClose={() => setStockProduct(null)}
          onSaved={(stock, message) => {
            setProducts((prev) => prev.map((item) => (item.id === stockProduct.id ? { ...item, stock } : item)));
            setStockProduct(null);
            setSuccessMsg(message);
          }}
          onOpenProduct={() => {
            setStockProduct(null);
            void openProductById(stockProduct.id);
          }}
        />
      )}

      {formMode !== 'closed' && (
        <AdminDialog
          titleId="modal-product-form-title"
          title={formMode === 'create' ? 'Nuevo producto' : `Editar «${initialForm.name}»`}
          onClose={closeFormModal}
          busy={saving}
          dirty={formDirty}
          dirtyMessage="Tienes cambios sin guardar en este producto. ¿Cerrar y descartarlos?"
          className="mj-modal-lg mj-product-form-modal"
        >
          <FeedbackBanner kind="error" message={formError} onDismiss={() => setFormError(null)} />

          <form className="mj-form-grid" onSubmit={handleFormSubmit} noValidate>
            <div className="mj-form-section">
              <h3 className="mj-form-section-title">Identificación</h3>
              <div className="mj-form-grid">
                <div className="mj-form-row-2">
                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-sku">
                      SKU *
                    </label>
                    <input
                      id="prod-sku"
                      type="text"
                      className={`mj-input ${fieldErrors.sku ? 'has-error' : ''}`}
                      placeholder="Ej. 001A"
                      value={form.sku}
                      maxLength={TEXT_MAX}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(e) => updateField('sku', e.target.value, 'sku')}
                      onBlur={() => {
                        const trimmed = form.sku.trim();
                        if (trimmed !== form.sku) updateField('sku', trimmed);
                      }}
                      disabled={saving}
                      aria-invalid={Boolean(fieldErrors.sku)}
                      required
                    />
                    {skuHasInnerSpace && !fieldErrors.sku ? (
                      <span className="mj-field-hint mj-field-warning">
                        <WarningIcon /> El SKU tiene espacios en medio. Revisa que coincida con la etiqueta.
                      </span>
                    ) : (
                      <span className="mj-field-hint">El código que lee el escáner. Se respetan los ceros.</span>
                    )}
                    <FieldErrors messages={fieldErrors.sku} />
                  </div>

                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-factory-code">
                      Código de fábrica
                    </label>
                    <input
                      id="prod-factory-code"
                      type="text"
                      className={`mj-input ${fieldErrors.factory_code ? 'has-error' : ''}`}
                      placeholder="Ej. REF-09"
                      value={form.factoryCode}
                      maxLength={TEXT_MAX}
                      onChange={(e) => updateField('factoryCode', e.target.value, 'factory_code')}
                      disabled={saving}
                    />
                    <FieldErrors messages={fieldErrors.factory_code} />
                  </div>
                </div>

                <div>
                  <BarcodesField
                    codes={form.barcodes}
                    draft={form.newBarcode}
                    sku={form.sku}
                    disabled={saving}
                    invalid={Boolean(fieldErrors.barcodes)}
                    onChange={(barcodes, newBarcode) => {
                      setForm((prev) => ({ ...prev, barcodes, newBarcode }));
                      setFieldErrors(({ barcodes: _fixed, ...rest }) => rest);
                    }}
                  />
                  <FieldErrors messages={fieldErrors.barcodes} />
                </div>

                <div className="mj-field">
                  <label className="mj-label" htmlFor="prod-name">
                    Nombre *
                  </label>
                  <input
                    id="prod-name"
                    type="text"
                    className={`mj-input ${fieldErrors.name ? 'has-error' : ''}`}
                    placeholder="Ej. Auto a control remoto 4x4"
                    value={form.name}
                    maxLength={TEXT_MAX}
                    onChange={(e) => updateField('name', e.target.value, 'name')}
                    disabled={saving}
                    aria-invalid={Boolean(fieldErrors.name)}
                    required
                  />
                  <FieldErrors messages={fieldErrors.name} />
                </div>

                <div className={formMode === 'create' ? 'mj-form-row-2' : 'mj-form-row-3'}>
                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-category">
                      Categoría
                    </label>
                    <CategoryField
                      id="prod-category"
                      value={form.category}
                      categories={categories}
                      hasError={Boolean(fieldErrors.category)}
                      maxLength={TEXT_MAX}
                      disabled={saving}
                      onChange={(value) => updateField('category', value, 'category')}
                    />
                    <FieldErrors messages={fieldErrors.category} />
                  </div>

                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-brand">
                      Marca
                    </label>
                    <CategoryField
                      id="prod-brand"
                      value={form.brand}
                      categories={brands}
                      listLabel="Marcas existentes"
                      hasError={Boolean(fieldErrors.brand)}
                      maxLength={TEXT_MAX}
                      disabled={saving}
                      onChange={(value) => updateField('brand', value, 'brand')}
                    />
                    <FieldErrors messages={fieldErrors.brand} />
                  </div>

                  {formMode === 'edit' && (
                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-active">
                      Estado
                    </label>
                    <select
                      id="prod-active"
                      className={`mj-select ${fieldErrors.active ? 'has-error' : ''}`}
                      value={form.active ? 'true' : 'false'}
                      onChange={(e) => updateField('active', e.target.value === 'true', 'active')}
                      disabled={saving}
                    >
                      <option value="true">Activo, se puede vender</option>
                      <option value="false">Inactivo, retirado de venta</option>
                    </select>
                    <FieldErrors messages={fieldErrors.active} />
                  </div>
                  )}
                </div>
              </div>
            </div>

            {!canEditPrices ? (
              <section className="mj-form-section" aria-labelledby="prod-prices-readonly">
                <h3 id="prod-prices-readonly" className="mj-form-section-title">
                  Costo y precios
                </h3>
                {editingProduct && (
                  <dl className="mj-workspace-facts">
                    {(
                      [
                        ['Costo de compra', editingProduct.cost_cents],
                        ['Precio público', editingProduct.retail_cents],
                        [`Precio mayorista (desde ${editingProduct.wholesale_min_units ?? 3} u.)`, editingProduct.wholesale_cents],
                      ] as const
                    ).map(([label, cents]) => (
                      <div key={label} className="mj-workspace-fact">
                        <dt>{label}</dt>
                        <dd>{formatNullableCents(cents, 'Sin configurar')}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                <span className="mj-field-hint" style={{ display: 'block', marginTop: 8 }}>
                  Tu rol no puede cambiar el costo ni los precios.
                </span>
              </section>
            ) : (
            <div className="mj-form-section">
              <h3 className="mj-form-section-title">Precio</h3>
              <div className="mj-form-row-3">
                <div className="mj-field">
                  <label className="mj-label" htmlFor="prod-unit-usd">
                    Precio unitario USD
                  </label>
                  <input
                    id="prod-unit-usd"
                    type="text"
                    inputMode="decimal"
                    className={`mj-input ${unitErrors ? 'has-error' : ''}`}
                    placeholder={mixedBases ? 'Varios' : 'Ej. 9.00'}
                    value={unitTextOf(form)}
                    maxLength={14}
                    onChange={(e) => {
                      const next = withUnitText(e.target.value, initialForm);
                      setForm((prev) => ({ ...prev, ...next }));
                      ['retail_usd_cents', 'wholesale_usd_cents', 'cost_usd_cents'].forEach(clearFieldError);
                    }}
                    disabled={saving}
                    aria-invalid={Boolean(unitErrors)}
                  />
                  <FieldErrors messages={unitErrors} />
                </div>
              </div>
              <p className="mj-field-hint mj-price-help">
                {mixedBases
                  ? 'Cada precio tiene su propia base en dólares. Si escribes aquí, las tres quedan iguales.'
                  : keepsBs
                    ? 'Este producto tiene precios en bolivianos. Escribe el precio en dólares para calcularlos.'
                    : 'Calcula los tres precios. Puedes escribir encima de cualquiera para un caso especial.'}
              </p>
              <div className="mj-form-row-3">
                {PRICE_FIELDS.map(({ key, label, rate }) => {
                  const errors = fieldErrors[`${key}_fixed_cents`];
                  return (
                    <div className="mj-field" key={key}>
                      <label className="mj-label" htmlFor={`prod-${key}-bs`}>
                        {key === 'wholesale' ? `${label} (desde ${form.wholesaleMinUnits || '3'} u.)` : label}
                      </label>
                      <BsPriceInput
                        id={`prod-${key}-bs`}
                        label={label}
                        className={`mj-input ${errors ? 'has-error' : ''}`}
                        placeholder="Sin configurar"
                        fixed={form[`${key}Fixed`]}
                        price={prices[key]}
                        onFixedChange={(text) => updateField(`${key}Fixed`, text, `${key}_fixed_cents`)}
                        disabled={saving}
                        aria-invalid={Boolean(errors)}
                      />
                      <span className="mj-field-hint">
                        {prices[key].source === 'fixed'
                          ? 'Fijado a mano: no cambia con el tipo de cambio.'
                          : prices[key].source === 'kept'
                            ? 'Precio actual en Bs.'
                            : `Tipo de cambio ${activeRates[rate].rate_decimal}`}
                      </span>
                      <FieldErrors messages={errors} />
                    </div>
                  );
                })}
              </div>

              {keepsBs && (
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost mj-btn-sm"
                  onClick={() => updateField('keptBs', NO_KEPT_BS)}
                  disabled={saving}
                >
                  Dejar sin precios (pendiente)
                </button>
              )}

              {belowCost && (
                <p className="mj-sense-warning" role="alert">
                  Ojo: hay un precio de venta menor que el de compra. Puedes guardarlo, pero revisa que sea a propósito.
                </p>
              )}

              {formMode === 'edit' && (
                <div className="mj-field" style={{ maxWidth: 280, marginTop: 12 }}>
                  <label className="mj-label" htmlFor="prod-wholesale-min">
                    Mayorista desde
                  </label>
                  <div className="mj-input-suffix">
                    <input
                      id="prod-wholesale-min"
                      type="text"
                      inputMode="numeric"
                      className={`mj-input ${fieldErrors.wholesale_min_units ? 'has-error' : ''}`}
                      value={form.wholesaleMinUnits}
                      maxLength={6}
                      onChange={(e) => updateField('wholesaleMinUnits', e.target.value, 'wholesale_min_units')}
                      disabled={saving}
                      aria-invalid={Boolean(fieldErrors.wholesale_min_units)}
                      aria-describedby="prod-wholesale-min-hint"
                    />
                    <span aria-hidden="true">u.</span>
                  </div>
                  <span className="mj-field-hint" id="prod-wholesale-min-hint">
                    Unidades del mismo SKU en una venta (por defecto 3 u.).
                  </span>
                  <FieldErrors messages={fieldErrors.wholesale_min_units} />
                </div>
              )}
            </div>
            )}

            <div className="mj-form-section">
              <h3 className="mj-form-section-title">Formas de venta</h3>
              <div className="mj-form-row-3" style={{ marginBottom: 12 }}>
                <label className={`mj-branch-check-card ${form.sellUnit ? 'is-checked' : ''}`}>
                  <input
                    id="prod-sell-unit"
                    type="checkbox"
                    checked={form.sellUnit}
                    onChange={(e) => updateField('sellUnit', e.target.checked, 'presentations')}
                    disabled={saving}
                  />
                  <div>
                    <div style={{ fontWeight: 800 }}>Por unidad</div>
                    <div className="mj-product-cell-meta">1 unidad</div>
                  </div>
                </label>

                <label className={`mj-branch-check-card ${form.sellDozen ? 'is-checked' : ''}`}>
                  <input
                    type="checkbox"
                    checked={form.sellDozen}
                    onChange={(e) => updateField('sellDozen', e.target.checked, 'presentations')}
                    disabled={saving}
                  />
                  <div>
                    <div style={{ fontWeight: 800 }}>Por docena</div>
                    <div className="mj-product-cell-meta">12 unidades</div>
                  </div>
                </label>

                <label className={`mj-branch-check-card ${form.sellBox ? 'is-checked' : ''}`}>
                  <input
                    type="checkbox"
                    checked={form.sellBox}
                    onChange={(e) => updateField('sellBox', e.target.checked, 'presentations')}
                    disabled={saving}
                  />
                  <div>
                    <div style={{ fontWeight: 800 }}>Por caja</div>
                    <div className="mj-product-cell-meta">Caja cerrada de fábrica</div>
                  </div>
                </label>
              </div>

              <FieldErrors messages={fieldErrors.presentations ?? fieldErrors.sell_unit} />

              {form.sellBox && (
                <div className="mj-field" style={{ maxWidth: 280 }}>
                  <label className="mj-label" htmlFor="prod-units-per-box">
                    Unidades por caja *
                  </label>
                  <input
                    id="prod-units-per-box"
                    type="text"
                    inputMode="numeric"
                    className={`mj-input ${fieldErrors.units_per_box ? 'has-error' : ''}`}
                    placeholder="Ej. 24"
                    value={form.unitsPerBox}
                    maxLength={6}
                    onChange={(e) => updateField('unitsPerBox', e.target.value, 'units_per_box')}
                    disabled={saving}
                    aria-invalid={Boolean(fieldErrors.units_per_box)}
                    required={form.sellBox}
                  />
                  <FieldErrors messages={fieldErrors.units_per_box} />
                </div>
              )}
            </div>

            {formMode === 'create' && branchId !== null && (
              <div className="mj-form-section">
                <h3 className="mj-form-section-title">Stock</h3>
                <div className="mj-field" style={{ maxWidth: 360 }}>
                  <label className="mj-label" htmlFor="prod-initial-stock">
                    Unidades en {branchName ?? 'esta sucursal'}
                  </label>
                  <input
                    id="prod-initial-stock"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    className={`mj-input ${fieldErrors['initial_stock.units'] ? 'has-error' : ''}`}
                    placeholder="Ej. 24"
                    value={form.initialStock}
                    maxLength={10}
                    onChange={(e) => updateField('initialStock', e.target.value, 'initial_stock.units')}
                    disabled={saving}
                    aria-invalid={Boolean(fieldErrors['initial_stock.units'])}
                    aria-describedby="prod-initial-stock-hint"
                  />
                  <span id="prod-initial-stock-hint" className="mj-product-cell-meta">
                    Cuenta unidades sueltas, no cajas. Si lo dejas vacío, lo configuras después.
                  </span>
                  <FieldErrors messages={fieldErrors['initial_stock.units']} />
                </div>
              </div>
            )}

            <div className="mj-form-section">
              <h3 className="mj-form-section-title">
                Fotos{form.imageUrls.length > 0 ? ` (${form.imageUrls.length} de 10)` : ''}
              </h3>
              <input
                ref={modalPhotoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                style={{ display: 'none' }}
                aria-label="Subir foto desde la computadora"
                data-dialog-skip-focus
                tabIndex={-1}
                onChange={(e) => void handleModalPhotoFileChange(e)}
              />

              {form.imageUrls.length > 0 && (
                <div className="mj-photo-grid">
                  {form.imageUrls.map((url, idx) => {
                    const src = resolveImageUrl(url);
                    return (
                      <div key={`${url}-${idx}`} className="mj-photo-tile">
                        <div className="mj-photo-tile-img">
                          {src && !brokenFormThumbs[url] ? (
                            <img
                              src={src}
                              alt={`Foto ${idx + 1}`}
                              onError={() => setBrokenFormThumbs((prev) => ({ ...prev, [url]: true }))}
                            />
                          ) : (
                            <ImageIcon size={22} />
                          )}
                        </div>
                        <div className="mj-photo-tile-foot">
                          <span>{idx === 0 ? 'Principal' : `Foto ${idx + 1}`}</span>
                          <button
                            type="button"
                            className="mj-btn mj-btn-ghost mj-btn-sm"
                            onClick={() => handleRemoveImageUrl(idx)}
                            disabled={saving}
                            aria-label={`Quitar foto ${idx + 1}`}
                          >
                            <TrashIcon size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="mj-photo-actions">
                <button
                  id="prod-photo-upload"
                  type="button"
                  className="mj-btn mj-btn-secondary"
                  onClick={() => modalPhotoInputRef.current?.click()}
                  disabled={busyForm || form.imageUrls.length >= MAX_IMAGES}
                >
                  <CameraIcon />
                  <span>{uploadingModalPhoto ? 'Subiendo foto…' : 'Subir foto'}</span>
                </button>
                <div className="mj-photo-link">
                  <input
                    type="url"
                    className={`mj-input ${fieldErrors.image_urls ? 'has-error' : ''}`}
                    placeholder="O pega un enlace https://…"
                    aria-label="Enlace de una foto"
                    value={form.newImageUrl}
                    maxLength={2048}
                    onChange={(e) => updateField('newImageUrl', e.target.value, 'image_urls')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddImageUrl();
                      }
                    }}
                    disabled={saving || form.imageUrls.length >= MAX_IMAGES}
                  />
                  <button
                    type="button"
                    className="mj-btn mj-btn-ghost"
                    onClick={handleAddImageUrl}
                    disabled={saving || form.imageUrls.length >= MAX_IMAGES || !form.newImageUrl.trim()}
                  >
                    <LinkIcon />
                    <span>Agregar</span>
                  </button>
                </div>
              </div>
              <span className="mj-field-hint" style={{ display: 'block', marginTop: 6 }}>
                JPG, PNG o WEBP de hasta 2 MB. La primera foto es la que se ve en las listas.
              </span>
              <FieldErrors messages={fieldErrors.image_urls} />
            </div>

            <div className="mj-modal-footer is-sticky">
              <button
                type="button"
                className="mj-btn mj-btn-ghost"
                onClick={() => {
                  if (saving) return;
                  if (!formDirty || window.confirm('Tienes cambios sin guardar en este producto. ¿Cerrar y descartarlos?')) {
                    closeFormModal();
                  }
                }}
                disabled={saving}
              >
                Cancelar
              </button>
              <button type="submit" className="mj-btn mj-btn-primary" disabled={busyForm}>
                {saving ? 'Guardando…' : formMode === 'create' ? 'Crear producto' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        </AdminDialog>
      )}
    </div>
  );
}

interface ProductWorkspaceProps {
  product: AdminProduct;
  user?: MeResponse;
  workstation: SelectedWorkstation | null;
  branchId: number | null;
  busy: boolean;
  onBack: () => void;
  onEdit: () => void;
  onViewPhotos: () => void;
  error: string | null;
  success: string | null;
  onDismissError: () => void;
  onDismissSuccess: () => void;
  onScan: (code: string) => Promise<ScanResult>;
}

/**
 * Ficha unificada de un producto: arriba lo del catálogo (datos y precios, se edita con
 * «Editar datos y precios») y debajo lo del inventario (stock y kárdex de la sucursal activa).
 * Son acciones separadas: cambiar un precio nunca mueve stock y cada una queda en su registro.
 */
function ProductWorkspace({
  product,
  user,
  workstation,
  branchId,
  busy,
  onBack,
  onEdit,
  onViewPhotos,
  error,
  success,
  onDismissError,
  onDismissSuccess,
  onScan,
}: ProductWorkspaceProps) {
  // Leer otro código cambia de ficha: lo que esté a medio escribir se perdería.
  const canLeave = () =>
    !hasNavigationGuards() || window.confirm('Tienes un movimiento sin guardar. ¿Pasar a otro producto y descartarlo?');
  const [brokenPhoto, setBrokenPhoto] = useState(false);
  const [branchStocks, setBranchStocks] = useState<ProductBranchStockRow[] | null>(null);
  const loadBranchStocks = useCallback(() => {
    getAdminProductStocks(product.id)
      .then(setBranchStocks)
      .catch(() => setBranchStocks(null));
  }, [product.id]);
  useEffect(() => {
    loadBranchStocks();
  }, [loadBranchStocks]);
  const photo = brokenPhoto ? null : resolveImageUrl(product.image_urls?.[0]);
  const photoCount = (product.image_urls ?? []).length;
  const target = useMemo<InitialInventoryTarget | null>(
    () =>
      branchId === null
        ? null
        : { branchId, productId: product.id, sku: product.sku, name: product.name, active: product.active },
    [branchId, product.id, product.sku, product.name, product.active],
  );
  // Solo informa cuánto hay en cada una: la sucursal se cambia en el menú.
  const branchSummary =
    branchStocks && branchStocks.length > 1 ? (
      <ul className="mj-stock-branch-tabs" aria-label="Stock por sucursal">
        {branchStocks.map((row) => {
          const isActive = row.branch_id === branchId;
          return (
            <li
              key={row.branch_id}
              aria-current={isActive ? 'true' : undefined}
              className={`mj-stock-branch-tab ${isActive ? 'is-active' : ''}`}
            >
              <span className="mj-stock-branch-name">{row.branch_name}</span>
              <span className="mj-stock-branch-units">
                {!row.configured ? 'Sin configurar' : row.mode === 'unlimited' ? 'Ilimitado' : `${row.units ?? 0} u.`}
              </span>
            </li>
          );
        })}
      </ul>
    ) : null;
  const facts: Array<[string, React.ReactNode]> = [
    [
      'Precio público',
      product.retail_cents !== null
        ? `${formatCentsToBolivianos(product.retail_cents)}${
            product.retail_usd_cents != null ? ` (${formatUsdCents(product.retail_usd_cents)})` : ''
          }`
        : 'Sin configurar',
    ],
    [
      'Precio mayorista',
      product.wholesale_cents !== null
        ? `${formatCentsToBolivianos(product.wholesale_cents)}${
            product.wholesale_usd_cents != null ? ` (${formatUsdCents(product.wholesale_usd_cents)})` : ''
          } desde ${product.wholesale_min_units ?? 3} u.`
        : `Sin configurar (desde ${product.wholesale_min_units ?? 3} u.)`,
    ],
    [
      'Costo de compra',
      product.cost_cents !== null
        ? `${formatCentsToBolivianos(product.cost_cents)}${
            product.cost_usd_cents != null ? ` (${formatUsdCents(product.cost_usd_cents)})` : ''
          }`
        : 'Sin costo',
    ],
    ...((product.barcodes?.length ?? 0) > 0
      ? [['Otros códigos de barras', product.barcodes?.join(', ')] as [string, React.ReactNode]]
      : []),
    ['Se vende por', <ProductPresentationsBadges key="p" product={product} />],
    ['Código de fábrica', product.factory_code || '—'],
    ['Categoría y marca', [product.category, product.brand].filter(Boolean).join(' · ') || '—'],
  ];

  return (
    <div className="mj-product-workspace">
      <div className="mj-page-header">
        <div style={{ minWidth: 0 }}>
          <button type="button" className="mj-btn mj-btn-ghost mj-btn-sm mj-back-link" onClick={onBack}>
            <ChevronLeftIcon size={16} />
            <span>Volver a Productos</span>
          </button>
          <h1 className="mj-page-title">{product.name}</h1>
          <div className="mj-workspace-meta">
            <span className="mj-sku-pill" title={product.sku}>
              {product.sku}
            </span>
            <span className={`mj-badge ${product.active ? 'mj-badge-success' : 'mj-badge-neutral'}`}>
              <span className={`mj-dot ${product.active ? '' : 'is-hollow'}`} aria-hidden="true" />
              {product.active ? 'Activo' : 'Inactivo'}
            </span>
          </div>
        </div>
        <div className="mj-page-actions">
          <ScanButton title="Escanear otro producto" label="Escanear otro" onCode={onScan} canOpen={canLeave} disabled={busy} />
          <button type="button" className="mj-btn mj-btn-primary" onClick={onEdit} disabled={busy}>
            <EditIcon />
            <span>Editar producto</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={error} onDismiss={onDismissError} />
      <FeedbackBanner kind="success" message={success} onDismiss={onDismissSuccess} />

      <section className="mj-card mj-workspace-catalog" aria-labelledby="ws-catalog-title">
        <div className="mj-card-header">
          <h2 className="mj-card-title" id="ws-catalog-title">
            <PackageIcon size={18} />
            <span>Datos del producto</span>
          </h2>
          <span className="mj-product-cell-meta">Iguales en todas las sucursales</span>
        </div>
        <div className="mj-workspace-catalog-body">
          <button
            type="button"
            className="mj-workspace-photo"
            onClick={onViewPhotos}
            disabled={photoCount === 0}
            aria-label={photoCount > 0 ? `Ver fotos de ${product.name}` : 'Sin fotos'}
          >
            {photo ? (
              <img src={photo} alt="" onError={() => setBrokenPhoto(true)} />
            ) : (
              <ImageIcon size={28} />
            )}
            {photoCount > 1 && <span className="mj-workspace-photo-count">{photoCount} fotos</span>}
          </button>
          <dl className="mj-workspace-facts">
            {facts.map(([label, value]) => (
              <div key={label} className="mj-workspace-fact">
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        {product.description && <p className="mj-workspace-description">{product.description}</p>}
      </section>


      {user && target ? (
        <InventoryScreen
          onStockChanged={loadBranchStocks}
          embeddedHeader={branchSummary}
          key={`${target.branchId}-${target.productId}`}
          user={user}
          workstation={workstation}
          initialTarget={target}
          onConsumeInitialTarget={noop}
          onNavigate={noop}
          embedded
        />
      ) : (
        <div className="mj-card mj-empty-state">
          <InventoryIcon size={28} />
          <h3>Elige una sucursal</h3>
          <p>Selecciona la sucursal activa en el menú para ver el stock y el kárdex.</p>
        </div>
      )}

      <ProductChangeHistory product={product} />
    </div>
  );
}

const HISTORY_PAGE = 5;

/** Cambios de datos y precios del producto (la bitácora filtrada a este producto). */
function ProductChangeHistory({ product }: { product: AdminProduct }) {
  const [entries, setEntries] = useState<AuditLogEntry[] | null>(null);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    (next: number) => {
      if (next > 1) setLoadingMore(true);
      listProductAuditLogs(product.id, next, HISTORY_PAGE)
        .then((res) => {
          const rows = Array.isArray(res?.data) ? res.data : [];
          setEntries((prev) => (next === 1 || !prev ? rows : [...prev, ...rows]));
          setPage(res?.current_page ?? 1);
          setLastPage(res?.last_page ?? 1);
          setError(null);
        })
        .catch((err) => setError(err instanceof ApiError ? err.message : 'No se pudo cargar el historial.'))
        .finally(() => setLoadingMore(false));
    },
    [product.id],
  );

  // Se recarga cuando el producto cambia (por ejemplo, después de editarlo).
  useEffect(() => {
    load(1);
  }, [load, product]);

  return (
    <section className="mj-card mj-product-history" aria-labelledby="product-history-title">
      <div className="mj-product-history-head">
        <h2 id="product-history-title">Historial de cambios</h2>
        <p className="mj-product-cell-meta">Precios, datos y estado del producto: quién los cambió y cuándo.</p>
      </div>
      {error ? (
        <p className="mj-product-cell-meta">{error}</p>
      ) : entries === null ? (
        <p className="mj-product-cell-meta">Cargando…</p>
      ) : entries.length === 0 ? (
        <p className="mj-product-cell-meta">
          Sin cambios registrados. Los cambios aparecen aquí desde que se activó la bitácora.
        </p>
      ) : (
        <>
          <AuditTimeline entries={entries} hideSubject />
          {page < lastPage && (
            <button
              type="button"
              className="mj-btn mj-btn-ghost mj-btn-sm mj-product-history-more"
              onClick={() => load(page + 1)}
              disabled={loadingMore}
            >
              {loadingMore ? 'Cargando…' : 'Ver cambios anteriores'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
