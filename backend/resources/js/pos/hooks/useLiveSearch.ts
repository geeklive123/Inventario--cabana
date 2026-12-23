import { useEffect, useRef } from 'react';

export const LIVE_SEARCH_DELAY_MS = 250;

/**
 * Busca mientras se escribe: llama a `apply` cuando la persona deja de teclear un momento.
 * No hace nada si el texto ya es el aplicado (al volver a la sección, al limpiar o tras Enter).
 */
export function useLiveSearch(text: string, applied: string, apply: () => void, enabled = true) {
  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    if (!enabled || text === applied) return;
    const timer = window.setTimeout(() => applyRef.current(), LIVE_SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text, applied, enabled]);
}
