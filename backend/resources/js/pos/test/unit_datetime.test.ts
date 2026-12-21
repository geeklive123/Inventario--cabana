import { describe, expect, it } from 'vitest';
import {
  formatBusinessTodayLong,
  formatServerDate,
  formatServerDateTime,
  formatServerTime,
  getBusinessTodayYmd,
  parseServerDate,
} from '../utils/datetime';

describe('parseServerDate — fechas del servidor', () => {
  it('interpreta "Y-m-d H:i:s" sin zona como UTC, no como hora del equipo', () => {
    expect(parseServerDate('2026-12-21 14:30:00')?.toISOString()).toBe('2026-12-21T14:30:00.000Z');
  });

  it('respeta la zona cuando el servidor la incluye', () => {
    expect(parseServerDate('2026-12-21T10:30:00-04:00')?.toISOString()).toBe(
      '2026-12-21T14:30:00.000Z',
    );
    expect(parseServerDate('2026-12-21T14:30:00Z')?.toISOString()).toBe('2026-12-21T14:30:00.000Z');
  });

  it('una fecha sola es un día de negocio: no se corre al día anterior', () => {
    expect(formatServerDate('2026-12-21')).toBe('21/12/2026');
  });

  it('devuelve null ante vacíos o texto inválido', () => {
    expect(parseServerDate(null)).toBeNull();
    expect(parseServerDate(undefined)).toBeNull();
    expect(parseServerDate('   ')).toBeNull();
    expect(parseServerDate('no es fecha')).toBeNull();
  });
});

describe('formatServer* — se muestran en hora de Bolivia (UTC−4)', () => {
  it('resta 4 horas a la marca UTC', () => {
    expect(formatServerTime('2026-12-21 14:30:00')).toBe('10:30');
    expect(formatServerDateTime('2026-12-21 14:30:00')).toMatch(/21\/12\/2026.*10:30/);
  });

  it('cerca de medianoche UTC la fecha sigue siendo la del día anterior en Bolivia', () => {
    expect(formatServerDate('2026-12-22 02:00:00')).toBe('21/12/2026');
    expect(formatServerTime('2026-12-22 02:00:00')).toBe('22:00');
  });

  it('usa el texto de reemplazo cuando no hay fecha', () => {
    expect(formatServerDateTime(null)).toBe('—');
    expect(formatServerTime('', 'Sin hora')).toBe('Sin hora');
  });
});

describe('getBusinessTodayYmd — «hoy» para los reportes', () => {
  it('a las 23:00 en Bolivia todavía es el mismo día aunque en UTC ya sea mañana', () => {
    // 2026-12-22 03:00 UTC = 2026-12-21 23:00 en La Paz
    expect(getBusinessTodayYmd(new Date('2026-12-22T03:00:00Z'))).toBe('2026-12-21');
  });

  it('a partir de las 00:00 en Bolivia cambia de día', () => {
    expect(getBusinessTodayYmd(new Date('2026-12-22T04:00:00Z'))).toBe('2026-12-22');
  });

  it('formatea el día en español', () => {
    expect(formatBusinessTodayLong(new Date('2026-12-21T15:00:00Z'))).toBe('lunes, 21 de diciembre');
  });
});
