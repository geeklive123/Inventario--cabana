import { ToyBlocksIcon } from './Icons';

interface BrandLogoProps {
  inverted?: boolean;
}

export function BrandLogo({ inverted = false }: BrandLogoProps) {
  return (
    <div className="mj-brand-lockup" aria-label="Mundo Juguete">
      <div
        className="mj-brand-icon"
        style={
          inverted
            ? {
                background: 'rgba(255,255,255,0.18)',
                border: '1px solid rgba(255,255,255,0.28)',
                boxShadow: 'none',
              }
            : undefined
        }
      >
        <ToyBlocksIcon size={23} />
      </div>
      <div className="mj-brand-wordmark">
        <span className="mj-word-top" style={inverted ? { color: '#ffffff' } : undefined}>
          MUNDO
        </span>
        <span className="mj-word-bottom" style={inverted ? { color: '#ffd1ea' } : undefined}>
          JUGUETE
        </span>
      </div>
    </div>
  );
}
