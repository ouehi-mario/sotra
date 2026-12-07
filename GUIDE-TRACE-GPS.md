# Tester le suivi GPS en direct avec une trace simulée

Un passager qui partage son trajet envoie sa position toutes les 5 à 10 s, ou dès qu’il a roulé 30 m. Le serveur la projette sur le tracé de la ligne (`server/src/live.js`) et en déduit :

- le sens du bus ;
- l'arrêt actuel et le prochain ;
- les temps d'arrivée aux arrêts suivants ;
- la question « Tu es toujours dans le bus ? » quand on s'éloigne du tracé.

Les passagers d'une même ligne, dans le même sens et à moins de 150 m les uns des autres, comptent pour un seul bus « En direct ».

## 1. Lancer l'app

```bash
npm run dev          # serveur sur 3001, app sur http://localhost:5173
```

## 2. Rejouer une trace (dans un autre terminal)

| Commande | Ce qu'on doit voir |
|---|---|
| `npm run trace -- --ligne 770 --sens 1` | Au début : « sens incertain ». Puis « sens 1 (sûr) » après environ 4 positions, avec un écart au tracé de moins de 10 m. L'arrêt actuel, le prochain arrêt et ses minutes avancent. |
| `npm run trace -- --ligne 770 --sens 1 --passagers 2` | Sur la carte (`/?line=770`, la carte d’accueil) : un seul bus, étiqueté « En direct · 2 passagers », qui glisse le long de la rue. |
| `npm run trace -- --ligne 770 --sens 1 --mauvais-sens` | Le passager annonce l'autre sens, puis on voit « ← corrigé » après quelques positions. |
| `npm run trace -- --ligne 770 --sens 1 --hors-trace 10` | Après 10 positions, le passager s'écarte de la rue d'environ 22 m par position, jusqu'à 650 m. Au-delà de 300 m : « → « Tu sembles loin de la ligne » ». Au bout de 2 min : « → « Tu es toujours dans le bus ? » ». |
| `npm run trace -- --fichier trace.json --ligne 770` | Rejoue un fichier `[{ "lat": 5.30, "lng": -4.01 }, …]`, par exemple une vraie trace exportée d'un téléphone. |

Les autres options :
- `--depuis N` : partir du N-ième arrêt ;
- `--vitesse 6` : vitesse en m/s (6 m/s ≈ 22 km/h) ;
- `--pas 4` : secondes entre deux positions.

Pour aller plus vite, utilisez `--pas 1 --vitesse 24` : le temps est accéléré, la vitesse mesurée affichée sera donc de 20 m/s, le maximum.

## 3. Côté app, sur téléphone ou dans le navigateur

- **« Je monte dans un bus » :** on tape le numéro de ligne, avec autocomplétion. Le sens est proposé, et le GPS le corrige pendant le trajet (bandeau « Sens corrigé »). La question « Ton 81 va vers où ? » n'apparaît que si le GPS n'arrive pas à décider.
- **Pendant le trajet :** si la position reste à plus de 200 m du tracé pendant plus de 2 min, la carte « Tu es toujours dans le 770 ? » apparaît, avec les boutons « Oui » et « Non, je suis descendu ».
- **Sans trajet en cours, en GPS réel :** après 2 à 3 min à vitesse de bus le long d'une ligne, le bandeau « Tu es dans le 770 ? » apparaît, avec les boutons « Oui » et « Non ». « Oui » ouvre l'écran de départ prérempli. « Non » ne repose plus la question pour cette ligne pendant 1 h. Le réglage se trouve dans Notifications › « Rappel de partage ».

## 3 bis. La page « Je suis dans le bus » (`/dans-le-bus`)

On y arrive par le gros bouton de l’onglet « Trajets », par « Je suis déjà dans le 770 › » (détail d’une ligne, résultats d’itinéraire), ou directement : `http://localhost:5173/dans-le-bus?ligne=770`.

**Simuler le GPS dans Chrome (ordinateur)**
1. Ouvrir `http://localhost:5173/dans-le-bus`, puis F12 › Ctrl+Maj+M (vue mobile).
2. Menu ⋮ › More tools › **Sensors** › Location : « Other… », par exemple `5.29499, -4.00416` (Terminus CHU de Treichville, départ du 770 vers Akéikoi).
3. Taper `770` › « C’est parti ». En haut : « Sens en cours de détection… ».
4. Changer la position toutes les 5 à 10 s en suivant la rue, avec ces points espacés d’environ 80 m : `5.29567, -4.00340` → `5.29732, -4.00264` → `5.29801, -4.00243` → `5.29942, -4.00240`. Le sens se fixe, puis « En direct · 1 passager partage ce bus ».

**Avoir d’autres passagers dans le même bus** : pendant ce temps, `npm run trace -- --ligne 770 --sens 1 --passagers 2`. Le compteur passe à « 3 passagers » quand les positions sont à moins de 150 m.

| Je fais | Je dois voir |
|---|---|
| Taper `999` | « Cette ligne n’existe pas. Vérifie le numéro sur le bus. » |
| Choisir le `02` en étant sur le 770 | Après quelques positions : « Tu sembles loin de la ligne 02. Tu es sûr du numéro ? » (Oui / Changer de ligne). |
| « Préviens-moi avant mon arrêt » › toucher un arrêt | Le bouton affiche l’arrêt ; vibration et notification 2 arrêts avant. |
| Sensors › Location : « No override » puis couper la position (ou ne plus bouger pendant 30 s) | « Estimé · GPS indisponible » : le bus continue au rythme moyen, et « Je suis à cet arrêt » le recale. |
| Toucher l’autre sens sous l’en-tête (« Vers Terminus CHU de Treichville ») | Le sens change tout de suite et reste choisi. Le GPS ne le corrige que si le bus roule vraiment dans l’autre sens (bandeau « Sens corrigé »). |
| Recharger la page | Le trajet reprend, avec ses points. |
| Arriver au dernier arrêt, ou rester sans position 5 min, ou « Je suis descendu » | Écran « Merci ! Tu as aidé X passagers · +Y points ». Les points ne comptent qu’à partir de 3 arrêts parcourus. |

Le serveur refuse les positions hors d’Abidjan, les déplacements de plus de 40 m/s et les positions envoyées à moins de 1,5 s d’intervalle. Un appareil n’a qu’un trajet en cours. Les positions brutes sont effacées à la fin du trajet.

Les captures d’écran des étapes sont dans `docs/captures/`.

## 4. Tests automatiques

```bash
cd server && npm test        # dont test/gps-live.test.js
```

`test/gps-live.test.js` rejoue des traces le long du 770 et vérifie :
- le sens détecté sans le donner ;
- le bus à moins de 20 m du tracé ;
- le bon arrêt actuel et le bon prochain arrêt ;
- une vitesse lissée et des temps d'arrivée cohérents ;
- une trace hors du tracé (question après 2 min, mais pas avant) ;
- le mauvais sens corrigé ;
- deux passagers à 60 m qui font un seul bus, et un troisième à 900 m qui fait un autre bus ;
- la détection de la ligne : oui en bus, non à pied, non sur moins de 2 min, non loin des lignes.

`test/dans-le-bus.test.js` couvre la page « Je suis dans le bus » : mauvais numéro, contrôles (zone, vitesse, fréquence), un seul trajet par appareil, points après 3 arrêts, GPS perdu puis revenu, fin au terminus (et pas au départ), marche hors du tracé, reprise après rechargement.

Ces tests utilisent une base temporaire et ne touchent pas `server/data/db.json`.
