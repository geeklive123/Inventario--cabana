import type { AppScreen } from '../types/api';
import { confirmNavigation } from '../utils/navigationGuard';

const TABS: { screen: AppScreen; label: string }[] = [
  { screen: 'admin-products', label: 'Catálogo' },
  { screen: 'admin-bulk-prices', label: 'Edición masiva de precios' },
  { screen: 'admin-product-labels', label: 'Categorías y marcas' },
];

/** Las vistas de «Productos». Cambiar de pestaña avisa si hay precios sin guardar. */
export function ProductTabs({ active, onNavigate }: { active: AppScreen; onNavigate: (screen: AppScreen) => void }) {
  return (
    <nav className="mj-subtabs mj-product-tabs" aria-label="Vistas de productos">
      {TABS.map((tab) => (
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
        </button>
      ))}
    </nav>
  );
}
