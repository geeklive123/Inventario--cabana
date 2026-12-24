import { useEffect, useRef, useState } from 'react';
import { listBranchCatalogProducts } from '../api/client';
import { ApiError } from '../api/errors';
import type { BranchCatalogProduct, PosCartLineInput, ProductPresentation, QuoteResponse } from '../types/api';
import { formatCentsToBolivianos } from '../utils/money';
import { MinusIcon, PlusIcon } from './Icons';
import { hasSellableStockAndPresentation } from './ProductSearchResults';

const SEARCH_DELAY_MS = 250;
const MAX_QUANTITY = 9999;

export interface ExchangeItem extends PosCartLineInput {
  name: string;
  options: { value: ProductPresentation; label: string }[];
}

export const exchangeKey = (item: Pick<ExchangeItem, 'sku' | 'presentation'>) => `${item.sku}|${item.presentation}`;

function toItem(product: BranchCatalogProduct): ExchangeItem {
  const options: ExchangeItem['options'] = [];
  if (product.sell_unit) options.push({ value: 'unit', label: 'Unidad' });
  if (product.sell_dozen) options.push({ value: 'dozen', label: 'Docena' });
  if (product.sell_box) options.push({ value: 'box', label: `Caja de ${product.units_per_box ?? '?'}` });
  return {
    sku: product.sku,
    name: product.name,
    presentation: options[0].value,
    quantity: 1,
    apply_discount: false,
    options,
  };
}

interface ExchangePickerProps {
  branchId: number;
  items: ExchangeItem[];
  quote: QuoteResponse | null;
  disabled: boolean;
  onChange: (items: ExchangeItem[]) => void;
}

