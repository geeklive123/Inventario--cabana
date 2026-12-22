import { useLayoutEffect, useRef } from 'react';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Posición de una marca con `memoryKey` que se acaba de quitar. Sirve solo si la pantalla que la
 * reemplaza en ese mismo cambio tiene las mismas pestañas; si se sale a otra sección, se olvida.
 */
const remembered = new Map<string, Box>();

const sameBox = (a: Box | null, b: Box) =>
  a !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/**
 * Marca única que se desliza hasta la opción activa (`.is-active`) del menú o las pestañas que
 * la contienen. Se mueve con `transform`: no se traba aunque la pantalla nueva esté cargando.
 * Va como primer hijo del contenedor. Sin medidas, la opción activa conserva su propio fondo.
 */
export function SlidingMarker({ memoryKey }: { memoryKey?: string }) {
  const markerRef = useRef<HTMLSpanElement>(null);
  const activeRef = useRef<HTMLElement | null>(null);
  const boxRef = useRef<Box | null>(null);

  function draw(box: Box, animated: boolean) {
    const marker = markerRef.current;
    if (!marker) return;
    if (!animated) marker.style.transition = 'none';
    marker.style.transform = `translate(${box.x}px, ${box.y}px)`;
    marker.style.width = `${box.width}px`;
    marker.style.height = `${box.height}px`;
    if (!animated) {
      // Aplica la posición antes de devolver la transición.
      void marker.offsetWidth;
      marker.style.transition = '';
    }
  }

  function place() {
    const container = markerRef.current?.parentElement;
    if (!container) return;
    const active = container.querySelector<HTMLElement>('.is-active');
    if (!active || active.offsetWidth === 0) {
      container.removeAttribute('data-marker');
      activeRef.current = null;
      boxRef.current = null;
      return;
    }
    const box = {
      x: active.offsetLeft,
      y: active.offsetTop,
      width: active.offsetWidth,
      height: active.offsetHeight,
    };
    const changedOption = activeRef.current !== active;
    if (!changedOption && sameBox(boxRef.current, box)) return;

    const start = boxRef.current ?? (memoryKey ? (remembered.get(memoryKey) ?? null) : null);
    // Antes de mover: oculta no podría deslizarse.
    container.setAttribute('data-marker', '');
    if (boxRef.current === null && start) draw(start, false);
    // Solo se desliza al elegir otra opción; si cambió el tamaño de la pantalla, se acomoda directo.
    draw(box, changedOption && start !== null);
    activeRef.current = active;
    boxRef.current = box;
  }

  // En cada render: la opción activa puede haber cambiado.
  useLayoutEffect(place);

  useLayoutEffect(() => {
    const container = markerRef.current?.parentElement;
    if (!container || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => place());
    observer.observe(container);
    container.querySelectorAll('button').forEach((button) => observer.observe(button));
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!memoryKey) return undefined;
    return () => {
      if (!boxRef.current) return;
      remembered.set(memoryKey, boxRef.current);
      setTimeout(() => remembered.delete(memoryKey), 0);
    };
  }, [memoryKey]);

  return <span ref={markerRef} className="mj-marker" aria-hidden="true" />;
}
