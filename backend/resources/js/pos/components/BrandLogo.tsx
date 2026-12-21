interface BrandLogoProps {
  inverted?: boolean;
  centered?: boolean;
}

export function BrandMark({ size }: { size?: number }) {
  return (
    <img
      className="mj-brand-mark"
      src="/brand/cabana-icon.svg"
      alt=""
      width={size}
      height={size}
      draggable={false}
    />
  );
}

export function BrandLogo({ inverted = false, centered = false }: BrandLogoProps) {
  const classes = [
    'mj-brand-lockup',
    inverted ? 'is-inverted' : '',
    centered ? 'is-centered' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={classes} aria-label="Importadora Cabana">
      <BrandMark />
      <div className="mj-brand-wordmark">
        <span className="mj-word-top">Importadora</span>
        <span className="mj-word-bottom">Cabana</span>
      </div>
    </div>
  );
}
