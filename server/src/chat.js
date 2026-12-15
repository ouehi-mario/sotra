// Chatbot : on calcule d'abord les faits (itinéraires, bus en direct…) à partir des
// données réelles du serveur, puis on demande au modèle (OpenRouter, gratuit) de
// répondre de façon naturelle. Sans clé ou si le modèle ne répond pas, une réponse
// simple est construite à partir des mêmes faits : le chat marche toujours.
import {
  directionLabel, findCommunesInText, findLinesInText, findStopsWithIndex,
  linesAtStop, linesById, linesInCommune, nearestStops, norm, operatorName, prepare, stationOf, stationsInPlace, stopsById
} from './network.js';
import { distance } from './geo.js';
import { planTrip } from './plan.js';
import { hhmm, parseWhen, whenLabel } from './when.js';
import { arrivals, computeVehicles, lineStatus, publicReports } from './realtime.js';

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_MODELS = 'google/gemma-4-31b-it:free,nvidia/nemotron-3-ultra-550b-a55b:free,nvidia/nemotron-3.5-super-vl:free';
// Modèles gratuits seulement (« :free ») : un modèle payant mis par erreur dans OPENROUTER_MODEL est ignoré,
// le chat ne peut donc jamais coûter d'argent. Limite d'OpenRouter : 20 messages/min et 50/jour (1000/jour
// après un achat unique de 10 crédits) ; au-delà, l'assistant répond sans IA, à partir des données du réseau.
const MODELS = (() => {
  const free = (process.env.OPENROUTER_MODEL || DEFAULT_MODELS).split(',').map((m) => m.trim()).filter((m) => m.endsWith(':free'));
  return (free.length ? free : DEFAULT_MODELS.split(',')).slice(0, 3);
})();

const mins = (sec) => Math.max(1, Math.round(sec / 60));
const stopName = (id) => stopsById.get(id)?.name || id;
/** Nom de l'arrêt avec sa commune : le modèle ne doit pas deviner où il se trouve. */
const stopWhere = (id) => {
  const s = stopsById.get(id);
  return s ? `${s.name}${s.commune ? ` (${s.commune})` : ''}` : id;
};
// prix inconnu : on n'en parle pas (les tarifs ne sont pas dans OpenStreetMap)
const price = (fare) => (fare ? `, ${fare} F` : '');
/** « le prochain 81 est à 3 arrêts, il arrive dans 6 min » */
const busWhen = (a) => a.atStop ? 'est à l\'arrêt en ce moment' : a.atTime ? `passe vers ${hhmm(a.atTime)} (horaire prévu, estimé : pas en direct)` : `${a.stopsAway && !a.scheduled ? `à ${a.stopsAway} arrêt${a.stopsAway > 1 ? 's' : ''}, ` : ''}arrive dans ${mins(a.etaSec)} min (${a.estimated ? (a.scheduled ? 'premier départ prévu' : "estimé d'après les horaires") : `en direct, vu par ${a.riders} passager(s)`})`;

/** D'où vient la position de l'utilisateur, en clair (démo ou GPS, et sa précision). */
function positionNote(location) {
  if (location?.source === 'demo') {
    return { label: `position de démo${location.demoName ? ` (${location.demoName})` : ''}`, warn: true,
      fact: `Attention : la position utilisée est une position de DÉMO${location.demoName ? ` (${location.demoName})` : ''}, pas la vraie position de l'utilisateur (GPS refusé ou indisponible). Dis-le-lui, et qu'il peut la changer dans son profil ou activer le GPS.` };
  }
  if (location?.accuracy > 500) {
    return { label: `position GPS approximative (à ${(location.accuracy / 1000).toFixed(1).replace('.', ',')} km près)`, warn: true,
      fact: `Attention : la position GPS est imprécise (à environ ${Math.round(location.accuracy)} m près, souvent le cas sur un ordinateur). Dis-le à l'utilisateur : les distances peuvent être fausses.` };
  }
  if (location?.accuracy > 100) {
    return { label: `ta position (approximative, à ${Math.round(location.accuracy / 10) * 10} m près)`, warn: false, fact: null };
  }
  return { label: 'ta position GPS', warn: false, fact: null };
}

