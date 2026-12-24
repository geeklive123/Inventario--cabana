import type { AuditChange, AuditLogEntry } from '../types/api';
import { BUSINESS_TIME_ZONE, parseServerDate } from '../utils/datetime';
import { formatCentsToBolivianos } from '../utils/money';
import { formatUsdCents } from '../utils/usdPricing';
import {
  BranchIcon,
  CashIcon,
  LockIcon,
  PackageIcon,
  QrCodeIcon,
  ReceiptIcon,
  ShieldIcon,
  TransferIcon,
  UsersIcon,
} from './Icons';

/** Qué hizo la persona, en una frase corta. El objeto (producto, usuario…) se agrega después. */
const ACTIONS: Record<string, string> = {
  'product.created': 'creó el producto',
  'product.updated': 'editó el producto',
  'product.pos_price_assigned': 'asignó desde caja el precio de',
  'pos.quick_price_enabled': 'activó el interruptor global de',
  'pos.quick_price_disabled': 'desactivó el interruptor global de',
  'product.activated': 'activó el producto',
  'product.deactivated': 'desactivó el producto',
  'product.cost_from_receipt': 'actualizó el costo, desde una recepción, de',
  'product.imported_prices_pending': 'dejó pendientes de configuración los precios importados de',
  'product.category_created': 'creó la categoría',
  'product.category_renamed': 'renombró la categoría',
  'product.category_merged': 'unió con otra la categoría',
  'product.category_deleted': 'eliminó la categoría',
  'product.brand_created': 'creó la marca',
  'product.brand_renamed': 'renombró la marca',
  'product.brand_merged': 'unió con otra la marca',
  'product.brand_deleted': 'eliminó la marca',
  'user.created': 'creó la cuenta de',
  'user.updated': 'editó la cuenta de',
  'user.activated': 'reactivó la cuenta de',
  'user.deactivated': 'desactivó la cuenta de',
  'user.branches_changed': 'cambió las sucursales de',
  'role.section_enabled': 'activó la vista',
  'role.section_disabled': 'apagó la vista',
  'role.created': 'creó el rol',
  'role.renamed': 'cambió el nombre del rol',
  'role.deleted': 'eliminó el rol',
  'role.reset': 'restableció los permisos de',
  'user.password_reset': 'restableció la contraseña de',
  'user.password_changed': 'cambió su contraseña',
  'auth.login': 'inició sesión',
  'auth.logout': 'cerró sesión',
  'auth.login_failed': 'Intento fallido de inicio de sesión',
  'branch.created': 'creó la sucursal',
  'branch.updated': 'renombró la sucursal',
  'register.created': 'creó la caja',
  'register.updated': 'renombró la caja',
  'register_session.force_closed': 'cerró desde administración la caja',
  'sale.card_confirmed': 'confirmó el cobro con tarjeta de',
  'sale.voided': 'anuló la',
  'sale.returned': 'registró una devolución de la',
  'sale.exchanged': 'registró un cambio de productos de la',
  'qr.dismissed': 'marcó como no cobrado un',
  'receipt.created': 'registró la',
  'transfer.created': 'registró el',
  'bank.settings_saved': 'guardó la configuración del banco',
};

/** Acciones sin objeto visible: la frase ya lo dice todo. */
const NO_SUBJECT = new Set(['user.password_changed', 'auth.login', 'auth.logout', 'auth.login_failed', 'bank.settings_saved']);

/** Acciones que conviene ver de un vistazo. */
const ATTENTION = new Set([
  'auth.login_failed',
  'product.deactivated',
  'user.deactivated',
  'user.password_reset',
  'register_session.force_closed',
  'qr.dismissed',
  'sale.voided',
  'sale.returned',
  'sale.exchanged',
  'bank.settings_saved',
]);

const FIELD_LABELS: Record<string, string> = {
  sku: 'SKU',
  barcodes: 'Otros códigos de barras',
  factory_code: 'Código de fábrica',
  name: 'Nombre',
  description: 'Descripción',
  category: 'Categoría',
  brand: 'Marca',
  cost_usd_cents: 'Costo de compra USD',
  retail_usd_cents: 'Precio público USD',
  wholesale_usd_cents: 'Precio mayorista USD',
  cost_cents: 'Costo',
  retail_cents: 'Precio público',
  wholesale_cents: 'Precio mayorista',
  wholesale_min_units: 'Mayorista desde',
  sell_unit: 'Se vende por unidad',
  sell_dozen: 'Se vende por docena',
  sell_box: 'Se vende por caja',
  units_per_box: 'Unidades por caja',
  active: 'Estado',
  enabled: 'Interruptor global',
  image_count: 'Fotos',
  email: 'Correo',
  role: 'Rol',
  branches: 'Sucursales',
};

