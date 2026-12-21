import type { AppScreen, SelectedWorkstation } from '../types/api';

/**
 * Recuerda, solo en esta pestaña, en qué pantalla y caja estaba cada persona, para que
 * recargar la página (F5) no la devuelva al Panel en medio del turno.
 */
interface LastScreenState {
  screen: AppScreen;
  workstation: SelectedWorkstation | null;
  savedAt: number;
}

const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const key = (userId: number) => `cabana:last-screen:${userId}`;

export function saveLastScreen(userId: number, screen: AppScreen, workstation: SelectedWorkstation | null): void {
  try {
    const state: LastScreenState = { screen, workstation, savedAt: Date.now() };
    sessionStorage.setItem(key(userId), JSON.stringify(state));
  } catch {
    /* almacenamiento no disponible: no es crítico */
  }
}

export function readLastScreen(userId: number): LastScreenState | null {
  try {
    const raw = sessionStorage.getItem(key(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastScreenState;
    if (!parsed || typeof parsed.screen !== 'string' || Date.now() - parsed.savedAt > MAX_AGE_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearLastScreen(userId: number): void {
  try {
    sessionStorage.removeItem(key(userId));
  } catch {
    /* sin efecto */
  }
}
