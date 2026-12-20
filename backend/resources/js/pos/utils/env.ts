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
