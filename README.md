# GbêBus : le Waze des bus à Abidjan

App web mobile (installable sur le téléphone) + serveur temps réel.
Les passagers partagent la position du bus pendant leur trajet ; tout le monde voit les bus en direct,
les arrêts, les temps d'attente et les signalements (contrôleurs, bouchons, bus plein…).

## Ce que fait l'app

| Écran | Fonctions |
|---|---|
| Bienvenue + Permission | Explication du partage anonyme, demande de localisation (ou mode démo) |
| Accueil | Favoris (« Maison → Travail ») avec le prochain bus, perturbations, arrêts proches |
| Chat | Assistant en langage naturel (OpenRouter gratuit), dictée vocale, cartes « itinéraire » |
| Carte | Bus en direct et estimés, lignes, arrêts, contrôleurs et autres signalements, recherche |
| Lignes / Ligne | Arrêts dans l'ordre, bus entre les arrêts, temps d'attente, « Ton arrêt », favoris |
| Itinéraire | De A à B, avec correspondance, durée, prix, prochain bus |
| Trajet en cours | Partage de position, arrêts restants, heure d'arrivée, « Réveille-moi à mon arrêt », « Je descends » |
| Signalement | 7 types (bus plein, places libres, bouchon, panne, inondation, arrêt déplacé, contrôleur), « Toujours là / Fini » |
| Notifications | Ton bus arrive, contrôleur sur ton trajet, ligne perturbée, réveil, rappel de partage |
| Profil | Points, niveaux, badges, classement par commune, récompenses, réglages, mode démo |

## Installation (Windows)

Il faut **Node.js 18 ou plus** (https://nodejs.org, version LTS). Ensuite, dans PowerShell :

```powershell
cd C:\chemin\vers\gbebus
npm run install-all
```

### Clé OpenRouter (pour le chat intelligent, gratuit)

1. Crée un compte sur https://openrouter.ai puis une clé sur https://openrouter.ai/keys
2. Copie `server\.env.example` en `server\.env`
3. Colle ta clé : `OPENROUTER_API_KEY=sk-or-...`

Sans clé, le chat marche quand même avec des réponses simples calculées par le serveur.
Les modèles gratuits changent souvent : `OPENROUTER_MODEL` accepte jusqu’à 3 modèles séparés par des virgules,
essayés dans l’ordre. Si aucun ne répond plus, prends-en d’autres se terminant par `:free` sur https://openrouter.ai/models?max_price=0.

## Lancer en développement

```powershell
npm run dev
```

- App : http://localhost:5173
- Serveur : http://localhost:3001

Pour voir des bus bouger sur la carte, ouvre un **deuxième** PowerShell :

```powershell
npm run simulate
```

Le simulateur crée de faux passagers dans 6 bus.

## Tester sur ton téléphone

Le GPS du navigateur ne fonctionne qu'en **https** (ou sur `localhost`).

- **Tester vite** : sur le même Wi-Fi, ouvre `http://IP-DE-TON-PC:5173` sur le téléphone
  (IP visible avec `ipconfig`). Le GPS sera refusé : l'app passe en **mode démo**
  (tu choisis ta position dans Profil, et pendant un trajet le bus avance tout seul).
- **Avec le vrai GPS** : crée un lien https temporaire, par exemple avec Cloudflare Tunnel :
  `npm run build`, `npm start`, puis `cloudflared tunnel --url http://localhost:3001`
  et ouvre l'adresse https donnée sur le téléphone. Menu du navigateur → « Ajouter à l'écran d'accueil ».

## Mettre en ligne

```powershell
npm run build
npm start
```

Le serveur sert l'app et l'API sur le même port (3001). Il peut tourner sur Render, Railway, un VPS…
(commande de build : `npm run install-all && npm run build`, commande de démarrage : `npm start`,
variables : `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`).

## Lignes de bus : données OpenStreetMap

Les 112 lignes SOTRA (monbus, Wibus, Navette, Express), leurs arrêts et leurs vrais tracés viennent
d'[OpenStreetMap](https://www.openstreetmap.org). Pour les mettre à jour :

```powershell
npm run import-osm -- --refresh
```

Le script écrit `server/src/data/network.json` et un rapport des problèmes trouvés dans les données
(tracés incomplets, arrêts loin de la route) dans `server/data/osm/rapport-import.txt` : ce sont des
corrections à faire directement dans OpenStreetMap, et tout le monde en profite.

- **Licence** : © les contributeurs d'OpenStreetMap, [ODbL](https://www.openstreetmap.org/copyright).
  L'app doit afficher cette mention (c'est fait sur la carte et la page Lignes), et `network.json`
  reste sous ODbL : on peut le partager, pas le fermer.
- **Tarifs** : absents d'OpenStreetMap. Remplis-les dans `server/src/data/tarifs.json` (par réseau ou par ligne).
  Tant qu'ils sont vides, l'app affiche « prix ? ».
