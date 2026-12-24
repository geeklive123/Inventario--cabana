import { useRef, useState } from 'react';
import { listAdminProducts } from '../api/client';
import { ApiError } from '../api/errors';
import type { AdminProduct } from '../types/api';
import { formatUnits } from '../utils/money';
import { SearchIcon } from './Icons';

interface ProductLookupProps {
  id: string;
  label: string;
  /** Sucursal cuyo stock se muestra en los resultados. */
  branchId: number;
  disabled?: boolean;
  onPick: (product: AdminProduct) => void;
}

/** Escanear un SKU elige el producto directo; escribir un nombre muestra coincidencias. */
export function ProductLookup({ id, label, branchId, disabled = false, onPick }: ProductLookupProps) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<AdminProduct[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function pick(product: AdminProduct) {
    setText('');
    setResults([]);
    setError(null);
    onPick(product);
  }

  async function search(event: React.FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    const term = text.trim();
    if (!term || searching) return;
    setSearching(true);
    setError(null);
    try {
      const page = await listAdminProducts({ q: term, perPage: 20, branchId });
      const exact = page.data.find((p) => p.sku === term || p.barcodes?.includes(term));
      if (exact) pick(exact);
      else {
        setResults(page.data);
        if (page.data.length === 0) setError(`No hay productos que coincidan con «${term}».`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo buscar el producto.');
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="mj-field">
      <label className="mj-label" htmlFor={id}>
        {label}
      </label>
      <form className="mj-receipt-lookup" onSubmit={(e) => void search(e)}>
        <input
          id={id}
          ref={inputRef}
          className="mj-input"
          placeholder="Escanea el SKU o escribe el nombre"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
            if (!e.target.value.trim()) setResults([]);
          }}
          disabled={disabled}
          autoComplete="off"
          maxLength={255}
          enterKeyHint="search"
        />
        <button type="submit" className="mj-btn mj-btn-secondary" disabled={disabled || searching || !text.trim()}>
          <SearchIcon size={16} />
          <span>{searching ? 'Buscando…' : 'Buscar'}</span>
        </button>
      </form>
      {error && (
        <span className="mj-field-error" role="alert">
          {error}
        </span>
      )}
      {results.length > 0 && (
        <ul className="mj-receipt-results" aria-label="Resultados de búsqueda">
          {results.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => pick(p)}>
                {p.image_urls[0] ? (
                  <img src={p.image_urls[0]} alt="" loading="lazy" />
                ) : (
                  <span className="mj-receipt-thumb-empty" aria-hidden="true" />
                )}
                <span className="mj-receipt-result-name">{p.name}</span>
                <span className="mj-sku-pill">{p.sku}</span>
                <span className="mj-lookup-stock">
                  {p.stock?.units != null ? `${formatUnits(p.stock.units)} u.` : (p.stock?.label ?? '')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
