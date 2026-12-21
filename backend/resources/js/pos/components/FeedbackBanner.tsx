import { XIcon } from './CashierIcons';
import { AlertIcon, CheckCircleIcon } from './Icons';

export interface FeedbackBannerProps {
  kind: 'error' | 'success' | 'warning' | 'info';
  message: string | null;
  onDismiss?: () => void;
}

export function FeedbackBanner({ kind, message, onDismiss }: FeedbackBannerProps) {
  if (!message) return null;

  return (
    <div
      className={`mj-banner mj-banner-${kind}`}
      role={kind === 'error' ? 'alert' : 'status'}
      aria-live={kind === 'error' ? 'assertive' : 'polite'}
    >
      <div className="mj-banner-body">
        {kind === 'success' ? <CheckCircleIcon /> : <AlertIcon />}
        <span className="mj-banner-text">{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          className="mj-banner-close"
          onClick={onDismiss}
          aria-label="Cerrar aviso"
        >
          <XIcon size={16} />
        </button>
      )}
    </div>
  );
}
