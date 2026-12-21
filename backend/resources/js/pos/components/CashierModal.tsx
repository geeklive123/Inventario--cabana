import type React from 'react';
import { useDialog } from '../hooks/useDialog';

interface CashierModalProps {
  labelledBy?: string;
  label?: string;
  onClose: () => void;
  busy?: boolean;
  dirty?: boolean;
  /** Clic fuera de la ventana la cierra (solo para vistas sin datos que perder). */
  closeOnBackdrop?: boolean;
  className?: string;
  children: React.ReactNode;
}

/** Marco de ventana modal accesible: foco inicial, Esc, foco atrapado y retorno del foco. */
export function CashierModal({
  labelledBy,
  label,
  onClose,
  busy = false,
  dirty = false,
  closeOnBackdrop = false,
  className = '',
  children,
}: CashierModalProps) {
  const boxRef = useDialog<HTMLDivElement>({ onClose, busy, dirty });
  return (
    <div
      className="mj-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
      onClick={closeOnBackdrop && !busy ? onClose : undefined}
    >
      <div className={`mj-modal ${className}`} ref={boxRef} onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}
