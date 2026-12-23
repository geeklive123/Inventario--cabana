import { useEffect, useState } from 'react';
import type { AdminProduct } from '../types/api';
import { resolveImageUrl } from '../utils/imageUrl';
import { AdminDialog } from './AdminDialog';
import { ImageIcon } from './Icons';

export function productPhotos(product: AdminProduct): string[] {
  return (product.image_urls ?? []).map(resolveImageUrl).filter((url): url is string => Boolean(url));
}

interface PhotoViewerProps {
  /** Productos con foto, en el orden de la tabla. */
  products: AdminProduct[];
  productId: number;
  onChange: (productId: number) => void;
  onClose: () => void;
}

/** Foto en grande con los datos para comparar; las flechas pasan de un producto a otro. */
export function PhotoViewer({ products, productId, onChange, onClose }: PhotoViewerProps) {
  const [photo, setPhoto] = useState({ productId, index: 0 });
  const [failed, setFailed] = useState<string | null>(null);
  const index = products.findIndex((p) => p.id === productId);
  const product = products[index];
  const previous = products[index - 1];
  const next = products[index + 1];

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.key === 'ArrowLeft' ? previous : e.key === 'ArrowRight' ? next : undefined;
      if (!target) return;
      e.preventDefault();
      onChange(target.id);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previous, next, onChange]);

  if (!product) return null;
  const photos = productPhotos(product);
  const photoIndex = photo.productId === product.id ? photo.index : 0;
  const url = photos[photoIndex];

  return (
    <AdminDialog titleId="photo-viewer-title" title={product.name} onClose={onClose} className="mj-photo-viewer">
      <p className="mj-photo-viewer-codes">
        <span className="mj-sku-pill">{product.sku}</span>
        {product.factory_code && <span>Código de fábrica: {product.factory_code}</span>}
      </p>
      <div className="mj-photo-viewer-stage">
        {url && failed !== url ? (
          <img key={url} src={url} alt={`Foto de ${product.name}`} onError={() => setFailed(url)} />
        ) : (
          <span>
            <ImageIcon size={26} /> No se pudo cargar la foto
          </span>
        )}
      </div>
      {photos.length > 1 && (
        <div className="mj-photo-viewer-thumbs">
          {photos.map((src, i) => (
            <button
              key={src}
              type="button"
              aria-label={`Ver foto ${i + 1} de ${photos.length}`}
              aria-pressed={i === photoIndex}
              onClick={() => setPhoto({ productId: product.id, index: i })}
            >
              <img src={src} alt="" />
            </button>
          ))}
        </div>
      )}
      {/* aria-disabled: con disabled el botón pierde el foco en el último producto y Esc deja de cerrar. */}
      <div className="mj-photo-viewer-nav">
        <button type="button" className="mj-btn mj-btn-ghost" aria-disabled={!previous} onClick={() => previous && onChange(previous.id)}>
          Anterior
        </button>
        <span>
          {index + 1} de {products.length} con foto en esta página
        </span>
        <button type="button" className="mj-btn mj-btn-ghost" aria-disabled={!next} onClick={() => next && onChange(next.id)}>
          Siguiente
        </button>
      </div>
    </AdminDialog>
  );
}
