import { useState, type InputHTMLAttributes } from 'react';
import { centsToDecimalInput } from '../utils/money';
import type { ResolvedPrice } from '../utils/unitPricing';
import { RefreshIcon } from './Icons';

interface BsPriceInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  label: string;
  /** Texto escrito a mano; vacío = automático. */
  fixed: string;
  price: ResolvedPrice;
  onFixedChange: (text: string) => void;
}

/** Precio en Bs que se calcula solo, pero se puede escribir encima para fijarlo a mano. */
export function BsPriceInput({ label, fixed, price, onFixedChange, className = '', disabled, ...rest }: BsPriceInputProps) {
  // Mientras se borra para escribir otro monto el campo queda vacío; al salir vuelve el calculado.
  const [clearing, setClearing] = useState(false);
  const isFixed = fixed !== '';
  return (
    <span className={`mj-bs-price ${isFixed ? 'is-fixed' : ''}`}>
      <input
        {...rest}
        type="text"
        inputMode="decimal"
        aria-label={label}
        className={className}
        value={isFixed ? fixed : clearing ? '' : centsToDecimalInput(price.bsCents)}
        maxLength={14}
        disabled={disabled}
        onChange={(e) => {
          setClearing(e.target.value === '');
          onFixedChange(e.target.value);
        }}
        onBlur={() => setClearing(false)}
      />
      {isFixed && !disabled && (
        <button
          type="button"
          tabIndex={-1}
          title="Volver al cálculo automático"
          aria-label={`Volver a automático: ${label}`}
          onClick={() => onFixedChange('')}
        >
          <RefreshIcon size={13} />
        </button>
      )}
    </span>
  );
}
