// Pure city layout: a ring of city blocks around a central plaza, the lot each
// security stands on, and the street route a trade drives between two lots.
// World coordinates are {x, z}.

export const OUTER_DISTRICTS = ['Stocks', 'ETFs', 'Bonds', 'Options', 'Mutual Funds', 'Futures'];
export const CENTER_DISTRICT = 'Cash';

const LOT = 9;
export const FOOTPRINT = 6;
export const BLOCK = LOT * 2;
export const BLOCK_PITCH = 26;
const LOTS_PER_BLOCK = 4;
const LOT_CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]];

const PLAZA_BLOCKS = 4;
export const PLAZA_HALF = (PLAZA_BLOCKS * BLOCK_PITCH - (BLOCK_PITCH - BLOCK)) / 2;
const PROMENADE = BLOCK_PITCH;
const ROUNDABOUT = BLOCK_PITCH / 2;
const LANE = 1.5;

// Trades waiting in cash pile up in stacks inside the plaza. Each row of stacks
// sits beside the east-west lane its trades arrive and leave by, and the
// columns skip the north-south lanes, so no route drives through a stack.
export const STACK = { width: 2.5, length: 5 };
const STACK_COLUMNS = [9.25, 11.75, 14.25, 16.75, 19.25, 30.75, 33.25, 35.75, 38.25, 40.75, 43.25, 45.75];
const STACK_ROWS = [{ z: 20.5, street: PROMENADE }, { z: 31.5, street: PROMENADE }, { z: 45, street: 2 * BLOCK_PITCH }];

const { sign } = Math;

// Every block around the plaza, ordered so that consecutive blocks share an
// edge: the path zigzags across the ring's depth while circling the plaza, so
// any consecutive run of it is one connected piece of city. The depth must be
// odd for the zigzag to line up where one side hands over to the next.
function ringPath(depth) {
  const half = PLAZA_BLOCKS / 2;
  const cells = [];
  for (let side = 0; side < 4; side++) {
    for (let strip = 0; strip < PLAZA_BLOCKS + depth; strip++) {
      for (let step = 0; step < depth; step++) {
        const outward = strip % 2 ? step : depth - 1 - step;
        let i = strip - half, j = -half - 1 - outward;
        for (let turn = 0; turn < side; turn++) [i, j] = [-j - 1, i];
        cells.push({ x: (i + 0.5) * BLOCK_PITCH, z: (j + 0.5) * BLOCK_PITCH });
      }
    }
  }
  return cells;
}

function groupByNeighborhood(securities) {
  const districts = {};
  for (const s of Object.values(securities)) ((districts[s.district] ||= {})[s.neighborhood] ||= []).push(s.key);
  return districts;
}

// Returns {lots, blocks}. Each neighborhood takes whole blocks along
// the ring in the order the securities are listed, so a security keeps its
// address whatever was traded. Spare blocks are left open as wide cross streets between districts.
export function computeCityLayout(securities) {
  const groups = groupByNeighborhood(securities);
  const districts = Object.keys(groups).filter(name => name !== CENTER_DISTRICT);
  const blocksFor = keys => Math.ceil(keys.length / LOTS_PER_BLOCK);
  const needed = districts.flatMap(name => Object.values(groups[name])).reduce((n, keys) => n + blocksFor(keys), 0);

  let depth = 1;
  while (4 * depth * (PLAZA_BLOCKS + depth) < needed) depth += 2;
  const blocks = ringPath(depth);
  // Whole strips across the ring, so every district starts on a clean edge.
  const openStrip = Math.floor((blocks.length - needed) / (districts.length || 1) / depth) * depth;

  const lots = {};
  let cursor = 0;
  for (const district of districts) {
    for (const [neighborhood, keys] of Object.entries(groups[district])) {
      keys.forEach((key, n) => {
        const block = blocks[cursor + Math.floor(n / LOTS_PER_BLOCK)];
        const [cx, cz] = LOT_CORNERS[n % LOTS_PER_BLOCK];
        Object.assign(block, { district, neighborhood });
        lots[key] = {
          x: block.x + cx * LOT / 2, z: block.z + cz * LOT / 2,
          street: { x: block.x + cx * BLOCK_PITCH / 2, z: block.z + cz * BLOCK_PITCH / 2 },
        };
      });
      cursor += blocksFor(keys);
    }
    cursor += openStrip;
  }
  for (const s of Object.values(securities)) if (s.district === CENTER_DISTRICT) lots[s.key] = { x: 0, z: 0 };

  return { lots, blocks };
}

