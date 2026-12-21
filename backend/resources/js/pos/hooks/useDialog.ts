import { useEffect, useRef } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface DialogOptions {
  /** Se llama con Esc. Si devuelve false o la ventana está ocupada, no se cierra. */
  onClose: () => void;
  /** Mientras es true (guardando, cobrando), Esc no cierra la ventana. */
  busy?: boolean;
  /** Si hay cambios sin guardar, Esc pide confirmación antes de cerrar. */
  dirty?: boolean;
  /** Mensaje de confirmación para cambios sin guardar. */
  dirtyMessage?: string;
}

export const UNSAVED_CHANGES_MESSAGE = 'Tienes cambios sin guardar. ¿Salir y descartarlos?';

/** Pide confirmación antes de descartar cambios. Devuelve true si se puede continuar. */
export function confirmDiscard(dirty: boolean, message = UNSAVED_CHANGES_MESSAGE): boolean {
  if (!dirty) return true;
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
  return window.confirm(message);
}

/**
 * Comportamiento accesible común para ventanas modales:
 * - foco inicial en el primer campo editable (o el primer control),
 * - Esc cierra (salvo que esté ocupada; con cambios pide confirmación),
 * - Tab queda dentro de la ventana,
 * - al cerrar, el foco vuelve al control que la abrió.
 *
 * Uso: const ref = useDialog<HTMLDivElement>({ onClose }); <div className="mj-modal" ref={ref}>…
 */
export function useDialog<T extends HTMLElement>(options: DialogOptions) {
  const ref = useRef<T | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const focusables = () =>
      Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute('data-dialog-skip-focus'),
      );

    const firstField =
      node.querySelector<HTMLElement>('[data-autofocus]') ??
      node.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]):not([readonly]), select:not([disabled]), textarea:not([disabled])',
      ) ??
      focusables()[0];
    // Diferido para no competir con el render del contenido.
    const t = window.setTimeout(() => firstField?.focus(), 0);

    function onKeyDown(event: KeyboardEvent) {
      const { onClose, busy, dirty, dirtyMessage } = optionsRef.current;
      if (event.key === 'Escape') {
        if (busy) return;
        event.stopPropagation();
        if (confirmDiscard(Boolean(dirty), dirtyMessage)) onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !node!.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !node!.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }

    node.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(t);
      node.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused && typeof previouslyFocused.focus === 'function' && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, []);

  return ref;
}
