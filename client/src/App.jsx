import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { BottomNav, ReconnectDot, Toast } from './components/ui.jsx';
import { useApp } from './lib/store.jsx';
import Intro from './screens/Intro.jsx';
import Permission from './screens/Permission.jsx';
import Accueil from './screens/Accueil.jsx';
import Chat from './screens/Chat.jsx';
import Carte from './screens/Carte.jsx';
import Lignes from './screens/Lignes.jsx';
import Ligne from './screens/Ligne.jsx';
import Itineraire from './screens/Itineraire.jsx';
import MonTrajet from './screens/MonTrajet.jsx';
import Trajet from './screens/Trajet.jsx';
import DansLeBus from './screens/DansLeBus.jsx';
import Signaler from './screens/Signaler.jsx';
import Notifs from './screens/Notifs.jsx';
import Profil from './screens/Profil.jsx';

const WITH_NAV = ['/', '/trajets', '/lignes', '/profil'];

// l'ancienne adresse de la carte (liens partagés, notifications) mène à l'accueil, qui est la carte
function ToMap() {
  const loc = useLocation();
  return <Navigate to={{ pathname: '/', search: loc.search }} replace />;
}

export default function App() {
  const { onboarded, network, netError } = useApp();
  const loc = useLocation();
  const navigate = useNavigate();
  // ouvert depuis un lien (trajet partagé…) avant la présentation : on s'en souvient pour y revenir ensuite
  if (!onboarded && !['/bienvenue', '/permission'].includes(loc.pathname) && (loc.pathname !== '/' || loc.search)) {
    sessionStorage.setItem('gb_after_intro', loc.pathname + loc.search);
  }
  useEffect(() => {
    const target = sessionStorage.getItem('gb_after_intro');
    if (!onboarded || !target) return undefined;
    // après le renvoi vers l'accueil de la fin de présentation, sinon c'est lui qui gagne
    const t = setTimeout(() => {
      sessionStorage.removeItem('gb_after_intro');
      navigate(target, { replace: true });
    }, 0);
    return () => clearTimeout(t);
  }, [onboarded]); // eslint-disable-line react-hooks/exhaustive-deps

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
      <ReconnectDot />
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
            <Route path="/" element={<Carte />} />
            <Route path="/trajets" element={<Accueil />} />
            <Route path="/chat" element={<Chat />} />
            <Route path="/carte" element={<ToMap />} />
            <Route path="/lignes" element={<Lignes />} />
            <Route path="/lignes/:id" element={<Ligne />} />
            <Route path="/itineraire" element={<Itineraire />} />
            <Route path="/mon-trajet" element={<MonTrajet />} />
            <Route path="/trajet" element={<Trajet />} />
            <Route path="/dans-le-bus" element={<DansLeBus />} />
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
