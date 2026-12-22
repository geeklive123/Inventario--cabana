import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { createProductLabel, listProductLabels, removeProductLabel, renameProductLabel } from '../api/client';
import { ApiError } from '../api/errors';
import { AdminDialog, PencilIcon, normalizeNameKey } from '../components/AdminDialog';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { PlusIcon, TrashIcon } from '../components/Icons';
import { ProductTabs } from '../components/ProductTabs';
import type { AppScreen, ProductLabel, ProductLabelType } from '../types/api';
import { formatUnits } from '../utils/money';

const NAME_MAX = 255;

const TEXT = {
  category: { title: 'Categorías', add: 'Nueva categoría', one: 'categoría', none: 'Sin categoría', example: 'Ej. Peluches' },
  brand: { title: 'Marcas', add: 'Nueva marca', one: 'marca', none: 'Sin marca', example: 'Ej. Mattel' },
} as const;

const productsText = (n: number) => (n === 0 ? 'Sin productos' : `${formatUnits(n)} ${n === 1 ? 'producto' : 'productos'}`);
const movedText = (n: number) => (n === 0 ? '' : ` Se ${n === 1 ? 'actualizó' : 'actualizaron'} ${productsText(n)}.`);

function errorText(err: unknown): string {
  if (err instanceof ApiError) return Object.values(err.fieldErrors ?? {})[0]?.[0] ?? err.message;
  return 'No se pudo guardar. Inténtalo de nuevo.';
}

/** Administra las categorías y marcas que se eligen al crear productos. */
export function ProductLabelsScreen({ onNavigate }: { onNavigate: (screen: AppScreen) => void }) {
  return (
    <div>
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Productos</h1>
          <p className="mj-page-subtitle">
            Crea, renombra o elimina categorías y marcas. Los cambios se aplican a todos sus productos.
          </p>
        </div>
      </div>
      <ProductTabs active="admin-product-labels" onNavigate={onNavigate} />
      <div className="mj-labels-grid">
        <LabelsCard type="category" />
        <LabelsCard type="brand" />
      </div>
    </div>
  );
}