/** Productos que el cliente se lleva en un cambio. Los precios los pone el servidor al cotizar. */
export function ExchangePicker({ branchId, items, quote, disabled, onChange }: ExchangePickerProps) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<BranchCatalogProduct[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const requestRef = useRef(0);
  const term = text.trim();

  async function search(value: string, scanned = false) {
    const request = ++requestRef.current;
    try {
      const page = await listBranchCatalogProducts({ branchId, q: value, perPage: 8, availableFirst: true });
      if (request !== requestRef.current) return;
      const exact = scanned ? page.data.find((p) => p.sku === value || p.barcodes?.includes(value)) : undefined;
      if (exact) {
        add(exact);
        return;
      }
      setResults(page.data);
      setNote(page.data.length === 0 ? `No hay productos que coincidan con «${value}».` : null);
    } catch (err) {
      if (request !== requestRef.current) return;
      setNote(err instanceof ApiError ? err.message : 'No se pudo buscar el producto.');
    }
  }

  useEffect(() => {
    if (!term) return;
    const timer = window.setTimeout(() => void search(term), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, branchId]);

  function reset() {
    requestRef.current += 1;
    setText('');
    setResults([]);
    setNote(null);
  }

  function add(product: BranchCatalogProduct) {
    if (!hasSellableStockAndPresentation(product)) {
      setNote(`${product.name} no tiene stock para entregar.`);
      return;
    }
    reset();
    const item = toItem(product);
    const found = items.find((i) => exchangeKey(i) === exchangeKey(item));
    onChange(
      found
        ? items.map((i) => (i === found ? { ...i, quantity: Math.min(MAX_QUANTITY, i.quantity + 1) } : i))
        : [...items, item],
    );
  }

  function patch(target: ExchangeItem, change: Partial<ExchangeItem>) {
    const next = { ...target, ...change };
    // El descuento va por producto; dos filas con la misma presentación se confundirían.
    if (exchangeKey(next) !== exchangeKey(target) && items.some((i) => exchangeKey(i) === exchangeKey(next))) return;
    onChange(items.map((i) => (i === target ? next : i)));
  }

  const setQuantity = (item: ExchangeItem, value: number) =>
    patch(item, { quantity: Math.max(1, Math.min(MAX_QUANTITY, Number.isFinite(value) ? Math.trunc(value) : 1)) });

  return (
    <div className="mj-field">
      <label className="mj-label" htmlFor="exchange-search">
        Qué se lleva el cliente
      </label>
      <input
        id="exchange-search"
        className="mj-input"
        placeholder="Escanea el SKU o escribe el nombre"
        autoComplete="off"
        maxLength={255}
        value={text}
        disabled={disabled}
        onChange={(event) => {
          requestRef.current += 1;
          setText(event.target.value);
          setNote(null);
          if (!event.target.value.trim()) setResults([]);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          // Dentro del formulario, Enter del lector no debe registrar el cambio.
          event.preventDefault();
          if (term) void search(term, true);
        }}
      />
      {note && (
        <span className="mj-field-error" role="alert">
          {note}
        </span>
      )}
      {results.length > 0 && (
        <ul className="mj-receipt-results" aria-label="Productos encontrados">
          {results.map((p) => (
            <li key={p.id}>
              <button type="button" disabled={disabled || !hasSellableStockAndPresentation(p)} onClick={() => add(p)}>
                {p.image_urls?.[0] ? (
                  <img src={p.image_urls[0]} alt="" loading="lazy" />
                ) : (
                  <span className="mj-receipt-thumb-empty" aria-hidden="true" />
                )}
                <span className="mj-receipt-result-name">{p.name}</span>
                <span className="mj-sku-pill">{p.sku}</span>
                <span className="mj-lookup-stock">
                  {p.retail_cents === null ? 'Sin precio' : formatCentsToBolivianos(p.retail_cents)} ·{' '}
                  {p.stock_mode === 'unlimited' ? p.stock_label : `${p.stock_units ?? 0} u.`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {items.length > 0 && (
        <ul className="cb-return-lines" aria-label="Productos que se lleva">
          {items.map((item) => {
            // Un mismo producto puede venir en varias líneas: lo ya pagado y las unidades de más.
            const priced = quote?.lines.filter((l) => l.sku === item.sku) ?? [];
            const paidUnits = priced.reduce((sum, l) => sum + (l.paid_price ? l.units : 0), 0);
            const extraUnits = priced.reduce((sum, l) => sum + (l.paid_price ? 0 : l.units), 0);
            const first = items.find((i) => i.sku === item.sku) === item;
            return (
              <li key={exchangeKey(item)}>
                <div className="cb-return-name">
                  <strong>{item.name}</strong>
                  <span className="cb-muted-sm">{item.sku}</span>
                  {first && paidUnits > 0 && (
                    <span className="cb-muted-sm">
                      {extraUnits === 0
                        ? 'Mismo producto: respeta el precio que ya pagó.'
                        : `${paidUnits} u. al precio que ya pagó y ${extraUnits} u. a precio actual.`}
                    </span>
                  )}
                </div>
                {item.options.length > 1 && (
                  <select
                    className="mj-select cb-exchange-presentation"
                    aria-label={`Presentación de ${item.name}`}
                    value={item.presentation}
                    disabled={disabled}
                    onChange={(event) => patch(item, { presentation: event.target.value as ProductPresentation })}
                  >
                    {item.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                )}
                <div className="cb-return-stepper">
                  <button
                    type="button"
                    className="mj-btn mj-btn-secondary mj-btn-sm"
                    aria-label={item.quantity === 1 ? `Quitar ${item.name}` : `Llevar uno menos de ${item.name}`}
                    disabled={disabled}
                    onClick={() =>
                      item.quantity === 1
                        ? onChange(items.filter((i) => i !== item))
                        : setQuantity(item, item.quantity - 1)
                    }
                  >
                    <MinusIcon size={16} />
                  </button>
                  <input
                    className="mj-input"
                    inputMode="numeric"
                    aria-label={`Cantidad que se lleva de ${item.name}`}
                    value={item.quantity}
                    disabled={disabled}
                    onFocus={(event) => event.target.select()}
                    onChange={(event) => setQuantity(item, Number(event.target.value.replace(/\D/g, '')))}
                  />
                  <button
                    type="button"
                    className="mj-btn mj-btn-secondary mj-btn-sm"
                    aria-label={`Llevar uno más de ${item.name}`}
                    disabled={disabled || item.quantity >= MAX_QUANTITY}
                    onClick={() => setQuantity(item, item.quantity + 1)}
                  >
                    <PlusIcon size={16} />
                  </button>
                </div>
                {/* El servidor agrupa por producto: el importe se muestra una sola vez. */}
                <strong className="mj-money cb-return-amount">
                  {first && priced.length > 0
                    ? formatCentsToBolivianos(priced.reduce((sum, l) => sum + l.subtotal_cents, 0))
                    : ''}
                </strong>
                {/* El descuento solo rige para lo que va a precio actual. */}
                {first && (paidUnits === 0 || extraUnits > 0) && (
                  <label className="cb-return-damaged">
                    <input
                      type="checkbox"
                      checked={item.apply_discount ?? false}
                      disabled={disabled}
                      onChange={(event) => patch(item, { apply_discount: event.target.checked })}
                    />
                    <span>Aplicar descuento del 10%</span>
                  </label>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
