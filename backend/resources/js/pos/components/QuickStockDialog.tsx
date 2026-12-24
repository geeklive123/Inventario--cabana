import { useEffect, useRef, useState } from 'react';
import {
  changeProductBranchStockMode,
  configureProductBranchStock,
  createProductInventoryMovementIdempotent,
  getProductBranchStock,
} from '../api/client';
import { ApiError } from '../api/errors';
import type { AdminProduct, ProductBranchStock } from '../types/api';
import { resolveIdempotentSlot, type PendingIdempotentSlot } from '../utils/idempotency';
import { formatUnits } from '../utils/money';
import { AdminDialog } from './AdminDialog';
import { FeedbackBanner } from './FeedbackBanner';

type Mode = 'add' | 'set';

const MAX_UNITS = 4_294_967_295;
/** Desde aquí conviene preguntar: suele ser un código leído en el campo o un cero de más. */
const LARGE_ADD = 10_000;
const LARGE_CHANGE = 100;
const DEFAULT_REASON: Record<Mode, string> = { add: 'Ingreso de mercadería', set: 'Corrección de stock' };
const unitsText = (n: number) => `${formatUnits(n)} ${n === 1 ? 'unidad' : 'unidades'}`;

interface QuickStockDialogProps {
  product: Pick<AdminProduct, 'id' | 'name' | 'sku'>;
  branchId: number;
  branchName: string | null;
  onClose: () => void;
  onSaved: (stock: ProductBranchStock, message: string) => void;
  /** Abre la ficha completa: kárdex, conteo y modalidad. */
  onOpenProduct: () => void;
}

