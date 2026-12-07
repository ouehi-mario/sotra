# Tester le suivi GPS en direct avec une trace simulée

Un passager qui partage son trajet envoie sa position toutes les 4 s. Le serveur la projette sur le tracé de la ligne (`server/src/live.js`) et en déduit :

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
| `npm run trace -- --ligne 770 --sens 1 --passagers 2` | Sur la carte (`/carte?line=770`) : un seul bus, étiqueté « En direct · 2 passagers », qui glisse le long de la rue. |
| `npm run trace -- --ligne 770 --sens 1 --mauvais-sens` | Le passager annonce l'autre sens, puis on voit « ← corrigé » après quelques positions. |
| `npm run trace -- --ligne 770 --sens 1 --hors-trace 10` | Après 10 positions, l'écart passe à environ 650 m. Au bout de 2 min : « → « Tu es toujours dans le bus ? » ». |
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

Ces tests utilisent une base temporaire et ne touchent pas `server/data/db.json`.
