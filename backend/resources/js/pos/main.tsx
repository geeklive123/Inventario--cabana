import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import '@fontsource-variable/figtree';
import './styles/app.css';
import './styles/brand-shell.css';
import './styles/fixes-pos.css';
import './styles/fixes-admin.css';
import './styles/selects.css';
import './styles/theme-fleet.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
