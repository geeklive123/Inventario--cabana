interface BrandLogoProps {
  inverted?: boolean;
  centered?: boolean;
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
      <div className="mj-brand-wordmark">
        <span className="mj-word-top">Importadora</span>
        <span className="mj-word-bottom">Cabana</span>
      </div>
    </div>
  );
}
