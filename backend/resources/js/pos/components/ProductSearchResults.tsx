import { useEffect, useRef, useState } from 'react';
import type { BranchCatalogProduct } from '../types/api';
import { formatCentsToBolivianos } from '../utils/money';
import { ImageIcon } from './Icons';
import { ProductAvailabilityBadge } from './ProductBadges';

export function hasSellableStockAndPresentation(p: BranchCatalogProduct): boolean {
  return (
    p.stock_configured &&
    (p.stock_mode !== 'controlled' || (p.stock_units ?? 0) > 0) &&
    (p.sell_unit || p.sell_dozen || p.sell_box)
  );
}

export function isCompletelyUnpriced(p: BranchCatalogProduct): boolean {
  if (p.price_status !== undefined) {
    return p.price_status === 'unpriced';
  }
  return p.retail_cents === null && p.wholesale_cents === null;
}

export function canSellNow(p: BranchCatalogProduct): boolean {
  return (
    p.retail_cents !== null &&
    p.retail_cents > 0 &&
    p.stock_configured &&
    (p.stock_mode !== 'controlled' || (p.stock_units ?? 0) > 0)
  );
}

export function canSelectInPos(p: BranchCatalogProduct, canAssignPendingPrice = false): boolean {
  if (canSellNow(p)) return true;
  return canAssignPendingPrice && isCompletelyUnpriced(p) && hasSellableStockAndPresentation(p);
}

interface ProductSearchResultsProps {
  id: string;
  term: string;
  results: BranchCatalogProduct[];
  total: number;
  loading: boolean;
  /** Fila marcada con las flechas; -1 si ninguna. */
  highlighted: number;
  onPick: (product: BranchCatalogProduct) => void;
  canAssignPendingPrice?: boolean;
}

export const optionId = (listId: string, productId: number) => `${listId}-${productId}`;

/** Coincidencias de la búsqueda de Vender: flotan sobre el carrito, sin empujarlo hacia abajo. */
export function ProductSearchResults({
  id,
  term,
  results,
  total,
  loading,
  highlighted,
  onPick,
  canAssignPendingPrice = false,
}: ProductSearchResultsProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const [broken, setBroken] = useState<Record<number, boolean>>({});

  useEffect(() => {
    if (highlighted < 0) return;
    listRef.current?.children[highlighted]?.scrollIntoView?.({ block: 'nearest' });
  }, [highlighted]);

  return (
    <div className="cb-search-pop">
      <div className="cb-search-pop-head" role="status">
        {results.length > 0
          ? `Se ${total === 1 ? 'encontró 1 coincidencia' : `encontraron ${total} coincidencias`} para «${term}»${
              total > results.length ? `. Mostrando ${results.length}: escribe más para afinar.` : ''
            }`
          : loading
            ? 'Buscando…'
            : `No hay productos que coincidan con «${term}».`}
      </div>
      {results.length > 0 && (
        <ul id={id} ref={listRef} className="cb-search-list" role="listbox" aria-label="Productos encontrados">
          {results.map((p, i) => {
            const canPick = canSelectInPos(p, canAssignPendingPrice);
            const quickAssignable = !canSellNow(p) && canPick;
            const image = p.image_urls?.[0];
            // Si se encontró por otro de sus códigos, se muestra cuál.
            const needle = term.trim().toLowerCase();
            const otherCode = p.sku.toLowerCase().includes(needle)
              ? undefined
              : p.barcodes?.find((code) => code.toLowerCase().includes(needle));
            return (
              <li
                key={p.id}
                id={optionId(id, p.id)}
                role="option"
                aria-selected={i === highlighted}
                aria-disabled={!canPick || undefined}
                className={`cb-search-row ${i === highlighted ? 'is-active' : ''}`}
                // El foco sigue en el buscador: el próximo escaneo no se pierde.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (canPick) onPick(p);
                }}
              >
                <span className="cb-search-thumb">
                  {image && !broken[p.id] ? (
                    <img src={image} alt="" loading="lazy" onError={() => setBroken((prev) => ({ ...prev, [p.id]: true }))} />
                  ) : (
                    <ImageIcon size={18} />
                  )}
                </span>
                <span className="cb-search-main">
                  <span className="cb-search-name">{p.name}</span>
                  <span className="cb-search-meta">
                    <span className="mj-sku-pill">{p.sku}</span>
                    {otherCode && <span>Código: {otherCode}</span>}
                    {p.factory_code && p.factory_code !== p.sku && <span>Fáb: {p.factory_code}</span>}
                  </span>
                </span>
                <span className="cb-search-price">
                  {p.retail_cents !== null && p.retail_cents > 0 ? (
                    <>
                      <strong>{formatCentsToBolivianos(p.retail_cents)}</strong>
                      {p.wholesale_cents !== null &&
                        p.wholesale_cents > 0 &&
                        p.wholesale_cents < p.retail_cents && (
                          <span>
                            {formatCentsToBolivianos(p.wholesale_cents)} desde {p.wholesale_min_units ?? 3} u.
                          </span>
                        )}
                    </>
                  ) : quickAssignable ? (
                    <span className="mj-badge mj-badge-warning">Sin precio · Asignar USD</span>
                  ) : (
                    <span className="mj-badge mj-badge-danger">Sin precio</span>
                  )}
                </span>
                <span className="cb-search-stock">
                  <ProductAvailabilityBadge product={p} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