// Mots juste avant un lieu, qui disent si c'est le départ ou l'arrivée (texte déjà normalisé par prepare)
const FROM_STRONG = /(depuis|a partir de|a partir d|en partant de|en partant d|en quittant|je quitte|quitte|je pars de|je pars d|pars de|je suis a|je suis au|je suis vers|je suis sur|je suis|suis a|suis au|from)$/;
const TO_WORDS = /(aller|vais|va|allez|aller a|pour|vers|jusqu a|jusqu au|jusqu|jusque|direction|destination|to|a|au|aux|en|arriver a|arriver au|descendre a)$/;
const FROM_WEAK = /(de|du|d|des)$/;

/**
 * Départ et arrivée d'après les mots autour des lieux trouvés.
 * « kel bus pr alé o plato depui abobo » → départ Abobo, arrivée Plateau.
 * @returns {{ from?: object, to?: object, sure: boolean, only?: 'from'|'to' }}
 */
export function tripRoles(prepared, hits) {
  const roleOf = (index) => {
    // « depuis le Plateau », « vers la gare » : l'article ne compte pas
    const before = prepared.slice(Math.max(0, index - 40), index).trim().replace(/ (le|la|les|l)$/, '');
    if (FROM_STRONG.test(before)) return 'from';
    if (TO_WORDS.test(before)) return 'to';
    if (FROM_WEAK.test(before)) return 'from';
    return null;
  };
  const tagged = hits.map((h) => ({ stop: h.stop, role: roleOf(h.index) }));
  const from = tagged.find((x) => x.role === 'from')?.stop;
  const to = [...tagged].reverse().find((x) => x.role === 'to' && x.stop !== from)?.stop;
  const only = hits.length === 1 ? tagged[0].role || undefined : undefined;
  return { from, to, only, sure: Boolean(from || to) };
}

