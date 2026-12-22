import { pendingPriceCount } from '../utils/viewMemory';
import { SlidingMarker } from './SlidingMarker';
import { useEffect, useRef } from 'react';
import type { AppScreen } from '../types/api';
import { useHasSection } from '../utils/roleSections';
import { confirmNavigation } from '../utils/navigationGuard';

const TABS: { screen: AppScreen; label: string; section?: string }[] = [
  { screen: 'admin-products', label: 'Catálogo' },
  { screen: 'admin-bulk-prices', label: 'Edición masiva de precios', section: 'bulk-prices' },
  { screen: 'admin-product-labels', label: 'Categorías y marcas', section: 'product-labels' },
];

/** Las vistas de «Productos». Cambiar de pestaña avisa si hay precios sin guardar. */
export function ProductTabs({ active, onNavigate }: { active: AppScreen; onNavigate: (screen: AppScreen) => void }) {
  const hasSection = useHasSection();
  const tabs = TABS.filter((tab) => !tab.section || hasSection(tab.section));
  const navRef = useRef<HTMLElement>(null);
  // En móvil las pestañas se deslizan: la activa siempre queda a la vista.
  useEffect(() => {
    const nav = navRef.current;
    const tab = nav?.querySelector<HTMLElement>('.is-active');
    if (!nav || !tab) return;
    nav.scrollLeft += tab.getBoundingClientRect().left - nav.getBoundingClientRect().left - 24;
  }, [active]);

  if (tabs.length < 2) return null;
  return (
    <nav ref={navRef} className="mj-subtabs mj-product-tabs" aria-label="Vistas de productos">
      <SlidingMarker memoryKey="product-tabs" />
      {tabs.map((tab) => (
        <button
          key={tab.screen}
          type="button"
          className={`mj-subtab-btn ${active === tab.screen ? 'is-active' : ''}`}
          aria-current={active === tab.screen ? 'page' : undefined}
          onClick={() => {
            if (tab.screen !== active && confirmNavigation()) onNavigate(tab.screen);
          }}
        >
          {tab.label}
          {tab.screen === 'admin-bulk-prices' && active !== tab.screen && pendingPriceCount() > 0 && (
            <span className="mj-unsaved-dot" title="Tienes precios sin guardar">
              <span className="mj-sr-only">, con precios sin guardar</span>
            </span>
          )}
        </button>
      ))}
    </nav>
  );
}
