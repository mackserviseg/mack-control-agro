const test = require('node:test');
const assert = require('node:assert/strict');
const analytics = require('../farm-analytics.js');

test('660 kg de alimento son 16,5 bultos de 40 kg, con unidades mixtas', () => {
  assert.equal(analytics.summarizeFeed([{ quantity: 660, unit: 'kg' }]).bags, 16.5);
  const mixed = analytics.summarizeFeed([{ quantity: 2, unit: 'Bultos' }, { quantity: 20, unit: 'kg' }, { quantity: 3, unit: 'frascos' }]);
  assert.equal(mixed.kg, 100);
  assert.deepEqual(mixed.unconverted, { frascos: 3 });
});

test('FCR, IEE, ITH y muestreo de pesos', () => {
  assert.equal(analytics.fcr(4000, 2500), 1.6);
  assert.equal(analytics.efficiencyIndex(96, 2.8, 42, 1.65), 387.9);
  assert.equal(analytics.thermalIndex(32, 80).level, 'critical');
  const stats = analytics.weightStats(analytics.parseWeights('2.5 2,4; 2600\n1800'));
  assert.equal(stats.sampleSize, 4);
  assert.equal(stats.within10Count, 2);
});

test('el puntaje solo usa indicadores con datos', () => {
  const empty = analytics.scoreFarm({});
  assert.equal(empty.score, null);
  const partial = analytics.scoreFarm({ mortalityPct: 2, ageDays: 42 });
  assert.equal(partial.score, 100);
  assert.equal(partial.performance, null);
  assert.ok(partial.coverage < 50);
});
