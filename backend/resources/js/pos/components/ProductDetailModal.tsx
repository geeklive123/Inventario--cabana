import { useEffect, useState } from 'react';
import { useDialog } from '../hooks/useDialog';
import type { AdminProduct, BranchCatalogProduct } from '../types/api';
import { resolveImageUrl } from '../utils/imageUrl';
import { formatCentsToBolivianos, formatNullableCents } from '../utils/money';
import { formatUsdCents } from '../utils/usdPricing';
import { CameraIcon, EditIcon, ExternalIcon, XIcon } from './AdminIcons';
import { ImageIcon } from './Icons';
import { ProductAvailabilityBadge, ProductPresentationsBadges } from './ProductBadges';

interface ProductDetailModalProps {
  product: BranchCatalogProduct | AdminProduct | null;
  branchName?: string;
  isAdminView?: boolean;
  onClose: () => void;
  onEditProduct?: (productId: number) => void;
}

function hasAvailability(
  p: BranchCatalogProduct | AdminProduct,
): p is BranchCatalogProduct {
  return 'stock_configured' in p;
}

function hasAdminCost(p: BranchCatalogProduct | AdminProduct): p is AdminProduct {
  return 'cost_cents' in p;
}

export function ProductDetailModal(props: ProductDetailModalProps) {
  if (!props.product) return null;
  return <ProductDetailDialog {...props} product={props.product} />;
}

