import React, { useEffect, useMemo, useRef, useState } from 'react';
import { closeRegisterSessionWithNote, getRegisterSessionDetail } from '../api/client';
import { ApiError } from '../api/errors';
import { useDialog } from '../hooks/useDialog';
import type { CloseRegisterSessionResponse, RegisterSessionDetail } from '../types/api';
import { resolveIdempotentSlot, type PendingIdempotentSlot } from '../utils/idempotency';
import { formatCentsToBolivianos, parseMoneyInput } from '../utils/money';
import { XIcon } from './CashierIcons';
import { FeedbackBanner } from './FeedbackBanner';
import { ClipboardCheckIcon } from './Icons';

/** Tope del contrato: efectivo contado al cerrar ≤ Bs 1,000,000. */
const MAX_COUNTED_CENTS = 100_000_000;
const NOTE_MIN = 3;
const NOTE_MAX = 255;

interface CloseRegisterModalProps {
  sessionId: number;
  registerName: string;
  /** Datos ya cargados de la sesión; se vuelven a consultar al abrir para usar cifras al día. */
  initialDetail?: RegisterSessionDetail | null;
  onCancel: () => void;
  onClosed: (result: CloseRegisterSessionResponse, replayed: boolean, sessionId: number) => void;
}

type ClosePayload = { session_id: number; counted_cents: number; difference_note: string | null };

function signedBs(cents: number): string {
  if (cents === 0) return formatCentsToBolivianos(0);
  return `${cents > 0 ? '+' : '−'}${formatCentsToBolivianos(Math.abs(cents))}`;
}

