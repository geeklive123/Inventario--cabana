import { useEffect, useRef, useState } from 'react';
import { createSaleReturn, listBranchRegisterSessions, quoteExchange } from '../api/client';
import { ApiError } from '../api/errors';
import { confirmDiscard, useDialog } from '../hooks/useDialog';
import type {
  CreateSaleReturnPayload,
  CreateSaleReturnResponse,
  PosCartLineInput,
  QuoteResponse,
  RefundMethod,
  RegisterSessionListItem,
  SaleDetailResponse,
  SaleReturnKind,
} from '../types/api';
import { resolveIdempotentSlot, type PendingIdempotentSlot } from '../utils/idempotency';
import { formatCentsToBolivianos, parseMoneyInput } from '../utils/money';
import { paymentLabel, returnAmount } from '../utils/saleReturns';
import { XIcon } from './CashierIcons';
import { ExchangePicker, type ExchangeItem } from './ExchangePicker';
import { FeedbackBanner } from './FeedbackBanner';
import { MinusIcon, PlusIcon } from './Icons';

const REASON_MAX = 200;
const QUOTE_DELAY_MS = 200;
const SUBMIT_LABEL: Record<SaleReturnKind, string> = {
  void: 'Anular venta',
  return: 'Registrar devolución',
  exchange: 'Registrar cambio',
};

function errorText(err: unknown, fallback: string): string {
  if (!(err instanceof ApiError)) return fallback;
  return Object.values(err.fieldErrors ?? {})[0]?.[0] ?? err.message;
}

const toPayloadItem = ({ sku, presentation, quantity, apply_discount }: ExchangeItem) => ({
  sku,
  presentation,
  quantity,
  ...(apply_discount ? { apply_discount } : {}),
});

/** Qué quedó registrado y qué dinero tiene que pasar de manos ahora. */
function doneMessage(saleId: number, data: CreateSaleReturnResponse): string {
  const refund = data.refund_cents ?? data.total_cents;
  const charged = data.charged_cents ?? 0;
  const change = data.change_cents ?? 0;
  const give =
    refund <= 0
      ? ''
      : data.refund_method === 'cash'
        ? ` Entrega ${formatCentsToBolivianos(refund)} en efectivo al cliente.`
        : ` Devuelve ${formatCentsToBolivianos(refund)} al cliente por transferencia o por el terminal.`;
  if (data.kind === 'void') return `Venta #${saleId} anulada.${give}`;
  if (data.kind === 'return') return `Devolución registrada en la venta #${saleId}.${give}`;
  const paid = ` Diferencia cobrada: ${formatCentsToBolivianos(charged)}.${
    change > 0 ? ` Entrega ${formatCentsToBolivianos(change)} de cambio.` : ''
  }`;
  return `Cambio registrado. Lo que se lleva quedó en la venta #${data.new_sale_id}.${
    charged > 0 ? paid : give || ' No hay diferencia de dinero.'
  }`;
}

interface SaleReturnModalProps {
  sale: SaleDetailResponse;
  onCancel: () => void;
  onDone: (message: string) => void;
}