/** Cambia el stock de un producto en la sucursal activa sin salir de la lista. Queda en el kárdex como cualquier movimiento. */
export function QuickStockDialog({ product, branchId, branchName, onClose, onSaved, onOpenProduct }: QuickStockDialogProps) {
  // Se vuelve a leer al abrir: la lista puede tener un rato en pantalla.
  const [stock, setStock] = useState<ProductBranchStock | null>(null);
  const [mode, setMode] = useState<Mode>('add');
  const [units, setUnits] = useState('');
  const [reason, setReason] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unitsError, setUnitsError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const slotRef = useRef<PendingIdempotentSlot<unknown> | null>(null);
  const unitsRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    getProductBranchStock(branchId, product.id)
      .then((s) => {
        if (live) setStock(s);
      })
      .catch((err) => {
        if (live) setError(err instanceof ApiError ? err.message : 'No se pudo leer el stock. Cierra e intenta de nuevo.');
      });
    return () => {
      live = false;
    };
  }, [branchId, product.id]);

  const ready = stock !== null;
  useEffect(() => {
    if (ready) unitsRef.current?.focus();
  }, [ready]);

  const unlimited = stock?.mode === 'unlimited';
  // Con unidades contadas se puede sumar o corregir; si no, primero hay que decir cuántas hay.
  const counted = stock?.mode === 'controlled';
  const current = stock?.units ?? 0;
  const effectiveMode: Mode = counted ? mode : 'set';
  const reasonText = reason ?? (counted ? DEFAULT_REASON[mode] : unlimited ? 'Se empieza a llevar unidades' : 'Stock inicial');
  const typed = /^\d+$/.test(units.trim()) ? Number(units.trim()) : null;
  const result = typed === null ? null : effectiveMode === 'add' ? current + typed : typed;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!stock || savingRef.current) return;
    setError(null);
    const note = reasonText.trim();
    const wrongUnits =
      typed === null || result === null || result > MAX_UNITS
        ? 'Escribe la cantidad con un número entero, sin letras ni decimales.'
        : effectiveMode === 'add' && typed === 0
          ? 'Escribe cuántas unidades llegaron.'
          : counted && result === current
            ? `El stock ya es ${unitsText(current)}.`
            : null;
    const wrongReason = note.length < 3 ? 'Escribe el motivo.' : null;
    setUnitsError(wrongUnits);
    setReasonError(wrongReason);
    if (wrongUnits || wrongReason || typed === null || result === null) {
      if (wrongUnits) unitsRef.current?.focus();
      return;
    }
    const question =
      effectiveMode === 'add'
        ? typed >= LARGE_ADD && `Vas a sumar ${unitsText(typed)}. ¿Es correcto?`
        : (counted || unlimited) && result === 0
          ? 'El stock quedará en 0 y el producto no se podrá vender en esta sucursal. ¿Continuar?'
          : (counted ? Math.abs(result - current) >= LARGE_CHANGE : result >= LARGE_ADD) &&
            `El stock quedará en ${unitsText(result)}. ¿Es correcto?`;
    if (question && !window.confirm(question)) return;

    savingRef.current = true;
    setSaving(true);
    try {
      let saved: ProductBranchStock;
      if (unlimited) {
        await changeProductBranchStockMode(branchId, product.id, { mode: 'controlled', physical_units: result, reason: note });
        saved = { ...stock, mode: 'controlled', units: result, label: String(result) };
      } else if (!counted) {
        saved = await configureProductBranchStock(branchId, product.id, { mode: 'controlled', physical_units: result, reason: note });
      } else {
        // La corrección viaja como diferencia: si se vendió algo mientras tanto, esa venta no se pierde.
        const payload =
          effectiveMode === 'add'
            ? { type: 'entry' as const, quantity: typed, reason: note }
            : { type: 'adjustment' as const, quantity: result - current, reason: note };
        const slot = resolveIdempotentSlot(slotRef.current, `inventory-movement:${branchId}:${product.id}`, payload as unknown, 'inv');
        slotRef.current = slot;
        saved = await createProductInventoryMovementIdempotent(branchId, product.id, payload, slot.key);
      }
      onSaved(saved, `Stock de «${product.name}»: ${unitsText(saved.units ?? 0)}.`);
    } catch (err) {
      if (err instanceof ApiError && err.isUncertainNetwork) {
        setError('Se perdió la conexión. Vuelve a guardar: el movimiento no se duplicará.');
      } else {
        slotRef.current = null;
        setError(err instanceof ApiError ? err.message : 'No se pudo guardar el stock. Intenta de nuevo.');
      }
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <AdminDialog
      titleId="quick-stock-title"
      title="Editar stock"
      onClose={onClose}
      busy={saving}
      dirty={units.trim() !== ''}
      dirtyMessage="No guardaste el cambio de stock. ¿Cerrar y descartarlo?"
      className="mj-quick-stock"
    >
      <p className="mj-quick-stock-product">
        <strong>{product.name}</strong>
        <span>
          {product.sku}
          {branchName ? ` · ${branchName}` : ''}
        </span>
      </p>
      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      {stock === null && error === null && <p role="status">Leyendo el stock actual…</p>}

      <form onSubmit={save} noValidate>
        {ready && (
          <>
            {counted ? (
              <fieldset className="mj-quick-stock-modes" disabled={saving}>
                <legend className="mj-sr-only">Qué quieres hacer</legend>
                {(['add', 'set'] as const).map((value) => (
                  <label key={value} className={mode === value ? 'is-active' : ''}>
                    <input
                      type="radio"
                      name="quick-stock-mode"
                      checked={mode === value}
                      onChange={() => {
                        setMode(value);
                        setUnitsError(null);
                      }}
                    />
                    {value === 'add' ? 'Sumar lo que llegó' : 'Corregir el total'}
                  </label>
                ))}
              </fieldset>
            ) : (
              <p className="mj-quick-stock-note">
                {unlimited
                  ? 'Ahora se vende sin límite. Al guardar una cantidad, cada venta descontará unidades y no se podrá vender más de lo que hay.'
                  : 'Todavía no tiene stock en esta sucursal. Escribe cuántas unidades hay.'}
              </p>
            )}

            <div className="mj-field">
              <label className="mj-label" htmlFor="quick-stock-units">
                {effectiveMode === 'add' ? 'Unidades que llegaron' : 'Unidades que hay ahora'}
              </label>
              <input
                id="quick-stock-units"
                ref={unitsRef}
                className={`mj-input ${unitsError ? 'has-error' : ''}`}
                inputMode="numeric"
                autoComplete="off"
                maxLength={10}
                value={units}
                disabled={saving}
                aria-invalid={unitsError !== null}
                aria-describedby="quick-stock-result"
                onChange={(e) => {
                  setUnits(e.target.value);
                  setUnitsError(null);
                }}
              />
              {unitsError && (
                <span className="mj-field-error" role="alert">
                  {unitsError}
                </span>
              )}
              <p id="quick-stock-result" className="mj-quick-stock-result" aria-live="polite">
                {counted ? `Ahora: ${unitsText(current)}` : unlimited ? 'Ahora: ilimitado' : 'Sin configurar'}
                {result !== null && (
                  <>
                    {' → '}
                    <strong>quedará en {unitsText(result)}</strong>
                  </>
                )}
              </p>
            </div>

            <div className="mj-field">
              <label className="mj-label" htmlFor="quick-stock-reason">
                Motivo
              </label>
              <input
                id="quick-stock-reason"
                className={`mj-input ${reasonError ? 'has-error' : ''}`}
                maxLength={255}
                autoComplete="off"
                value={reasonText}
                disabled={saving}
                aria-invalid={reasonError !== null}
                onChange={(e) => {
                  setReason(e.target.value);
                  setReasonError(null);
                }}
              />
              {reasonError && (
                <span className="mj-field-error" role="alert">
                  {reasonError}
                </span>
              )}
            </div>
          </>
        )}
        <div className="mj-modal-footer">
          <button type="button" className="mj-btn mj-btn-ghost" onClick={onOpenProduct} disabled={saving}>
            Ver ficha y kárdex
          </button>
          {ready && (
            <button type="submit" className="mj-btn mj-btn-primary" disabled={saving}>
              {saving ? 'Guardando…' : 'Guardar stock'}
            </button>
          )}
        </div>
      </form>
    </AdminDialog>
  );
}