- **Fréquences** : connues pour 13 lignes seulement ; ailleurs, un bus toutes les 20 min (estimation).
  Service de 5 h à 22 h sauf indication contraire.
- **Gbakas et woro-woros** : non inclus. Les données existantes (enquête 2023) sont sous licence
  non commerciale (CC BY-NC) : il faut l'accord de leurs auteurs avant de les ajouter.

## Espace propriétaire (indicateurs)

Page cachée : **/admin** (par exemple http://localhost:5173/admin). Elle n'apparaît nulle part dans l'app et demande le code `ADMIN_CODE` défini dans `server/.env` (sur Render : variable d'environnement `ADMIN_CODE`). Sans code, la page est désactivée. Les passagers utilisent l'app exactement comme avant.

On y voit : personnes connectées, passagers qui partagent leur bus, signalements actifs, visiteurs et nouveaux inscrits du jour, questions au chat, trajets, historique sur 14 jours, lignes les plus suivies, dernières questions (anonymes). Le simulateur et les agents IA sont comptés à part, comme « robots ».

## Agents IA (passagers simulés)

`npm run agents` (le serveur doit tourner) lance des passagers virtuels décrits dans `server/agents/personas.json` : ils posent des questions au chat dans leur style, prennent le bus, signalent et votent. À la fin, ils notent les réponses du chat ; le rapport est écrit dans `server/data/agents/`. Options : `npm run agents -- --agents 4 --minutes 10 --questions 12 --no-ia`.

## Organisation du code

```
gbebus/
├─ server/
│  ├─ scripts/import-osm.js ← import des lignes SOTRA depuis OpenStreetMap
│  ├─ src/data/network.json ← lignes, arrêts, tracés (produit par l'import)
│  ├─ src/data/tarifs.json  ← prix des trajets (à remplir)
│  ├─ src/network.js        ← géométrie des lignes, itinéraires, correspondances
│  ├─ src/realtime.js       ← passagers → bus en direct, bus estimés, temps d'attente, signalements
│  ├─ src/chat.js           ← chatbot (faits calculés + OpenRouter)
│  ├─ src/store.js          ← utilisateurs, points, récompenses (fichier JSON)
│  ├─ src/index.js          ← API REST + Socket.io
│  └─ simulator.js          ← faux passagers pour les tests
└─ client/
   ├─ public/               ← manifest, service worker, icônes (PWA)
   └─ src/
      ├─ lib/store.jsx      ← état de l'app, temps réel, GPS, trajet, notifications
      └─ screens/           ← un fichier par écran
```

## Comment ça marche

- **Bus en direct** : chaque passager qui partage envoie sa position toutes les 4 s. Le serveur la
  projette sur le tracé de la ligne ; les passagers à moins de 300 m l'un de l'autre forment **un seul bus**.
  Sa vitesse est mesurée avec l'historique des positions.
- **Bus estimés** : là où personne ne partage, le serveur place des bus d'après les horaires
  (un bus toutes les `headwayMin` minutes, à la vitesse tirée de la durée du trajet dans OpenStreetMap).
  Sur la carte, ils apparaissent en pastille blanche (bus en direct : pastille pleine), et sont envoyés aux téléphones en format compact toutes les 15 s.
- **Stations** : les arrêts de même nom des deux côtés de la route forment une station ; itinéraires,
  temps d'attente et favoris fonctionnent quel que soit le côté choisi.
- **Signalements** : chacun expire tout seul (contrôleur 20 min, bouchon 30 min, bus plein 10 min…).
  « Toujours là » prolonge, deux « Fini » de plus que les confirmations le retirent.
  Un contrôleur est rattaché à l'arrêt le plus proche. Un bouchon ralentit les temps d'attente de la ligne.
- **Points** : 2 par minute de partage, 10 par trajet (2 min et plus), 10 par signalement,
  2 quand quelqu'un confirme ton signalement, 1 par vote.

## À faire pour passer en vrai

1. **Tarifs et horaires réels** : les lignes SOTRA sont importées d'OpenStreetMap, mais il manque les prix
   (`server/src/data/tarifs.json`) et la fréquence de la plupart des lignes (idéalement un GTFS de la SOTRA).
2. **Base de données** : passer de `server/data/db.json` à PostgreSQL + PostGIS.
3. **Comptes** : l'identifiant est anonyme et stocké sur le téléphone ; ajouter une connexion par numéro de téléphone si besoin.
4. **Récompenses** : les codes sont des démonstrations, à brancher sur un partenaire (opérateur mobile…).
5. **Vie privée** : déclaration à l'ARTCI et politique de confidentialité avant le lancement public.
6. **Notifications en arrière-plan** : ajouter Web Push (clés VAPID) pour prévenir même app fermée.
