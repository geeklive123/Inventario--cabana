import type { ReactNode } from 'react';
import { confirmDiscard, useDialog } from '../hooks/useDialog';

interface IconProps {
  size?: number;
}

const base = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export function CloseIcon({ size = 18 }: IconProps) {
  return (
    <svg width={size} height={size} {...base}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function KeyIcon({ size = 16 }: IconProps) {
  return (
    <svg width={size} height={size} {...base}>
      <circle cx="8" cy="15" r="4" />
      <path d="M10.8 12.2L19 4M16 7l2.5 2.5M14 9l2 2" />
    </svg>
  );
}

export function PencilIcon({ size = 16 }: IconProps) {
  return (
    <svg width={size} height={size} {...base}>
      <path d="M4 20h4L19 9l-4-4L4 16v4z" />
      <path d="M13.5 6.5l4 4" />
    </svg>
  );
}

export function PowerIcon({ size = 16 }: IconProps) {
  return (
    <svg width={size} height={size} {...base}>
      <path d="M12 3v8" />
      <path d="M6.3 7.5a7 7 0 1 0 11.4 0" />
    </svg>
  );
}

export function ClockIcon({ size = 15 }: IconProps) {
  return (
    <svg width={size} height={size} {...base}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

interface AdminDialogProps {
  titleId: string;
  title: ReactNode;
  onClose: () => void;
  busy?: boolean;
  dirty?: boolean;
  dirtyMessage?: string;
  className?: string;
  children: ReactNode;
}

/**
 * Ventana modal accesible para las pantallas de administración: foco inicial, Esc,
 * foco atrapado y confirmación antes de descartar cambios.
 */
export function AdminDialog({
  titleId,
  title,
  onClose,
  busy = false,
  dirty = false,
  dirtyMessage,
  className,
  children,
}: AdminDialogProps) {
  const ref = useDialog<HTMLDivElement>({ onClose, busy, dirty, dirtyMessage });

  function requestClose() {
    if (busy) return;
    if (confirmDiscard(dirty, dirtyMessage)) onClose();
  }

  return (
    <div className="mj-modal-overlay" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className={`mj-modal ${className ?? ''}`} ref={ref}>
        <div className="mj-modal-header">
          <h2 id={titleId} className="mj-modal-title">
            {title}
          </h2>
          <button
            type="button"
            className="mj-banner-close"
            onClick={requestClose}
            aria-label="Cerrar ventana"
            disabled={busy}
          >
            <CloseIcon />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Compara nombres sin distinguir mayúsculas, tildes ni espacios repetidos. */
export function normalizeNameKey(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}
