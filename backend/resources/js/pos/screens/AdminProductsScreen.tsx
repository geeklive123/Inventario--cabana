import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  createAdminProduct,
  getAdminProduct,
  listAdminProducts,
  updateAdminProduct,
  uploadAdminProductImage,
} from '../api/client';
import { ApiError } from '../api/errors';
import { BulkProductSheet } from '../components/BulkProductSheet';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BranchIcon,
  ImageIcon,
  PackageIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
} from '../components/Icons';
import { ProductPresentationsBadges } from '../components/ProductBadges';
import { ProductDetailModal } from '../components/ProductDetailModal';
import type { AdminProduct, AdminProductPayload, AppScreen } from '../types/api';
import {
  centsToDecimalInput,
  formatCentsToBolivianos,
  getUtf8ByteLength,
  parseBolivianosToCents,
} from '../utils/money';

interface AdminProductsScreenProps {
  initialEditProductId: number | null;
  onConsumeInitialEdit: () => void;
  onNavigate: (screen: AppScreen) => void;
}

interface ProductFormState {
  sku: string;
  factoryCode: string;
  name: string;
  category: string;
  brand: string;
  description: string;
  retailBs: string;
  wholesaleBs: string;
  costBs: string;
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
  retailBs: '',
  wholesaleBs: '',
  costBs: '',
  sellUnit: true,
  sellDozen: false,
  sellBox: false,
  unitsPerBox: '',
  imageUrls: [],
  newImageUrl: '',
  active: true,
};

function productToFormState(p: AdminProduct): ProductFormState {
  return {
    sku: p.sku,
    factoryCode: p.factory_code ?? '',
    name: p.name,
    category: p.category ?? '',
    brand: p.brand ?? '',
    description: p.description ?? '',
    retailBs: centsToDecimalInput(p.retail_cents),
    wholesaleBs: centsToDecimalInput(p.wholesale_cents),
    costBs: centsToDecimalInput(p.cost_cents),
    sellUnit: p.sell_unit,
    sellDozen: p.sell_dozen,
    sellBox: p.sell_box,
    unitsPerBox: p.units_per_box !== null ? String(p.units_per_box) : '',
    imageUrls: [...(p.image_urls ?? [])],
    newImageUrl: '',
    active: p.active,
  };
}

