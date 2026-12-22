import { useSyncExternalStore } from 'react';

/**
 * Consulta liviana al servidor que responde dos preguntas: si hay conexión y si se publicó una
 * versión más nueva que la que está abierta. No usa la sesión, así que no la mantiene viva.
 */
export type Connection = 'ok' | 'no-internet' | 'no-server';

interface ServerStatus {
  connection: Connection;
  newVersion: boolean;
}

const POLL_MS = 5 * 60_000;
const RETRY_MS = 4_000;
const MIN_GAP_MS = 60_000;
const TIMEOUT_MS = 8_000;

let status: ServerStatus = { connection: 'ok', newVersion: false };
let watchers = 0;
let timer: number | undefined;
let lastCheck = 0;
let running: Promise<void> | null = null;
const listeners = new Set<() => void>();

function update(next: Partial<ServerStatus>) {
  const merged = { ...status, ...next };
  if (merged.connection === status.connection && merged.newVersion === status.newVersion) return;
  status = merged;
  listeners.forEach((listener) => listener());
}

/** Versión con la que se cargó esta página; null en desarrollo. */
function loadedVersion(): string | null {
  return document.querySelector<HTMLMetaElement>('meta[name="app-version"]')?.content || null;
}

async function probe() {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch('/api/version', { cache: 'no-store', credentials: 'omit', signal: controller.signal });
    if (response.status >= 500) {
      update({ connection: 'no-server' });
      return;
    }
    const body = response.ok ? ((await response.json().catch(() => null)) as { version?: unknown } | null) : null;
    const loaded = loadedVersion();
    update({
      connection: 'ok',
      ...(typeof body?.version === 'string' && loaded ? { newVersion: body.version !== loaded } : {}),
    });
  } catch {
    update({ connection: navigator.onLine === false ? 'no-internet' : 'no-server' });
  } finally {
    window.clearTimeout(timeout);
  }
}

function schedule() {
  window.clearTimeout(timer);
  if (watchers === 0) return;
  timer = window.setTimeout(() => {
    // Con la pestaña oculta no se consulta: se hará al volver.
    if (document.visibilityState === 'hidden') schedule();
    else void checkServer();
  }, status.connection === 'ok' ? POLL_MS : RETRY_MS);
}

export function checkServer(): Promise<void> {
  if (watchers === 0) return Promise.resolve();
  running ??= probe().finally(() => {
    running = null;
    lastCheck = Date.now();
    schedule();
  });
  return running;
}

/** Una petición no llegó al servidor: se comprueba si fue un corte o algo pasajero. */
export function reportNetworkFailure(): void {
  void checkServer();
}

const onConnectionEvent = () => void checkServer();
const onVisible = () => {
  if (document.visibilityState === 'hidden') return;
  if (status.connection !== 'ok' || Date.now() - lastCheck > MIN_GAP_MS) void checkServer();
};

export function watchServer(): () => void {
  watchers += 1;
  if (watchers === 1) {
    window.addEventListener('online', onConnectionEvent);
    window.addEventListener('offline', onConnectionEvent);
    document.addEventListener('visibilitychange', onVisible);
    lastCheck = Date.now();
    if (navigator.onLine === false) void checkServer();
    else schedule();
  }
  return () => {
    watchers -= 1;
    if (watchers > 0) return;
    window.removeEventListener('online', onConnectionEvent);
    window.removeEventListener('offline', onConnectionEvent);
    document.removeEventListener('visibilitychange', onVisible);
    window.clearTimeout(timer);
    status = { connection: 'ok', newVersion: false };
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useServerStatus(): ServerStatus {
  return useSyncExternalStore(subscribe, () => status);
}
