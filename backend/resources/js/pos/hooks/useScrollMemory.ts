import { useEffect, useLayoutEffect } from 'react';
import { peekView, rememberView } from '../utils/viewMemory';

const GIVE_UP_MS = 2500;

/** Al volver a una pantalla deja la página a la misma altura; una pantalla nueva empieza arriba. */
export function useScrollMemory(screenKey: string | null) {
  useEffect(() => {
    // El navegador no debe mover la página por su cuenta con Atrás y Adelante.
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  }, []);

  useLayoutEffect(() => {
    if (screenKey === null) return undefined;
    const key = `scroll.${screenKey}`;
    const page = document.documentElement;
    const target = peekView<number>(key) ?? 0;
    let restoring = true;
    let observer: ResizeObserver | null = null;

    // La lista llega después que la pantalla: se reintenta mientras la página crece.
    const restore = () => {
      if (!restoring) return;
      page.scrollTop = target;
      if (Math.abs(page.scrollTop - target) <= 1) stop();
    };
    const stop = () => {
      restoring = false;
      observer?.disconnect();
      window.clearTimeout(timer);
    };
    const onScroll = () => {
      if (!restoring) rememberView(key, page.scrollTop);
    };
    const timer = window.setTimeout(stop, GIVE_UP_MS);
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(restore);
      observer.observe(document.body);
    }
    restore();

    // Si la persona ya se está moviendo, manda ella.
    const userEvents = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
    userEvents.forEach((name) => window.addEventListener(name, stop, { passive: true }));
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      stop();
      userEvents.forEach((name) => window.removeEventListener(name, stop));
      window.removeEventListener('scroll', onScroll);
    };
  }, [screenKey]);
}
