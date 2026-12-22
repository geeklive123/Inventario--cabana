import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './utils/install';
import '@fontsource-variable/figtree';
import './styles/app.css';
import './styles/brand-shell.css';
import './styles/fixes-pos.css';
import './styles/fixes-admin.css';
import './styles/selects.css';
import './styles/theme-fleet.css';
import './styles/fixes-precios.css';
import './styles/fixes-visual.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Permite instalar el sistema como app. Solo con la compilación final, para no estorbar en desarrollo.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