/** Analyse la question et rassemble les faits utiles. */
export function buildFacts(text, location, now = Date.now()) {
  const facts = [];
  let card = null;
  // « demain 6h », « à 18 h 30 » : départ plus tard. On retire l'heure de la phrase (« 30 » n'est pas la ligne 30).
  const when = parseWhen(text, now);
  if (when) text = when.rest;
  const t = prepare(text).trim(); // texte normalisé, fautes de frappe corrigées
  const vehicles = computeVehicles();
  const hits = findStopsWithIndex(text);
  let stops = hits.map((h) => h.stop);
  const roles = tripRoles(prepare(text), hits); // départ / arrivée d'après les mots autour
  // ligne suspendue (travaux, grève…) : on le dit, et on ne s'en sert pour rien d'autre
  const asked = findLinesInText(text);
  for (const l of asked.filter((x) => x.suspended)) {
    const since = l.suspended.since
      ? ` depuis le ${new Date(`${l.suspended.since}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`
      : '';
    facts.push(`La ligne ${l.id} est SUSPENDUE${since} (${l.suspended.reason}) : elle ne roule pas en ce moment. Dis-le clairement et ne la propose jamais ; propose plutôt un itinéraire ou les autres lignes.`);
  }
  const lines = asked.filter((l) => !l.suspended);
  const communes = findCommunesInText(text);
  const near = location && Number.isFinite(location.lat) ? nearestStops(location.lat, location.lng, 3) : null;

  // « Arrêt le plus proche » : réponse construite à partir de la position de l'utilisateur,
  // avec les prochains bus à chacun des arrêts proches
  const askNear = /(proche|pres de moi|plus pres|autour de moi|a cote)/.test(t);

  // « Arrêt du 770 le plus proche » : l'arrêt de cette ligne le plus proche de l'utilisateur
  if (askNear && lines.length && !stops.some((s) => !s.place)) {
    // « l'arrêt du 12 le plus près à Adjamé » : on cherche dans ce lieu
    const placeRef = /de moi/.test(t) ? null : stops.find((s) => s.place);
    const hasLoc = location && Number.isFinite(location.lat);
    if (!hasLoc && !placeRef) {
      facts.push("La position de l'utilisateur n'est pas connue : il doit autoriser la localisation (ou choisir une position de démo dans son profil).");
      return { facts, card: null };
    }
    const inPlace = placeRef ? new Set(stationsInPlace(placeRef.place).map((s) => stationOf(s.id))) : null;
    const ref = hasLoc ? location : placeRef;
    const found = lines.slice(0, 2).map((line) => {
      const all = line.stops.map((id) => stopsById.get(id));
      const local = inPlace ? all.filter((s) => inPlace.has(stationOf(s.id))) : [];
      const best = (local.length ? local : all)
        .map((s) => ({ s, d: distance(ref, s) }))
        .sort((a, b) => a.d - b.d)[0];
      const arr = arrivals(best.s.id, vehicles).filter((a) => a.lineId === line.id).slice(0, 3);
      return { line, inPlace: local.length > 0, stop: { ...best.s, distance: hasLoc ? Math.round(best.d) : null, lines: [line.id], arrivals: arr } };
    });
    const pos = hasLoc ? positionNote(location) : { label: null, warn: false, fact: null };
    card = { type: 'nearby', stops: found.map((f) => f.stop), from: pos.label, warn: pos.warn };
    if (pos.fact) facts.push(pos.fact);
    for (const { line, stop, inPlace: here } of found) {
      if (placeRef) {
        const next = stop.arrivals.map((a) => `vers ${directionLabel(a.lineId, a.dir)} dans ${mins(a.etaSec)} min (${a.estimated ? 'estimé' : 'en direct'})`).join(', ');
        facts.push(here
          ? `À ${placeRef.place}, l'arrêt de la ligne ${line.id} (${line.name}) ${hasLoc ? `le plus proche de l'utilisateur est ${stop.name}, à ${stop.distance} m` : `conseillé est ${stop.name}`}. Prochains ${line.id} à cet arrêt : ${next || 'aucun repéré'}.${/(^| )(marche|ecole|universite|hopital|clinique|banque|supermarche|eglise)( |$)/.test(t) ? ' (Les lieux précis comme un marché ou une école ne sont pas dans les données : seulement les arrêts et les communes. Dis-le.)' : ''}`
          : `La ligne ${line.id} ne passe pas à ${placeRef.place}. Son arrêt le plus proche de ${placeRef.place} est ${stop.name} (${stop.commune || ''}).`);
        continue;
      }
      const next = stop.arrivals.map((a) => `vers ${directionLabel(a.lineId, a.dir)} dans ${mins(a.etaSec)} min (${a.estimated ? 'estimé' : 'en direct'})`).join(', ');
      facts.push(`L'arrêt de la ligne ${line.id} (${line.name}) le plus proche de l'utilisateur est ${stop.name}, à ${stop.distance} m (environ ${Math.max(1, Math.round(stop.distance / 80))} min à pied). Prochains ${line.id} à cet arrêt : ${next || 'aucun repéré'}.`);
    }
    return { facts, card };
  }

  if (askNear && !lines.length && !stops.some((s) => !s.place)) {
    if (!near) {
      facts.push("La position de l'utilisateur n'est pas connue : il doit autoriser la localisation (ou choisir une position de démo dans son profil).");
      return { facts, card: null };
    }
    const withBuses = near.map((s) => ({ ...s, arrivals: arrivals(s.id, vehicles).slice(0, 3) }));
    const pos = positionNote(location);
    card = { type: 'nearby', stops: withBuses, from: pos.label, warn: pos.warn };
    if (pos.fact) facts.push(pos.fact);
    for (const s of withBuses) {
      const next = s.arrivals.map((a) => `${a.lineId} vers ${directionLabel(a.lineId, a.dir)} dans ${mins(a.etaSec)} min (${a.estimated ? 'estimé' : 'en direct'})`).join(', ');
      facts.push(`Arrêt ${s.name} à ${s.distance} m de l'utilisateur (environ ${Math.max(1, Math.round(s.distance / 80))} min à pied), lignes ${s.lines.join(', ') || 'aucune'}. Prochains bus : ${next || 'aucun repéré'}.`);
    }
    return { facts, card };
  }

  // « Prochains bus à Siège SOTRA » : les bus qui arrivent à cet arrêt, pas un trajet vers lui.
  // Un numéro qui fait partie du nom de l'arrêt (« 60 Lgts ») n'est pas une ligne.
  const exactStops = stops.filter((s) => !s.place);
  const padded = ` ${t} `;
  const askStop = /( prochains? (bus|passages?|departs?) | quels? bus passent | bus qui passent | horaires? )/.test(padded) && !/( aller | vers | pour | depuis | jusqu)/.test(padded);
  const inName = (l, stop) => norm(stop.name).split(' ').includes(norm(l.ref || l.id));
  if (askStop && exactStops.length === 1 && lines.every((l) => inName(l, exactStops[0]))) {
    const stop = exactStops[0];
    const arr = arrivals(stop.id, vehicles).slice(0, 5);
    card = { type: 'stop', stopId: stop.id, arrivals: arr };
    facts.push(arr.length
      ? `Prochains bus à l'arrêt ${stop.name}${stop.commune ? ` (${stop.commune})` : ''} : ${arr.map((a) => `${a.lineId} vers ${directionLabel(a.lineId, a.dir)} dans ${mins(a.etaSec)} min (${a.estimated ? 'estimé' : 'en direct'})`).join(', ')}.`
      : `Aucun bus repéré pour le moment vers l'arrêt ${stop.name}. Lignes qui y passent : ${linesAtStop(stop.id).map((l) => l.id).join(', ') || 'aucune'}.`);
    return { facts, card };
  }

  // « Est-ce qu'il y a le 770 à l'arrêt CHU de Treichville ? » : cette ligne, à cet arrêt
  if (lines.length && exactStops.length === 1) {
    const line = lines[0], stop = exactStops[0];
    const serves = linesAtStop(stop.id).some((l) => l.id === line.id);
    if (serves) {
      const arr = arrivals(stop.id, vehicles).filter((a) => a.lineId === line.id).slice(0, 3);
      card = { type: 'stop', stopId: stop.id, arrivals: arr };
      facts.push(`Oui, la ligne ${line.id} (${line.name}) passe à l'arrêt ${stop.name} (${stop.commune}).`);
      facts.push(arr.length
        ? `Prochains ${line.id} à cet arrêt : ${arr.map((a) => `vers ${directionLabel(a.lineId, a.dir)} dans ${mins(a.etaSec)} min (${a.estimated ? "estimé d'après les horaires" : 'en direct'})`).join(' ; ')}.`
        : `Aucun ${line.id} repéré pour le moment vers cet arrêt.`);
    } else {
      const others = linesAtStop(stop.id).map((l) => l.id);
      const closest = line.stops.map((id) => stopsById.get(id)).map((s) => ({ s, d: distance(stop, s) })).sort((a, b) => a.d - b.d)[0];
      card = { type: 'stop', stopId: stop.id, arrivals: arrivals(stop.id, vehicles).slice(0, 3) };
      facts.push(`Non, la ligne ${line.id} ne passe pas à l'arrêt ${stop.name}. Lignes qui y passent : ${others.join(', ') || 'aucune'}.`);
      if (closest) facts.push(`L'arrêt du ${line.id} le plus proche de ${stop.name} est ${closest.s.name}, à ${Math.round(closest.d)} m.`);
    }
    return { facts, card };
  }

  // « Il y a le 770 à Treichville ? » : cette ligne, dans cette commune ou ce quartier
  const place = stops.find((s) => s.place)?.place || communes[0];
  if (lines.length && exactStops.length === 0 && place) {
    const line = lines[0];
    const inPlace = stationsInPlace(place).filter((s) => linesAtStop(s.id).some((l) => l.id === line.id));
    if (inPlace.length) {
      // dans l'ordre de la ligne (sens aller), avec les prochains passages de cette ligne
      const order = line.directions[0].stopIds.map((id) => stopsById.get(id)?.station || id);
      inPlace.sort((a, b) => order.indexOf(a.station) - order.indexOf(b.station));
      const list = inPlace.slice(0, 4).map((s) => ({
        ...s,
        lines: [line.id],
        distance: location && Number.isFinite(location.lat) ? Math.round(distance(location, s)) : null,
        arrivals: arrivals(s.id, vehicles).filter((a) => a.lineId === line.id).slice(0, 2)
      }));
      card = { type: 'nearby', title: `Arrêts du ${line.id} à ${place}`, stops: list };
      facts.push(`Oui, la ligne ${line.id} (${line.name}) passe à ${place}, à ${inPlace.length} arrêt(s) : ${inPlace.slice(0, 12).map((s) => s.name).join(", ")}${inPlace.length > 12 ? "…" : ""}.`);
      for (const s of list) {
        facts.push(`À ${s.name} : ${s.arrivals.map((a) => `${line.id} vers ${directionLabel(a.lineId, a.dir)} dans ${mins(a.etaSec)} min (${a.estimated ? 'estimé' : 'en direct'})`).join(' ; ') || 'aucun bus repéré'}.`);
      }
    } else {
      const ls = linesInCommune(place).map((l) => l.id);
      facts.push(`Non, la ligne ${line.id} (${line.name}) ne passe pas à ${place}. Lignes qui passent à ${place} : ${ls.slice(0, 25).join(', ') || 'aucune'}${ls.length > 25 ? '…' : ''}.`);
    }
    return { facts, card };
  }

  // « depuis ici » : un seul arrêt cité + position connue => départ de l'arrêt le plus proche
  // (sauf « Lignes à Cocody », « quelles lignes passent à… » : on veut la liste des lignes, pas un trajet)
  const asksLines = /\blignes?\b/.test(t) && stops[0]?.place;
  if (stops.length === 1 && near && !asksLines && roles.only !== 'from' && /\b(aller|vers|pour|a|au|jusqu)\b/.test(t)) {
    if (near[0].id !== stops[0].id) stops = [near[0], stops[0]];
  }

  if (stops.length >= 2) {
    // départ et arrivée d'après les mots (« depuis Abobo », « o plato »), sinon dans l'ordre du texte
    const from = roles.from || stops[0];
    const to = roles.to || stops.filter((s) => s !== from).pop() || stops[stops.length - 1];
    const label = (s) => s.place || s.name;
    facts.push(`Trajet compris : départ ${label(from)}, arrivée ${label(to)}. Commence ta réponse par « De ${label(from)} à ${label(to)} : ».${roles.sure ? '' : " (Le sens n'est pas sûr : à la fin, propose en quelques mots d'inverser si l'utilisateur voulait l'inverse.)"}`);
    const plan = planTrip(from, to, vehicles, { at: when?.at });
    if (plan?.at) facts.push(`Départ voulu : ${whenLabel(plan.at, now)}. Les heures de passage sont des horaires prévus (estimés d'après la fréquence), pas des bus en direct : donne l'heure (« vers 6 h 12 »), jamais « dans X min ».`);
    if (plan?.options.length) {
      card = { type: 'itinerary', ...plan };
      plan.options.forEach((o, i) => {
        const legs = o.legs.map((l) => `${l.walkM ? `marcher ${l.walkM} m jusqu'à ${stopWhere(l.from)}, puis ` : ''}ligne ${l.lineId}${l.alt?.length ? ` (ou ${altList(l.alt, ', ')}, même trajet)` : ''} direction ${l.direction}, de ${stopWhere(l.from)} à ${stopWhere(l.to)} (${l.stops} arrêt${l.stops > 1 ? 's' : ''})`).join(', puis correspondance, ')
          + (o.walkEndM ? `, puis marcher ${o.walkEndM} m jusqu'à l'arrivée` : '');
        const nb = o.nextBus ? `le prochain ${o.legs[0].lineId} pour ${stopName(o.legs[0].from)} : ${busWhen(o.nextBus)}${o.nextBus.occupancy === 'plein' ? ', signalé plein' : o.nextBus.occupancy === 'libre' ? ', places libres signalées' : ''}` : 'pas de bus repéré pour le moment';
        facts.push(`${i === 0 ? "Option 1 (MEILLEURE, c'est celle affichée sur la carte sous ta réponse : décris-la en premier)" : `Option ${i + 1} (autre possibilité)`} : ${legs}. Trajet environ ${mins(o.rideSec)} min${price(o.fare)}. ${nb}.`);
      });
    } else {
      facts.push(`Aucun trajet trouvé de ${from.place || from.name} à ${to.place || to.name}, même avec deux correspondances.`);
    }
  } else if (lines.length) {
    const line = lines[0];
    const parts = [];
    for (const { dir } of line.directions) {
      const st = lineStatus(line.id, dir, vehicles);
      const vs = vehicles.filter((v) => v.lineId === line.id && v.dir === dir);
      const desc = vs.map((v) => `${v.estimated ? 'bus estimé' : `bus en direct (${v.riders} passager(s))`} avant ${v.nextStopName || 'le terminus'}`).join(' ; ');
      parts.push(`Vers ${directionLabel(line.id, dir)} : ${vs.length ? desc : 'aucun bus repéré'}.`);
      if (dir === 0) card = { type: 'line', lineId: line.id, dir, status: st };
    }
    facts.push(`Ligne ${line.id} (${operatorName(line.network)}, ${line.name})${price(line.fare)}, un bus toutes les ${line.headwayMin} min ${line.headwayKnown ? 'environ' : '(estimation, fréquence réelle inconnue)'}. Arrêts vers ${directionLabel(line.id, 0)} : ${line.directions[0].stopIds.map(stopName).join(' → ')}.`);
    facts.push(...parts);
  } else if (communes.length && (stops.length === 0 || stops[0].place)) {
    // « Lignes à Cocody », « bus pour Angré ? » : un lieu (commune ou quartier), pas un arrêt précis
    const place = stops[0]?.place || communes[0];
    const ls = linesInCommune(place);
    card = { type: 'commune', commune: place, lines: ls.map((l) => l.id) };
    facts.push(`${ls.length} ligne(s) passent à ${place} : ${ls.slice(0, 30).map((l) => `${l.id} (${l.name})`).join(' ; ') || 'aucune'}${ls.length > 30 ? ' ; …' : ''}.`);
    if (stops[0]) facts.push(`Arrêt principal de ${place} : ${stops[0].name}.`);
  } else if (stops.length === 1) {
    const arr = arrivals(stops[0].id, vehicles).slice(0, 4);
    card = { type: 'stop', stopId: stops[0].id, arrivals: arr };
    facts.push(`Arrêt ${stops[0].name} (${stops[0].commune}). Prochains passages : ${arr.map((a) => `ligne ${a.lineId} vers ${directionLabel(a.lineId, a.dir)} dans ${mins(a.etaSec)} min${a.estimated ? ' (estimé)' : ' (en direct)'}`).join(' ; ') || 'aucun bus repéré'}.`);
  }

  if (/(proche|pres de moi|autour|a cote)/.test(t)) {
    if (near) {
      card = card || { type: 'nearby', stops: near };
      facts.push(`Arrêts les plus proches de l'utilisateur : ${near.map((s) => `${s.name} à ${s.distance} m (lignes ${s.lines.join(', ')})`).join(' ; ')}.`);
    } else facts.push("La position de l'utilisateur n'est pas connue : il doit autoriser la localisation.");
  }

  if (/(controle|controleur)/.test(t)) {
    const ctrl = publicReports().filter((r) => r.type === 'controleur');
    facts.push(ctrl.length ? `Contrôles signalés : ${ctrl.map((r) => `${r.stopName || 'position sur la carte'}, il y a ${mins((Date.now() - r.createdAt) / 1000)} min, confirmé ${r.confirms} fois`).join(' ; ')}.` : 'Aucun contrôle signalé en ce moment.');
  }

  return { facts, card };
}

