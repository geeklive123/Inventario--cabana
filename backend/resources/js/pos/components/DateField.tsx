import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getBusinessTodayYmd } from '../utils/datetime';
import { formatUtcYmdFromMs, parseStrictYmdToUtcMs } from '../utils/reportDates';
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from './Icons';

const DAY = 86_400_000;
const PANEL_WIDTH = 304;
const GAP = 6;
const WEEKDAYS = ['lu', 'ma', 'mi', 'ju', 'vi', 'sá', 'do'];
const MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

const toMs = (ymd: string) => parseStrictYmdToUtcMs(ymd) ?? 0;
const addDays = (ymd: string, days: number) => formatUtcYmdFromMs(toMs(ymd) + days * DAY);
const monthOf = (ymd: string) => ymd.slice(0, 7);
/** 0 = lunes. */
const weekday = (ymd: string) => (new Date(toMs(ymd)).getUTCDay() + 6) % 7;

/** Mismo día en otro mes; el 31 pasa al último día si ese mes es más corto. */
function addMonths(ymd: string, months: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return formatUtcYmdFromMs(Date.UTC(y, m - 1 + months, Math.min(d, last)));
}

function toDisplay(ymd: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd.split('-').reverse().join('/') : '';
}

/** Lee 21/12/2026, 1/2/26, 21-12-2026, 21122026 o 2026-12-21. null si no es una fecha. */
export function parseTypedDate(text: string): string | null {
  const t = text.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return parseStrictYmdToUtcMs(t) === null ? null : t;
  const m = /^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{4}|\d{2})$/.exec(t) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(t);
  if (!m) return null;
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  const ymd = `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return parseStrictYmdToUtcMs(ymd) === null ? null : ymd;
}

interface DateFieldProps {
  id?: string;
  /** Fecha AAAA-MM-DD, o vacío. */
  value: string;
  onChange: (ymd: string) => void;
  min?: string;
  max?: string;
  /** Otro extremo del período: se pintan los días entre ambos. */
  rangeWith?: string;
  /** Permite dejar la fecha vacía. */
  clearable?: boolean;
  invalid?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
}

/** Campo de fecha con calendario propio: se elige con clic, con las flechas o escribiendo. */
export function DateField({
  id, value, onChange, min, max, rangeWith, clearable = false, invalid = false, ...aria
}: DateFieldProps) {
  const today = getBusinessTodayYmd();
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'days' | 'months'>('days');
  // Día activo del calendario; su mes es el que se ve.
  const [cursor, setCursor] = useState(value || today);
  const [text, setText] = useState(toDisplay(value));
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const focusDayRef = useRef(false);
  // En el teléfono basta el calendario: no se abre además el teclado.
  const [touch] = useState(() => window.matchMedia?.('(pointer: coarse)').matches ?? false);

  const allowed = (ymd: string) => (!min || ymd >= min) && (!max || ymd <= max);
  const clamp = (ymd: string) => (min && ymd < min ? min : max && ymd > max ? max : ymd);

  useEffect(() => setText(toDisplay(value)), [value]);

  function show(focusDay = false) {
    focusDayRef.current = focusDay;
    setCursor(clamp(value || today));
    setView('days');
    setOpen(true);
  }

  function hide(refocus = false) {
    setOpen(false);
    setPlace(null);
    if (refocus) inputRef.current?.focus();
  }

  function choose(ymd: string) {
    if (!allowed(ymd)) return;
    onChange(ymd);
    setText(toDisplay(ymd));
    hide(true);
  }

  function commitText() {
    if (text.trim() === '' && clearable) {
      if (value) onChange('');
      return;
    }
    const typed = parseTypedDate(text);
    if (typed && allowed(typed)) {
      if (typed !== value) onChange(typed);
      setText(toDisplay(typed));
    } else setText(toDisplay(value));
  }

  // El calendario va sobre toda la página: ninguna tarjeta lo recorta.
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const field = rootRef.current?.getBoundingClientRect();
      if (!field) return;
      const height = panelRef.current?.offsetHeight ?? 0;
      const below = field.bottom + GAP;
      const fits = below + height <= window.innerHeight - 8 || field.top < height + GAP + 8;
      setPlace({
        top: fits ? below : field.top - GAP - height,
        left: Math.max(8, Math.min(field.left, document.documentElement.clientWidth - PANEL_WIDTH - 8)),
      });
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [open, view, cursor]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        setOpen(false);
        setPlace(null);
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  // Espera a que el panel tenga posición: mientras está oculto no puede recibir el foco.
  const placed = place !== null;
  useEffect(() => {
    if (!open || !placed || !focusDayRef.current) return;
    panelRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, [open, placed, cursor, view]);

  function move(next: string) {
    focusDayRef.current = true;
    setCursor(clamp(next));
  }

  function handleGridKeys(event: React.KeyboardEvent) {
    const step = view === 'days' ? (n: number) => addDays(cursor, n) : (n: number) => addMonths(cursor, n);
    const row = view === 'days' ? 7 : 3;
    const next: Record<string, () => string> = {
      ArrowLeft: () => step(-1),
      ArrowRight: () => step(1),
      ArrowUp: () => step(-row),
      ArrowDown: () => step(row),
      Home: () => addDays(cursor, -weekday(cursor)),
      End: () => addDays(cursor, 6 - weekday(cursor)),
      PageUp: () => addMonths(cursor, event.shiftKey ? -12 : -1),
      PageDown: () => addMonths(cursor, event.shiftKey ? 12 : 1),
    };
    if (!next[event.key]) return;
    event.preventDefault();
    move(next[event.key]());
  }

  function turn(direction: -1 | 1) {
    focusDayRef.current = false;
    setCursor(clamp(addMonths(cursor, view === 'days' ? direction : direction * 12)));
  }

  const [year, month] = cursor.split('-').map(Number);
  const first = `${monthOf(cursor)}-01`;
  const start = addDays(first, -weekday(first));
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const unit = view === 'days' ? 'Mes' : 'Año';
  const edge = view === 'days' ? 7 : 4;
  const canPrev = !min || cursor.slice(0, edge) > min.slice(0, edge);
  const canNext = !max || cursor.slice(0, edge) < max.slice(0, edge);
  const [rangeFrom, rangeTo] = rangeWith && value ? [value, rangeWith].sort() : ['', ''];

  return (
    <div className="mj-date" ref={rootRef}>
      <input
        {...aria}
        ref={inputRef}
        id={id}
        type="text"
        className={`mj-input ${invalid ? 'has-error' : ''}`}
        placeholder="dd/mm/aaaa"
        autoComplete="off"
        inputMode={touch ? 'none' : 'numeric'}
        maxLength={10}
        aria-invalid={invalid || undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        value={text}
        onClick={() => {
          if (!open) show();
        }}
        onChange={(e) => {
          setText(e.target.value);
          const typed = parseTypedDate(e.target.value);
          // Con el año a medias («20») no se cambia nada todavía.
          if (typed && /\d{4}/.test(e.target.value) && allowed(typed)) {
            focusDayRef.current = false;
            setCursor(typed);
            if (typed !== value) onChange(typed);
          }
        }}
        onBlur={commitText}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            show(true);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            commitText();
            hide();
          } else if (e.key === 'Escape' && open) {
            e.stopPropagation();
            hide();
          }
        }}
      />
      <button
        type="button"
        className="mj-date-toggle"
        tabIndex={-1}
        aria-label="Abrir calendario"
        onClick={(e) => {
          e.preventDefault();
          if (open) hide();
          else show(true);
        }}
      >
        <CalendarIcon size={17} />
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-label="Elegir fecha"
            className="mj-cal"
            style={{ width: PANEL_WIDTH, ...(place ?? { top: 0, left: 0, visibility: 'hidden' }) }}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.stopPropagation();
              hide(true);
            }}
          >
            <div className="mj-cal-head">
              <button type="button" className="mj-cal-nav" aria-label={`${unit} anterior`} disabled={!canPrev} onClick={() => turn(-1)}>
                <ChevronLeftIcon size={18} />
              </button>
              <button
                type="button"
                className="mj-cal-title"
                aria-label={view === 'days' ? `${MONTHS[month - 1]} de ${year}. Elegir otro mes` : `${year}. Volver a los días`}
                onClick={() => {
                  focusDayRef.current = false;
                  setView(view === 'days' ? 'months' : 'days');
                }}
              >
                {view === 'days' ? `${MONTHS[month - 1]} ${year}` : year}
              </button>
              <button type="button" className="mj-cal-nav" aria-label={`${unit} siguiente`} disabled={!canNext} onClick={() => turn(1)}>
                <ChevronRightIcon size={18} />
              </button>
            </div>

            {view === 'days' ? (
              <div className="mj-cal-grid" onKeyDown={handleGridKeys}>
                {WEEKDAYS.map((d) => (
                  <span key={d} className="mj-cal-weekday" aria-hidden="true">
                    {d}
                  </span>
                ))}
                {days.map((day) => {
                  const classes = ['mj-cal-day'];
                  if (monthOf(day) !== monthOf(cursor)) classes.push('is-outside');
                  if (day === today) classes.push('is-today');
                  if (rangeFrom && day >= rangeFrom && day <= rangeTo) classes.push('is-range');
                  if (day === rangeWith) classes.push('is-other-end');
                  if (day === value) classes.push('is-selected');
                  const [y, m, d] = day.split('-').map(Number);
                  return (
                    <button
                      key={day}
                      type="button"
                      className={classes.join(' ')}
                      tabIndex={day === cursor ? 0 : -1}
                      disabled={!allowed(day)}
                      aria-pressed={day === value}
                      aria-current={day === today ? 'date' : undefined}
                      aria-label={`${d} de ${MONTHS[m - 1]} de ${y}`}
                      onClick={() => choose(day)}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mj-cal-months" onKeyDown={handleGridKeys}>
                {MONTHS.map((name, i) => {
                  const key = `${year}-${String(i + 1).padStart(2, '0')}`;
                  return (
                    <button
                      key={name}
                      type="button"
                      className={`mj-cal-month ${key === monthOf(value) ? 'is-selected' : ''}`}
                      tabIndex={i + 1 === month ? 0 : -1}
                      disabled={Boolean((min && key < monthOf(min)) || (max && key > monthOf(max)))}
                      aria-label={`${name} de ${year}`}
                      onClick={() => {
                        focusDayRef.current = true;
                        setCursor(clamp(addMonths(cursor, i + 1 - month)));
                        setView('days');
                      }}
                    >
                      {name.slice(0, 3)}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="mj-cal-foot">
              {clearable && value && (
                <button
                  type="button"
                  className="mj-cal-link"
                  onClick={() => {
                    onChange('');
                    setText('');
                    hide(true);
                  }}
                >
                  Quitar fecha
                </button>
              )}
              <button type="button" className="mj-cal-link is-today" disabled={!allowed(today)} onClick={() => choose(today)}>
                Hoy
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
