import { useState } from 'react';
import { XIcon } from './AdminIcons';
import { ScanButton } from './ScanButton';

export const MAX_BARCODES = 30;

/** Suma un código a la lista, o devuelve por qué no se puede. */
export function addBarcode(codes: string[], raw: string, sku: string): { codes: string[]; error: string | null } {
  const code = raw.trim();
  if (!code) return { codes, error: null };
  const same = (other: string) => other.trim().toLowerCase() === code.toLowerCase();
  if (same(sku)) return { codes, error: `${code} ya es el SKU de este producto.` };
  if (codes.some(same)) return { codes, error: `${code} ya está en la lista.` };
  if (codes.length >= MAX_BARCODES) return { codes, error: `Puedes guardar hasta ${MAX_BARCODES} códigos por producto.` };
  return { codes: [...codes, code], error: null };
}

interface BarcodesFieldProps {
  codes: string[];
  /** Lo escrito que todavía no se agregó: al guardar el producto también cuenta. */
  draft: string;
  sku: string;
  disabled?: boolean;
  invalid?: boolean;
  onChange: (codes: string[], draft: string) => void;
}

/** Otros códigos del mismo producto. El lector termina con Enter: cada lectura agrega uno y deja listo el siguiente. */
export function BarcodesField({ codes, draft, sku, disabled = false, invalid = false, onChange }: BarcodesFieldProps) {
  const [error, setError] = useState<string | null>(null);

  function add(raw: string): string | null {
    const result = addBarcode(codes, raw, sku);
    setError(result.error);
    onChange(result.codes, '');
    return result.error;
  }

  return (
    <div className="mj-field">
      <label className="mj-label" htmlFor="prod-barcodes">
        Otros códigos de barras
      </label>
      <div className="mj-barcodes-add">
        <div className="mj-scan-field">
          <input
            id="prod-barcodes"
            type="text"
            className={`mj-input ${invalid ? 'has-error' : ''}`}
            placeholder="Escanea o escribe un código"
            value={draft}
            maxLength={255}
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            aria-describedby="prod-barcodes-hint"
            onChange={(e) => {
              setError(null);
              onChange(codes, e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              // El Enter del lector agrega el código; no guarda el producto.
              e.preventDefault();
              add(draft);
            }}
          />
          <ScanButton
            title="Escanear otro código"
            disabled={disabled}
            onCode={async (code) => {
              const message = add(code);
              return message ? { ok: false, message } : { close: true };
            }}
          />
        </div>
        <button type="button" className="mj-btn mj-btn-secondary" disabled={disabled || !draft.trim()} onClick={() => add(draft)}>
          Agregar código
        </button>
      </div>
      {codes.length > 0 && (
        <ul className="mj-barcodes-list" aria-label="Otros códigos de barras">
          {codes.map((code) => (
            <li key={code} className="mj-sku-pill">
              <span>{code}</span>
              <button
                type="button"
                aria-label={`Quitar código ${code}`}
                disabled={disabled}
                onClick={() => onChange(codes.filter((c) => c !== code), draft)}
              >
                <XIcon size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <span className="mj-field-error" role="alert">
          {error}
        </span>
      )}
      <span id="prod-barcodes-hint" className="mj-field-hint">
        Para variantes del mismo producto (otro color o diseño) con igual precio y stock.
      </span>
    </div>
  );
}
