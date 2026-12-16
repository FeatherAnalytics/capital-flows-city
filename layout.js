// Pure city layout: district polygons, parking lots and building positions.
// World coordinates are {x, z}; polygons are arrays of those points.

export const OUTER_DISTRICTS = ['Stocks', 'ETFs', 'Bonds', 'Options', 'Mutual Funds', 'Futures'];
export const CENTER_DISTRICT = 'Cash';

export const GRID_PITCH = 9;
const DISTRICT_GAP = 30;
const CENTER_RADIUS = 26;
const BOUNDARY_MARGIN = 45;
const LOT_MARGIN = 2;

function pointInPolygon(x, z, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

function squareInPolygon(cx, cz, half, polygon) {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]]
    .every(([sx, sz]) => pointInPolygon(cx + sx * half, cz + sz * half, polygon));
}

function clipByHalfPlane(polygon, point, normal) {
  const side = p => (p.x - point.x) * normal.x + (p.z - point.z) * normal.z;
  const output = [];
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    const dA = side(a), dB = side(b);
    if (dA <= 0) output.push(a);
    if ((dA <= 0) !== (dB <= 0)) {
      const t = dA / (dA - dB);
      output.push({ x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z) });
    }
  });
  return output;
}

function voronoiCells(sites) {
  const reach = Math.max(...sites.map(s => Math.hypot(s.x, s.z))) + BOUNDARY_MARGIN;
  const boundary = Array.from({ length: 48 }, (_, i) => {
    const angle = (i / 48) * Math.PI * 2;
    return { x: Math.cos(angle) * reach, z: Math.sin(angle) * reach };
  });
  const cells = {};
  for (const site of sites) {
    cells[site.name] = sites.reduce((cell, other) => {
      if (other === site) return cell;
      const midpoint = { x: (site.x + other.x) / 2, z: (site.z + other.z) / 2 };
      return clipByHalfPlane(cell, midpoint, { x: other.x - site.x, z: other.z - site.z });
    }, boundary);
  }
  return cells;
}

function districtRadius(count) {
  return Math.sqrt(count * GRID_PITCH * GRID_PITCH * 2 / Math.PI) + 12;
}

// Outer districts sit on a ring around the center, each given an arc
// proportional to its size and pushed outward until neighbors clear each other.
function ringSites(counts) {
  const radii = OUTER_DISTRICTS.map(name => districtRadius(counts[name] || 1));
  const totalRadius = radii.reduce((sum, r) => sum + r, 0);
  let cursor = 0;
  const angles = radii.map(r => {
    const width = (r / totalRadius) * Math.PI * 2;
    cursor += width;
    return cursor - width / 2;
  });
  const distance = radii.map(r => CENTER_RADIUS + DISTRICT_GAP + r);

  for (let pass = 0; pass < 3; pass++) {
    radii.forEach((_, i) => {
      const j = (i + 1) % radii.length;
      const between = Math.abs(angles[j] - angles[i] + (j === 0 ? Math.PI * 2 : 0));
      const apart = Math.sqrt(distance[i] ** 2 + distance[j] ** 2 - 2 * distance[i] * distance[j] * Math.cos(between));
      const needed = radii[i] + radii[j] + DISTRICT_GAP;
      if (apart < needed) {
        distance[i] *= needed / apart;
        distance[j] *= needed / apart;
      }
    });
  }

  return OUTER_DISTRICTS.map((name, i) => ({
    name,
    x: distance[i] * Math.sin(angles[i]),
    z: -distance[i] * Math.cos(angles[i]),
  }));
}

function centroid(polygon) {
  return {
    x: polygon.reduce((sum, p) => sum + p.x, 0) / polygon.length,
    z: polygon.reduce((sum, p) => sum + p.z, 0) / polygon.length,
  };
}

export function computeDistrictLayout(counts) {
  const sites = [...ringSites(counts), { name: CENTER_DISTRICT, x: 0, z: 0 }];
  const cells = voronoiCells(sites);
  const layout = {};
  for (const site of sites) {
    const polygon = cells[site.name];
    const center = site.name === CENTER_DISTRICT ? { x: 0, z: 0 } : centroid(polygon);
    const radius = Math.max(...polygon.map(p => Math.hypot(p.x - center.x, p.z - center.z)));
    layout[site.name] = { polygon, center, radius };
  }
  return layout;
}

// Each outer district gets a square lot on its city-center side, sized by the
// share of that district's sales that waited in cash before being reinvested.
export function computeParkingLots(layout, cashByDistrict) {
  const maxCash = Math.max(...Object.values(cashByDistrict), 1);
  const lots = {};
  for (const name of OUTER_DISTRICTS) {
    const { polygon, center, radius } = layout[name];
    const size = Math.round(Math.min(30, radius * 0.3) * (0.5 + 0.5 * Math.sqrt((cashByDistrict[name] || 0) / maxCash)));
    const toward = { x: -center.x / Math.hypot(center.x, center.z), z: -center.z / Math.hypot(center.x, center.z) };
    let x = center.x, z = center.z;
    for (let step = 0; step < radius; step += 2) {
      const nx = center.x + toward.x * step, nz = center.z + toward.z * step;
      if (!squareInPolygon(nx, nz, size / 2 + LOT_MARGIN + 2, polygon)) break;
      x = nx; z = nz;
    }
    lots[name] = { x, z, size };
  }
  return lots;
}

