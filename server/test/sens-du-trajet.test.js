// Le chat doit comprendre d'où l'on part et où l'on va, même mal écrit ou en nouchi.
// Lancer : npm test (dans server/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFacts } from '../src/chat.js';

// [phrase, départ attendu, arrivée attendue]
const CASES = [
  ['kel bus pr alé o plato depui abobo', 'Abobo', 'Plateau'],
  ['quel bus pour aller au Plateau depuis Abobo', 'Abobo', 'Plateau'],
  ['quel bus pour aller de Abobo au Plateau', 'Abobo', 'Plateau'],
  ["je suis à Adjamé je vais à Yopougon", 'Adjamé', 'Yopougon'],
  ['je vais à Yopougon, je suis à Adjamé', 'Adjamé', 'Yopougon'],
  ['de yop au plato', 'Yopougon', 'Plateau'],
  ['yop plato', 'Yopougon', 'Plateau'],
  ['Cocody vers Koumassi', 'Cocody', 'Koumassi'],
  ['pour aller à Treichville en partant de Cocody', 'Cocody', 'Treichville'],
  ['je quitte Marcory pour aller à Abobo', 'Marcory', 'Abobo'],
  ['jsuis o plato jvais a yop', 'Plateau', 'Yopougon'],
  ['comment aller à Koumassi à partir de Yopougon', 'Yopougon', 'Koumassi'],
  ['dpuis treichville jusqu a cocody', 'Treichville', 'Cocody'],
  ['bus pr koum depui adjame', 'Adjamé', 'Koumassi'],
  ['on part de Marcory on va à Cocody', 'Marcory', 'Cocody'],
  ['Abobo → Plateau', 'Abobo', 'Plateau'],
  ['je dois aller à Yopougon demain depuis le Plateau', 'Plateau', 'Yopougon'],
  ['wesh je veux aller o koumassi je suis vers treichville', 'Treichville', 'Koumassi'],
  ['aller a abobo depuis yop', 'Yopougon', 'Abobo'],
  ['from Cocody to Plateau', 'Cocody', 'Plateau'],
  ['kel gbaka pour cocody depuis adjamé', 'Adjamé', 'Cocody']
];

for (const [phrase, from, to] of CASES) {
  test(`« ${phrase} » → ${from} → ${to}`, () => {
    const { card, facts } = buildFacts(phrase, null);
    assert.equal(card?.type, 'itinerary', `pas d'itinéraire. Faits : ${facts.join(' | ')}`);
    assert.deepEqual([card.fromName, card.toName], [from, to]);
  });
}
