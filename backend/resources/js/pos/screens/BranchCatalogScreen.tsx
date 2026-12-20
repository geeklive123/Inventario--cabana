import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  findBranchProductByExactSku,
  listAssignedBranches,
  listBranchCatalogProducts,
} from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  BarcodeIcon,
  BranchIcon,
  ImageIcon,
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
import { formatCentsToBolivianos } from '../utils/money';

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

      if (assigned.length > 1) {
        setSelectedBranchId(null);
        setProducts([]);
        setErrorMsg('Hay varias sucursales asignadas; selecciona una y solicita su revisión al administrador.');
        return;
      }

      const ws = workstationRef.current;
      const initialBranchId =
        ws && assigned.some((b) => b.id === ws.branchId) ? ws.branchId : assigned[0].id;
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
    if (exactSkuInput.length === 0) {
      setExactError('Ingresa o escanea un SKU exacto para consultar.');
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
            `No se encontró ningún producto activo con el SKU exacto «${exactSkuInput}» en ${activeBranch?.name ?? 'esta sucursal'} (404).`,
          );
        } else {
          setExactError(err.message);
        }
      } else {
        setExactError('No fue posible realizar la búsqueda por SKU exacto.');
      }
    } finally {
      setSearchingExact(false);
    }
  }

  return (
    <div>
      <div className="mj-page-header">
        <div>
          <div className="mj-page-eyebrow">Operación · Catálogo por tienda</div>
          <h1 className="mj-page-title">Productos por sucursal</h1>
          <p className="mj-page-subtitle">
            Consulta productos activos, precios al público y mayorista, presentaciones y
            disponibilidad en tus sucursales asignadas.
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
              <span>Ir a alta/edición (Admin)</span>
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
          <h3>No tienes sucursales asignadas para consultar catálogo</h3>
          {isAdmin ? (
            <>
              <p>
                La consulta de disponibilidad por sucursal verifica que tu usuario esté asignado a
                la tienda. Puedes asignarte sucursales o gestionar el catálogo maestro desde
                Administración.
              </p>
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
              Solicita al administrador que asigne tu cuenta a tu sucursal de trabajo para consultar
              precios y existencias.
            </p>
          )}
        </div>
      ) : (
        <>
          {/* SELECTOR DE SUCURSAL */}
          <div className="mj-branch-tabs" role="tablist" aria-label="Sucursales autorizadas" style={{ display: branches.length === 1 ? 'none' : undefined }}>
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
                <span>Consulta por SKU exacto (lector o código íntegro)</span>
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
                  placeholder="Ej. DEMO-001, DEMO-002 o código con ceros iniciales (001A)..."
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
                <span>{searchingExact ? 'Buscando SKU...' : 'Consultar SKU exacto'}</span>
              </button>
            </form>
            <p className="mj-field-hint" style={{ margin: '8px 0 0' }}>
              Conserva letras, ceros a la izquierda y espacios sin transformar el código.
            </p>
          </div>

          {/* CATÁLOGO PAGINADO (/api/catalog/products) */}
          <div className="mj-card">
            <div className="mj-card-header">
              <h2 className="mj-card-title">
                Catálogo activo en {activeBranch?.name ?? 'sucursal'} ({total})
              </h2>
            </div>

            <form className="mj-toolbar" onSubmit={handleCatalogSearchSubmit} noValidate>
              <div className="mj-toolbar-search">
                <input
                  type="search"
                  className="mj-input"
                  placeholder="Buscar por SKU, nombre, código de fábrica, categoría o marca..."
                  aria-label="Buscar productos en la sucursal"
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
                style={{ width: 'auto', minWidth: 135 }}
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
                <p>Cargando productos de {activeBranch?.name}...</p>
              </div>
            ) : products.length === 0 ? (
              <div className="mj-empty-state">
                <PackageIcon size={28} />
                <h3>No se encontraron productos activos</h3>
                <p>
                  {appliedQuery
                    ? `No hay coincidencias para «${appliedQuery}» en esta sucursal.`
                    : 'Aún no hay productos activos para mostrar.'}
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
                        <th>Presentaciones</th>
                        <th>Público / Mayorista (3+)</th>
                        <th>Disponibilidad</th>
                        <th style={{ textAlign: 'right' }}>Detalle</th>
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
                              <ProductPresentationsBadges product={p} />
                            </td>

                            <td>
                              <div style={{ fontWeight: 800, color: 'var(--mj-ink)' }}>
                                {formatCentsToBolivianos(p.retail_cents)}
                              </div>
                              <div style={{ fontSize: 12.5, color: 'var(--mj-teal-ink)', fontWeight: 700 }}>
                                Mayorista: {formatCentsToBolivianos(p.wholesale_cents)}
                              </div>
                            </td>

                            <td>
                              <ProductAvailabilityBadge product={p} showHint />
                            </td>

                            <td style={{ textAlign: 'right' }}>
                              <div className="mj-row-actions">
                                <button
                                  type="button"
                                  className="mj-btn mj-btn-ghost mj-btn-sm"
                                  onClick={() => setDetailProduct(p)}
                                >
                                  Ver ficha
                                </button>
                                {onOpenProductInventory && activeBranch && (
                                  <button
                                    type="button"
                                    className="mj-btn mj-btn-secondary mj-btn-sm"
                                    onClick={() => onOpenProductInventory(activeBranch.id, p)}
                                  >
                                    Kárdex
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
                    Mostrando página <strong>{page}</strong> de <strong>{lastPage}</strong> ({total}{' '}
                    {total === 1 ? 'producto activo' : 'productos activos'})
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
