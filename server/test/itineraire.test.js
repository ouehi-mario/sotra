// Itinéraires : mêmes lignes dans les deux sens, pas de correspondance pour un seul arrêt, pas de doublons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planTrip } from '../src/plan.js';

const PAIRS = [
  ['place:Adjamé', 'place:Yopougon'],
  ['place:Abobo', 'place:Plateau'],
  ['place:Cocody', 'place:Koumassi'],
  ['place:Treichville', 'place:Cocody'],
  ['place:Marcory', 'place:Adjamé']
];
const linesOf = (o) => o.legs.map((l) => [l.lineId, ...(l.alt || [])]);

for (const [a, b] of PAIRS) {
  test(`${a} ↔ ${b} : un bus direct dans un sens en a un dans l'autre`, () => {
    const go = planTrip(a, b), back = planTrip(b, a);
    const direct = (p) => p.options.some((o) => o.legs.length === 1);
    assert.equal(direct(go), direct(back), `aller ${direct(go)}, retour ${direct(back)}`);
  });
  test(`${a} → ${b} : pas de correspondance pour un seul arrêt, pas de doublon`, () => {
    const { options } = planTrip(a, b);
    assert.ok(options.length > 0, 'aucun trajet');
    for (const o of options) if (o.legs.length > 1) assert.ok(o.legs.every((l) => l.stops > 1), `correspondance pour 1 arrêt : ${JSON.stringify(linesOf(o))}`);
    const paths = options.map((o) => o.legs.map((l) => `${l.from}>${l.to}`).join('|'));
    assert.equal(new Set(paths).size, paths.length, 'deux cartes pour le même trajet');
  });
}

test('Adjamé → Yopougon : le 43 est proposé (direct)', () => {
  const { options } = planTrip('place:Adjamé', 'place:Yopougon');
  assert.ok(options.some((o) => o.legs.length === 1 && linesOf(o)[0].includes('43')));
});

test('le 772 suspendu n\'est jamais proposé', () => {
  const { options } = planTrip('n6909546912', 'n6474137921');
  assert.ok(options.every((o) => linesOf(o).flat().every((id) => id !== '772')));
});
