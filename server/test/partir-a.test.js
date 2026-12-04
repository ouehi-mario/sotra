// « Partir à » : demain 6 h, ce soir… et l'heure n'est pas prise pour un numéro de ligne.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFacts } from '../src/chat.js';
import { planTrip } from '../src/plan.js';
import { parseWhen } from '../src/when.js';

const NOW = Date.UTC(2026, 11, 4, 20, 0); // 4 décembre, 20 h à Abidjan
const iso = (t) => new Date(t).toISOString().slice(0, 16);

test('demain 6h30', () => assert.equal(iso(parseWhen('je pars demain à 6h30', NOW).at), '2026-12-05T06:30'));
test('demain sans heure : premier bus du matin', () => assert.equal(iso(parseWhen('quel bus demain pour Cocody', NOW).at), '2026-12-05T06:00'));
test('ce soir 9h', () => assert.equal(iso(parseWhen('bus ce soir à 9h', NOW).at), '2026-12-04T21:00'));
test('« à 6 h » alors qu\'il est 20 h : demain matin', () => assert.equal(iso(parseWhen('le bus de 6 h', NOW).at), '2026-12-05T06:00'));
test('pas d\'heure : rien', () => assert.equal(parseWhen('le 81 est où ?', NOW), null));

test('« demain à 6h30 de Yopougon pour le Plateau » : trajet prévu, pas la ligne 30', () => {
  const { card } = buildFacts('je pars demain à 6h30 de Yopougon pour le Plateau', null, Date.now());
  assert.equal(card?.type, 'itinerary');
  assert.deepEqual([card.fromName, card.toName], ['Yopougon', 'Plateau']);
  assert.ok(card.at > Date.now(), 'heure de départ gardée');
  assert.ok(card.options[0].nextBus?.atTime >= card.at, 'bus prévu après l\'heure demandée');
});

test('itinéraire plus tard : horaires prévus', () => {
  const at = Date.now() + 10 * 3600_000;
  const p = planTrip('place:Adjamé', 'place:Plateau', undefined, { at });
  assert.equal(p.at, at);
  assert.ok(p.options.every((o) => !o.nextBus || o.nextBus.atTime >= at));
});

test('entre deux lieux voisins : pas de trajet direct d\'un seul arrêt', () => {
  for (const [a, b] of [['Abobo', 'Cocody'], ['Adjamé', 'Plateau'], ['Treichville', 'Marcory']]) {
    const { options } = planTrip(`place:${a}`, `place:${b}`);
    assert.ok(options.every((o) => !(o.legs.length === 1 && o.legs[0].stops <= 1)), `${a} → ${b}`);
  }
});
