/// <reference types="vite/client" />

/**
 * Control de entorno de ejecución del frontend.
 *
 * Garantiza que vistas previas sin sesión o datos simulados de contingencia
 * estén estrictamente limitados al entorno de desarrollo (Vite DEV) y nunca
 * se habiliten automáticamente en una compilación de producción.
 */

let testDevModeOverride: boolean | null = null;

export function setDevModeOverrideForTests(override: boolean | null): void {
  testDevModeOverride = override;
}

export function isDevelopmentEnvironment(): boolean {
  if (testDevModeOverride !== null) {
    return testDevModeOverride;
  }
  return Boolean(import.meta.env.DEV) && !import.meta.env.PROD;
}

/**
 * Permite abrir el laboratorio visual de estados QR (con datos simulados claramente identificados
 * y sin crear ventas ni alterar stock) exclusivamente en pruebas/desarrollo o en localhost con
 * ?qr_preview=1 explícito. En producción siempre devuelve false.
 */
export function isLocalQrDesignPreviewEnabled(): boolean {
  if (testDevModeOverride === false) {
    return false;
  }
  if (isDevelopmentEnvironment()) {
    return true;
  }
  if (typeof window === 'undefined') {
    return false;
  }
  const host = window.location.hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') {
    return false;
  }
  return new URLSearchParams(window.location.search).get('qr_preview') === '1';
}

/**
 * Habilita el entorno aislado de previsualización comparativa de rediseño POS
 * (?pos_preview=1) únicamente en desarrollo/pruebas o localhost, sin reemplazar
 * el POS operativo ni activarse jamás en producción.
 */
export function isLocalPosDesignPreviewRequested(): boolean {
  if (testDevModeOverride === false) {
    return false;
  }
  if (typeof window === 'undefined') {
    return false;
  }
  if (new URLSearchParams(window.location.search).get('pos_preview') !== '1') {
    return false;
  }
  if (isDevelopmentEnvironment()) {
    return true;
  }
  const host = window.location.hostname;
  return host === '127.0.0.1' || host === 'localhost';
}
