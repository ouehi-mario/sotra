import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { BottomNav, Toast } from './components/ui.jsx';
import { useApp } from './lib/store.jsx';
import Intro from './screens/Intro.jsx';
import Permission from './screens/Permission.jsx';
import Accueil from './screens/Accueil.jsx';
import Chat from './screens/Chat.jsx';
import Carte from './screens/Carte.jsx';
import Lignes from './screens/Lignes.jsx';
import Ligne from './screens/Ligne.jsx';
import Itineraire from './screens/Itineraire.jsx';
import Trajet from './screens/Trajet.jsx';
import Signaler from './screens/Signaler.jsx';
import Notifs from './screens/Notifs.jsx';
import Profil from './screens/Profil.jsx';

const WITH_NAV = ['/', '/carte', '/lignes', '/profil'];

export default function App() {
  const { onboarded, network, netError, connected } = useApp();
  const loc = useLocation();

  if (netError) {
    return (
      <div className="app">
        <div className="empty" style={{ margin: 'auto' }}>
          Impossible de joindre le serveur GbêBus.<br />Vérifie qu'il est lancé (npm run dev), puis recharge la page.
        </div>
      </div>
    );
  }
  if (!network) {
    return (
      <div className="app">
        <div className="empty" style={{ margin: 'auto' }}>Chargement des lignes…</div>
      </div>
    );
  }

  const showNav = onboarded && (WITH_NAV.includes(loc.pathname) || loc.pathname.startsWith('/lignes/'));

  return (
    <div className="app">
      {!connected && <div className="offline">Connexion au temps réel perdue… nouvel essai en cours</div>}
      <Toast />
      <Routes>
        {!onboarded ? (
          <>
            <Route path="/bienvenue" element={<Intro />} />
            <Route path="/permission" element={<Permission />} />
            <Route path="*" element={<Navigate to="/bienvenue" replace />} />
          </>
        ) : (
          <>
            <Route path="/" element={<Accueil />} />
            <Route path="/chat" element={<Chat />} />
            <Route path="/carte" element={<Carte />} />
            <Route path="/lignes" element={<Lignes />} />
            <Route path="/lignes/:id" element={<Ligne />} />
            <Route path="/itineraire" element={<Itineraire />} />
            <Route path="/trajet" element={<Trajet />} />
            <Route path="/signaler" element={<Signaler />} />
            <Route path="/notifications" element={<Notifs />} />
            <Route path="/profil" element={<Profil />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </>
        )}
      </Routes>
      {showNav && <BottomNav />}
    </div>
  );
}