export function AdminProductsScreen({
  initialEditProductId,
  onConsumeInitialEdit,
  onNavigate,
}: AdminProductsScreenProps) {
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [loadingModalProduct, setLoadingModalProduct] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<number, boolean>>({});

  // Modal de detalle administrativo (incluye costo)
  const [detailProduct, setDetailProduct] = useState<AdminProduct | null>(null);

  // Modal de creación / edición (reemplazo completo PUT)
  const [viewMode, setViewMode] = useState<'catalog' | 'bulk-excel'>('catalog');
  const [formMode, setFormMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [uploadingModalPhoto, setUploadingModalPhoto] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const modalPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const loadProducts = useCallback(
    async (q: string, targetPage: number, targetPerPage: number) => {
      setLoading(true);
      setPageError(null);
      try {
        const res = await listAdminProducts({
          q,
          page: targetPage,
          perPage: targetPerPage,
        });
        setProducts(res.data);
        setPage(res.current_page);
        setTotal(res.total);
        setLastPage(Math.max(1, res.last_page));
        setBrokenThumbs({});
      } catch (err) {
        if (err instanceof ApiError) {
          setPageError(err.message);
        } else {
          setPageError('No fue posible cargar el listado administrativo de productos.');
        }
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadProducts('', 1, 25);
  }, [loadProducts]);

  const openEditById = useCallback(async (productId: number) => {
    setLoadingModalProduct(true);
    setPageError(null);
    try {
      const fresh = await getAdminProduct(productId);
      setEditingId(fresh.id);
      setForm(productToFormState(fresh));
      setFormError(null);
      setFieldErrors({});
      setFormMode('edit');
    } catch (err) {
      if (err instanceof ApiError) {
        setPageError(err.message);
      } else {
        setPageError('No se pudo cargar el detalle actualizado del producto.');
      }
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
      if (err instanceof ApiError) {
        setPageError(err.message);
      } else {
        setPageError('No se pudo obtener la ficha del producto.');
      }
    } finally {
      setLoadingModalProduct(false);
    }
  }

  function handleSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    setAppliedQuery(searchInput);
    setPage(1);
    void loadProducts(searchInput, 1, perPage);
  }

  function handleClearSearch() {
    setSearchInput('');
    setAppliedQuery('');
    setPage(1);
    void loadProducts('', 1, perPage);
  }

  function openCreateModal() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFieldErrors({});
    setFormMode('create');
  }

  function closeFormModal() {
    if (saving) return;
    setFormMode('closed');
    setEditingId(null);
  }

  function handleAddImageUrl() {
    const candidate = form.newImageUrl.trim();
    if (!candidate) return;

    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.image_urls;
      return next;
    });

    if (form.imageUrls.length >= 10) {
      setFieldErrors((prev) => ({
        ...prev,
        image_urls: ['Se admiten hasta 10 referencias de imagen por producto.'],
      }));
      return;
    }

    if (!/^https?:\/\/\S+$/i.test(candidate)) {
      setFieldErrors((prev) => ({
        ...prev,
        image_urls: ['La dirección debe iniciar con http:// o https:// y no contener espacios.'],
      }));
      return;
    }

    setForm((prev) => ({
      ...prev,
      imageUrls: [...prev.imageUrls, candidate],
      newImageUrl: '',
    }));
  }

  function handleRemoveImageUrl(index: number) {
    setForm((prev) => ({
      ...prev,
      imageUrls: prev.imageUrls.filter((_, idx) => idx !== index),
    }));
  }

  async function handleModalPhotoFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (form.imageUrls.length >= 10) {
      setFieldErrors((prev) => ({
        ...prev,
        image_urls: ['Se admiten hasta 10 fotos por producto.'],
      }));
      return;
    }

    setUploadingModalPhoto(true);
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.image_urls;
      return next;
    });
    try {
      const uploaded = await uploadAdminProductImage(file);
      setForm((prev) => ({
        ...prev,
        imageUrls: [...prev.imageUrls, uploaded.url],
      }));
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : 'No se pudo subir la foto desde tu computadora.';
      setFieldErrors((prev) => ({
        ...prev,
        image_urls: [msg],
      }));
    } finally {
      setUploadingModalPhoto(false);
    }
  }

  async function handleFormSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});
    setSuccessMsg(null);

    const localErrors: Record<string, string[]> = {};

    // SKU: conservar exacto sin recortar ceros ni espacios
    if (form.sku.length === 0) {
      localErrors.sku = ['El SKU es obligatorio.'];
    } else if (form.sku.length > 255) {
      localErrors.sku = ['El SKU no debe superar los 255 caracteres.'];
    }

    const trimmedName = form.name.trim();
    if (!trimmedName) {
      localErrors.name = ['El nombre del producto es obligatorio.'];
    }

    if (form.description && getUtf8ByteLength(form.description) > 65535) {
      localErrors.description = ['La descripción supera el máximo de 65535 bytes.'];
    }

    const retailCents = parseBolivianosToCents(form.retailBs);
    if (retailCents === null) {
      localErrors.retail_cents = [
        'Ingresa un precio al público válido en bolivianos (ej. 25.00).',
      ];
    }

    const wholesaleCents = parseBolivianosToCents(form.wholesaleBs);
    if (wholesaleCents === null) {
      localErrors.wholesale_cents = [
        'Ingresa un precio mayorista válido en bolivianos (ej. 20.00).',
      ];
    }

    let costCents: number | null = null;
    if (form.costBs.trim() !== '') {
      const parsedCost = parseBolivianosToCents(form.costBs);
      if (parsedCost === null) {
        localErrors.cost_cents = [
          'Ingresa un costo válido en bolivianos o déjalo vacío si no se conoce.',
        ];
      } else {
        costCents = parsedCost;
      }
    }

    if (form.active && !form.sellUnit && !form.sellDozen && !form.sellBox) {
      localErrors.presentations = ['Un producto activo requiere al menos una presentación.'];
    }

    let unitsPerBox: number | null = null;
    if (form.sellBox) {
      const trimmedUnits = form.unitsPerBox.trim();
      if (!/^\d+$/.test(trimmedUnits)) {
        localErrors.units_per_box = [
          'Indique las unidades por caja (entero entre 1 y 100000).',
        ];
      } else {
        const parsedUnits = Number.parseInt(trimmedUnits, 10);
        if (parsedUnits < 1 || parsedUnits > 100000) {
          localErrors.units_per_box = ['Las unidades por caja deben estar entre 1 y 100000.'];
        } else {
          unitsPerBox = parsedUnits;
        }
      }
    } else if (form.unitsPerBox.trim() !== '') {
      if (!/^\d+$/.test(form.unitsPerBox.trim())) {
        localErrors.units_per_box = ['Las unidades por caja deben ser un entero positivo.'];
      } else {
        const parsedUnits = Number.parseInt(form.unitsPerBox.trim(), 10);
        if (parsedUnits >= 1 && parsedUnits <= 100000) {
          unitsPerBox = parsedUnits;
        } else {
          localErrors.units_per_box = ['Las unidades por caja deben estar entre 1 y 100000.'];
        }
      }
    }

    // Si dejó una URL escrita en el campo de nueva imagen sin pulsar "Agregar", incluirla si es válida
    const finalImageUrls = [...form.imageUrls];
    const pendingUrl = form.newImageUrl.trim();
    if (pendingUrl) {
      if (finalImageUrls.length >= 10) {
        localErrors.image_urls = ['Se admiten como máximo 10 URLs de imagen.'];
      } else if (!/^https?:\/\/\S+$/i.test(pendingUrl)) {
        localErrors.image_urls = [
          'La URL pendiente debe iniciar con http:// o https:// sin espacios.',
        ];
      } else {
        finalImageUrls.push(pendingUrl);
      }
    }

    if (Object.keys(localErrors).length > 0 || retailCents === null || wholesaleCents === null) {
      setFieldErrors(localErrors);
      setFormError('Revisa los campos marcados antes de guardar.');
      return;
    }

    // Objeto completo exigido tanto en POST como en reemplazo PUT (CONTRATO_API.md)
    const payload: AdminProductPayload = {
      sku: form.sku,
      factory_code: form.factoryCode.trim() ? form.factoryCode.trim() : null,
      name: trimmedName,
      description: form.description.trim() ? form.description.trim() : null,
      category: form.category.trim() ? form.category.trim() : null,
      brand: form.brand.trim() ? form.brand.trim() : null,
      cost_cents: costCents,
      retail_cents: retailCents,
      wholesale_cents: wholesaleCents,
      image_urls: finalImageUrls,
      sell_unit: form.sellUnit,
      sell_dozen: form.sellDozen,
      sell_box: form.sellBox,
      units_per_box: form.sellBox ? unitsPerBox : null,
      active: form.active,
    };

    setSaving(true);
    try {
      if (formMode === 'create') {
        const created = await createAdminProduct(payload);
        setFormMode('closed');
        setSuccessMsg(
          `Producto «${created.name}» (SKU: ${created.sku}) creado. Recuerda que el alta no configura stock por sucursal.`,
        );
        await loadProducts(appliedQuery, 1, perPage);
      } else if (formMode === 'edit' && editingId !== null) {
        const updated = await updateAdminProduct(editingId, payload);
        setFormMode('closed');
        setEditingId(null);
        setProducts((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        setSuccessMsg(`Producto «${updated.name}» actualizado correctamente.`);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(err.message);
        setFieldErrors(err.fieldErrors);
      } else {
        setFormError('No fue posible guardar el producto.');
      }
    } finally {
      setSaving(false);
    }
  }

  if (viewMode === 'bulk-excel') {
    return (
      <BulkProductSheet
        onBackToCatalog={(createdAny) => {
          setViewMode('catalog');
          if (createdAny) {
            void loadProducts(appliedQuery, 1, perPage);
          }
        }}
      />
    );
  }

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">Administración · Catálogo Maestro</div>
          <h1 className="mj-page-title">Administración de productos</h1>
          <p className="mj-page-subtitle">
            Crea y edita productos, gestiona precios al público, mayorista y costo (exclusivo para
            administradores), imágenes y presentaciones.
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-secondary mj-btn-sm"
            onClick={() => onNavigate('catalog-products')}
          >
            <BranchIcon size={16} />
            <span>Ver disponibilidad por sucursal</span>
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            onClick={() => void loadProducts(appliedQuery, page, perPage)}
            disabled={loading || loadingModalProduct}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-secondary"
            onClick={() => setViewMode('bulk-excel')}
          >
            <PackageIcon size={16} />
            <span>Agregar varios (tipo Excel)</span>
          </button>
          <button type="button" className="mj-btn mj-btn-primary" onClick={openCreateModal}>
            <PlusIcon />
            <span>Nuevo producto</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={pageError} onDismiss={() => setPageError(null)} />
      <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />

      <div className="mj-card">
        <form className="mj-toolbar" onSubmit={handleSearchSubmit} noValidate>
          <div className="mj-toolbar-search">
            <input
              type="search"
              className="mj-input"
              placeholder="Buscar en catálogo maestro por SKU, nombre, cód. fábrica, categoría o marca..."
              aria-label="Buscar en productos administrativos"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>

          <button type="submit" className="mj-btn mj-btn-primary" disabled={loading}>
            <SearchIcon />
            <span>Buscar</span>
          </button>

          {appliedQuery !== '' && (
            <button
              type="button"
              className="mj-btn mj-btn-ghost"
              onClick={handleClearSearch}
              disabled={loading}
            >
              Limpiar
            </button>
          )}

          <select
            className="mj-select"
            style={{ width: 'auto', minWidth: 135 }}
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
        </form>

        {loading ? (
          <div className="mj-empty-state">
            <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
            <p>Cargando productos registrados...</p>
          </div>
        ) : products.length === 0 ? (
          <div className="mj-empty-state">
            <PackageIcon size={28} />
            <h3>No se encontraron productos</h3>
            <p>
              {appliedQuery
                ? `Sin resultados para «${appliedQuery}».`
                : 'Registra el primer producto con el botón «Nuevo producto».'}
            </p>
          </div>
        ) : (
          <>
            <div className="mj-table-wrap">
              <table className="mj-table">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th>SKU / Fábrica</th>
                    <th>Estado</th>
                    <th>Presentaciones</th>
                    <th>Costo (Admin)</th>
                    <th>Público / Mayorista</th>
                    <th style={{ textAlign: 'right' }}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => {
                    const thumbUrl = p.image_urls?.[0];
                    return (
                      <tr key={p.id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                            <div className="mj-product-thumb">
                              {thumbUrl && !brokenThumbs[p.id] ? (
                                <img
                                  src={thumbUrl}
                                  alt=""
                                  onError={() =>
                                    setBrokenThumbs((prev) => ({ ...prev, [p.id]: true }))
                                  }
                                />
                              ) : (
                                <ImageIcon size={18} />
                              )}
                            </div>
                            <div>
                              <div style={{ fontWeight: 800, color: 'var(--mj-ink)' }}>
                                {p.name}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                                {[p.category, p.brand].filter(Boolean).join(' · ') ||
                                  'Sin categoría / marca'}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td>
                          <span className="mj-sku-pill">{p.sku}</span>
                          {p.factory_code && (
                            <div
                              style={{
                                fontSize: 12,
                                color: 'var(--mj-ink-muted)',
                                marginTop: 3,
                              }}
                            >
                              Fáb: {p.factory_code}
                            </div>
                          )}
                        </td>

                        <td>
                          <span
                            className={`mj-badge ${p.active ? 'mj-badge-teal' : 'mj-badge-red'}`}
                          >
                            {p.active ? '● Activo' : '○ Inactivo'}
                          </span>
                        </td>

                        <td>
                          <ProductPresentationsBadges product={p} />
                        </td>

                        <td>
                          {p.cost_cents !== null ? (
                            <span style={{ fontWeight: 700, color: 'var(--mj-gold-ink)' }}>
                              {formatCentsToBolivianos(p.cost_cents)}
                            </span>
                          ) : (
                            <span style={{ fontSize: 12.5, color: 'var(--mj-ink-muted)' }}>
                              No registrado
                            </span>
                          )}
                        </td>

                        <td>
                          <div style={{ fontWeight: 800, color: 'var(--mj-ink)' }}>
                            {formatCentsToBolivianos(p.retail_cents)}
                          </div>
                          <div
                            style={{
                              fontSize: 12.5,
                              color: 'var(--mj-teal-ink)',
                              fontWeight: 700,
                            }}
                          >
                            Mayorista: {formatCentsToBolivianos(p.wholesale_cents)}
                          </div>
                          {(p.retail_cents <= 0 || p.wholesale_cents <= 0) && (
                            <span className="mj-badge mj-badge-red" style={{ marginTop: 4 }}>
                              ⚠ Precio en Bs. 0.00
                            </span>
                          )}
                          {p.wholesale_cents > p.retail_cents && (
                            <span className="mj-badge mj-badge-red" style={{ marginTop: 4 }}>
                              ⚠ Mayorista &gt; Público
                            </span>
                          )}
                          {p.cost_cents !== null &&
                            p.cost_cents > 0 &&
                            (p.cost_cents > p.wholesale_cents || p.cost_cents > p.retail_cents) && (
                              <span className="mj-badge mj-badge-gold" style={{ marginTop: 4 }}>
                                ⚠ Menor al costo
                              </span>
                            )}
                        </td>

                        <td>
                          <div className="mj-row-actions">
                            <button
                              type="button"
                              className="mj-btn mj-btn-ghost mj-btn-sm"
                              onClick={() => void handleViewDetail(p.id)}
                              disabled={loadingModalProduct}
                            >
                              Ficha
                            </button>
                            <button
                              type="button"
                              className="mj-btn mj-btn-secondary mj-btn-sm"
                              onClick={() => void openEditById(p.id)}
                              disabled={loadingModalProduct}
                            >
                              Editar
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
                Mostrando página <strong>{page}</strong> de <strong>{lastPage}</strong> ({total}{' '}
                {total === 1 ? 'producto' : 'productos'} en total, incluidos inactivos)
              </div>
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

      {/* MODAL DETALLE ADMINISTRATIVO */}
      <ProductDetailModal
        product={detailProduct}
        isAdminView={true}
        onClose={() => setDetailProduct(null)}
        onEditProduct={(id) => void openEditById(id)}
      />

      {/* MODAL CREAR / EDITAR PRODUCTO */}
      {formMode !== 'closed' && (
        <div
          className="mj-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-product-form-title"
        >
          <div className="mj-modal mj-modal-lg">
            <div className="mj-modal-header">
              <h2 id="modal-product-form-title" className="mj-modal-title">
                {formMode === 'create'
                  ? 'Registrar nuevo producto'
                  : `Editar producto #${editingId}`}
              </h2>
              <button
                type="button"
                className="mj-banner-close"
                onClick={closeFormModal}
                aria-label="Cerrar formulario"
              >
                ✕
              </button>
            </div>

            <FeedbackBanner
              kind="error"
              message={formError}
              onDismiss={() => setFormError(null)}
            />

            <form className="mj-form-grid" onSubmit={handleFormSubmit} noValidate>
              {/* SECCIÓN 1: IDENTIFICACIÓN */}
              <div className="mj-form-section">
                <h3 className="mj-form-section-title">1. Identificación y clasificación</h3>
                <div className="mj-form-grid">
                  <div className="mj-form-row-2">
                    <div className="mj-field">
                      <label className="mj-label" htmlFor="prod-sku">
                        SKU (código exacto del lector) *
                      </label>
                      <input
                        id="prod-sku"
                        type="text"
                        className={`mj-input ${fieldErrors.sku ? 'has-error' : ''}`}
                        placeholder="Ej. 001A, DEMO-003"
                        value={form.sku}
                        onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))}
                        disabled={saving}
                        required
                      />
                      <span className="mj-field-hint">
                        Se guarda como texto íntegro sin recortar ceros ni espacios.
                      </span>
                      {fieldErrors.sku?.map((m, i) => (
                        <span key={i} className="mj-field-error">
                          {m}
                        </span>
                      ))}
                    </div>

                    <div className="mj-field">
                      <label className="mj-label" htmlFor="prod-factory-code">
                        Código de fábrica (referencia interna)
                      </label>
                      <input
                        id="prod-factory-code"
                        type="text"
                        className={`mj-input ${fieldErrors.factory_code ? 'has-error' : ''}`}
                        placeholder="Ej. REF-09 (opcional)"
                        value={form.factoryCode}
                        onChange={(e) => setForm((f) => ({ ...f, factoryCode: e.target.value }))}
                        disabled={saving}
                      />
                      {fieldErrors.factory_code?.map((m, i) => (
                        <span key={i} className="mj-field-error">
                          {m}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-name">
                      Nombre del juguete / producto *
                    </label>
                    <input
                      id="prod-name"
                      type="text"
                      className={`mj-input ${fieldErrors.name ? 'has-error' : ''}`}
                      placeholder="Ej. Auto a control remoto 4x4"
                      value={form.name}
                      onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                      disabled={saving}
                      required
                    />
                    {fieldErrors.name?.map((m, i) => (
                      <span key={i} className="mj-field-error">
                        {m}
                      </span>
                    ))}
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
                        placeholder="Ej. Vehículos, Muñecas..."
                        value={form.category}
                        onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                        disabled={saving}
                      />
                      {fieldErrors.category?.map((m, i) => (
                        <span key={i} className="mj-field-error">
                          {m}
                        </span>
                      ))}
                    </div>

                    <div className="mj-field">
                      <label className="mj-label" htmlFor="prod-brand">
                        Marca
                      </label>
                      <input
                        id="prod-brand"
                        type="text"
                        className={`mj-input ${fieldErrors.brand ? 'has-error' : ''}`}
                        placeholder="Ej. Mattel, Lego..."
                        value={form.brand}
                        onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value }))}
                        disabled={saving}
                      />
                      {fieldErrors.brand?.map((m, i) => (
                        <span key={i} className="mj-field-error">
                          {m}
                        </span>
                      ))}
                    </div>

                    <div className="mj-field">
                      <label className="mj-label" htmlFor="prod-active">
                        Estado en catálogo
                      </label>
                      <select
                        id="prod-active"
                        className={`mj-select ${fieldErrors.active ? 'has-error' : ''}`}
                        value={form.active ? 'true' : 'false'}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, active: e.target.value === 'true' }))
                        }
                        disabled={saving}
                      >
                        <option value="true">Activo (visible en sucursales)</option>
                        <option value="false">Inactivo (retirado de venta)</option>
                      </select>
                      {fieldErrors.active?.map((m, i) => (
                        <span key={i} className="mj-field-error">
                          {m}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-description">
                      Descripción
                    </label>
                    <textarea
                      id="prod-description"
                      className={`mj-textarea ${fieldErrors.description ? 'has-error' : ''}`}
                      placeholder="Detalles del producto, edad recomendada, baterías, contenido..."
                      value={form.description}
                      onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                      disabled={saving}
                    />
                    {fieldErrors.description?.map((m, i) => (
                      <span key={i} className="mj-field-error">
                        {m}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* SECCIÓN 2: PRECIOS Y COSTO */}
              <div className="mj-form-section">
                <h3 className="mj-form-section-title">
                  2. Precios de venta y costo (en Bolivianos)
                </h3>
                <div className="mj-form-row-3">
                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-retail-bs">
                      Precio al público (Bs.) *
                    </label>
                    <input
                      id="prod-retail-bs"
                      type="text"
                      inputMode="decimal"
                      className={`mj-input ${fieldErrors.retail_cents ? 'has-error' : ''}`}
                      placeholder="0.00"
                      value={form.retailBs}
                      onChange={(e) => setForm((f) => ({ ...f, retailBs: e.target.value }))}
                      disabled={saving}
                      required
                    />
                    <span className="mj-field-hint">Aplica a 1 o 2 unidades.</span>
                    {fieldErrors.retail_cents?.map((m, i) => (
                      <span key={i} className="mj-field-error">
                        {m}
                      </span>
                    ))}
                  </div>

                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-wholesale-bs">
                      Precio mayorista (Bs.) *
                    </label>
                    <input
                      id="prod-wholesale-bs"
                      type="text"
                      inputMode="decimal"
                      className={`mj-input ${fieldErrors.wholesale_cents ? 'has-error' : ''}`}
                      placeholder="0.00"
                      value={form.wholesaleBs}
                      onChange={(e) => setForm((f) => ({ ...f, wholesaleBs: e.target.value }))}
                      disabled={saving}
                      required
                    />
                    <span className="mj-field-hint">Aplica desde 3 unidades del mismo SKU.</span>
                    {fieldErrors.wholesale_cents?.map((m, i) => (
                      <span key={i} className="mj-field-error">
                        {m}
                      </span>
                    ))}
                  </div>

                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prod-cost-bs">
                      Costo (Bs. · Solo Admin)
                    </label>
                    <input
                      id="prod-cost-bs"
                      type="text"
                      inputMode="decimal"
                      className={`mj-input ${fieldErrors.cost_cents ? 'has-error' : ''}`}
                      placeholder="Opcional (ej. 15.50)"
                      value={form.costBs}
                      onChange={(e) => setForm((f) => ({ ...f, costBs: e.target.value }))}
                      disabled={saving}
                    />
                    <span className="mj-field-hint">
                      Oculto a cajeras. Vacío si se desconoce.
                    </span>
                    {fieldErrors.cost_cents?.map((m, i) => (
                      <span key={i} className="mj-field-error">
                        {m}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* SECCIÓN 3: PRESENTACIONES */}
              <div className="mj-form-section">
                <h3 className="mj-form-section-title">3. Presentaciones de venta</h3>
                <div className="mj-form-row-3" style={{ marginBottom: 12 }}>
                  <label className={`mj-branch-check-card ${form.sellUnit ? 'is-checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={form.sellUnit}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, sellUnit: e.target.checked }))
                      }
                      disabled={saving}
                    />
                    <div>
                      <div style={{ fontWeight: 800 }}>Por unidad</div>
                      <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>1 unidad</div>
                    </div>
                  </label>

                  <label className={`mj-branch-check-card ${form.sellDozen ? 'is-checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={form.sellDozen}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, sellDozen: e.target.checked }))
                      }
                      disabled={saving}
                    />
                    <div>
                      <div style={{ fontWeight: 800 }}>Por docena</div>
                      <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>12 unidades</div>
                    </div>
                  </label>

                  <label className={`mj-branch-check-card ${form.sellBox ? 'is-checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={form.sellBox}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, sellBox: e.target.checked }))
                      }
                      disabled={saving}
                    />
                    <div>
                      <div style={{ fontWeight: 800 }}>Por caja cerrada</div>
                      <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                        Según equivalencia
                      </div>
                    </div>
                  </label>
                </div>

                {fieldErrors.presentations?.map((m, i) => (
                  <div key={i} className="mj-field-error" style={{ marginBottom: 8 }}>
                    {m}
                  </div>
                ))}

                {form.sellBox && (
                  <div className="mj-field" style={{ maxWidth: 280 }}>
                    <label className="mj-label" htmlFor="prod-units-per-box">
                      Unidades por caja (1 a 100,000) *
                    </label>
                    <input
                      id="prod-units-per-box"
                      type="number"
                      min={1}
                      max={100000}
                      step={1}
                      className={`mj-input ${fieldErrors.units_per_box ? 'has-error' : ''}`}
                      placeholder="Ej. 6, 24..."
                      value={form.unitsPerBox}
                      onChange={(e) => setForm((f) => ({ ...f, unitsPerBox: e.target.value }))}
                      disabled={saving}
                      required={form.sellBox}
                    />
                    {fieldErrors.units_per_box?.map((m, i) => (
                      <span key={i} className="mj-field-error">
                        {m}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* SECCIÓN 4: IMÁGENES DE REFERENCIA O SUBIDA DESDE PC */}
              <div className="mj-form-section">
                <h3 className="mj-form-section-title">
                  4. Fotos del producto ({form.imageUrls.length}/10)
                </h3>
                <input
                  ref={modalPhotoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  style={{ display: 'none' }}
                  aria-label="Subir foto desde computadora"
                  onChange={(e) => void handleModalPhotoFileChange(e)}
                />
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
                  <button
                    type="button"
                    className="mj-btn mj-btn-secondary"
                    onClick={() => modalPhotoInputRef.current?.click()}
                    disabled={saving || uploadingModalPhoto || form.imageUrls.length >= 10}
                  >
                    <ImageIcon size={16} />
                    <span>
                      {uploadingModalPhoto
                        ? 'Subiendo foto...'
                        : 'Subir foto desde tu computadora'}
                    </span>
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 260px' }}>
                    <input
                      type="url"
                      className={`mj-input ${fieldErrors.image_urls ? 'has-error' : ''}`}
                      placeholder="O pega un enlace https://ejemplo.com/foto-juguete.jpg"
                      aria-label="Nueva URL de imagen"
                      value={form.newImageUrl}
                      onChange={(e) => setForm((f) => ({ ...f, newImageUrl: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddImageUrl();
                        }
                      }}
                      disabled={saving || form.imageUrls.length >= 10}
                    />
                  </div>
                  <button
                    type="button"
                    className="mj-btn mj-btn-secondary"
                    onClick={handleAddImageUrl}
                    disabled={saving || form.imageUrls.length >= 10}
                  >
                    Agregar URL
                  </button>
                </div>
                <span className="mj-field-hint" style={{ display: 'block', marginTop: 6 }}>
                  Puedes subir hasta 10 fotos (.jpg, .png o .webp) directamente desde tu computadora
                  o pegar un enlace web.
                </span>
                {fieldErrors.image_urls?.map((m, i) => (
                  <div key={i} className="mj-field-error" style={{ marginTop: 4 }}>
                    {m}
                  </div>
                ))}

                {form.imageUrls.length > 0 && (
                  <div className="mj-url-list">
                    {form.imageUrls.map((url, idx) => (
                      <div key={`${url}-${idx}`} className="mj-url-item">
                        <span className="mj-badge mj-badge-neutral">#{idx + 1}</span>
                        <span className="mj-url-item-text" title={url}>
                          {url}
                        </span>
                        <button
                          type="button"
                          className="mj-btn mj-btn-ghost mj-btn-sm"
                          onClick={() => handleRemoveImageUrl(idx)}
                          disabled={saving}
                        >
                          Quitar
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <span className="mj-field-hint">
                Nota: Los precios se envían en centavos enteros exactos y la edición reemplaza todos
                los campos del producto sin modificar las ventas históricas ni el stock.
              </span>

              <div className="mj-modal-footer">
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost"
                  onClick={closeFormModal}
                  disabled={saving}
                >
                  Cancelar
                </button>
                <button type="submit" className="mj-btn mj-btn-primary" disabled={saving}>
                  {saving
                    ? 'Guardando producto...'
                    : formMode === 'create'
                      ? 'Crear producto'
                      : 'Guardar cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
