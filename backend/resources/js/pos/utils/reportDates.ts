/** Validación de fechas y visualización para reportes de America/La_Paz. */

const DAY_MS = 86_400_000;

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
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function getUtcDateDaysAgo(daysAgo: number, now: Date = new Date()): string {
  const todayUtcMidnight = parseStrictYmdToUtcMs(getTodayUtcDateString(now))!;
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

export function formatLaPazTimestamp(raw: string | null | undefined): string {
  if (!raw) return '—';
  const value = raw.trim();
  const utc = /(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? value : value.replace(' ', 'T') + 'Z';
  const parsed = new Date(utc);
  if (Number.isNaN(parsed.getTime())) return 'Fecha no disponible';
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(parsed);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')} America/La_Paz`;
}