function ProductDetailDialog({
  product,
  branchName,
  isAdminView = false,
  onClose,
  onEditProduct,
}: ProductDetailModalProps & { product: BranchCatalogProduct | AdminProduct }) {
  const [selectedImageIdx, setSelectedImageIdx] = useState(0);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const dialogRef = useDialog<HTMLDivElement>({ onClose });

  useEffect(() => {
    setSelectedImageIdx(0);
    setFailedUrls({});
  }, [product]);

  const images = (product.image_urls ?? [])
    .map((url) => resolveImageUrl(url))
    .filter((url): url is string => Boolean(url));
  const activeUrl = images[selectedImageIdx] ?? null;
  const showCost = isAdminView && hasAdminCost(product);

  return (
    <div
      className="mj-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-product-detail-title"
    >
      <div className="mj-modal mj-modal-lg mj-product-detail" ref={dialogRef}>
        <div className="mj-modal-header">
          <div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <span className="mj-sku-pill" title={product.sku}>
                {product.sku}
              </span>
              {typeof product.active === 'boolean' && (
                <span
                  className={`mj-badge ${product.active ? 'mj-badge-success' : 'mj-badge-neutral'}`}
                >
                  <span className={`mj-dot ${product.active ? '' : 'is-hollow'}`} aria-hidden="true" />
                  {product.active ? 'Activo' : 'Inactivo'}
                </span>
              )}
              {branchName && <span className="mj-badge mj-badge-info">{branchName}</span>}
            </div>
            <h2
              id="modal-product-detail-title"
              className="mj-modal-title"
              style={{ marginTop: 8 }}
            >
              {product.name}
            </h2>
          </div>

          <button
            type="button"
            className="mj-banner-close"
            onClick={onClose}
            aria-label="Cerrar ficha de producto"
          >
            <XIcon />
          </button>
        </div>

        <div className="mj-detail-grid">
          <div className="mj-detail-box">
            <div className="mj-detail-box-label">Código de fábrica</div>
            <div className="mj-detail-box-value">
              {product.factory_code || (
                <span style={{ color: 'var(--mj-ink-muted)', fontWeight: 600 }}>
                  No registrado
                </span>
              )}
            </div>
          </div>

          {(product.barcodes?.length ?? 0) > 0 && (
            <div className="mj-detail-box">
              <div className="mj-detail-box-label">Otros códigos de barras</div>
              <div className="mj-detail-box-value">{product.barcodes?.join(', ')}</div>
            </div>
          )}

          <div className="mj-detail-box">
            <div className="mj-detail-box-label">Categoría</div>
            <div className="mj-detail-box-value">
              {product.category || (
                <span style={{ color: 'var(--mj-ink-muted)', fontWeight: 600 }}>
                  Sin categoría
                </span>
              )}
            </div>
          </div>

          <div className="mj-detail-box">
            <div className="mj-detail-box-label">Marca</div>
            <div className="mj-detail-box-value">
              {product.brand || (
                <span style={{ color: 'var(--mj-ink-muted)', fontWeight: 600 }}>Sin marca</span>
              )}
            </div>
          </div>

          {hasAvailability(product) && (
            <div className="mj-detail-box">
              <div className="mj-detail-box-label">Disponibilidad</div>
              <div style={{ marginTop: 6 }}>
                <ProductAvailabilityBadge product={product} showHint />
              </div>
            </div>
          )}
        </div>

        <div className="mj-detail-grid">
          <div className="mj-detail-box mj-price-box">
            <div className="mj-detail-box-label">
              Precio público
              {(product.wholesale_min_units ?? 3) > 1
                ? ` · 1 a ${(product.wholesale_min_units ?? 3) - 1} u.`
                : ''}
            </div>
            <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
              {formatNullableCents(product.retail_cents, 'Sin precio')}
            </div>
            {showCost && product.retail_usd_cents !== undefined && product.retail_usd_cents !== null && (
              <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)', marginTop: 3 }}>
                Base: {formatUsdCents(product.retail_usd_cents)}
              </div>
            )}
          </div>

          <div className="mj-detail-box mj-price-box is-wholesale">
            <div className="mj-detail-box-label">
              <span className="mj-badge mj-badge-wholesale">Mayorista</span> desde{' '}
              {product.wholesale_min_units ?? 3} u.
            </div>
            <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
              {formatNullableCents(product.wholesale_cents, 'Sin precio')}
            </div>
            {showCost && product.wholesale_usd_cents !== undefined && product.wholesale_usd_cents !== null && (
              <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)', marginTop: 3 }}>
                Base: {formatUsdCents(product.wholesale_usd_cents)}
              </div>
            )}
          </div>

          {showCost && (
            <div className="mj-detail-box mj-price-box">
              <div className="mj-detail-box-label">Costo de compra</div>
              <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
                {product.cost_cents !== null ? (
                  formatCentsToBolivianos(product.cost_cents)
                ) : (
                  <span style={{ color: 'var(--mj-ink-muted)', fontWeight: 600, fontSize: 15 }}>
                    No registrado
                  </span>
                )}
              </div>
              {product.cost_usd_cents !== undefined && product.cost_usd_cents !== null && (
                <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)', marginTop: 3 }}>
                  Base: {formatUsdCents(product.cost_usd_cents)}
                </div>
              )}
            </div>
          )}
        </div>

        {/* PRESENTACIONES */}
        <div className="mj-detail-box" style={{ marginBottom: 14 }}>
          <div className="mj-detail-box-label" style={{ marginBottom: 6 }}>
            Se vende por
          </div>
          <ProductPresentationsBadges product={product} />
        </div>

        {/* DESCRIPCIÓN */}
        <div className="mj-detail-box" style={{ marginBottom: 14 }}>
          <div className="mj-detail-box-label">Descripción</div>
          <p
            style={{
              margin: '6px 0 0',
              fontSize: 14,
              color: product.description ? 'var(--mj-ink)' : 'var(--mj-ink-muted)',
              whiteSpace: 'pre-wrap',
            }}
          >
            {product.description || 'Sin descripción.'}
          </p>
        </div>

        <div>
          <div className="mj-detail-box-label">Fotos{images.length > 0 ? ` (${images.length})` : ''}</div>
          {images.length === 0 ? (
            <div className="mj-detail-box mj-photo-empty">
              <ImageIcon size={22} />
              <span>Sin foto todavía.</span>
              {onEditProduct && (
                <button
                  type="button"
                  className="mj-btn mj-btn-secondary mj-btn-sm"
                  onClick={() => {
                    const id = product.id;
                    onClose();
                    onEditProduct(id);
                  }}
                >
                  <CameraIcon />
                  <span>Agregar foto</span>
                </button>
              )}
            </div>
          ) : (
            <div className="mj-gallery-stage">
              {activeUrl && (
                <div className="mj-gallery-main">
                  {!failedUrls[activeUrl] ? (
                    <img
                      src={activeUrl}
                      alt={`${product.name}, foto ${selectedImageIdx + 1}`}
                      onError={() => setFailedUrls((prev) => ({ ...prev, [activeUrl]: true }))}
                    />
                  ) : (
                    <div
                      style={{
                        textAlign: 'center',
                        padding: 16,
                        color: 'var(--mj-ink-secondary)',
                        fontSize: 13,
                      }}
                    >
                      <ImageIcon size={26} />
                      <div style={{ marginTop: 6, fontWeight: 700 }}>No se pudo cargar esta foto</div>
                    </div>
                  )}
                </div>
              )}

              {images.length > 1 && (
                <div className="mj-gallery-thumbs">
                  {images.map((url, idx) => (
                    <button
                      key={`${url}-${idx}`}
                      type="button"
                      className={`mj-gallery-thumb-btn ${idx === selectedImageIdx ? 'is-active' : ''}`}
                      onClick={() => setSelectedImageIdx(idx)}
                      aria-label={`Ver foto ${idx + 1}`}
                    >
                      Foto {idx + 1}
                    </button>
                  ))}
                </div>
              )}

              {activeUrl && (
                <div style={{ marginTop: 8, fontSize: 12.5 }}>
                  <a
                    href={activeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mj-inline-link"
                  >
                    <ExternalIcon />
                    <span>Abrir foto en otra pestaña</span>
                  </a>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="mj-modal-footer is-sticky">
          {onEditProduct && (
            <button
              type="button"
              className="mj-btn mj-btn-secondary"
              onClick={() => {
                const id = product.id;
                onClose();
                onEditProduct(id);
              }}
            >
              <EditIcon />
              <span>Editar producto</span>
            </button>
          )}
          <button type="button" className="mj-btn mj-btn-primary" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