const META_LABELS: Record<string, string> = {
  reason: 'Motivo',
  cashier: 'Cajera',
  counted_cents: 'Contado',
  difference_cents: 'Diferencia',
  units: 'Unidades',
  lines: 'Productos',
  supplier: 'Proveedor',
  container: 'Contenedor',
  environment: 'Ambiente',
  receipt_id: 'Recepción',
  from_branch: 'Desde',
  to_branch: 'Hacia',
  update_cost: 'Actualizó costos',
  unit_usd_cents: 'Precio USD',
  payment_method: 'Método de pago',
  refund_method: 'Dinero devuelto',
  refund_cents: 'Importe devuelto',
  charged_cents: 'Diferencia cobrada',
  new_sale_id: 'Venta nueva',
  total_cents: 'Total venta',
  received_cents: 'Monto cobrado',
  register: 'Caja',
  register_id: 'ID caja',
  session_id: 'Turno',
};

const MONEY_FIELDS = new Set([
  'cost_cents',
  'retail_cents',
  'wholesale_cents',
  'counted_cents',
  'difference_cents',
  'total_cents',
  'received_cents',
  'refund_cents',
  'charged_cents',
]);
const USD_FIELDS = new Set(['cost_usd_cents', 'retail_usd_cents', 'wholesale_usd_cents', 'unit_usd_cents']);
const PRICE_FIELDS = new Set([
  'cost_cents',
  'retail_cents',
  'wholesale_cents',
  'cost_usd_cents',
  'retail_usd_cents',
  'wholesale_usd_cents',
]);

function formatValue(field: string, value: AuditChange['from']): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'Ninguna';
  if (USD_FIELDS.has(field) && typeof value === 'number') return formatUsdCents(value);
  if (MONEY_FIELDS.has(field) && typeof value === 'number') return formatCentsToBolivianos(value);
  if (field === 'active') return value ? 'Activo' : 'Inactivo';
  if (field === 'role') {
    return value === 'admin' ? 'Administración' : value === 'inventory' ? 'Encargada de inventario (rol anterior)' : value === 'cashier' ? 'Cajera' : value === 'warehouse' ? 'Almacén' : String(value);
  }
  if (field === 'wholesale_min_units') return `${value} u.`;
  if (field === 'image_count') return `${value} ${value === 1 ? 'foto' : 'fotos'}`;
  if (field === 'environment') return value === 'production' ? 'Producción' : value === 'certification' ? 'Certificación' : String(value);
  if (field === 'refund_method') return value === 'cash' ? 'Efectivo de caja' : value === 'none' ? 'Sin dinero que devolver' : 'Por fuera de la caja';
  if (field === 'payment_method') {
    return value === 'card'
      ? 'Tarjeta'
      : value === 'cash'
        ? 'Efectivo'
        : value === 'qr'
          ? 'QR'
          : value === 'mixed'
            ? 'Mixto'
            : String(value);
  }
  if (field === 'receipt_id' || field === 'session_id' || field === 'register_id') return `#${value}`;
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  return String(value);
}