function overlapsLot(x, z, half, lot) {
  const reach = lot.size / 2 + LOT_MARGIN + half;
  return Math.abs(x - lot.x) < reach && Math.abs(z - lot.z) < reach;
}

function freeCells(district, lot) {
  const { polygon, center, radius } = district;
  const half = GRID_PITCH / 2;
  const cells = [];
  const steps = Math.ceil(radius / GRID_PITCH);
  for (let gx = -steps; gx <= steps; gx++) {
    for (let gz = -steps; gz <= steps; gz++) {
      const x = center.x + gx * GRID_PITCH, z = center.z + gz * GRID_PITCH;
      if (!squareInPolygon(x, z, half, polygon)) continue;
      if (lot && overlapsLot(x, z, half, lot)) continue;
      cells.push({ x, z, taken: false });
    }
  }
  return cells;
}

// Splits a rectangle among neighborhoods in proportion to their building counts.
function treemap(rect, items) {
  if (items.length === 0) return [];
  if (items.length === 1) return [{ name: items[0].name, x: rect.x + rect.w / 2, z: rect.z + rect.h / 2 }];

  const total = items.reduce((sum, it) => sum + it.count, 0);
  let split = 1, bestDiff = Infinity, running = 0;
  for (let i = 0; i < items.length - 1; i++) {
    running += items[i].count;
    const diff = Math.abs(running / total - 0.5);
    if (diff < bestDiff) { bestDiff = diff; split = i + 1; }
  }
  const first = items.slice(0, split), rest = items.slice(split);
  const ratio = first.reduce((sum, it) => sum + it.count, 0) / total;

  if (rect.w >= rect.h) {
    return [
      ...treemap({ ...rect, w: rect.w * ratio }, first),
      ...treemap({ ...rect, x: rect.x + rect.w * ratio, w: rect.w * (1 - ratio) }, rest),
    ];
  }
  return [
    ...treemap({ ...rect, h: rect.h * ratio }, first),
    ...treemap({ ...rect, z: rect.z + rect.h * ratio, h: rect.h * (1 - ratio) }, rest),
  ];
}

function groupByNeighborhood(buildings) {
  const groups = {};
  for (const b of buildings) (groups[b.neighborhood] ||= []).push(b);
  return Object.entries(groups)
    .map(([name, members]) => ({ name, members: members.sort((a, b) => b.volume - a.volume), count: members.length }))
    .sort((a, b) => b.count - a.count);
}

function takeNearestCell(cells, target) {
  let best = null, bestDist = Infinity;
  for (const cell of cells) {
    if (cell.taken) continue;
    const dist = (cell.x - target.x) ** 2 + (cell.z - target.z) ** 2;
    if (dist < bestDist) { best = cell; bestDist = dist; }
  }
  if (best) best.taken = true;
  return best;
}

function placeDistrict(buildings, district, lot) {
  const cells = freeCells(district, lot);
  const groups = groupByNeighborhood(buildings);
  const side = Math.sqrt(buildings.length * GRID_PITCH * GRID_PITCH * 1.6);
  const centers = treemap({ x: district.center.x - side / 2, z: district.center.z - side / 2, w: side, h: side }, groups);
  const centerOf = Object.fromEntries(centers.map(c => [c.name, c]));

  const placed = {};
  // Round-robin so every neighborhood claims its core before any spreads out.
  const longest = Math.max(...groups.map(g => g.count));
  for (let i = 0; i < longest; i++) {
    for (const group of groups) {
      if (i >= group.count) continue;
      const cell = takeNearestCell(cells, centerOf[group.name]);
      if (cell) placed[group.members[i].key] = { x: cell.x, z: cell.z };
    }
  }
  return placed;
}

// Returns {key: {x, z}}. Buildings sit on a grid whose pitch exceeds the largest
// footprint, so they cannot overlap; any that do not fit are left out.
export function placeBuildings(buildings, layout, parkingLots) {
  const byDistrict = {};
  for (const b of Object.values(buildings)) (byDistrict[b.district] ||= []).push(b);

  const positions = {};
  for (const [name, members] of Object.entries(byDistrict)) {
    const district = layout[name];
    if (!district) continue;
    if (name === CENTER_DISTRICT) {
      positions[members[0].key] = { ...district.center };
      continue;
    }
    Object.assign(positions, placeDistrict(members, district, parkingLots[name]));
  }
  return positions;
}