/** Résumé court du réseau (la liste complète des lignes serait trop longue pour le modèle). */
function networkSummary() {
  return `${linesById.size} lignes de bus de la SOTRA (bus, Wibus, Navette, Express), d'après OpenStreetMap. Les prix ne sont connus que s'ils figurent dans les faits : sinon n'en parle pas.`;
}

/** « 209, 210, 40 et 27 autres » : les autres lignes du même trajet, en bref. */
function altList(alt, sep) {
  return alt.length <= 3 ? alt.join(sep) : `${alt.slice(0, 3).join(sep)} et ${alt.length - 3} autre${alt.length - 3 > 1 ? 's' : ''}`;
}

function fallbackAnswer(facts, card) {
  if (card?.type === 'itinerary') {
    const o = card.options[0];
    const legs = o.legs.map((l, i) => `${l.walkM ? `${i ? 'Ensuite, marche' : 'Marche'} ${l.walkM} m jusqu'à ${stopName(l.from)}. ` : ''}${i && !l.walkM ? 'Ensuite, prends' : 'Prends'} le ${l.lineId}${l.alt?.length ? ` (ou le ${altList(l.alt, ', le ')})` : ''} à ${stopName(l.from)} (direction ${l.direction}) et descends à ${stopName(l.to)}.`).join(' ');
    const nb = o.nextBus;
    const when = nb?.atTime ? ` Le ${o.legs[0].lineId} passe à ${stopName(o.legs[0].from)} ${whenLabel(nb.atTime)} (horaire prévu).` : nb ? ` Le prochain ${o.legs[0].lineId} ${nb.stopsAway && !nb.scheduled ? `est à ${nb.stopsAway} arrêt${nb.stopsAway > 1 ? 's' : ''} de ${stopName(o.legs[0].from)}, il ` : ''}arrive dans ${mins(nb.etaSec)} min${nb.estimated ? ' (estimé)' : ' (en direct)'}.` : '';
    return `${card.fromName && card.toName ? `De ${card.fromName} à ${card.toName} : ` : ''}${legs}${o.walkEndM ? ` Puis marche ${o.walkEndM} m.` : ''}${when} Trajet d'environ ${mins(o.rideSec)} min${o.fare ? ` pour ${o.fare} F` : ''}.`;
  }
  if (!facts.length) {
    return "Je peux t'aider à trouver ton bus. Dis-moi par exemple : « Quel bus pour aller de Siporex au Plateau ? », « Le 81 est où ? » ou « Quelles lignes passent à Cocody ? ».";
  }
  return facts.join('\n');
}

/**
 * Le texte du modèle doit parler du trajet affiché sur la carte : sinon on garde la réponse
 * construite à partir des faits (jamais de carte qui contredit le texte).
 */
const lineNum = (id) => Number.parseInt(id, 10);
export function consistent(reply, card) {
  if (card?.type !== 'itinerary') return true;
  const known = new Set([...linesById.keys()].map(lineNum));
  // « vers 6 h 12 » : des heures, pas des lignes
  const said = [...String(reply).replace(/d{1,2}s*hs*d{2}/gi, ' ').matchAll(/(?<![\d,.])(\d{1,3})(?![\d,.]|\s*(?:min|mn|arr[eê]t|f\b|fcfa|francs?|m\b|km|h\b|heures?|passag|%|fois|personnes?|s\b))/gi)]
    .map((m) => Number(m[1])).filter((n) => known.has(n));
  if (!said.length) return false;
  const ids = (l) => [l.lineId, ...(l.alt || [])].map(lineNum);
  const best = new Set(card.options[0].legs.flatMap(ids));
  const any = new Set(card.options.flatMap((o) => o.legs.flatMap(ids)));
  return best.has(said[0]) && said.every((n) => any.has(n));
}

const FIRST_WORD_MS = 12_000; // sans premier mot du modèle après 12 s : réponse sans IA (l'app coupe à 15 s)

/** Appelle le modèle ; en flux si onDelta est fourni. Renvoie le texte, ou null si le modèle ne répond pas. */
async function callModel(system, history, { onDelta, signal } = {}) {
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  signal?.addEventListener('abort', stop);
  let firstTimer = setTimeout(stop, FIRST_WORD_MS);
  const totalTimer = setTimeout(stop, 40_000);
  let text = '';
  try {
    const res = await fetch(OPENROUTER_URL, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.PUBLIC_URL || 'http://localhost:3001',
        'X-Title': 'GbeBus'
      },
      body: JSON.stringify({
        // Plusieurs modèles : OpenRouter essaie le suivant si un modèle gratuit est saturé (au plus 3).
        models: MODELS,
        messages: [{ role: 'system', content: system }, ...history],
        temperature: 0.3,
        max_tokens: 700, // marge : certains modèles gratuits « réfléchissent » avant de répondre
        stream: Boolean(onDelta)
      })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      console.warn('[chat] OpenRouter indisponible :', res.status, data?.error?.message || '');
      return null;
    }
    if (!onDelta) {
      const data = await res.json().catch(() => ({}));
      return data?.choices?.[0]?.message?.content?.trim() || null;
    }
    // flux SSE : « data: {choices:[{delta:{content}}]} », terminé par « data: [DONE] »
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue; // lignes « : OPENROUTER PROCESSING »
        const d = line.slice(5).trim();
        if (d === '[DONE]') continue;
        let piece = '';
        try { piece = JSON.parse(d)?.choices?.[0]?.delta?.content || ''; } catch { /* morceau illisible */ }
        if (!piece) continue;
        if (!text) { clearTimeout(firstTimer); firstTimer = null; }
        text += piece;
        onDelta(piece);
      }
    }
    return text.trim() || null;
  } catch (e) {
    if (text.trim()) return text.trim(); // coupé en route : on garde ce qui est écrit
    console.warn('[chat] OpenRouter :', ctrl.signal.aborted ? 'pas de réponse à temps' : e.message);
    return null;
  } finally {
    clearTimeout(firstTimer);
    clearTimeout(totalTimer);
    signal?.removeEventListener('abort', stop);
  }
}