// The stack a trade waits in while its money is in cash, in the plaza quarter
// nearest the building it left.
export function plazaSlot(index, from) {
  const pick = (list, salt) => {
    const hash = Math.sin(index * salt) * 43758.5453;
    return list[Math.floor((hash - Math.floor(hash)) * list.length)];
  };
  const sx = sign(from.x) || 1, sz = sign(from.z) || 1;
  const row = pick(STACK_ROWS, 78.233);
  return { x: sx * pick(STACK_COLUMNS, 12.9898), z: sz * row.z, street: { z: sz * row.street } };
}

// A leg that would run through the tower at the plaza center goes around it.
function aroundTower(points) {
  return points.flatMap((p, n) => {
    const q = points[n + 1];
    if (!q) return [p];
    for (const [along, across] of [['z', 'x'], ['x', 'z']]) {
      if (p[across] !== q[across] || Math.abs(p[across]) >= FOOTPRINT || p[along] * q[along] >= 0) continue;
      const side = ROUNDABOUT * (sign(p[across]) || 1), near = ROUNDABOUT * sign(p[along]);
      return [p,
        { [across]: p[across], [along]: near }, { [across]: side, [along]: near },
        { [across]: side, [along]: -near }, { [across]: p[across], [along]: -near }];
    }
    return [p];
  });
}

// Leaves a for its street that runs along one axis, follows it to b's street on
// the other axis, then turns in to b, keeping to the right-hand lane. A spot
// with no streets of its own (the tower) uses the plaza promenade facing the
// other end.
function elbow(a, b, across, along) {
  const hand = across === 'x' ? -1 : 1;
  const first = a.street?.[across] ?? PROMENADE * (sign(b[across]) || 1);
  const second = b.street?.[along] ?? PROMENADE * (sign(a[along]) || 1);
  const u = first + hand * LANE * sign(second - a[along]);
  const w = second - hand * LANE * sign(b[across] - u);
  return [
    { [across]: a[across], [along]: a[along] }, { [across]: u, [along]: a[along] }, { [across]: u, [along]: w },
    { [across]: b[across], [along]: w }, { [across]: b[across], [along]: b[along] },
  ];
}

// How badly an elbow suits a trip: it needs a street one end does not have, or
// it follows a street that runs through the plaza center.
function misfit(a, b, across, along) {
  const lacks = (spot, axis) => Boolean(spot.street) && !(axis in spot.street);
  return 2 * (lacks(a, across) + lacks(b, along)) + (a.street?.[across] === 0 || b.street?.[along] === 0);
}

// Every lot touches one street on each axis, so a route is a single elbow and
// needs no path search.
export function streetRoute(a, b) {
  const axes = misfit(a, b, 'z', 'x') < misfit(a, b, 'x', 'z') ? ['z', 'x'] : ['x', 'z'];
  return aroundTower(elbow(a, b, ...axes));
}

const CRUISE_SPEED = 60;
const DASH_MINUTES = 1;

// A trip lasts exactly the trade's time in cash: it leaves at the sale and
// arrives at the buy. It cruises at CRUISE_SPEED world units a minute, waits in
// the plaza for whatever time is left, and drives faster when the time in cash
// is shorter than the drive. A trade with no time in cash has nothing to show,
// so it is drawn as a short dash.
export function tripTiming(minutesInCash, routeLength) {
  const duration = minutesInCash > 0 ? minutesInCash : DASH_MINUTES;
  const travel = Math.min(routeLength / CRUISE_SPEED, duration);
  return { duration, travel, dwell: duration - travel };
}
