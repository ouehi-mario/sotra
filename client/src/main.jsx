import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import App from './App.jsx';
import { AppProvider } from './lib/store.jsx';
import { applyTheme, savedTheme } from './lib/theme.js';

applyTheme(savedTheme());

// Page du propriétaire : à part, sans l'app des passagers (pas de connexion temps réel, pas d'accueil)
const Admin = lazy(() => import('./screens/Admin.jsx'));
const isAdmin = window.location.pathname.replace(/\/+$/, '') === '/admin';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {isAdmin ? (
      <Suspense fallback={null}><Admin /></Suspense>
    ) : (
      <BrowserRouter>
        <AppProvider>
          <App />
        </AppProvider>
      </BrowserRouter>
    )}
  </React.StrictMode>
);

// Installation comme une app + fonctionnement avec une connexion faible
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
