import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createAdminProduct,
  getAdminExchangeRates,
  getAdminProduct,
  getAdminProductStocks,
  listProductAuditLogs,
  listProductCategories,
  listAdminProducts,
  updateAdminProduct,
  uploadAdminProductImage,
} from '../api/client';
import { ApiError } from '../api/errors';
import { AdminDialog } from '../components/AdminDialog';
import { CameraIcon, EditIcon, LinkIcon, TableIcon, WarningIcon } from '../components/AdminIcons';
import { AuditTimeline } from '../components/AuditTimeline';
import { BulkProductSheet } from '../components/BulkProductSheet';
import { InitialStockPanel } from '../components/InitialStockPanel';
import { ProductTabs } from '../components/ProductTabs';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  ChevronLeftIcon,
  ImageIcon,
  InventoryIcon,
  PackageIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
} from '../components/Icons';
import { InventoryStockBadge, ProductPresentationsBadges } from '../components/ProductBadges';
import { ProductDetailModal } from '../components/ProductDetailModal';
import { useAdminBranch } from '../hooks/adminBranch';
import { InventoryScreen, type InitialInventoryTarget } from './InventoryScreen';
import type {
  AdminProduct,
  AdminProductPayload,
  AppScreen,
  AuditLogEntry,
  ExchangeRatesMap,
  MeResponse,
  ProductBranchStockRow,
  ProductCategory,
  ProductSort,
  ProductStockFilter,
  SelectedWorkstation,
} from '../types/api';
import { precheckImageFile, resolveImageUrl } from '../utils/imageUrl';
import {
  formatCentsToBolivianos,
  formatNullableCents,
  formatUnits,
  getUtf8ByteLength,
} from '../utils/money';
import { setNavigationGuard } from '../utils/navigationGuard';
import {
  calculateCostBsCentsPreview,
  calculateSaleBsCentsPreview,
  calculateWholesaleBsCentsPreview,
  DEFAULT_MIN_WHOLESALE_MARGIN_CENTS,
  formatUsdCents,
  parseUsdInput,
  priceStatusBadgeClass,
  priceStatusLabel,
  usdCentsToInput,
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

interface ProductFormState {
  sku: string;
  factoryCode: string;
  name: string;
  category: string;
  brand: string;
  description: string;
  costUsd: string;
  retailUsd: string;
  wholesaleUsd: string;
  wholesaleMinUnits: string;
  wasUsdLinked: boolean;
  pricingVersion: number;
  legacyCostCents: number | null;
  legacyRetailCents: number | null;
  legacyWholesaleCents: number | null;
  clearLegacyPrices: boolean;
  sellUnit: boolean;
  sellDozen: boolean;
  sellBox: boolean;
  unitsPerBox: string;
  imageUrls: string[];
  newImageUrl: string;
  active: boolean;
}

const EMPTY_FORM: ProductFormState = {
  sku: '',
  factoryCode: '',
  name: '',
  category: '',
  brand: '',
  description: '',
  costUsd: '',
  retailUsd: '',
  wholesaleUsd: '',
  wholesaleMinUnits: '3',
  wasUsdLinked: false,
  pricingVersion: 1,
  legacyCostCents: null,
  legacyRetailCents: null,
  legacyWholesaleCents: null,
  clearLegacyPrices: false,
  sellUnit: true,
  sellDozen: false,
  sellBox: false,
  unitsPerBox: '',
  imageUrls: [],
  newImageUrl: '',
  active: true,
};

const FALLBACK_RATES_SCALED = {
  purchase: { rate_scaled: 122000, rate_decimal: '12.20' },
  retail: { rate_scaled: 136000, rate_decimal: '13.60' },
  wholesale: { rate_scaled: 124000, rate_decimal: '12.40' },
};

const TEXT_MAX = 255;
const MAX_IMAGES = 10;

/** Orden de los campos en el formulario: el foco va al primero con error. */
const FIELD_ORDER: Array<[string, string]> = [
  ['sku', 'prod-sku'],
  ['factory_code', 'prod-factory-code'],
  ['name', 'prod-name'],
  ['category', 'prod-category'],
  ['brand', 'prod-brand'],
  ['active', 'prod-active'],
  ['description', 'prod-description'],
  ['cost_usd_cents', 'prod-cost-usd'],
  ['retail_usd_cents', 'prod-retail-usd'],
  ['wholesale_usd_cents', 'prod-wholesale-usd'],
  ['retail_cents', 'prod-retail-usd'],
  ['wholesale_cents', 'prod-wholesale-usd'],
  ['wholesale_min_units', 'prod-wholesale-min'],
  ['cost_cents', 'prod-cost-usd'],
  ['presentations', 'prod-sell-unit'],
  ['sell_unit', 'prod-sell-unit'],
  ['units_per_box', 'prod-units-per-box'],
  ['image_urls', 'prod-photo-upload'],
];

const NAV_GUARD_KEY = 'admin-products-form';

function productToFormState(p: AdminProduct): ProductFormState {
  const usdLinked =
    Boolean(p.usd_linked) ||
    p.cost_usd_cents != null ||
    p.retail_usd_cents != null ||
    p.wholesale_usd_cents != null;
  return {
    sku: p.sku,
    factoryCode: p.factory_code ?? '',
    name: p.name,
    category: p.category ?? '',
    brand: p.brand ?? '',
    description: p.description ?? '',
    costUsd: usdCentsToInput(p.cost_usd_cents),
    retailUsd: usdCentsToInput(p.retail_usd_cents),
    wholesaleUsd: usdCentsToInput(p.wholesale_usd_cents),
    wholesaleMinUnits: String(p.wholesale_min_units ?? 3),
    wasUsdLinked: usdLinked,
    pricingVersion: p.pricing_version ?? 1,
    legacyCostCents: usdLinked ? null : (p.cost_cents ?? null),
    legacyRetailCents: usdLinked ? null : (p.retail_cents ?? null),
    legacyWholesaleCents: usdLinked ? null : (p.wholesale_cents ?? null),
    clearLegacyPrices: false,
    sellUnit: p.sell_unit,
    sellDozen: p.sell_dozen,
    sellBox: p.sell_box,
    unitsPerBox: p.units_per_box !== null ? String(p.units_per_box) : '',
    imageUrls: [...(p.image_urls ?? [])],
    newImageUrl: '',
    active: p.active,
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
  const isWarehouse = user?.role === 'warehouse';
  const branchScope = useAdminBranch();
  const branchId = branchScope?.branchId ?? null;
  const branchName = branchScope?.branch?.name ?? null;
  const [stockFilter, setStockFilter] = useState<ProductStockFilter>(initialStockFilter);
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<ProductSort>('name');
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  // Ficha unificada: datos, precios, stock y kárdex de un producto.
  const [openProduct, setOpenProduct] = useState<AdminProduct | null>(null);
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [exchangeRates, setExchangeRates] = useState<ExchangeRatesMap | null>(null);
  const [minWholesaleMarginCents, setMinWholesaleMarginCents] = useState<number>(
    DEFAULT_MIN_WHOLESALE_MARGIN_CENTS,
  );
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);

  const appliedQueryRef = useRef('');
  appliedQueryRef.current = appliedQuery;
  const perPageRef = useRef(25);
  perPageRef.current = perPage;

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

  const loadProducts = useCallback(
    async (
      q: string,
      targetPage: number,
      targetPerPage: number,
      change: Partial<{ stockFilter: ProductStockFilter; category: string; sort: ProductSort }> = {},
    ) => {
      const scope = { ...scopeRef.current, ...change };
      setLoading(true);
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
        setProducts(res.data);
        setPage(res.current_page);
        setTotal(res.total);
        setLastPage(Math.max(1, res.last_page));
        setBrokenThumbs({});
      } catch (err) {
        setPageError(err instanceof ApiError ? err.message : 'No se pudo cargar la lista de productos.');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadExchangeRates();
  }, [loadExchangeRates]);

  // Carga inicial y al cambiar la sucursal activa (el stock mostrado es el de esa sucursal).
  useEffect(() => {
    if (branchScope?.loading) return;
    void loadProducts(appliedQueryRef.current, 1, perPageRef.current);
  }, [loadProducts, branchId, branchScope?.loading]);

  useEffect(() => {
    listProductCategories()
      .then((list) => setCategories(Array.isArray(list) ? list : []))
      .catch(() => setCategories([]));
  }, []);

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
      void loadProducts(appliedQueryRef.current, 1, perPageRef.current);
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

  function handleSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    const q = searchInput.trim();
    setAppliedQuery(q);
    setPage(1);
    void loadProducts(q, 1, perPage);
  }

  function handleClearSearch() {
    setSearchInput('');
    setAppliedQuery('');
    setPage(1);
    void loadProducts('', 1, perPage);
  }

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
    purchase: exchangeRates?.purchase ?? FALLBACK_RATES_SCALED.purchase,
    retail: exchangeRates?.retail ?? FALLBACK_RATES_SCALED.retail,
    wholesale: exchangeRates?.wholesale ?? FALLBACK_RATES_SCALED.wholesale,
  };

  const parsedCostUsd = parseUsdInput(form.costUsd);
  const parsedRetailUsd = parseUsdInput(form.retailUsd);
  const parsedWholesaleUsd = parseUsdInput(form.wholesaleUsd);

  const hasAnyUsdText =
    form.costUsd.trim() !== '' || form.retailUsd.trim() !== '' || form.wholesaleUsd.trim() !== '';
  const preservingLegacyBs =
    formMode === 'edit' &&
    !form.wasUsdLinked &&
    !form.clearLegacyPrices &&
    !hasAnyUsdText &&
    (form.legacyRetailCents !== null ||
      form.legacyWholesaleCents !== null ||
      form.legacyCostCents !== null);

  const previewCostBsCents = preservingLegacyBs
    ? form.legacyCostCents
    : calculateCostBsCentsPreview(parsedCostUsd.cents, activeRates.purchase.rate_scaled);
  const previewRetailBsCents = preservingLegacyBs
    ? form.legacyRetailCents
    : calculateSaleBsCentsPreview(parsedRetailUsd.cents, activeRates.retail.rate_scaled);
  const previewWholesaleBsCents = preservingLegacyBs
    ? form.legacyWholesaleCents
    : calculateWholesaleBsCentsPreview(
        parsedWholesaleUsd.cents,
        activeRates.wholesale.rate_scaled,
        previewCostBsCents,
        minWholesaleMarginCents,
      );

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

    const trimmedName = form.name.trim();
    if (!trimmedName) {
      localErrors.name = ['Escribe el nombre del producto.'];
    }

    if (form.description && getUtf8ByteLength(form.description) > 65535) {
      localErrors.description = ['La descripción es demasiado larga.'];
    }

    if (!isWarehouse && !preservingLegacyBs) {
      if (parsedCostUsd.error) {
        localErrors.cost_usd_cents = [parsedCostUsd.error];
      }
      if (parsedRetailUsd.error) {
        localErrors.retail_usd_cents = [parsedRetailUsd.error];
      }
      if (parsedWholesaleUsd.error) {
        localErrors.wholesale_usd_cents = [parsedWholesaleUsd.error];
      }
      if (
        !parsedRetailUsd.error &&
        !parsedWholesaleUsd.error &&
        previewRetailBsCents !== null &&
        previewWholesaleBsCents !== null &&
        previewWholesaleBsCents > previewRetailBsCents
      ) {
        localErrors.wholesale_usd_cents = [
          'El Precio mayorista calculado en Bs no puede ser mayor que el Precio público en Bs.',
        ];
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
    if (!isWarehouse && (!/^\d+$/.test(form.wholesaleMinUnits.trim()) || wholesaleMinUnits < 1 || wholesaleMinUnits > 100000)) {
      localErrors.wholesale_min_units = ['Escribe desde cuántas unidades se cobra mayorista (1 o más).'];
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      focusFirstInvalid(localErrors);
      return;
    }
    setFieldErrors({});

    if (
      !isWarehouse &&
      previewCostBsCents !== null &&
      previewCostBsCents > 0 &&
      ((previewRetailBsCents !== null && previewCostBsCents > previewRetailBsCents) ||
        (previewWholesaleBsCents !== null && previewCostBsCents > previewWholesaleBsCents))
    ) {
      const overWholesaleOnly =
        previewWholesaleBsCents !== null &&
        previewCostBsCents > previewWholesaleBsCents &&
        (previewRetailBsCents === null || previewCostBsCents <= previewRetailBsCents);
      const which = overWholesaleOnly ? 'mayorista' : 'público';
      const ok = window.confirm(
        `El Costo de compra (${formatCentsToBolivianos(previewCostBsCents)}) es mayor que el Precio ${which}. Se venderá con pérdida. ¿Guardar de todos modos?`,
      );
      if (!ok) {
        window.setTimeout(() => document.getElementById('prod-cost-usd')?.focus(), 0);
        return;
      }
    }

    const optional = (value: string) => (value.trim() ? value.trim() : null);

    const catalogData = {
      sku,
      factory_code: optional(form.factoryCode),
      name: trimmedName,
      description: optional(form.description),
      category: optional(form.category),
      brand: optional(form.brand),
      image_urls: finalImageUrls,
      sell_unit: form.sellUnit,
      sell_dozen: form.sellDozen,
      sell_box: form.sellBox,
      units_per_box: form.sellBox ? unitsPerBox : null,
      active: form.active,
    };
    const pricingVersion = formMode === 'edit' ? form.pricingVersion : undefined;
    // Almacén no envía costo ni precios: el servidor conserva los que tenga el producto.
    const payload: AdminProductPayload = isWarehouse
      ? catalogData
      : preservingLegacyBs
        ? {
            ...catalogData,
            pricing_version: pricingVersion,
            cost_cents: form.legacyCostCents,
            retail_cents: form.legacyRetailCents,
            wholesale_cents: form.legacyWholesaleCents,
            wholesale_min_units: wholesaleMinUnits,
          }
        : {
            ...catalogData,
            pricing_mode: 'usd',
            pricing_version: pricingVersion,
            cost_usd_cents: parsedCostUsd.cents,
            retail_usd_cents: parsedRetailUsd.cents,
            wholesale_usd_cents: parsedWholesaleUsd.cents,
            wholesale_min_units: wholesaleMinUnits,
          };

    setSaving(true);
    try {
      if (formMode === 'create') {
        const created = await createAdminProduct(payload);
        setFormMode('closed');
        await loadProducts(appliedQuery, 1, perPage);
        if (user && branchId !== null) {
          // Se abre su ficha: lo siguiente es configurar su stock.
          openIdRef.current = created.id;
          setOpenProduct(created);
          onOpenProductChange?.(created.id);
          setSuccessMsg(`Producto «${created.name}» creado. Configura su stock en cada sucursal.`);
        } else {
          // Almacén sigue en el detalle: ahí carga el stock inicial.
          if (isWarehouse) setDetailProduct(created);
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
        quantityOnly={isWarehouse}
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
              ? `Catálogo, precios USD/Bs y stock en ${branchName}. Abre un producto para ver su stock y kárdex.`
              : isWarehouse
                ? 'Crea y edita productos con sus fotos y formas de venta, y carga su stock inicial.'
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

      {!isWarehouse && <ProductTabs active="admin-products" onNavigate={onNavigate} />}

      <FeedbackBanner kind="error" message={pageError} onDismiss={() => setPageError(null)} />
      <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />

      <div className="mj-card">
        <form className="mj-toolbar" onSubmit={handleSearchSubmit} noValidate>
          <div className="mj-toolbar-search">
            <input
              type="search"
              className="mj-input"
              placeholder="Buscar por SKU, nombre, código de fábrica, categoría o marca"
              aria-label="Buscar productos"
              value={searchInput}
              maxLength={TEXT_MAX}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>

          <button type="submit" className="mj-btn mj-btn-primary" disabled={loading}>
            <SearchIcon />
            <span>Buscar</span>
          </button>

          {appliedQuery !== '' && (
            <button type="button" className="mj-btn mj-btn-ghost" onClick={handleClearSearch} disabled={loading}>
              Limpiar
            </button>
          )}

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

          {categories.length > 0 && (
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
              {categories.map((c) => (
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
                {label}
              </option>
            ))}
          </select>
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
                            {p.stock ? <InventoryStockBadge stock={p.stock} /> : null}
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
        stockSection={isWarehouse && detailProduct ? <InitialStockPanel productId={detailProduct.id} /> : undefined}
      >
        {isWarehouse && detailProduct && <ProductChangeHistory product={detailProduct} />}
      </ProductDetailModal>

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

                <div className="mj-form-row-3">
                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-category">
                      Categoría
                    </label>
                    <input
                      id="prod-category"
                      type="text"
                      className={`mj-input ${fieldErrors.category ? 'has-error' : ''}`}
                      placeholder="Ej. Vehículos"
                      value={form.category}
                      maxLength={TEXT_MAX}
                      onChange={(e) => updateField('category', e.target.value, 'category')}
                      disabled={saving}
                    />
                    <FieldErrors messages={fieldErrors.category} />
                  </div>

                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-brand">
                      Marca
                    </label>
                    <input
                      id="prod-brand"
                      type="text"
                      className={`mj-input ${fieldErrors.brand ? 'has-error' : ''}`}
                      placeholder="Ej. Mattel"
                      value={form.brand}
                      maxLength={TEXT_MAX}
                      onChange={(e) => updateField('brand', e.target.value, 'brand')}
                      disabled={saving}
                    />
                    <FieldErrors messages={fieldErrors.brand} />
                  </div>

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
                </div>

                <div className="mj-field">
                  <label className="mj-label" htmlFor="prod-description">
                    Descripción
                  </label>
                  <textarea
                    id="prod-description"
                    className={`mj-textarea ${fieldErrors.description ? 'has-error' : ''}`}
                    placeholder="Edad recomendada, baterías, contenido…"
                    value={form.description}
                    maxLength={5000}
                    onChange={(e) => updateField('description', e.target.value, 'description')}
                    disabled={saving}
                  />
                  <FieldErrors messages={fieldErrors.description} />
                </div>
              </div>
            </div>

            {isWarehouse ? (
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
                  El costo y los precios los asigna administración o inventario.
                </span>
              </section>
            ) : (
              <div className="mj-form-section">
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <h3 className="mj-form-section-title" style={{ margin: 0 }}>
                    Precios base en USD y cálculo en bolivianos
                  </h3>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 12 }}>
                    <span className="mj-badge mj-badge-info">
                      TC Compra: {activeRates.purchase.rate_decimal} Bs/USD
                    </span>
                    <span className="mj-badge mj-badge-info">
                      TC Público: {activeRates.retail.rate_decimal} Bs/USD
                    </span>
                    <span className="mj-badge mj-badge-info">
                      TC Mayorista: {activeRates.wholesale.rate_decimal} Bs/USD
                    </span>
                    <span className="mj-badge mj-badge-wholesale">
                      Margen mín. mayorista: {formatCentsToBolivianos(minWholesaleMarginCents)}
                    </span>
                  </div>
                </div>

                {preservingLegacyBs && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'var(--mj-info-soft, #EAF6FC)',
                      border: '1px solid var(--mj-border)',
                      fontSize: 12.5,
                      marginBottom: 12,
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <span>
                      Este producto conserva precios históricos en Bs sin vincular a USD. Al escribir cualquier precio USD arriba pasará al cálculo automático en dólares.
                    </span>
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm"
                      onClick={() => updateField('clearLegacyPrices', true)}
                      disabled={saving}
                    >
                      Dejar sin precios (pendiente)
                    </button>
                  </div>
                )}

                <div className="mj-form-row-3" style={{ marginBottom: 12 }}>
                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-cost-usd">
                      Costo de compra USD
                    </label>
                    <input
                      id="prod-cost-usd"
                      type="text"
                      inputMode="decimal"
                      className={`mj-input ${fieldErrors.cost_usd_cents || fieldErrors.cost_cents ? 'has-error' : ''}`}
                      placeholder="Pendiente (ej. 9.00)"
                      value={form.costUsd}
                      maxLength={14}
                      onChange={(e) => updateField('costUsd', e.target.value, 'cost_usd_cents')}
                      disabled={saving}
                      aria-invalid={Boolean(fieldErrors.cost_usd_cents || fieldErrors.cost_cents)}
                    />
                    <span className="mj-field-hint">Las cajeras no lo ven.</span>
                    <FieldErrors messages={fieldErrors.cost_usd_cents ?? fieldErrors.cost_cents} />
                  </div>

                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-retail-usd">
                      Precio público USD
                    </label>
                    <input
                      id="prod-retail-usd"
                      type="text"
                      inputMode="decimal"
                      className={`mj-input ${fieldErrors.retail_usd_cents || fieldErrors.retail_cents ? 'has-error' : ''}`}
                      placeholder="Pendiente (ej. 9.00)"
                      value={form.retailUsd}
                      maxLength={14}
                      onChange={(e) => updateField('retailUsd', e.target.value, 'retail_usd_cents')}
                      disabled={saving}
                      aria-invalid={Boolean(fieldErrors.retail_usd_cents || fieldErrors.retail_cents)}
                    />
                    <span className="mj-field-hint">Para 1 o 2 unidades del mismo SKU.</span>
                    <FieldErrors messages={fieldErrors.retail_usd_cents ?? fieldErrors.retail_cents} />
                  </div>

                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-wholesale-usd">
                      Precio mayorista USD
                    </label>
                    <input
                      id="prod-wholesale-usd"
                      type="text"
                      inputMode="decimal"
                      className={`mj-input ${fieldErrors.wholesale_usd_cents || fieldErrors.wholesale_cents ? 'has-error' : ''}`}
                      placeholder="Pendiente (ej. 9.00)"
                      value={form.wholesaleUsd}
                      maxLength={14}
                      onChange={(e) => updateField('wholesaleUsd', e.target.value, 'wholesale_usd_cents')}
                      disabled={saving}
                      aria-invalid={Boolean(fieldErrors.wholesale_usd_cents || fieldErrors.wholesale_cents)}
                    />
                    <span className="mj-field-hint">Desde 3 unidades del mismo SKU.</span>
                    <FieldErrors messages={fieldErrors.wholesale_usd_cents ?? fieldErrors.wholesale_cents} />
                  </div>
                </div>

                <div className="mj-form-row-3">
                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-cost-bs-calc">
                      Costo de compra Bs (calculado)
                    </label>
                    <input
                      id="prod-cost-bs-calc"
                      type="text"
                      className="mj-input"
                      style={{ background: 'var(--mj-surface-subtle, #F4F6F9)', fontWeight: 700 }}
                      value={formatNullableCents(previewCostBsCents, 'Sin configurar')}
                      readOnly
                      tabIndex={-1}
                    />
                    <span className="mj-field-hint">Conserva 2 decimales exactos.</span>
                  </div>

                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-retail-bs-calc">
                      Precio público Bs (calculado)
                    </label>
                    <input
                      id="prod-retail-bs-calc"
                      type="text"
                      className="mj-input"
                      style={{ background: 'var(--mj-surface-subtle, #F4F6F9)', fontWeight: 800 }}
                      value={formatNullableCents(previewRetailBsCents, 'Sin configurar')}
                      readOnly
                      tabIndex={-1}
                    />
                    <span className="mj-field-hint">Redondeado hacia arriba al Bs entero.</span>
                  </div>

                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-wholesale-bs-calc">
                      Precio mayorista Bs (calculado)
                    </label>
                    <input
                      id="prod-wholesale-bs-calc"
                      type="text"
                      className="mj-input"
                      style={{ background: 'var(--mj-surface-subtle, #F4F6F9)', fontWeight: 800 }}
                      value={formatNullableCents(previewWholesaleBsCents, 'Sin configurar')}
                      readOnly
                      tabIndex={-1}
                    />
                    <span className="mj-field-hint">Redondeado hacia arriba al Bs entero.</span>
                  </div>
                </div>

                {previewCostBsCents !== null &&
                  [previewRetailBsCents, previewWholesaleBsCents].some(
                    (price) => price !== null && price < previewCostBsCents,
                  ) && (
                    <p className="mj-sense-warning" role="alert">
                      Ojo: hay un precio de venta menor que el costo. Puedes guardarlo, pero revisa que sea a propósito.
                    </p>
                  )}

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
                      onChange={(e) =>
                        updateField('wholesaleMinUnits', e.target.value, 'wholesale_min_units')
                      }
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

                <span className="mj-field-hint" style={{ display: 'block', marginTop: 8 }}>
                  Puedes registrar el producto dejando los precios en blanco para asignarlos después de forma individual o en Edición masiva de precios.
                </span>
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
}: ProductWorkspaceProps) {
  const [brokenPhoto, setBrokenPhoto] = useState(false);
  // La sucursal del stock se elige aquí y no cambia la sucursal del menú. Empieza en la del menú.
  const [stockBranchId, setStockBranchId] = useState<number | null>(branchId);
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
      stockBranchId === null
        ? null
        : { branchId: stockBranchId, productId: product.id, sku: product.sku, name: product.name, active: product.active },
    [stockBranchId, product.id, product.sku, product.name, product.active],
  );
  const branchTabs =
    branchStocks && branchStocks.length > 1 ? (
      <div className="mj-stock-branch-tabs" role="tablist" aria-label="Sucursal del stock">
        {branchStocks.map((row) => {
          const isActive = row.branch_id === stockBranchId;
          return (
            <button
              key={row.branch_id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`mj-stock-branch-tab ${isActive ? 'is-active' : ''}`}
              onClick={() => setStockBranchId(row.branch_id)}
            >
              <span className="mj-stock-branch-name">{row.branch_name}</span>
              <span className="mj-stock-branch-units">
                {!row.configured ? 'Sin configurar' : row.mode === 'unlimited' ? 'Ilimitado' : `${row.units ?? 0} u.`}
              </span>
            </button>
          );
        })}
      </div>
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
          embeddedHeader={branchTabs}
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