function priceDelta(change: AuditChange): string | null {
  if (!PRICE_FIELDS.has(change.field)) return null;
  if (typeof change.from !== 'number' || typeof change.to !== 'number' || change.from <= 0) return null;
  const pct = ((change.to - change.from) / change.from) * 100;
  if (Math.abs(pct) < 0.05) return null;
  const rounded = Math.abs(pct) >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10;
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded)}%`;
}

function subjectIcon(entry: AuditLogEntry) {
  const kind = entry.action.split('.')[0];
  switch (kind) {
    case 'product':
      return <PackageIcon size={16} />;
    case 'user':
      return <UsersIcon size={16} />;
    case 'auth':
      return <LockIcon size={16} />;
    case 'branch':
    case 'register':
      return <BranchIcon size={16} />;
    case 'register_session':
    case 'sale':
      return <CashIcon size={16} />;
    case 'qr':
      return <QrCodeIcon size={16} />;
    case 'transfer':
      return <TransferIcon size={16} />;
    case 'receipt':
      return <ReceiptIcon size={16} />;
    default:
      return <ShieldIcon size={16} />;
  }
}

const dayKeyFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const dayLabelFormat = new Intl.DateTimeFormat('es-BO', {
  timeZone: BUSINESS_TIME_ZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const timeFormat = new Intl.DateTimeFormat('es-BO', {
  timeZone: BUSINESS_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function dayLabel(key: string, sample: Date, now: Date): string {
  const today = dayKeyFormat.format(now);
  const yesterday = dayKeyFormat.format(new Date(now.getTime() - 86400000));
  if (key === today) return 'Hoy';
  if (key === yesterday) return 'Ayer';
  const label = dayLabelFormat.format(sample);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

interface AuditTimelineProps {
  entries: AuditLogEntry[];
  /** En la ficha del producto el objeto ya es obvio: no se repite. */
  hideSubject?: boolean;
  onOpenProduct?: (productId: number) => void;
}

export function AuditTimeline({ entries, hideSubject = false, onOpenProduct }: AuditTimelineProps) {
  const now = new Date();
  const groups: { key: string; label: string; items: AuditLogEntry[] }[] = [];
  for (const entry of entries) {
    const date = parseServerDate(entry.created_at);
    const key = date ? dayKeyFormat.format(date) : 'sin-fecha';
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, label: date ? dayLabel(key, date, now) : 'Sin fecha', items: [] };
      groups.push(group);
    }
    group.items.push(entry);
  }

  return (
    <div className="mj-audit">
      {groups.map((group) => (
        <section key={group.key} className="mj-audit-day" aria-label={group.label}>
          <h3 className="mj-audit-day-title">{group.label}</h3>
          <ol className="mj-audit-list">
            {group.items.map((entry) => (
              <AuditRow key={entry.id} entry={entry} hideSubject={hideSubject} onOpenProduct={onOpenProduct} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

function AuditRow({
  entry,
  hideSubject,
  onOpenProduct,
}: {
  entry: AuditLogEntry;
  hideSubject: boolean;
  onOpenProduct?: (productId: number) => void;
}) {
  const date = parseServerDate(entry.created_at);
  const verb = ACTIONS[entry.action] ?? entry.action;
  const failed = entry.action === 'auth.login_failed';
  const showSubject = !hideSubject && !NO_SUBJECT.has(entry.action) && entry.subject_label;
  const canOpen = entry.subject_type === 'product' && entry.subject_id !== null && onOpenProduct;
  const metaEntries = Object.entries(entry.meta ?? {}).filter(
    ([key, value]) => value !== null && value !== '' && !(failed && key === 'email'),
  );
  const isCreation = entry.action.endsWith('.created');

  return (
    <li className={`mj-audit-row${ATTENTION.has(entry.action) ? ' is-attention' : ''}`}>
      <time className="mj-audit-time" dateTime={entry.created_at}>
        {date ? timeFormat.format(date) : '—'}
      </time>
      <span className="mj-audit-icon" aria-hidden="true">
        {subjectIcon(entry)}
      </span>
      <div className="mj-audit-body">
        <p className="mj-audit-sentence">
          {failed ? (
            <>
              {verb}
              {typeof entry.meta?.email === 'string' && (
                <>
                  {' '}con <strong>{entry.meta.email}</strong>
                </>
              )}
            </>
          ) : (
            <>
              <strong>{entry.user_name ?? 'Sistema'}</strong> {verb}
              {showSubject && (
                <>
                  {' '}
                  {canOpen ? (
                    <button
                      type="button"
                      className="mj-audit-subject is-link"
                      onClick={() => onOpenProduct!(entry.subject_id!)}
                    >
                      {entry.subject_label}
                    </button>
                  ) : (
                    <span className="mj-audit-subject">{entry.subject_label}</span>
                  )}
                </>
              )}
            </>
          )}
        </p>

        {entry.changes.length > 0 && (
          <dl className="mj-audit-changes">
            {entry.changes.map((change) => {
              const delta = priceDelta(change);
              return (
                <div key={change.field} className="mj-audit-change">
                  <dt>{FIELD_LABELS[change.field] ?? change.field}</dt>
                  <dd>
                    {!isCreation && (
                      <>
                        <span className="mj-audit-from">{formatValue(change.field, change.from)}</span>
                        <span className="mj-audit-arrow" aria-label="cambió a">
                          →
                        </span>
                      </>
                    )}
                    <span className="mj-audit-to">{formatValue(change.field, change.to)}</span>
                    {delta && (
                      <span className={`mj-audit-delta ${delta.startsWith('+') ? 'is-up' : 'is-down'}`}>{delta}</span>
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        )}

        {metaEntries.length > 0 && (
          <dl className="mj-audit-meta">
            {metaEntries.map(([key, value]) => (
              <div key={key}>
                <dt>{META_LABELS[key] ?? key}</dt>
                <dd>{formatValue(key, value as AuditChange['from'])}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <div className="mj-audit-aside">
        {entry.branch_name && <span className="mj-audit-branch">{entry.branch_name}</span>}
        {(entry.action.startsWith('auth.') && entry.ip) && <span className="mj-audit-ip">IP {entry.ip}</span>}
      </div>
    </li>
  );
}
