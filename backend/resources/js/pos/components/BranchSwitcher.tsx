import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useAdminBranch } from '../hooks/adminBranch';
import { CheckIcon } from './CashierIcons';
import { BranchIcon } from './Icons';

interface BranchSwitcherProps {
  /** `dark` para el menú lateral (la lista abre hacia arriba), `light` para la cuenta en móvil. */
  tone?: 'dark' | 'light';
}

/** Selector de la sucursal activa de administración. Con una sola sucursal solo la muestra. */
export function BranchSwitcher({ tone = 'dark' }: BranchSwitcherProps) {
  const scope = useAdminBranch();
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const branches = scope?.branches ?? [];
  const branchId = scope?.branchId ?? null;

  useEffect(() => {
    if (!open) return;
    listRef.current?.focus();
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  if (!scope) return null;

  const { branch, loading, setBranchId } = scope;
  const single = branches.length <= 1;
  const value = loading ? 'Cargando…' : (branch?.name ?? 'Sin sucursal asignada');
  const labelId = `${id}-label`;
  const valueId = `${id}-value`;
  const listId = `${id}-list`;

  function openList() {
    const current = branches.findIndex((b) => b.id === branchId);
    setActiveIndex(Math.max(current, 0));
    setOpen(true);
  }

  function close(focusButton = true) {
    setOpen(false);
    if (focusButton) buttonRef.current?.focus();
  }

  function choose(index: number) {
    const picked = branches[index];
    if (picked) setBranchId(picked.id);
    close();
  }

  function onButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openList();
    }
  }

  function onListKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    const last = branches.length - 1;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActiveIndex((i) => (i >= last ? 0 : i + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActiveIndex((i) => (i <= 0 ? last : i - 1));
        break;
      case 'Home':
        event.preventDefault();
        setActiveIndex(0);
        break;
      case 'End':
        event.preventDefault();
        setActiveIndex(last);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        choose(activeIndex);
        break;
      case 'Escape':
        // Sin propagar: el Escape cierra solo la lista, no el menú móvil ni la tarjeta de cuenta.
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopImmediatePropagation();
        close();
        break;
      case 'Tab':
        close(false);
        break;
    }
  }

  const card = (
    <>
      <span className="mj-branch-switcher-icon" aria-hidden="true">
        <BranchIcon size={18} />
      </span>
      <span className="mj-branch-switcher-text">
        <span className="mj-branch-switcher-label" id={labelId}>
          Sucursal
        </span>
        <span className="mj-branch-switcher-value" id={valueId}>
          {value}
        </span>
      </span>
    </>
  );

  if (single) {
    return <div className={`mj-branch-switcher is-${tone} is-static`}>{card}</div>;
  }

  return (
    <div ref={rootRef} className={`mj-branch-switcher-wrap is-${tone}${open ? ' is-open' : ''}`}>
      <button
        ref={buttonRef}
        type="button"
        className={`mj-branch-switcher is-${tone}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-labelledby={`${labelId} ${valueId}`}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onButtonKeyDown}
      >
        {card}
        <svg
          className="mj-branch-switcher-chevron"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M8 10l4 4 4-4" />
        </svg>
      </button>
      {open && (
        <ul
          ref={listRef}
          id={listId}
          className="mj-branch-menu"
          role="listbox"
          tabIndex={-1}
          aria-labelledby={labelId}
          aria-activedescendant={`${id}-opt-${activeIndex}`}
          onKeyDown={onListKeyDown}
        >
          {branches.map((b, index) => {
            const selected = b.id === branchId;
            return (
              <li
                key={b.id}
                id={`${id}-opt-${index}`}
                role="option"
                aria-selected={selected}
                className={`mj-branch-option${index === activeIndex ? ' is-active' : ''}${selected ? ' is-selected' : ''}`}
                onPointerEnter={() => setActiveIndex(index)}
                onClick={() => choose(index)}
              >
                <span className="mj-branch-option-icon" aria-hidden="true">
                  <BranchIcon size={16} />
                </span>
                <span className="mj-branch-option-name">{b.name}</span>
                <span className="mj-branch-option-check" aria-hidden="true">
                  {selected && <CheckIcon size={16} />}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
