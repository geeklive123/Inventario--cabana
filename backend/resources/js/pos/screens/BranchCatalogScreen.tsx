import { useRemembered } from '../utils/viewMemory';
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
  BranchIcon,
  ImageIcon,
  InventoryIcon,
  LinkBranchIcon,
  PackageIcon,
  RefreshIcon,
} from '../components/Icons';
import {
  ProductAvailabilityBadge,
  ProductPresentationsBadges,
} from '../components/ProductBadges';
import { ProductDetailModal } from '../components/ProductDetailModal';
import { ScanButton, type ScanResult } from '../components/ScanButton';
import { findScannedBranchProduct, notFoundMessage } from '../utils/scanLookup';
import type {
  AppScreen,
  Branch,
  BranchCatalogProduct,
  MeResponse,
  SelectedWorkstation,
} from '../types/api';
import { formatCentsToBolivianos, formatNullableCents, formatUnits } from '../utils/money';
import { useLiveSearch } from '../hooks/useLiveSearch';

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
  const [appliedQuery, setAppliedQuery] = useRemembered('catalog.query', '');
  const [searchInput, setSearchInput] = useState(appliedQuery);
  const [page, setPage] = useRemembered('catalog.page', 1);
  const [perPage, setPerPage] = useRemembered('catalog.perPage', 25);
  const startRef = useRef({ appliedQuery, page, perPage });
  startRef.current = { appliedQuery, page, perPage };
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);

  // Estados de carga y modal de detalle
  const [loadingBranches, setLoadingBranches] = useState(true);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [detailProduct, setDetailProduct] = useState<BranchCatalogProduct | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<number, boolean>>({});

  // Solo vale la última consulta: una respuesta lenta no pisa a la más nueva.
  const catalogSeqRef = useRef(0);
  /** `quiet`: deja la lista a la vista mientras llega la nueva (al escribir en el buscador). */
  const fetchCatalog = useCallback(
    async (branchId: number, q: string, targetPage: number, targetPerPage: number, quiet = false) => {
      const seq = ++catalogSeqRef.current;
      if (!quiet) setLoadingCatalog(true);
      setErrorMsg(null);
      try {
        const res = await listBranchCatalogProducts({
          branchId,
          q,
          page: targetPage,
          perPage: targetPerPage,
        });
        if (seq !== catalogSeqRef.current) return;
        // La página en la que estaba ya no existe: va a la última.
        if (res.data.length === 0 && targetPage > 1 && res.last_page < targetPage) {
          await fetchCatalog(branchId, q, Math.max(1, res.last_page), targetPerPage, quiet);
          return;
        }
        setProducts(res.data);
        setPage(res.current_page);
        setTotal(res.total);
        setLastPage(Math.max(1, res.last_page));
        setBrokenThumbs({});
      } catch (err) {
        if (seq !== catalogSeqRef.current) return;
        setProducts([]);
        if (err instanceof ApiError) {
          setErrorMsg(err.message);
        } else {
          setErrorMsg('No fue posible consultar el catálogo de la sucursal.');
        }
      } finally {
        if (seq === catalogSeqRef.current) setLoadingCatalog(false);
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
      const start = startRef.current;
      await fetchCatalog(initialBranchId, start.appliedQuery, start.page, start.perPage);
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

  // Mientras se abre la ficha de un código escaneado, la lista no se filtra por ese código.
  const [openingCode, setOpeningCode] = useState(false);
  useLiveSearch(
    searchInput.trim(),
    appliedQuery,
    () => {
      if (selectedBranchId === null) return;
      setAppliedQuery(searchInput.trim());
      void fetchCatalog(selectedBranchId, searchInput.trim(), 1, perPage, true);
    },
    !openingCode && selectedBranchId !== null,
  );

  /** Enter (o el lector) con un código abre su ficha; cualquier otro texto filtra la lista. */
  async function handleCatalogSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (selectedBranchId === null) return;
    const branchId = selectedBranchId;
    const term = searchInput.trim();
    if (term && !/\s/.test(term)) {
      setOpeningCode(true);
      try {
        const found = await findBranchProductByExactSku(branchId, term);
        setSearchInput(appliedQuery);
        setDetailProduct(found);
        return;
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 404) {
          setErrorMsg(err instanceof ApiError ? err.message : 'No se pudo buscar el código. Intenta de nuevo.');
          return;
        }
      } finally {
        setOpeningCode(false);
      }
    }
    setAppliedQuery(term);
    setPage(1);
    void fetchCatalog(branchId, term, 1, perPage);
  }

  async function handleCameraCode(code: string): Promise<ScanResult> {
    if (selectedBranchId === null) return { close: true };
    const found = await findScannedBranchProduct(selectedBranchId, code);
    if (!found) return { ok: false, message: notFoundMessage(code) };
    setDetailProduct(found);
    return { close: true };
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
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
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

          {/* CATÁLOGO PAGINADO (/api/catalog/products) */}
          <div className="mj-card">
            <div className="mj-card-header">
              <h2 className="mj-card-title">
                Productos en {activeBranch?.name ?? 'sucursal'}
                <span className="mj-inv-count">
                  {formatUnits(total)} {total === 1 ? 'producto' : 'productos'}
                </span>
              </h2>
            </div>

            <form className="mj-toolbar mj-inv-toolbar" onSubmit={handleCatalogSearchSubmit} noValidate>
              <div className="mj-toolbar-search mj-scan-field">
                <input
                  type="search"
                  className="mj-input"
                  placeholder="Escanea o busca por SKU, nombre, categoría o marca"
                  aria-label="Buscar productos en la sucursal"
                  maxLength={255}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
                <ScanButton title="Escanear un producto" onCode={handleCameraCode} />
              </div>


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
                  <table className="mj-table mj-stack-table mj-products-table mj-catalog-table">
                    <thead>
                      <tr>
                        <th>Producto</th>
                        <th>SKU</th>
                        <th>Se vende por</th>
                        <th>Precios</th>
                        <th>Stock</th>
                        <th style={{ textAlign: 'right' }}>
                          Acciones
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {products.map((p) => {
                        const thumbUrl = p.image_urls?.[0];
                        return (
                          <tr key={p.id}>
                            <td className="is-stack-title" data-label="">
                              <div className="mj-product-cell">
                                <div className="mj-row-thumb is-lg">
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
                                    <ImageIcon size={22} />
                                  )}
                                </div>
                                <div style={{ minWidth: 0 }}>
                                  <div className="mj-product-cell-name">{p.name}</div>
                                  <div className="mj-product-cell-meta">
                                    {[p.category, p.brand].filter(Boolean).join(' · ') || 'Sin categoría'}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td data-label="SKU">
                              <div>
                              <span className="mj-sku-pill" title={p.sku}>{p.sku}</span>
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

                            <td data-label="Precios" className="is-stack-prices">
                              <div className="mj-price-cell">
                                <dl className="mj-price-ladder">
                                  <dt>Público</dt>
                                  <dd className="is-retail">
                                    {p.retail_cents !== null && p.retail_cents > 0 ? (
                                      formatNullableCents(p.retail_cents, 'Sin precio')
                                    ) : (
                                      <span className="mj-badge mj-badge-danger">Sin precio público</span>
                                    )}
                                  </dd>
                                  <dd className="mj-price-ladder-note" />

                                  <dt>Mayor</dt>
                                  {p.wholesale_cents !== null && p.wholesale_cents > 0 ? (
                                    <>
                                      <dd>{formatCentsToBolivianos(p.wholesale_cents)}</dd>
                                      <dd className="mj-price-ladder-note">desde {p.wholesale_min_units ?? 3} u.</dd>
                                    </>
                                  ) : (
                                    <>
                                      <dd>
                                        <span className="mj-badge mj-badge-neutral">Mayorista sin configurar</span>
                                      </dd>
                                      <dd className="mj-price-ladder-note" />
                                    </>
                                  )}
                                </dl>
                              </div>
                            </td>

                            <td data-label="Stock">
                              <ProductAvailabilityBadge product={p} showHint />
                            </td>

                            <td className="is-stack-actions">
                              <div className="mj-row-actions">
                                <button
                                  type="button"
                                  className="mj-btn mj-btn-secondary mj-btn-sm"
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
