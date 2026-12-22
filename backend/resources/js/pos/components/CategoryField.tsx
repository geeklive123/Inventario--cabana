import { useState } from 'react';
import type { ProductCategory } from '../types/api';

const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Campo de categoría o marca: muestra las que ya existen y también permite escribir una nueva. */
export function CategoryField({
  id,
  value,
  categories,
  hasError,
  disabled,
  maxLength,
  listLabel = 'Categorías existentes',
  onChange,
}: {
  id: string;
  value: string;
  categories: ProductCategory[];
  hasError?: boolean;
  disabled?: boolean;
  maxLength: number;
  listLabel?: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // Si el texto ya es una categoría existente se muestran todas, para poder cambiarla.
  const exact = categories.some((c) => fold(c.name) === fold(value));
  const options = categories.filter((c) => exact || fold(c.name).includes(fold(value)));
  const shown = open && !disabled && options.length > 0;

  function pick(name: string) {
    onChange(name);
    setOpen(false);
    setActive(-1);
  }

  return (
    <div className="mj-combo">
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={shown}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={shown && active >= 0 ? `${id}-option-${active}` : undefined}
        autoComplete="off"
        className={`mj-input ${hasError ? 'has-error' : ''}`}
        placeholder="Elige o escribe una nueva"
        value={value}
        maxLength={maxLength}
        disabled={disabled}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        // En captura: la ventana escucha Esc directamente y se cerraría antes.
        onKeyDownCapture={(e) => {
          if (e.key === 'Escape' && shown) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
            const step = e.key === 'ArrowDown' ? 1 : -1;
            setActive((i) => Math.max(0, Math.min(options.length - 1, i + step)));
          } else if (e.key === 'Enter' && shown && active >= 0 && options[active]) {
            e.preventDefault();
            pick(options[active].name);
          }
        }}
      />
      {shown && (
        <ul className="mj-combo-list" id={`${id}-list`} role="listbox" aria-label={listLabel}>
          {options.map((c, i) => (
            <li
              key={c.name}
              id={`${id}-option-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'is-active' : ''}
              ref={i === active ? (el) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined}
              // mousedown para elegir antes de que el campo pierda el foco.
              onMouseDown={(e) => {
                e.preventDefault();
                pick(c.name);
              }}
            >
              <span>{c.name}</span>
              <small>{c.products}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
