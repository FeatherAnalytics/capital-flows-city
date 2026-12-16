import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateCity, SCENARIOS } from '../synth.js';
import { aggregate, applyFilters, validateCity } from '../model.js';
import { computeDistrictLayout, computeParkingLots, placeBuildings, GRID_PITCH } from '../layout.js';

const TODAY = new Date(2026, 11, 16);

test('same seed and scenario reproduce the same trades; awkward seeds still generate', () => {
  const a = generateCity({ seed: 42, today: TODAY });
  const b = generateCity({ seed: 42, today: TODAY });
  assert.deepEqual(a.trades, b.trades);
  assert.equal(a.tradeDate, '2026-12-15');
  for (const seed of [-1, 0, 2147483647, 2147483648]) {
    assert.ok(generateCity({ seed, today: TODAY }).trades.length > 0);
  }
});

test('aggregates conserve money and count accounts once', () => {
  const city = generateCity({ seed: 7, scenario: 'flight', today: TODAY });
  const agg = aggregate(city.trades, city.securities);
  const buildings = Object.values(agg.buildings);
  const total = city.trades.reduce((sum, t) => sum + t.amount, 0);
  const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1, `${actual} vs ${expected}`);
  closeTo(buildings.reduce((sum, b) => sum + b.inflow, 0), total);
  closeTo(buildings.reduce((sum, b) => sum + b.outflow, 0), total);
  closeTo(Object.values(agg.routes).reduce((sum, r) => sum + r.amount, 0), total);
  assert.equal(agg.totals.accounts, new Set(city.trades.map(t => t.account)).size);

  const cash = buildings.find(b => b.district === 'Cash');
  assert.ok(cash.netFlow > 0, 'flight to safety should move money into cash');

  const { passingRoutes } = applyFilters(agg, { crossOnly: true });
  for (const key of passingRoutes) {
    const route = agg.routes[key];
    assert.notEqual(agg.buildings[route.fromKey].district, agg.buildings[route.toKey].district);
  }
});

test('every building is placed and none overlap', () => {
  for (const scenario of Object.keys(SCENARIOS)) {
    const city = generateCity({ seed: 99, scenario, today: TODAY });
    const agg = aggregate(city.trades, city.securities);
    const counts = {};
    for (const b of Object.values(agg.buildings)) counts[b.district] = (counts[b.district] || 0) + 1;
    const layout = computeDistrictLayout(counts);
    const spots = Object.values(placeBuildings(agg.buildings, layout, computeParkingLots(layout, { Stocks: 1 })));
    assert.equal(spots.length, Object.keys(agg.buildings).length);
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        const gap = Math.max(Math.abs(spots[i].x - spots[j].x), Math.abs(spots[i].z - spots[j].z));
        assert.ok(gap >= GRID_PITCH - 1e-6);
      }
    }
  }
});

test('custom data is normalized or rejected, never silently wrong', () => {
  const securities = () => ({
    'Stocks|Tech|A': { district: 'Stocks', neighborhood: 'Tech', ticker: 'A' },
    'ETFs|Broad|S': { district: 'ETFs', neighborhood: 'Broad', ticker: 'S' },
  });
  const trade = { fromKey: 'Stocks|Tech|A', toKey: 'ETFs|Broad|S', amount: '100', minute: '571' };
  const city = validateCity({ securities: securities(), trades: [trade] });
  assert.equal(aggregate(city.trades, city.securities).totals.volume, 100);
  assert.throws(() => validateCity({ securities: securities(), trades: [{ ...trade, toKey: trade.fromKey }] }), /same security/);
  assert.throws(() => validateCity({ securities: securities(), trades: [{ ...trade, minutesInCash: -1 }] }), /minutesInCash/);
});
