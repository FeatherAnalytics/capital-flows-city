import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateCity, SCENARIOS } from '../synth.js';
import { aggregate, applyFilters, validateCity } from '../model.js';
import { computeCityLayout, streetRoute, plazaSlot, tripTiming, BLOCK_PITCH, FOOTPRINT, STACK } from '../layout.js';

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

function edgeConnected(blocks) {
  const seen = new Set([blocks[0]]);
  const queue = [blocks[0]];
  while (queue.length) {
    const a = queue.pop();
    for (const b of blocks) {
      if (seen.has(b) || Math.abs(a.x - b.x) + Math.abs(a.z - b.z) !== BLOCK_PITCH) continue;
      seen.add(b);
      queue.push(b);
    }
  }
  return seen.size === blocks.length;
}

// Catalogs of different sizes need rings of different depth around the plaza.
function catalog(count) {
  const securities = {};
  for (let n = 0; n < count; n++) {
    const district = ['Stocks', 'ETFs', 'Bonds'][n % 3], neighborhood = `N${n % 7}`;
    const key = `${district}|${neighborhood}|T${n}`;
    securities[key] = { key, district, neighborhood, ticker: `T${n}` };
  }
  return securities;
}

test('every security has its own lot, districts and neighborhoods are each one connected area, and addresses depend on the seed but not the scenario', () => {
  const synthetic = generateCity({ seed: 99, today: TODAY }).securities;
  for (const securities of [synthetic, catalog(12), catalog(900)]) {
    const { lots, blocks } = computeCityLayout(securities);
    assert.equal(new Set(Object.values(lots).map(lot => `${lot.x},${lot.z}`)).size, Object.keys(securities).length);
    assert.equal(new Set(blocks.map(block => `${block.x},${block.z}`)).size, blocks.length);

    const areas = {};
    for (const block of blocks.filter(b => b.district)) {
      (areas[block.district] ||= []).push(block);
      (areas[`${block.district}|${block.neighborhood}`] ||= []).push(block);
    }
    for (const [name, members] of Object.entries(areas)) assert.ok(edgeConnected(members), `${name} is split`);
  }
  const otherScenario = generateCity({ seed: 99, scenario: 'flight', today: TODAY }).securities;
  assert.deepEqual(computeCityLayout(otherScenario).lots, computeCityLayout(synthetic).lots);
  const otherSeed = generateCity({ seed: 5, today: TODAY }).securities;
  assert.notDeepEqual(Object.keys(computeCityLayout(otherSeed).lots), Object.keys(computeCityLayout(synthetic).lots));
});

test('trades drive on streets: no route cuts through a building or a waiting stack it is not visiting', () => {
  const { securities, trades } = generateCity({ seed: 99, today: TODAY });
  const { lots } = computeCityLayout(securities);
  const square = FOOTPRINT / 2;
  const obstacles = Object.values(lots).map(lot => ({ at: lot, x: lot.x, z: lot.z, halfX: square, halfZ: square }));
  const stacks = new Map();
  for (let index = 0; index < 4000; index++) {
    const slot = plazaSlot(index, { x: index % 2 ? 1 : -1, z: index % 4 < 2 ? 1 : -1 });
    stacks.set(`${slot.x},${slot.z}`, { x: slot.x, z: slot.z, halfX: STACK.width / 2, halfZ: STACK.length / 2 });
  }
  obstacles.push(...stacks.values());

  const hits = (p, q, o) =>
    Math.min(p.x, q.x) < o.x + o.halfX && Math.max(p.x, q.x) > o.x - o.halfX
    && Math.min(p.z, q.z) < o.z + o.halfZ && Math.max(p.z, q.z) > o.z - o.halfZ;
  const sameSpot = (o, spot) => o.x === spot.x && o.z === spot.z;
  const assertClear = (a, b) => {
    const points = streetRoute(a, b);
    assert.deepEqual([points[0], points.at(-1)], [{ x: a.x, z: a.z }, { x: b.x, z: b.z }]);
    const last = points.length - 2;
    for (let n = 0; n <= last; n++) {
      const p = points[n], q = points[n + 1];
      if (p.x !== q.x && p.z !== q.z) assert.fail('a leg leaves the street grid');
      for (const o of obstacles) {
        // A route may only touch its own two ends, and only on its way out and in.
        if ((n === 0 && sameSpot(o, a)) || (n === last && sameSpot(o, b))) continue;
        if (hits(p, q, o)) assert.fail(`route ${JSON.stringify(points)} crosses ${o.x},${o.z}`);
      }
    }
  };

  trades.forEach((trade, index) => {
    const from = lots[trade.fromKey], to = lots[trade.toKey];
    const slot = plazaSlot(index, from);
    assertClear(from, to);
    assertClear(to, from);
    assertClear(from, slot);
    assertClear(slot, to);
  });
});

test('a trip lasts exactly the time in cash, and only a trade with none gets the fixed dash', () => {
  assert.deepEqual(tripTiming(40, 240), { duration: 40, travel: 4, dwell: 36 });
  assert.deepEqual(tripTiming(1.5, 240), { duration: 1.5, travel: 1.5, dwell: 0 });
  assert.deepEqual(tripTiming(0.22, 240), { duration: 0.22, travel: 0.22, dwell: 0 });
  assert.deepEqual(tripTiming(0, 240), { duration: 1, travel: 1, dwell: 0 });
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
