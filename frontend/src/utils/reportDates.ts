/**
 * Utilidades de fechas y conversión de horarios para Reportes del Sprint 06.
 *
 * Regla del contrato (backend/CONTRATO_API.md):
 * - Los parámetros `from` y `to` tienen formato `AAAA-MM-DD`, ambos inclusivos, con máximo 366 días.
 * - El backend interpreta las fechas en `UTC`: incluye desde `from 00:00:00 UTC` (`>=`)
 *   y excluye `(to + 1 día) 00:00:00 UTC` (`<`).
 * - La zona comercial de Bolivia (`America/La_Paz`, UTC-04:00 sin horario de verano) aún está
 *   pendiente de confirmación comercial en el backend, por lo que NO debe asumirse que UTC es
 *   la hora local ni desplazarse silenciosamente los timestamps con la zona del navegador.
 */

const DAY_MS = 86_400_000;
const BOLIVIA_OFFSET_MS = -4 * 3_600_000; // UTC-04:00 (referencia Bolivia, sin DST)

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatUtcYmdFromMs(utcMs: number): string {
  const d = new Date(utcMs);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function formatUtcDateTimeFromMs(utcMs: number): string {
  const d = new Date(utcMs);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(
    d.getUTCHours(),
  )}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

export function getTodayUtcDateString(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-${pad2(now.getUTCMonth() + 1)}-${pad2(now.getUTCDate())}`;
}

export function getUtcDateDaysAgo(daysAgo: number, now: Date = new Date()): string {
  const todayUtcMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return formatUtcYmdFromMs(todayUtcMidnight - daysAgo * DAY_MS);
}

export function parseStrictYmdToUtcMs(ymd: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

export interface ReportPeriodValidation {
  valid: boolean;
  inclusiveDays: number | null;
  error: string | null;
}

export function validateUtcReportPeriod(from: string, to: string): ReportPeriodValidation {
  const startMs = parseStrictYmdToUtcMs(from);
  if (startMs === null) {
    return {
      valid: false,
      inclusiveDays: null,
      error: 'Ingresa una fecha inicial válida en formato AAAA-MM-DD.',
    };
  }

  const toStartMs = parseStrictYmdToUtcMs(to);
  if (toStartMs === null) {
    return {
      valid: false,
      inclusiveDays: null,
      error: 'Ingresa una fecha final válida en formato AAAA-MM-DD.',
    };
  }

  const endExclusiveMs = toStartMs + DAY_MS;
  const inclusiveDays = Math.round((endExclusiveMs - startMs) / DAY_MS);

  if (inclusiveDays < 1) {
    return {
      valid: false,
      inclusiveDays,
      error: 'La fecha final debe ser igual o posterior a la fecha inicial.',
    };
  }

  if (inclusiveDays > 366) {
    return {
      valid: false,
      inclusiveDays,
      error: 'El período máximo permitido es de 366 días inclusivos.',
    };
  }

  return {
    valid: true,
    inclusiveDays,
    error: null,
  };
}

export interface UtcFilterWindowDescription {
  utcStartInclusive: string;
  utcEndExclusive: string;
  boliviaRefStartInclusive: string;
  boliviaRefEndInclusive: string;
}

/**
 * Calcula exactamente cómo traduce el backend `[from, to]` en UTC y cuál es su
 * ventana equivalente en UTC-04:00 (referencia Bolivia, pendiente de confirmación comercial).
 */
export function describeUtcFilterWindow(
  from: string,
  to: string,
): UtcFilterWindowDescription | null {
  const startMs = parseStrictYmdToUtcMs(from);
  const toStartMs = parseStrictYmdToUtcMs(to);
  if (startMs === null || toStartMs === null || toStartMs < startMs) {
    return null;
  }

  const endExclusiveMs = toStartMs + DAY_MS;
  const lastInclusiveSecondMs = endExclusiveMs - 1000;

  return {
    utcStartInclusive: `${formatUtcDateTimeFromMs(startMs)} UTC`,
    utcEndExclusive: `${formatUtcDateTimeFromMs(endExclusiveMs)} UTC`,
    boliviaRefStartInclusive: `${formatUtcDateTimeFromMs(startMs + BOLIVIA_OFFSET_MS)} (UTC−04:00)`,
    boliviaRefEndInclusive: `${formatUtcDateTimeFromMs(
      lastInclusiveSecondMs + BOLIVIA_OFFSET_MS,
    )} (UTC−04:00)`,
  };
}

/**
 * Muestra marcas de tiempo provenientes de SQLite/Laravel en UTC sin convertirlas
 * silenciosamente a la zona del navegador (evitando tratar cadenas SQL sin 'Z' como hora local).
 */
export function formatServerUtcTimestamp(raw: string | null | undefined): string {
  if (!raw) return '—';
  const trimmed = raw.trim();
  const sqlMatch = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/.exec(trimmed);
  if (sqlMatch) {
    return `${sqlMatch[1]} ${sqlMatch[2]} UTC`;
  }
  return `${trimmed} UTC`;
}