/**
 * @param {{role:string,content:string}[]} messages historique (le dernier = question)
 * @param {{ onDelta?: (text:string) => void, signal?: AbortSignal, fast?: boolean }} [opts] onDelta : texte au fur et à mesure ;
 *   fast : réponse rapide (bouton du chat), calculée sans IA
 */
export async function answer(messages, location, opts = {}) {
  const history = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-8)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 1000) }));
  const last = [...history].reverse().find((m) => m.role === 'user');
  if (!last) return { reply: fallbackAnswer([], null), card: null, source: 'local' };

  const { facts, card } = buildFacts(last.content, location);
  if (!process.env.OPENROUTER_API_KEY || opts.fast) return { reply: fallbackAnswer(facts, card), card, source: 'local' };

  const system = [
    "Tu es GbêBus, l'assistant des bus d'Abidjan. Tu es chaleureux et tu comprends le nouchi.",
    "Réponds dans la langue de la dernière question de l'utilisateur (français, anglais, nouchi…).",
    'Parle simplement, comme un ami à l\'arrêt de bus. Exemple de bonne réponse : « Prends le **81** à **Mosquée Adjamé**. Il est à 3 arrêts, il arrive dans 6 min. Descends à **Gare Nord**. »',
    "Quand les faits donnent des options d'itinéraire, donne tout de suite l'option 1 (ligne, arrêt où monter, arrêt où descendre, prochain bus) au lieu de demander des précisions. Ne la remplace jamais par une autre : c'est celle que l'utilisateur voit sur la carte.",
    'Réponds en 3 phrases maximum. Utilise UNIQUEMENT les faits ci-dessous et le réseau ci-dessous. Si une information manque, dis-le et propose une question.',
    "N'invente jamais un numéro de ligne, un arrêt, un horaire ou un prix. Ne parle pas du prix s'il n'est pas dans les faits.",
    'Écris du texte simple : pas de titres, pas de listes, pas de tableaux. Tu peux seulement mettre en **gras** un numéro de ligne ou un arrêt.',
    '',
    'RÉSEAU :',
    networkSummary(),
    '',
    `FAITS EN DIRECT (${new Date().toLocaleTimeString('fr-FR', { timeZone: 'Africa/Abidjan' })}) :`,
    facts.length ? facts.join('\n') : "Aucun fait particulier : la question ne cite pas d'arrêt, de ligne ou de commune connue."
  ].join('\n');

  const reply = await callModel(system, history, opts);
  if (!reply) return { reply: fallbackAnswer(facts, card), card, source: 'local' };
  if (!consistent(reply, card)) {
    console.warn('[chat] réponse du modèle différente du trajet calculé : réponse sans IA');
    return { reply: fallbackAnswer(facts, card), card, source: 'local', replaced: true };
  }
  return { reply, card, source: 'openrouter' };
}