function LabelsCard({ type }: { type: ProductLabelType }) {
  const text = TEXT[type];
  const [labels, setLabels] = useState<ProductLabel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<ProductLabel | null>(null);
  const [removing, setRemoving] = useState<ProductLabel | null>(null);

  const load = useCallback(() => {
    setError(null);
    listProductLabels(type)
      .then(setLabels)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'No se pudo cargar la lista.'));
  }, [type]);
  useEffect(load, [load]);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (adding || name === '') return;
    setAdding(true);
    setError(null);
    setSuccess(null);
    try {
      setLabels(await createProductLabel(type, name));
      setNewName('');
      setSuccess(`Se agregó «${name}».`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setAdding(false);
    }
  }

  function handleDone(next: ProductLabel[], message: string) {
    setLabels(next);
    setError(null);
    setSuccess(message);
    setRenaming(null);
    setRemoving(null);
  }

  return (
    <section className="mj-card mj-labels-card" aria-labelledby={`labels-${type}-title`}>
      <h2 className="mj-card-title" id={`labels-${type}-title`}>
        {text.title}
        {labels && <small>{formatUnits(labels.length)}</small>}
      </h2>
      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      <FeedbackBanner kind="success" message={success} onDismiss={() => setSuccess(null)} />

      <form className="mj-labels-add" onSubmit={handleAdd} noValidate>
        <input
          className="mj-input"
          aria-label={text.add}
          placeholder={text.example}
          value={newName}
          maxLength={NAME_MAX}
          onChange={(e) => setNewName(e.target.value)}
          disabled={adding}
        />
        <button type="submit" className="mj-btn mj-btn-primary" disabled={adding || newName.trim() === ''}>
          <PlusIcon />
          <span>Agregar</span>
        </button>
      </form>

      {labels === null ? (
        error ? (
          <button type="button" className="mj-btn mj-btn-secondary" onClick={load}>
            Reintentar
          </button>
        ) : (
          <div className="mj-empty-state">
            <div className="mj-spinner" role="status" aria-label={`Cargando ${text.title.toLowerCase()}`} />
          </div>
        )
      ) : labels.length === 0 ? (
        <p className="mj-empty-state">Todavía no hay ninguna. Agrega la primera arriba.</p>
      ) : (
        <ul className="mj-labels-list">
          {labels.map((label) => (
            <li key={label.name}>
              <div>
                <strong>{label.name}</strong>
                <small>
                  {productsText(label.products)}
                  {label.is_default && ' · Por defecto'}
                </small>
              </div>
              {!label.is_default && (
                <span className="mj-labels-actions">
                  <button type="button" className="mj-icon-btn" aria-label={`Renombrar ${label.name}`} title="Renombrar" onClick={() => setRenaming(label)}>
                    <PencilIcon />
                  </button>
                  <button type="button" className="mj-icon-btn" aria-label={`Eliminar ${label.name}`} title="Eliminar" onClick={() => setRemoving(label)}>
                    <TrashIcon />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {renaming && labels && (
        <RenameDialog type={type} label={renaming} labels={labels} onClose={() => setRenaming(null)} onDone={handleDone} />
      )}
      {removing && labels && (
        <RemoveDialog type={type} label={removing} labels={labels} onClose={() => setRemoving(null)} onDone={handleDone} />
      )}
    </section>
  );
}

interface LabelDialogProps {
  type: ProductLabelType;
  label: ProductLabel;
  labels: ProductLabel[];
  onClose: () => void;
  onDone: (labels: ProductLabel[], message: string) => void;
}

function RenameDialog({ type, label, labels, onClose, onDone }: LabelDialogProps) {
  const [name, setName] = useState(label.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = name.trim();
  const twin = labels.find((l) => l.name !== label.name && normalizeNameKey(l.name) === normalizeNameKey(clean));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || clean === '' || clean === label.name) return;
    setSaving(true);
    setError(null);
    try {
      const res = await renameProductLabel(type, label.name, clean, twin !== undefined);
      onDone(
        res.labels,
        (twin ? `«${label.name}» se unió con «${twin.name}».` : `«${label.name}» ahora es «${clean}».`) + movedText(res.moved),
      );
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  return (
    <AdminDialog titleId="label-rename-title" title={`Renombrar «${label.name}»`} onClose={onClose} busy={saving}>
      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      <form className="mj-form-grid" onSubmit={handleSubmit} noValidate>
        <div className="mj-field">
          <label className="mj-label" htmlFor="label-new-name">Nuevo nombre</label>
          <input id="label-new-name" className="mj-input" value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} disabled={saving} />
          <span className="mj-field-hint" role="status">
            {twin
              ? `Ya existe «${twin.name}». ${label.products > 0 ? `${productsText(label.products)} pasarán a esa ${TEXT[type].one}` : 'Se unirán'} y no se puede deshacer.`
              : label.products > 0
                ? `Cambiará en ${productsText(label.products)}.`
                : 'Ningún producto la usa todavía.'}
          </span>
        </div>
        <div className="mj-modal-footer is-sticky">
          <button type="button" className="mj-btn mj-btn-ghost" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="submit" className="mj-btn mj-btn-primary" disabled={saving || clean === '' || clean === label.name}>
            {saving ? 'Guardando…' : twin ? `Unir con «${twin.name}»` : 'Guardar nombre'}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}

/** Valor del selector para «Sin categoría / Sin marca»: ningún nombre real puede ser vacío. */
const UNASSIGNED = '';

function RemoveDialog({ type, label, labels, onClose, onDone }: LabelDialogProps) {
  const text = TEXT[type];
  const [moveTo, setMoveTo] = useState(labels.find((l) => l.is_default)?.name ?? UNASSIGNED);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inUse = label.products > 0;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await removeProductLabel(type, label.name, inUse ? (moveTo === UNASSIGNED ? null : moveTo) : undefined);
      onDone(res.labels, `Se eliminó «${label.name}».${movedText(res.moved)}`);
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  return (
    <AdminDialog titleId="label-remove-title" title={`Eliminar «${label.name}»`} onClose={onClose} busy={saving}>
      <FeedbackBanner kind="error" message={error} onDismiss={() => setError(null)} />
      <form className="mj-form-grid" onSubmit={handleSubmit} noValidate>
        {inUse ? (
          <div className="mj-field">
            <label className="mj-label" htmlFor="label-move-to">Pasar {productsText(label.products)} a</label>
            <select id="label-move-to" className="mj-select" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} disabled={saving}>
              <option value={UNASSIGNED}>{text.none}</option>
              {labels.filter((l) => l.name !== label.name).map((l) => (
                <option key={l.name} value={l.name}>{l.name}</option>
              ))}
            </select>
            <span className="mj-field-hint">Los productos no se borran, solo cambian de {text.one}.</span>
          </div>
        ) : (
          <p>Ningún producto usa esta {text.one}.</p>
        )}
        <div className="mj-modal-footer is-sticky">
          <button type="button" className="mj-btn mj-btn-ghost" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="submit" className="mj-btn mj-btn-primary" disabled={saving}>{saving ? 'Eliminando…' : `Eliminar ${text.one}`}</button>
        </div>
      </form>
    </AdminDialog>
  );
}
