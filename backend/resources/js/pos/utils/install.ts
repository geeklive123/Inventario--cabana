import { useSyncExternalStore } from 'react';

/** El navegador avisa una sola vez, muy temprano, que la app se puede instalar: se guarda para el botón. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

export type InstallMode = 'prompt' | 'ios' | null;

let promptEvent: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    promptEvent = event as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    promptEvent = null;
    installed = true;
    notify();
  });
}

export function isIos(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** Abierta como app instalada, sin la barra del navegador. */
export function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function installMode(): InstallMode {
  if (installed || isStandalone()) return null;
  if (promptEvent) return 'prompt';
  return isIos() ? 'ios' : null;
}

/** Cómo se puede instalar en este equipo; null si ya está instalada o el navegador no lo permite. */
export function useInstallMode(): InstallMode {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    installMode,
  );
}

export async function promptInstall(): Promise<void> {
  const event = promptEvent;
  // Cada aviso del navegador sirve una vez; si la persona cancela, llegará otro más adelante.
  promptEvent = null;
  notify();
  await event?.prompt();
}
