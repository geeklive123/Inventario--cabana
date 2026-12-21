import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  findBranchProductByExactSku,
  listAssignedBranches,
  listBranchCatalogProducts,
} from '../api/client';
import { ApiError } from '../api/errors';
import { useAdminBranch } from '../hooks/adminBranch';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BarcodeIcon,
  BranchIcon,
  ImageIcon,
  InventoryIcon,
  LinkBranchIcon,
  PackageIcon,
  RefreshIcon,
  SearchIcon,
} from '../components/Icons';
import {
  ProductAvailabilityBadge,
  ProductPresentationsBadges,
} from '../components/ProductBadges';
import { ProductDetailModal } from '../components/ProductDetailModal';
import type {
  AppScreen,
  Branch,
  BranchCatalogProduct,
  MeResponse,
  SelectedWorkstation,
} from '../types/api';
import { formatNullableCents } from '../utils/money';

interface BranchCatalogScreenProps {
  user: MeResponse;
  workstation: SelectedWorkstation | null;
  onNavigate: (screen: AppScreen) => void;
  onAdminEditProduct?: (productId: number) => void;
  onOpenProductInventory?: (branchId: number, product: BranchCatalogProduct) => void;
}

export function BranchCatalogScreen({
  user,
  workstation,
  onNavigate,
  onAdminEditProduct,
  onOpenProductInventory,
}: BranchCatalogScreenProps) {
  const isAdmin = user.role === 'admin';
  // Administración usa la sucursal activa del menú.
  const branchScope = useAdminBranch();
  const scopedBranchId = branchScope?.branchId ?? null;
  const scopedBranchRef = useRef(scopedBranchId);
  scopedBranchRef.current = scopedBranchId;

  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(
    workstation?.branchId ?? null,
  );
  const workstationRef = useRef(workstation);
  workstationRef.current = workstation;

  // Catálogo paginado
  const [products, setProducts] = useState<BranchCatalogProduct[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);

  // Lectura por SKU exacto (sin recortar ceros ni espacios)
  const [exactSkuInput, setExactSkuInput] = useState('');
  const [searchingExact, setSearchingExact] = useState(false);
  const [exactError, setExactError] = useState<string | null>(null);

  // Estados de carga y modal de detalle
  const [loadingBranches, setLoadingBranches] = useState(true);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [detailProduct, setDetailProduct] = useState<BranchCatalogProduct | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<number, boolean>>({});

  const fetchCatalog = useCallback(
    async (branchId: number, q: string, targetPage: number, targetPerPage: number) => {
      setLoadingCatalog(true);
      setErrorMsg(null);
      try {
        const res = await listBranchCatalogProducts({
          branchId,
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
        setProducts([]);
        if (err instanceof ApiError) {
          setErrorMsg(err.message);
        } else {
          setErrorMsg('No fue posible consultar el catálogo de la sucursal.');
        }
      } finally {
        setLoadingCatalog(false);
      }
    },
    [],
  );

  const loadInitialBranches = useCallback(async () => {
    setLoadingBranches(true);
    setErrorMsg(null);
    try {
      const assigned = await listAssignedBranches();
      setBranches(assigned);

      if (assigned.length === 0) {
        setSelectedBranchId(null);
        setProducts([]);
        return;
      }

      const scoped = scopedBranchRef.current;
      const scopedValid = scoped !== null && assigned.some((b) => b.id === scoped);
      if (assigned.length > 1 && !workstationRef.current && !scopedValid) {
        // Varias sucursales: la persona elige una en las pestañas.
        setSelectedBranchId(null);
        setProducts([]);
        return;
      }

      const ws = workstationRef.current;
      const initialBranchId = scopedValid
        ? (scoped as number)
        : ws && assigned.some((b) => b.id === ws.branchId)
          ? ws.branchId
          : assigned[0].id;
      setSelectedBranchId(initialBranchId);
      await fetchCatalog(initialBranchId, '', 1, 25);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudieron cargar tus sucursales asignadas.');
      }
    } finally {
      setLoadingBranches(false);
    }
  }, [fetchCatalog]);

  useEffect(() => {
    void loadInitialBranches();
  }, [loadInitialBranches]);

  const activeBranch = branches.find((b) => b.id === selectedBranchId) ?? null;

  function handleSelectBranch(branchId: number) {
    setSelectedBranchId(branchId);
    setExactError(null);
    setPage(1);
    void fetchCatalog(branchId, appliedQuery, 1, perPage);
  }

  useEffect(() => {
    if (scopedBranchId === null || loadingBranches) return;
    if (scopedBranchId !== selectedBranchId && branches.some((b) => b.id === scopedBranchId)) {
      handleSelectBranch(scopedBranchId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedBranchId, loadingBranches]);

  function handleCatalogSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (selectedBranchId === null) return;
    setAppliedQuery(searchInput);
    setPage(1);
    void fetchCatalog(selectedBranchId, searchInput, 1, perPage);
  }

  function handleClearCatalogSearch() {
    if (selectedBranchId === null) return;
    setSearchInput('');
    setAppliedQuery('');
    setPage(1);
    void fetchCatalog(selectedBranchId, '', 1, perPage);
  }

  function handleChangePage(nextPage: number) {
    if (selectedBranchId === null || nextPage < 1 || nextPage > lastPage) return;
    void fetchCatalog(selectedBranchId, appliedQuery, nextPage, perPage);
  }

  function handleChangePerPage(nextPerPage: number) {
    setPerPage(nextPerPage);
    if (selectedBranchId === null) return;
    void fetchCatalog(selectedBranchId, appliedQuery, 1, nextPerPage);
  }

  async function handleExactSkuSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (selectedBranchId === null) return;
    setExactError(null);

    // No aplicar .trim() al SKU: se conserva íntegro con ceros iniciales y espacios
    if (exactSkuInput.trim().length === 0) {
      setExactError('Escanea o escribe un código para buscar.');
      return;
    }

    setSearchingExact(true);
    try {
      const found = await findBranchProductByExactSku(selectedBranchId, exactSkuInput);
      setDetailProduct(found);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 404) {
          setExactError(
            `No hay ningún producto activo con el código «${exactSkuInput.trim()}» en ${activeBranch?.name ?? 'esta sucursal'}.`,
          );
        } else {
          setExactError(err.message);
        }
      } else {
        setExactError('No se pudo buscar el código. Intenta de nuevo.');
      }
    } finally {
      setSearchingExact(false);
    }
  }

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">{isAdmin ? 'Precios y stock por sucursal' : 'Productos'}</h1>
          <p className="mj-page-subtitle">
            {isAdmin
              ? 'Cómo ve cada sucursal sus productos activos: precios, presentaciones y stock.'
              : 'Precios, presentaciones y stock de tu sucursal. Abre un producto para ver su historial.'}
          </p>
        </div>

        <div className="mj-page-actions">
          {isAdmin && (
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={() => onNavigate('admin-products')}
            >
              <PackageIcon size={16} />
              <span>Editar productos</span>
            </button>
          )}
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            onClick={() =>
              selectedBranchId !== null
                ? void fetchCatalog(selectedBranchId, appliedQuery, page, perPage)
                : void loadInitialBranches()
            }
            disabled={loadingBranches || loadingCatalog}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />

      {loadingBranches ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
          <p>Consultando sucursales habilitadas...</p>
        </div>
      ) : branches.length === 0 ? (
        <div className="mj-card mj-empty-state">
          <BranchIcon size={30} />
          <h3>No tienes sucursales asignadas</h3>
          {isAdmin ? (
            <>
              <p>Asígnate a una sucursal para ver sus precios y stock.</p>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="mj-btn mj-btn-primary"
                  onClick={() => onNavigate('admin-assignments')}
                >
                  <LinkBranchIcon size={18} />
                  <span>Asignarme una sucursal</span>
                </button>
                <button
                  type="button"
                  className="mj-btn mj-btn-secondary"
                  onClick={() => onNavigate('admin-products')}
                >
                  <PackageIcon size={18} />
                  <span>Administrar productos</span>
                </button>
              </div>
            </>
          ) : (
            <p>
              Pide a administración que te asigne a tu sucursal.
            </p>
          )}
        </div>
      ) : (
        <>
          {/* SELECTOR DE SUCURSAL */}
          <div className="mj-branch-tabs" role="tablist" aria-label="Sucursales autorizadas" style={{ display: branchScope || branches.length === 1 ? 'none' : undefined }}>
            {branches.map((b) => {
              const isSelected = b.id === selectedBranchId;
              return (
                <button
                  key={b.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`mj-branch-tab ${isSelected ? 'is-active' : ''}`}
                  onClick={() => handleSelectBranch(b.id)}
                >
                  <BranchIcon size={17} />
                  <span>{b.name}</span>
                </button>
              );
            })}
          </div>

          {/* LECTURA RÁPIDA POR SKU EXACTO (/api/products) */}
          <div className="mj-card">
            <div className="mj-card-header" style={{ marginBottom: 10 }}>
              <h2 className="mj-card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <BarcodeIcon size={20} />
                <span>Buscar por código</span>
              </h2>
            </div>

            <FeedbackBanner
              kind="warning"
              message={exactError}
              onDismiss={() => setExactError(null)}
            />

            <form
              onSubmit={handleExactSkuSubmit}
              style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}
              noValidate
            >
              <div style={{ flex: '1 1 240px' }}>
                <input
                  type="text"
                  className="mj-input"
                  placeholder="Escanea o escribe el SKU, p. ej. 001A"
                  maxLength={255}
                  autoComplete="off"
                  aria-label="SKU exacto a consultar"
                  value={exactSkuInput}
                  onChange={(e) => setExactSkuInput(e.target.value)}
                  disabled={searchingExact}
                />
              </div>
              <button
                type="submit"
                className="mj-btn mj-btn-secondary"
                disabled={searchingExact}
              >
                <BarcodeIcon size={18} />
                <span>{searchingExact ? 'Buscando…' : 'Buscar código'}</span>
              </button>
            </form>
            <p className="mj-field-hint" style={{ margin: '8px 0 0' }}>
              Se respetan los ceros a la izquierda: 001A no es lo mismo que 1A.
            </p>
          </div>

          {/* CATÁLOGO PAGINADO (/api/catalog/products) */}
          <div className="mj-card">
            <div className="mj-card-header">
              <h2 className="mj-card-title">
                Productos en {activeBranch?.name ?? 'sucursal'}
                <span className="mj-inv-count">
                  {total} {total === 1 ? 'producto' : 'productos'}
                </span>
              </h2>
            </div>

            <form className="mj-toolbar mj-inv-toolbar" onSubmit={handleCatalogSearchSubmit} noValidate>
              <div className="mj-toolbar-search">
                <input
                  type="search"
                  className="mj-input"
                  placeholder="Buscar por SKU, nombre, categoría o marca"
                  aria-label="Buscar productos en la sucursal"
                  maxLength={255}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
              </div>

              <button type="submit" className="mj-btn mj-btn-primary" disabled={loadingCatalog}>
                <SearchIcon />
                <span>Buscar</span>
              </button>

              {appliedQuery !== '' && (
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost"
                  onClick={handleClearCatalogSearch}
                  disabled={loadingCatalog}
                >
                  Limpiar
                </button>
              )}

              <select
                className="mj-select"
                aria-label="Productos por página"
                value={perPage}
                onChange={(e) => handleChangePerPage(Number(e.target.value))}
              >
                <option value={10}>10 por página</option>
                <option value={25}>25 por página</option>
                <option value={50}>50 por página</option>
                <option value={100}>100 por página</option>
              </select>
            </form>

            {loadingCatalog ? (
              <div className="mj-empty-state">
                <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
                <p>Cargando productos…</p>
              </div>
            ) : products.length === 0 ? (
              <div className="mj-empty-state">
                <PackageIcon size={28} />
                <h3>No hay productos para mostrar</h3>
                <p>
                  {appliedQuery
                    ? `Nada coincide con «${appliedQuery}». Prueba con otra palabra.`
                    : 'Todavía no hay productos activos.'}
                </p>
              </div>
            ) : (
              <>
                <div className="mj-table-wrap">
                  <table className="mj-table mj-stack-table mj-catalog-table">
                    <thead>
                      <tr>
                        <th>Producto</th>
                        <th>SKU</th>
                        <th>Presentaciones</th>
                        <th>Precio</th>
                        <th>Stock</th>
                        <th style={{ textAlign: 'right' }}>
                          <span className="mj-sr-only">Acciones</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {products.map((p) => {
                        const thumbUrl = p.image_urls?.[0];
                        return (
                          <tr key={p.id}>
                            <td className="is-stack-title" data-label="">
                              <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
                                <span className="mj-row-thumb">
                                  {thumbUrl && !brokenThumbs[p.id] ? (
                                    <img
                                      src={thumbUrl}
                                      alt={p.name}
                                      loading="lazy"
                                      onError={() =>
                                        setBrokenThumbs((prev) => ({ ...prev, [p.id]: true }))
                                      }
                                    />
                                  ) : (
                                    <ImageIcon size={18} />
                                  )}
                                </span>
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 800, color: 'var(--mj-ink)' }}>
                                    {p.name}
                                  </div>
                                  <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                                    {[p.category, p.brand].filter(Boolean).join(' · ') ||
                                      'Sin categoría'}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td data-label="SKU">
                              <div>
                              <span className="mj-sku-pill" title={p.sku}>{p.sku}</span>
                              {p.factory_code && (
                                <div
                                  style={{
                                    fontSize: 12,
                                    color: 'var(--mj-ink-muted)',
                                    marginTop: 3,
                                  }}
                                >
                                  Fábrica: {p.factory_code}
                                </div>
                              )}
                              </div>
                            </td>

                            <td data-label="Presentaciones">
                              <ProductPresentationsBadges product={p} />
                            </td>

                            <td data-label="Precio">
                              <div className="mj-price-stack">
                                {p.retail_cents !== null && p.retail_cents > 0 ? (
                                  <div style={{ fontWeight: 800, color: 'var(--mj-ink)' }}>
                                    {formatNullableCents(p.retail_cents, 'Sin precio')}
                                  </div>
                                ) : (
                                  <span className="mj-badge mj-badge-danger">Sin precio público</span>
                                )}
                                {p.wholesale_cents !== null && p.wholesale_cents > 0 ? (
                                  <span className="mj-badge mj-badge-wholesale mj-price-wholesale">
                                    Mayorista {formatNullableCents(p.wholesale_cents, 'Sin precio')}
                                  </span>
                                ) : (
                                  <span className="mj-badge mj-badge-neutral">Mayorista sin configurar</span>
                                )}
                              </div>
                            </td>

                            <td data-label="Stock">
                              <ProductAvailabilityBadge product={p} showHint />
                            </td>

                            <td className="is-stack-actions" style={{ textAlign: 'right' }}>
                              <div className="mj-row-actions">
                                <button
                                  type="button"
                                  className="mj-btn mj-btn-ghost mj-btn-sm"
                                  onClick={() => setDetailProduct(p)}
                                >
                                  <PackageIcon size={16} />
                                  <span>Ver ficha</span>
                                </button>
                                {onOpenProductInventory && activeBranch && (
                                  <button
                                    type="button"
                                    className="mj-btn mj-btn-secondary mj-btn-sm"
                                    onClick={() => onOpenProductInventory(activeBranch.id, p)}
                                  >
                                    <InventoryIcon size={16} />
                                    <span>Ver stock</span>
                                  </button>
                                )}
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
                    Página <strong>{page}</strong> de <strong>{lastPage}</strong>
                  </div>
                  <div className="mj-pagination-controls">
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm"
                      disabled={page <= 1 || loadingCatalog}
                      onClick={() => handleChangePage(page - 1)}
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm"
                      disabled={page >= lastPage || loadingCatalog}
                      onClick={() => handleChangePage(page + 1)}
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
        branchName={activeBranch?.name}
        isAdminView={false}
        onClose={() => setDetailProduct(null)}
        onEditProduct={isAdmin ? onAdminEditProduct : undefined}
      />
    </div>
  );
}