/** Anula la venta completa, devuelve algunos productos o los cambia por otros. */
export function SaleReturnModal({ sale, onCancel, onDone }: SaleReturnModalProps) {
  const alreadyReturned = sale.return_status === 'partial';
  const [kind, setKind] = useState<SaleReturnKind>(alreadyReturned ? 'return' : 'void');
  const [units, setUnits] = useState<Record<number, number>>({});
  const [damaged, setDamaged] = useState<Record<number, boolean>>({});
  // Si se pagó en efectivo, lo normal es devolver efectivo. En los demás casos la persona decide.
  const [method, setMethod] = useState<RefundMethod | null>(sale.payment_method === 'cash' ? 'cash' : null);
  const [tills, setTills] = useState<RegisterSessionListItem[] | null>(null);
  const [tillsFailed, setTillsFailed] = useState(false);
  const [tillId, setTillId] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [newItems, setNewItems] = useState<ExchangeItem[]>([]);
  const [quoted, setQuoted] = useState<{ key: string; quote: QuoteResponse | null; error: string | null } | null>(null);
  const [quoteRound, setQuoteRound] = useState(0);
  const [payment, setPayment] = useState<'cash' | 'card'>('cash');
  const [receivedText, setReceivedText] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const slotRef = useRef<PendingIdempotentSlot<CreateSaleReturnPayload> | null>(null);
  const locked = saving || uncertain;
  const dirty = reason.trim() !== '' || newItems.length > 0 || Object.values(units).some((n) => n > 0);
  const boxRef = useDialog<HTMLDivElement>({
    onClose: onCancel,
    busy: locked,
    dirty,
  });

  const branchId = sale.branch_id as number;
  useEffect(() => {
    let live = true;
    listBranchRegisterSessions({ branchId, status: 'open', perPage: 100 })
      .then((res) => {
        if (!live) return;
        setTills(res.data);
        // Con varias cajas abiertas hay que elegir: el efectivo sale de un cajón concreto.
        if (res.data.length === 1) setTillId(res.data[0].id);
      })
      .catch(() => {
        if (live) setTillsFailed(true);
      });
    return () => {
      live = false;
    };
  }, [branchId]);

  const rows = sale.lines.map((line) => {
    const id = line.id as number;
    const before = line.returned_units ?? 0;
    const left = line.units - before;
    const count = kind === 'void' ? left : Math.min(units[id] ?? 0, left);
    return {
      id,
      line,
      left,
      count,
      amount: returnAmount(line.subtotal_cents, line.units, before, count),
    };
  });
  const totalCents = rows.reduce((sum, row) => sum + row.amount, 0);
  const totalUnits = rows.reduce((sum, row) => sum + row.count, 0);

  const exchange = kind === 'exchange';
  const returning = rows.filter((row) => row.count > 0);
  // Nunca se cobra un importe viejo: la cotización solo vale para lo que se devuelve y se lleva en este momento.
  const quoteKey =
    exchange && newItems.length > 0
      ? JSON.stringify([
          returning.map((row) => ({ sale_line_id: row.id, units: row.count })),
          newItems.map(toPayloadItem),
          quoteRound,
        ])
      : null;
  const quote = quoted?.key === quoteKey ? quoted.quote : null;
  const quoteError = quoted?.key === quoteKey ? quoted.error : null;

  useEffect(() => {
    if (quoteKey === null) return;
    let live = true;
    const [items, taken] = JSON.parse(quoteKey) as [{ sale_line_id: number; units: number }[], PosCartLineInput[]];
    const timer = window.setTimeout(() => {
      quoteExchange(sale.id, items, taken)
        .then((result) => {
          if (live) setQuoted({ key: quoteKey, quote: result, error: null });
        })
        .catch((err) => {
          if (live) setQuoted({ key: quoteKey, quote: null, error: errorText(err, 'No se pudo calcular el precio.') });
        });
    }, QUOTE_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [sale.id, quoteKey]);

  // Positivo: paga el cliente. Negativo: se le devuelve. null: todavía no hay precio.
  const difference = !exchange ? -totalCents : quote ? quote.total_cents - totalCents : null;
  const clientPays = exchange && difference !== null && difference > 0;
  const clientReceives = !exchange || (difference !== null && difference < 0);
  const cashOut = clientReceives && method === 'cash';
  const received = parseMoneyInput(receivedText);
  const receivedCents = payment === 'card' ? difference : received.cents;
  const missingItems = newItems.length === 0 ? 'Elige qué se lleva el cliente.' : null;

  const problems = {
    newItems: exchange ? (missingItems ?? quoteError ?? (quote ? null : 'Espera a que se calcule el precio.')) : null,
    received:
      clientPays && payment === 'cash'
        ? (received.error ??
          (received.cents === null || received.cents < (difference ?? 0)
            ? 'El monto recibido no cubre la diferencia.'
            : null))
        : null,
    items: totalUnits === 0 ? 'Elige cuántas unidades devuelve el cliente.' : null,
    method: clientReceives && method === null ? 'Elige cómo se devuelve el dinero.' : null,
    till:
      tillId !== null
        ? null
        : exchange
          ? 'Elige la caja donde se registra el cambio.'
          : cashOut
            ? 'Elige la caja de donde sale el efectivo.'
            : null,
    reason: (reason.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 3 ? 'Escribe el motivo.' : null,
  };

  function setCount(id: number, left: number, value: number) {
    setUnits((prev) => ({
      ...prev,
      [id]: Math.max(0, Math.min(left, Number.isFinite(value) ? Math.trunc(value) : 0)),
    }));
  }

  async function submit() {
    if (saving) return;
    setError(null);
    let slot = slotRef.current;
    if (!uncertain || !slot) {
      setAttempted(true);
      if (Object.values(problems).some(Boolean)) return;
      slot = resolveIdempotentSlot<CreateSaleReturnPayload>(
        slotRef.current,
        `sale-return:${sale.id}`,
        {
          kind,
          refund_method: clientReceives ? method : null,
          register_session_id: exchange || cashOut ? tillId : null,
          reason: reason.trim(),
          ...(kind !== 'void'
            ? {
                items: returning.map((row) => ({
                  sale_line_id: row.id,
                  units: row.count,
                  restock: !damaged[row.id],
                })),
              }
            : {}),
          ...(exchange && quote
            ? {
                new_items: newItems.map(toPayloadItem),
                expected_total_cents: quote.total_cents,
                payment_method: clientPays ? payment : null,
                received_cents: clientPays ? receivedCents : null,
              }
            : {}),
        },
        'return',
      );
      slotRef.current = slot;
    }
    setSaving(true);
    try {
      const { data } = await createSaleReturn(sale.id, slot.payload, slot.key);
      slotRef.current = null;
      onDone(doneMessage(sale.id, data));
    } catch (err) {
      if (err instanceof ApiError && err.isUncertainNetwork) {
        setUncertain(true);
      } else {
        slotRef.current = null;
        setUncertain(false);
        setError(errorText(err, 'No se pudo registrar. Intenta de nuevo.'));
        // Precio cambiado: se vuelve a cotizar y la persona confirma la diferencia nueva.
        if (err instanceof ApiError && err.code === 'PRICE_CHANGED') setQuoteRound((n) => n + 1);
      }
    } finally {
      setSaving(false);
    }
  }

  function close() {
    if (!locked && confirmDiscard(dirty)) onCancel();
  }

  const problem = (key: keyof typeof problems) =>
    attempted && problems[key] ? (
      <span className="mj-field-error" role="alert">
        {problems[key]}
      </span>
    ) : null;

  return (
    <div className="mj-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="sale-return-title">
      <div className="mj-modal mj-modal-lg" ref={boxRef}>
        <div className="mj-modal-header">
          <div>
            <h2 id="sale-return-title" className="mj-modal-title">
              Anular, devolver o cambiar
            </h2>
            <div className="cb-muted-sm">
              Venta #{sale.id} · {formatCentsToBolivianos(sale.total_cents)} · {paymentLabel(sale.payment_method)}
            </div>
          </div>
          <button
            type="button"
            className="mj-banner-close cb-modal-close"
            onClick={close}
            disabled={locked}
            aria-label="Cerrar ventana"
          >
            <XIcon size={18} />
          </button>
        </div>

        {uncertain ? (
          <div className="mj-uncertain-box" role="alert">
            <h3>No sabemos si quedó registrado</h3>
            <p>Se cortó la conexión. Reintenta antes de entregar dinero: no se registrará dos veces.</p>
          </div>
        ) : (
          <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
        )}

        <form
          className="mj-form-grid"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset className="cb-return-options" disabled={locked}>
            <legend className="mj-label">Qué quieres hacer</legend>
            <label className={kind === 'void' ? 'is-active' : ''}>
              <input
                type="radio"
                name="return-kind"
                checked={kind === 'void'}
                disabled={alreadyReturned}
                onChange={() => setKind('void')}
              />
              <span>
                <strong>Anular la venta completa</strong>
                <small>
                  {alreadyReturned
                    ? 'No disponible: ya se devolvieron productos de esta venta.'
                    : 'Todo vuelve al stock y se devuelve el total.'}
                </small>
              </span>
            </label>
            <label className={kind === 'return' ? 'is-active' : ''}>
              <input type="radio" name="return-kind" checked={kind === 'return'} onChange={() => setKind('return')} />
              <span>
                <strong>Devolver productos</strong>
                <small>Eliges cuáles y cuántas unidades.</small>
              </span>
            </label>
            <label className={exchange ? 'is-active' : ''}>
              <input type="radio" name="return-kind" checked={exchange} onChange={() => setKind('exchange')} />
              <span>
                <strong>Cambiar por otros productos</strong>
                <small>Se cobra o se devuelve solo la diferencia.</small>
              </span>
            </label>
          </fieldset>

          {kind !== 'void' && (
            <div className="mj-field">
              {exchange && <span className="mj-label">Qué devuelve el cliente</span>}
              <ul className="cb-return-lines">
                {rows.map(({ id, line, left, count, amount }) => (
                  <li key={id}>
                    <div className="cb-return-name">
                      <strong>{line.name}</strong>
                      <span className="cb-muted-sm">
                        {line.sku} · {left === 0 ? 'Ya devuelto' : `${left} u. por devolver`}
                      </span>
                    </div>
                    {left > 0 && (
                      <>
                        <div className="cb-return-stepper">
                          <button
                            type="button"
                            className="mj-btn mj-btn-secondary mj-btn-sm"
                            aria-label={`Quitar una unidad de ${line.name}`}
                            disabled={locked || count === 0}
                            onClick={() => setCount(id, left, count - 1)}
                          >
                            <MinusIcon size={16} />
                          </button>
                          <input
                            className="mj-input"
                            inputMode="numeric"
                            aria-label={`Unidades a devolver de ${line.name}`}
                            value={count}
                            disabled={locked}
                            onFocus={(event) => event.target.select()}
                            onChange={(event) => setCount(id, left, Number(event.target.value.replace(/\D/g, '')))}
                          />
                          <button
                            type="button"
                            className="mj-btn mj-btn-secondary mj-btn-sm"
                            aria-label={`Agregar una unidad de ${line.name}`}
                            disabled={locked || count === left}
                            onClick={() => setCount(id, left, count + 1)}
                          >
                            <PlusIcon size={16} />
                          </button>
                        </div>
                        <strong className="mj-money cb-return-amount">{formatCentsToBolivianos(amount)}</strong>
                        {count > 0 && (
                          <label className="cb-return-damaged">
                            <input
                              type="checkbox"
                              checked={damaged[id] ?? false}
                              disabled={locked}
                              onChange={(event) =>
                                setDamaged((prev) => ({
                                  ...prev,
                                  [id]: event.target.checked,
                                }))
                              }
                            />
                            <span>Está dañado: no vuelve al stock</span>
                          </label>
                        )}
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {problem('items')}
            </div>
          )}

          {exchange && (
            <>
              <ExchangePicker
                branchId={branchId}
                items={newItems}
                quote={quote}
                disabled={locked}
                onChange={setNewItems}
              />
              {quoteError ? (
                <span className="mj-field-error" role="alert">
                  {quoteError}
                </span>
              ) : (
                problem('newItems')
              )}
            </>
          )}

          {clientPays && (
            <>
              <fieldset className="cb-return-options" disabled={locked}>
                <legend className="mj-label">Cómo paga la diferencia</legend>
                <label className={payment === 'cash' ? 'is-active' : ''}>
                  <input
                    type="radio"
                    name="exchange-payment"
                    checked={payment === 'cash'}
                    onChange={() => setPayment('cash')}
                  />
                  <span>
                    <strong>Efectivo</strong>
                    <small>Entra a la caja elegida.</small>
                  </span>
                </label>
                <label className={payment === 'card' ? 'is-active' : ''}>
                  <input
                    type="radio"
                    name="exchange-payment"
                    checked={payment === 'card'}
                    onChange={() => setPayment('card')}
                  />
                  <span>
                    <strong>Tarjeta</strong>
                    <small>Cobra la diferencia exacta en el terminal antes de registrar.</small>
                  </span>
                </label>
              </fieldset>
              {payment === 'cash' && (
                <div className="mj-field">
                  <label className="mj-label" htmlFor="exchange-received">
                    Efectivo recibido (Bs)
                  </label>
                  <input
                    id="exchange-received"
                    className="mj-input"
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={14}
                    value={receivedText}
                    disabled={locked}
                    onChange={(event) => setReceivedText(event.target.value)}
                  />
                  {received.cents !== null && received.cents > (difference ?? 0) && (
                    <span className="cb-muted-sm">
                      Cambio a entregar: {formatCentsToBolivianos(received.cents - (difference ?? 0))}
                    </span>
                  )}
                  {problem('received')}
                </div>
              )}
            </>
          )}

          {clientReceives && (
            <fieldset className="cb-return-options" disabled={locked}>
              <legend className="mj-label">
                {exchange ? 'Cómo se devuelve la diferencia' : 'Cómo se devuelve el dinero'}
              </legend>
              <label className={method === 'cash' ? 'is-active' : ''}>
                <input
                  type="radio"
                  name="return-method"
                  checked={method === 'cash'}
                  onChange={() => setMethod('cash')}
                />
                <span>
                  <strong>Efectivo de una caja</strong>
                  <small>Se descuenta del efectivo que debe haber en la caja.</small>
                </span>
              </label>
              <label className={method === 'external' ? 'is-active' : ''}>
                <input
                  type="radio"
                  name="return-method"
                  checked={method === 'external'}
                  onChange={() => setMethod('external')}
                />
                <span>
                  <strong>Por fuera de la caja</strong>
                  <small>Transferencia o terminal. El sistema lo anota, pero no envía el dinero.</small>
                </span>
              </label>
            </fieldset>
          )}
          {problem('method')}

          {(exchange || cashOut) && (
            <div className="mj-field">
              <label className="mj-label" htmlFor="return-till">
                {exchange ? 'Caja donde se registra el cambio' : 'Caja de donde sale el efectivo'}
              </label>
              {tillsFailed ? (
                <span className="mj-field-error" role="alert">
                  No se pudieron cargar las cajas abiertas. Cierra esta ventana e intenta de nuevo.
                </span>
              ) : tills !== null && tills.length === 0 ? (
                <span className="mj-field-error" role="alert">
                  {exchange
                    ? 'No hay una caja abierta. Abre una para registrar el cambio.'
                    : 'No hay una caja abierta. Abre una para devolver efectivo.'}
                </span>
              ) : (
                <select
                  id="return-till"
                  className="mj-select"
                  value={tillId ?? ''}
                  disabled={locked || tills === null}
                  onChange={(event) => setTillId(event.target.value ? Number(event.target.value) : null)}
                >
                  <option value="">{tills === null ? 'Cargando cajas…' : 'Elige una caja abierta'}</option>
                  {tills?.map((till) => (
                    <option key={till.id} value={till.id}>
                      {till.register_name}
                      {till.user_name ? ` · ${till.user_name}` : ''}
                    </option>
                  ))}
                </select>
              )}
              {tills !== null && tills.length > 0 && problem('till')}
            </div>
          )}

          <div className="mj-field">
            <label className="mj-label" htmlFor="return-reason">
              Motivo
            </label>
            <input
              id="return-reason"
              className="mj-input"
              maxLength={REASON_MAX}
              autoComplete="off"
              placeholder="Ej. Producto con falla"
              value={reason}
              disabled={locked}
              onChange={(event) => setReason(event.target.value)}
              data-autofocus
            />
            {problem('reason')}
          </div>

          {exchange ? (
            <div aria-live="polite">
              <div className="cb-exchange-sum">
                <span>Devuelve ({totalUnits} u.)</span>
                <span className="mj-money">{formatCentsToBolivianos(totalCents)}</span>
              </div>
              <div className="cb-exchange-sum">
                <span>Se lleva</span>
                <span className="mj-money">{quote ? formatCentsToBolivianos(quote.total_cents) : '—'}</span>
              </div>
              <div className="cb-return-total">
                <span>
                  {clientPays
                    ? 'El cliente paga'
                    : difference !== null && difference < 0
                      ? 'Se le devuelve'
                      : 'Diferencia'}
                </span>
                <strong className="mj-money">
                  {difference === null ? '—' : formatCentsToBolivianos(Math.abs(difference))}
                </strong>
              </div>
            </div>
          ) : (
            <div className="cb-return-total" aria-live="polite">
              <span>
                A devolver <small>({totalUnits} u.)</small>
              </span>
              <strong className="mj-money">{formatCentsToBolivianos(totalCents)}</strong>
            </div>
          )}

          <div className="mj-modal-footer">
            <button type="button" className="mj-btn mj-btn-secondary" onClick={close} disabled={locked}>
              Volver
            </button>
            <button type="submit" className="mj-btn mj-btn-primary" disabled={saving}>
              {saving ? 'Registrando…' : uncertain ? 'Reintentar' : SUBMIT_LABEL[kind]}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