export function CloseRegisterModal({
  sessionId,
  registerName,
  initialDetail = null,
  onCancel,
  onClosed,
}: CloseRegisterModalProps) {
  const [detail, setDetail] = useState<RegisterSessionDetail | null>(
    initialDetail && initialDetail.id === sessionId ? initialDetail : null,
  );
  const [loadingDetail, setLoadingDetail] = useState(true);
  const [countedText, setCountedText] = useState('');
  const [countedTouched, setCountedTouched] = useState(false);
  const [note, setNote] = useState('');
  const [noteTouched, setNoteTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverFieldErrors, setServerFieldErrors] = useState<Record<string, string[]>>({});
  const slotRef = useRef<PendingIdempotentSlot<ClosePayload> | null>(null);

  const dirty = countedText.trim() !== '' || note.trim() !== '';
  const boxRef = useDialog<HTMLDivElement>({ onClose: onCancel, busy: saving || uncertain, dirty });

  useEffect(() => {
    let live = true;
    setLoadingDetail(true);
    getRegisterSessionDetail(sessionId)
      .then((d) => {
        if (live) setDetail(d);
      })
      .catch(() => {
        // Sin el detalle no mostramos la diferencia en vivo; el servidor la calcula al cerrar.
      })
      .finally(() => {
        if (live) setLoadingDetail(false);
      });
    return () => {
      live = false;
    };
  }, [sessionId]);

  const parsed = useMemo(() => parseMoneyInput(countedText, MAX_COUNTED_CENTS), [countedText]);
  const expected = detail?.expected_cash_cents ?? null;
  const differenceCents =
    parsed.cents !== null && expected !== null ? parsed.cents - expected : null;
  const noteRequired = differenceCents !== null && differenceCents !== 0;
  const trimmedNote = note.trim();

  const countedError =
    serverFieldErrors.counted_cents?.[0] ??
    parsed.error ??
    (countedTouched && countedText.trim() === '' ? 'Escribe cuánto efectivo contaste en la caja.' : null);
  let noteError: string | null = serverFieldErrors.difference_note?.[0] ?? null;
  if (!noteError && noteRequired && noteTouched && trimmedNote.length < NOTE_MIN) {
    noteError = 'Explica la diferencia entre lo contado y lo esperado.';
  }

  const canSubmit =
    !saving &&
    !uncertain &&
    parsed.cents !== null &&
    parsed.error === null &&
    (!noteRequired || (trimmedNote.length >= NOTE_MIN && trimmedNote.length <= NOTE_MAX));

  async function submit(useLockedSlot: boolean) {
    if (saving) return;
    setError(null);
    let slot = slotRef.current;
    if (!useLockedSlot || !slot) {
      if (!canSubmit || parsed.cents === null) {
        setCountedTouched(true);
        setNoteTouched(true);
        return;
      }
      slot = resolveIdempotentSlot(
        slotRef.current,
        `close-session:${sessionId}`,
        { session_id: sessionId, counted_cents: parsed.cents, difference_note: trimmedNote || null },
        'close',
      );
      slotRef.current = slot;
    }

    setSaving(true);
    try {
      const { data, replayed } = await closeRegisterSessionWithNote(
        slot.payload.session_id,
        slot.payload.counted_cents,
        slot.payload.difference_note,
        slot.key,
      );
      slotRef.current = null;
      setUncertain(false);
      onClosed(data, replayed, sessionId);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.isUncertainNetwork) {
          setUncertain(true);
          setError(err.message);
        } else {
          if (err.status === 409 || err.status === 422) slotRef.current = null;
          setUncertain(false);
          setServerFieldErrors(err.fieldErrors ?? {});
          if (err.status === 422 && (err.fieldErrors?.difference_note || err.fieldErrors?.counted_cents)) {
            setNoteTouched(true);
            setError(null);
          } else {
            setError(err.message);
          }
        }
      } else {
        setError('No se pudo cerrar la caja. Intenta de nuevo.');
      }
    } finally {
      setSaving(false);
    }
  }

  async function verifyAfterUncertain() {
    setSaving(true);
    setError(null);
    try {
      const d = await getRegisterSessionDetail(sessionId);
      if (d.closed_at !== null) {
        slotRef.current = null;
        setUncertain(false);
        onClosed(
          {
            cash_sales_cents: d.cash_sales_cents,
            card_sales_cents: d.card_sales_cents ?? 0,
            qr_sales_cents: d.qr_sales_cents,
            cash_in_cents: d.cash_in_cents,
            cash_out_cents: d.cash_out_cents,
            expected_cash_cents: d.expected_cash_cents ?? 0,
            counted_cents: d.counted_cents ?? 0,
            difference_cents: d.difference_cents ?? 0,
          },
          true,
          sessionId,
        );
      } else {
        setError('La caja sigue abierta. Pulsa «Reintentar cierre» para enviarlo de nuevo sin duplicarlo.');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo consultar la caja.');
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    void submit(uncertain);
  }

  let diffTone = 'is-pending';
  let diffText = 'Escribe lo contado para ver la diferencia';
  if (differenceCents !== null) {
    if (differenceCents === 0) {
      diffTone = 'is-ok';
      diffText = 'Cuadra exacto';
    } else if (differenceCents < 0) {
      diffTone = 'is-short';
      diffText = 'Falta efectivo';
    } else {
      diffTone = 'is-over';
      diffText = 'Sobra efectivo';
    }
  } else if (!loadingDetail && expected === null) {
    diffText = 'La diferencia se calculará al cerrar';
  }

  return (
    <div className="mj-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="modal-close-register-title">
      <div className="mj-modal cb-close-modal" ref={boxRef}>
        <div className="mj-modal-header">
          <div>
            <h2 id="modal-close-register-title" className="mj-modal-title">
              Cerrar caja
            </h2>
            <div className="cb-muted-sm">
              {registerName} · Sesión #{sessionId}
            </div>
          </div>
          <button
            type="button"
            className="mj-banner-close cb-modal-close"
            onClick={() => !saving && !uncertain && onCancel()}
            disabled={saving || uncertain}
            aria-label="Cerrar ventana"
          >
            <XIcon size={18} />
          </button>
        </div>

        <dl className="cb-close-summary" aria-busy={loadingDetail}>
          <div>
            <dt>Apertura</dt>
            <dd>{detail ? formatCentsToBolivianos(detail.opening_cents) : '—'}</dd>
          </div>
          <div>
            <dt>Ventas en efectivo</dt>
            <dd>{detail ? formatCentsToBolivianos(detail.cash_sales_cents) : '—'}</dd>
          </div>
          <div>
            <dt>Ventas con tarjeta (terminal)</dt>
            <dd>{detail ? formatCentsToBolivianos(detail.card_sales_cents ?? 0) : '—'}</dd>
          </div>
          <div>
            <dt>Ventas por QR (banco)</dt>
            <dd>{detail ? formatCentsToBolivianos(detail.qr_sales_cents) : '—'}</dd>
          </div>
          <div>
            <dt>Ingresos</dt>
            <dd>{detail ? formatCentsToBolivianos(detail.cash_in_cents) : '—'}</dd>
          </div>
          <div>
            <dt>Retiros</dt>
            <dd>{detail ? formatCentsToBolivianos(detail.cash_out_cents) : '—'}</dd>
          </div>
          <div className="is-total">
            <dt>Debe haber en caja</dt>
            <dd>{expected !== null ? formatCentsToBolivianos(expected) : loadingDetail ? 'Calculando…' : 'No disponible'}</dd>
          </div>
        </dl>

        {uncertain ? (
          <div className="mj-uncertain-box" role="alert">
            <h3>No sabemos si la caja se cerró</h3>
            <p>
              {error ??
                'Se cortó la conexión al enviar el cierre. Reintenta o consulta el estado: no se cerrará dos veces.'}
            </p>
            <div className="cb-actions-row">
              <button type="button" className="mj-btn mj-btn-primary mj-btn-sm" onClick={() => void submit(true)} disabled={saving}>
                {saving ? 'Reintentando…' : 'Reintentar cierre'}
              </button>
              <button
                type="button"
                className="mj-btn mj-btn-secondary mj-btn-sm"
                onClick={() => void verifyAfterUncertain()}
                disabled={saving}
              >
                Consultar estado de la caja
              </button>
            </div>
          </div>
        ) : (
          <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
        )}

        <form className="mj-form-grid" onSubmit={handleSubmit} noValidate>
          <div className="mj-field">
            <label className="mj-label" htmlFor="counted-amount-bs">
              Efectivo contado
            </label>
            <input
              id="counted-amount-bs"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              maxLength={20}
              className={`mj-input cb-money-input ${countedError ? 'has-error' : ''}`}
              placeholder="Ej. 350,50"
              value={countedText}
              onChange={(e) => {
                setCountedText(e.target.value);
                if (serverFieldErrors.counted_cents) setServerFieldErrors((p) => ({ ...p, counted_cents: [] }));
              }}
              onBlur={() => setCountedTouched(true)}
              disabled={saving || uncertain}
              required
              aria-required="true"
              aria-invalid={countedError ? true : undefined}
              aria-describedby={countedError ? 'counted-amount-error' : 'counted-amount-hint'}
              data-autofocus
            />
            {countedError ? (
              <span id="counted-amount-error" className="mj-field-error">
                {countedError}
              </span>
            ) : (
              <span id="counted-amount-hint" className="mj-field-hint">
                Cuenta billetes y monedas de la caja.
              </span>
            )}
          </div>

          <div className={`cb-diff-line ${diffTone}`} aria-live="polite">
            <span>Diferencia</span>
            <strong>{differenceCents !== null ? signedBs(differenceCents) : '—'}</strong>
            <span className="cb-diff-note">{diffText}</span>
          </div>

          {(noteRequired || serverFieldErrors.difference_note?.length || expected === null) && (
            <div className="mj-field">
              <label className="mj-label" htmlFor="close-difference-note">
                Motivo de la diferencia
              </label>
              <textarea
                id="close-difference-note"
                className={`mj-textarea ${noteError ? 'has-error' : ''}`}
                rows={2}
                maxLength={NOTE_MAX}
                placeholder="Ej. Di cambio de más a un cliente"
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  if (serverFieldErrors.difference_note) setServerFieldErrors((p) => ({ ...p, difference_note: [] }));
                }}
                onBlur={() => setNoteTouched(true)}
                disabled={saving || uncertain}
                required={noteRequired}
                aria-invalid={noteError ? true : undefined}
                aria-describedby={noteError ? 'close-note-error' : 'close-note-hint'}
              />
              {noteError ? (
                <span id="close-note-error" className="mj-field-error">
                  {noteError}
                </span>
              ) : (
                <span id="close-note-hint" className="mj-field-hint">
                  {noteRequired
                    ? 'Lo contado no coincide: explica brevemente por qué.'
                    : 'Escríbelo solo si lo contado no coincide con lo esperado.'}
                </span>
              )}
            </div>
          )}

          <p className="cb-muted-sm" style={{ margin: 0 }}>
            Al cerrar ya no podrás vender ni registrar movimientos en esta sesión.
          </p>

          <div className="mj-modal-footer">
            <button type="button" className="mj-btn mj-btn-ghost" onClick={onCancel} disabled={saving || uncertain}>
              Seguir vendiendo
            </button>
            <button type="submit" className="mj-btn mj-btn-accent" disabled={!canSubmit}>
              <ClipboardCheckIcon size={16} />
              <span>{saving ? 'Cerrando caja…' : 'Cerrar caja'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
