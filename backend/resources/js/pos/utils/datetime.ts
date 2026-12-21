/**
 * Fechas del servidor → hora de Bolivia.
 *
 * El backend guarda y devuelve marcas de tiempo en UTC con el formato
 * "YYYY-MM-DD HH:mm:ss" (sin zona). `new Date()` interpretaría esa cadena como
 * hora local del navegador y desplazaría todo 4 horas. Aquí se interpreta
 * siempre como UTC y se muestra en America/La_Paz, sin depender de la zona del
 * equipo de la cajera.
 */
export const BUSINESS_TIME_ZONE = 'America/La_Paz';

const HAS_ZONE = /(?:Z|[+-]\d\d:?\d\d)$/i;

export function parseServerDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Fecha sola (YYYY-MM-DD): es un día de negocio, no un instante.
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T12:00:00Z`);
  }
  const iso = trimmed.replace(' ', 'T');
  const d = new Date(HAS_ZONE.test(iso) ? iso : `${iso}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function format(value: string | null | undefined, options: Intl.DateTimeFormatOptions, fallback: string) {
  const d = parseServerDate(value);
  if (!d) return fallback;
  return new Intl.DateTimeFormat('es-BO', { timeZone: BUSINESS_TIME_ZONE, ...options }).format(d);
}

/** "21/12/2026, 00:49" en hora de Bolivia. */
export function formatServerDateTime(value: string | null | undefined, fallback = '—'): string {
  return format(
    value,
    { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false },
    fallback,
  );
}

/** "21/12/2026" en hora de Bolivia. */
export function formatServerDate(value: string | null | undefined, fallback = '—'): string {
  return format(value, { day: '2-digit', month: '2-digit', year: 'numeric' }, fallback);
}

/** "00:49" en hora de Bolivia. */
export function formatServerTime(value: string | null | undefined, fallback = '—'): string {
  return format(value, { hour: '2-digit', minute: '2-digit', hour12: false }, fallback);
}

/** Fecha de hoy en Bolivia como "YYYY-MM-DD" (la que esperan los reportes). */
export function getBusinessTodayYmd(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** "lunes, 21 de diciembre" en hora de Bolivia. */
export function formatBusinessTodayLong(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('es-BO', {
    timeZone: BUSINESS_TIME_ZONE,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now);
}
