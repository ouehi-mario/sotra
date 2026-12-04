// « Prochains bus à tel arrêt » : les bus qui arrivent à l'arrêt, pas un trajet vers lui.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFacts } from '../src/chat.js';

for (const q of ['Prochains bus à Siège SOTRA', 'Quels bus passent à Siège SOTRA ?', 'Prochains bus à 60 Lgts Plateau']) {
  test(`« ${q} » → arrêt`, () => {
    const { card } = buildFacts(q, null);
    assert.equal(card?.type, 'stop');
  });
}

test('« prochain bus pour aller au Plateau depuis Adjamé » reste un trajet', () => {
  const { card } = buildFacts('prochain bus pour aller au Plateau depuis Adjamé', null);
  assert.equal(card?.type, 'itinerary');
});
