import { useEffect, useState } from 'react';
import type { AdminProduct, BranchCatalogProduct } from '../types/api';
import { formatCentsToBolivianos } from '../utils/money';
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

export function ProductDetailModal({
  product,
  branchName,
  isAdminView = false,
  onClose,
  onEditProduct,
}: ProductDetailModalProps) {
  const [selectedImageIdx, setSelectedImageIdx] = useState(0);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSelectedImageIdx(0);
    setFailedUrls({});
  }, [product]);

  if (!product) return null;

  const images = product.image_urls ?? [];
  const activeUrl = images[selectedImageIdx] ?? null;
  const showCost = isAdminView && hasAdminCost(product);

  return (
    <div
      className="mj-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-product-detail-title"
    >
      <div className="mj-modal mj-modal-lg">
        <div className="mj-modal-header">
          <div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <span className="mj-sku-pill" title="SKU exacto">
                SKU: {product.sku}
              </span>
              {typeof product.active === 'boolean' && (
                <span className={`mj-badge ${product.active ? 'mj-badge-teal' : 'mj-badge-red'}`}>
                  {product.active ? '● Activo' : '○ Inactivo'}
                </span>
              )}
              {branchName && (
                <span className="mj-badge mj-badge-purple">Sucursal: {branchName}</span>
              )}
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
            ✕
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

        {/* PRECIOS Y COSTO (costo exclusivo para rol admin) */}
        <div className="mj-detail-grid">
          <div
            className="mj-detail-box"
            style={{ background: 'var(--mj-purple-soft)', borderColor: 'var(--mj-purple-border)' }}
          >
            <div className="mj-detail-box-label" style={{ color: 'var(--mj-purple)' }}>
              Precio al público (1–2 u.)
            </div>
            <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
              {formatCentsToBolivianos(product.retail_cents)}
            </div>
          </div>

          <div
            className="mj-detail-box"
            style={{ background: 'var(--mj-teal-soft)', borderColor: '#a7f3d0' }}
          >
            <div className="mj-detail-box-label" style={{ color: 'var(--mj-teal-ink)' }}>
              Precio mayorista (3+ u. mismo SKU)
            </div>
            <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
              {formatCentsToBolivianos(product.wholesale_cents)}
            </div>
          </div>

          {showCost && (
            <div
              className="mj-detail-box"
              style={{ background: 'var(--mj-gold-soft)', borderColor: '#fde68a' }}
            >
              <div className="mj-detail-box-label" style={{ color: 'var(--mj-gold-ink)' }}>
                Costo (solo admin)
              </div>
              <div className="mj-detail-box-value" style={{ fontSize: 19 }}>
                {product.cost_cents !== null
                  ? formatCentsToBolivianos(product.cost_cents)
                  : 'No registrado'}
              </div>
            </div>
          )}
        </div>

        {/* PRESENTACIONES */}
        <div className="mj-detail-box" style={{ marginBottom: 14 }}>
          <div className="mj-detail-box-label" style={{ marginBottom: 6 }}>
            Presentaciones habilitadas para venta
          </div>
          <ProductPresentationsBadges product={product} />
          <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)', marginTop: 6 }}>
            Unidad = 1 u. · Docena = 12 u.
            {product.sell_box && product.units_per_box
              ? ` · Caja = ${product.units_per_box} unidades por caja.`
              : ''}
          </div>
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
            {product.description || 'Sin descripción registrada para este producto.'}
          </p>
        </div>

        {/* IMÁGENES DE REFERENCIA */}
        <div>
          <div className="mj-detail-box-label">
            Imágenes de referencia ({images.length})
          </div>
          {images.length === 0 ? (
            <div
              className="mj-detail-box"
              style={{
                marginTop: 6,
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                color: 'var(--mj-ink-muted)',
                fontSize: 13.5,
              }}
            >
              <ImageIcon size={18} />
              <span>Este producto no tiene URLs de imagen asociadas.</span>
            </div>
          ) : (
            <div className="mj-gallery-stage">
              {activeUrl && (
                <div className="mj-gallery-main">
                  {!failedUrls[activeUrl] ? (
                    <img
                      src={activeUrl}
                      alt={`${product.name} — Imagen ${selectedImageIdx + 1}`}
                      onError={() =>
                        setFailedUrls((prev) => ({ ...prev, [activeUrl]: true }))
                      }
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
                      <div style={{ marginTop: 6, fontWeight: 700 }}>
                        Vista previa remota no disponible
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)', wordBreak: 'break-all' }}>
                        Referencia guardada: {activeUrl}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="mj-gallery-thumbs">
                {images.map((url, idx) => (
                  <button
                    key={`${url}-${idx}`}
                    type="button"
                    className={`mj-gallery-thumb-btn ${idx === selectedImageIdx ? 'is-active' : ''}`}
                    onClick={() => setSelectedImageIdx(idx)}
                  >
                    Imagen {idx + 1}
                  </button>
                ))}
              </div>

              {activeUrl && (
                <div style={{ marginTop: 8, fontSize: 12, wordBreak: 'break-all' }}>
                  <a
                    href={activeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: 'var(--mj-purple)', fontWeight: 700 }}
                  >
                    Abrir referencia original ↗ ({activeUrl})
                  </a>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="mj-modal-footer">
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
              Editar producto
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
