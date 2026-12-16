import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { generateCity, createPRNG, SCENARIOS, MARKET_OPEN, MARKET_CLOSE } from './synth.js';
import { aggregate, applyFilters, validateCity, routeKey } from './model.js';
import { computeDistrictLayout, computeParkingLots, placeBuildings, OUTER_DISTRICTS, CENTER_DISTRICT } from './layout.js';

const COLORS = {
  'Stocks': 0xF43F5E, 'ETFs': 0x3B82F6, 'Bonds': 0xF59E0B, 'Mutual Funds': 0x10B981,
  'Options': 0xEC4899, 'Futures': 0x06B6D4, 'Cash': 0x17633E,
};
const OUTFLOW_COLOR = 0xFB923C;
const INFLOW_COLOR = 0x38BDF8;
const ROOF_COLORS = { in: 0x22C55E, out: 0xEF4444, flat: 0x334155 };
const DIM_COLOR = new THREE.Color(0x050505);
const WHITE = new THREE.Color(0xffffff);

const MAX_ARCS = 25;
const CARD_ROUTES = 5;
const MAX_DOTS = 3000;
const MINUTES_PER_SECOND = 2;
const DOT_HEIGHT = 1.5;
const CASH_HEIGHT = 3;
// Longest walk a dot can take, so playback runs until the last trade lands.
const SETTLE_MINUTES = 12;

const $ = id => document.getElementById(id);

// ── Formatting ──
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function esc(value) {
  return Array.from(String(value), ch => HTML_ESCAPES[ch] || ch).join('');
}

function formatCurrency(val) {
  const abs = Math.abs(val);
  if (abs >= 1e9) return '$' + (abs / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return '$' + (abs / 1e6).toFixed(2) + 'M';
  if (abs >= 1e3) return '$' + (abs / 1e3).toFixed(1) + 'K';
  return '$' + abs.toFixed(0);
}

function formatClock(minute) {
  const h = Math.floor(minute / 60), m = Math.floor(minute % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatDuration(minutes) {
  return minutes >= 60 ? (minutes / 60).toFixed(1) + ' hrs' : Math.round(minutes) + ' min';
}

function describeConcentration(gini) {
  if (gini > 0.75) return 'a few accounts dominate';
  if (gini < 0.5) return 'evenly spread';
  return 'moderate';
}

function row(label, value) {
  return `<div class="tip-row"><span class="tip-label">${label}</span><span class="tip-value">${value}</span></div>`;
}

function netFlowHtml(netFlow) {
  const color = netFlow >= 0 ? 'var(--color-success)' : 'var(--color-error)';
  return `<span style="color:${color}">${formatCurrency(netFlow)} ${netFlow >= 0 ? 'in' : 'out'}</span>`;
}

// ── Scene ──
const container = $('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0F172A);
scene.fog = new THREE.FogExp2(0x0F172A, 0.0005);

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.5, 3000);
camera.position.set(0, 500, 500);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);
const canvas = renderer.domElement;

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 30;
controls.maxDistance = 1500;
controls.maxPolarAngle = Math.PI / 2.1;

const ambientLight = new THREE.AmbientLight(0x0F1729, 1.2);
scene.add(ambientLight);

const dirLight = new THREE.DirectionalLight(0xE2E8F0, 1.5);
dirLight.position.set(80, 150, 60);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(4096, 4096);
Object.assign(dirLight.shadow.camera, { left: -700, right: 700, top: 700, bottom: -700 });
scene.add(dirLight);

const fillLight = new THREE.DirectionalLight(0x5EEAD4, 0.4);
fillLight.position.set(-60, 80, -40);
scene.add(fillLight);

const glowLights = Array.from({ length: 6 }, (_, i) => {
  const theta = (i * Math.PI * 2) / 6;
  const light = new THREE.PointLight(i % 2 ? 0x0D9488 : 0x10B981, 0.5, 500);
  light.position.set(200 * Math.sin(theta), 150, -200 * Math.cos(theta));
  scene.add(light);
  return light;
});
const glowCenter = new THREE.PointLight(0x34D399, 0.3, 400);
glowCenter.position.set(0, 150, 0);
scene.add(glowCenter);

const SCENE_THEMES = {
  dark: {
    background: 0x0F172A, fogDensity: 0.0005, ambientColor: 0x0F1729, ambientIntensity: 1.2,
    dirLightIntensity: 1.5, fillLightIntensity: 0.4, glowIntensity: 0.5, glowCenterIntensity: 0.3,
    multipliers: { plate: 0.06, border: 0.7 },
  },
  light: {
    background: 0xDFE3E8, fogDensity: 0.0003, ambientColor: 0xFFFFFF, ambientIntensity: 2.0,
    dirLightIntensity: 2.0, fillLightIntensity: 0.6, glowIntensity: 0.2, glowCenterIntensity: 0.1,
    multipliers: { plate: 0.15, border: 0.9 },
  },
};

function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function applySceneTheme() {
  const t = SCENE_THEMES[currentTheme()];
  scene.background.set(t.background);
  scene.fog.color.set(t.background);
  scene.fog.density = t.fogDensity;
  ambientLight.color.set(t.ambientColor);
  ambientLight.intensity = t.ambientIntensity;
  dirLight.intensity = t.dirLightIntensity;
  fillLight.intensity = t.fillLightIntensity;
  glowLights.forEach(light => { light.intensity = t.glowIntensity; });
  glowCenter.intensity = t.glowCenterIntensity;
  groundMeshes.forEach(mesh => {
    mesh.material.color.set(COLORS[mesh.userData.district]).multiplyScalar(t.multipliers[mesh.userData.role]);
  });
  $('theme-toggle').innerHTML = currentTheme() === 'dark' ? '&#x1F319;' : '&#x2600;&#xFE0F;';
}

// ── State ──
let city = null;
let agg = null;
let layout = {};
let parkingLots = {};
let positions = {};
let cityRadius = 400;
let usingCustomData = false;

let filterState = { ticker: '', crossOnly: false, minTrades: 0, neighborhood: '' };
let filtered = { passingRoutes: new Set(), visibleBuildings: new Set() };
let selectedKey = null;
let hoveredKey = null;
let pinnedTooltip = false;
let nightMode = false;

let sceneObjects = [];
let groundMeshes = [];
let neighborhoodLabels = [];
let districtLabels = {};
let buildingInstanceData = {};
let arcMeshes = [];

let timelineStart = MARKET_OPEN;
let timelineEnd = MARKET_CLOSE;
let playbackMinute = MARKET_OPEN;
let playbackRate = MINUTES_PER_SECOND;
let playbackPaused = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let dotMesh = null;
let dotMedianAmount = 1;
let activeDots = [];
let dotBySlot = [];
let freeSlots = [];
let tradeCursor = 0;

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let pointerMoved = false;
const tooltipEl = $('tooltip');
const cardEl = $('detail-card');

// ── Scene construction ──
function track(object) {
  scene.add(object);
  sceneObjects.push(object);
  return object;
}

function disposeMaterial(material) {
  for (const key of ['map', 'emissiveMap']) if (material[key]) material[key].dispose();
  material.dispose();
}

function clearScene() {
  clearArcs();
  for (const object of sceneObjects) {
    scene.remove(object);
    if (object.geometry) object.geometry.dispose();
    if (object.material) disposeMaterial(object.material);
  }
  sceneObjects = [];
  groundMeshes = [];
  neighborhoodLabels = [];
  districtLabels = {};
  buildingInstanceData = {};
  dotMesh = null;
}

function textSprite(text, { width, height, font, alpha = 0.9 }) {
  const labelCanvas = document.createElement('canvas');
  labelCanvas.width = width;
  labelCanvas.height = height;
  const ctx = labelCanvas.getContext('2d');
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#000000';
  ctx.strokeText(text, width / 2, height * 0.7);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(text, width / 2, height * 0.7);
  const material = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(labelCanvas), transparent: true, opacity: alpha });
  return track(new THREE.Sprite(material));
}

function createDistrictPlate(name, district) {
  const theme = SCENE_THEMES[currentTheme()];
  const shape = new THREE.Shape(district.polygon.map(p => new THREE.Vector2(p.x, -p.z)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.6, bevelEnabled: true, bevelThickness: 0.2, bevelSize: 0.8, bevelSegments: 2 });
  geometry.rotateX(-Math.PI / 2);
  const plate = track(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    color: new THREE.Color(COLORS[name]).multiplyScalar(theme.multipliers.plate),
    roughness: 0.9, metalness: 0.05, transparent: true, opacity: 0.5,
  })));
  plate.receiveShadow = true;
  plate.userData = { district: name, role: 'plate' };

  const outline = district.polygon.map(p => new THREE.Vector3(p.x, 0.15, p.z));
  outline.push(outline[0].clone());
  const border = track(new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(outline),
    new THREE.LineBasicMaterial({ color: new THREE.Color(COLORS[name]).multiplyScalar(theme.multipliers.border), transparent: true, opacity: 0.8 })
  ));
  border.userData = { district: name, role: 'border' };
  groundMeshes.push(plate, border);

  const label = textSprite(name.toUpperCase(), { width: 512, height: 80, font: 'bold 42px Inter, system-ui, sans-serif' });
  label.position.set(district.center.x, 25, district.center.z);
  label.scale.set(70, 8.75, 1);
  districtLabels[name] = label;
}

function createParkingLot(name, lot) {
  const plate = track(new THREE.Mesh(
    new THREE.PlaneGeometry(lot.size, lot.size),
    new THREE.MeshLambertMaterial({ color: new THREE.Color(COLORS[name]).multiplyScalar(0.12), transparent: true, opacity: 0.8 })
  ));
  plate.rotation.x = -Math.PI / 2;
  plate.position.set(lot.x, 0.82, lot.z);
  plate.receiveShadow = true;

  const marker = textSprite('P', { width: 64, height: 64, font: 'bold 40px Inter, system-ui, sans-serif', alpha: 0.6 });
  marker.position.set(lot.x, 4, lot.z);
  marker.scale.set(4, 4, 1);
}

function createWindowTextures(rng) {
  const size = 128, cols = 6, rows = 16, marginX = 4, marginY = 3, gapX = 4, gapY = 3;
  const winW = (size - marginX * 2 - gapX * (cols - 1)) / cols;
  const winH = (size - marginY * 2 - gapY * (rows - 1)) / rows;

  const colorCanvas = document.createElement('canvas');
  const emitCanvas = document.createElement('canvas');
  colorCanvas.width = colorCanvas.height = emitCanvas.width = emitCanvas.height = size;
  const colorCtx = colorCanvas.getContext('2d');
  const emitCtx = emitCanvas.getContext('2d');
  colorCtx.fillStyle = 'rgb(150, 155, 165)';
  colorCtx.fillRect(0, 0, size, size);
  emitCtx.fillStyle = 'rgb(0, 0, 0)';
  emitCtx.fillRect(0, 0, size, size);

  for (let r = 0; r < rows; r++) {
    const floorDark = rng() < 0.08;
    for (let c = 0; c < cols; c++) {
      const lit = !floorDark && rng() > 0.22;
      const x = marginX + c * (winW + gapX), y = marginY + r * (winH + gapY);
      colorCtx.fillStyle = lit ? 'rgb(200, 200, 195)' : 'rgb(100, 105, 115)';
      colorCtx.fillRect(x, y, winW, winH);
      if (!lit) continue;
      const warmth = rng(), brightness = 0.7 + rng() * 0.3;
      emitCtx.fillStyle = `rgb(${Math.round(255 * brightness)}, ${Math.round((210 + warmth * 40) * brightness)}, ${Math.round((120 + (1 - warmth) * 60) * brightness)})`;
      emitCtx.fillRect(x, y, winW, winH);
    }
  }
  return { colorMap: new THREE.CanvasTexture(colorCanvas), emissiveMap: new THREE.CanvasTexture(emitCanvas) };
}

// Windows glow only above each building's cutoff height, so trading that is
// concentrated in a few accounts reads as dark lower floors.
function makeWindowMaterial(textures) {
  const material = new THREE.MeshPhongMaterial({
    map: textures.colorMap.clone(),
    emissiveMap: textures.emissiveMap.clone(),
    shininess: 30,
  });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'attribute float aLitCutoff;\nvarying float vLitCutoff;\nvarying float vBuildingV;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLitCutoff = aLitCutoff;\nvBuildingV = uv.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'varying float vLitCutoff;\nvarying float vBuildingV;\nvoid main() {')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= smoothstep(vLitCutoff - 0.05, vLitCutoff + 0.05, vBuildingV);');
  };
  applyNightMode(material);
  return material;
}

function applyNightMode(material) {
  material.emissive.setRGB(1.0, nightMode ? 0.92 : 0.95, nightMode ? 0.7 : 0.85);
  material.emissiveIntensity = nightMode ? 1.8 : 0.35;
  material.color.setScalar(nightMode ? 0.55 : 0.75);
}

function neighborhoodColors() {
  const byDistrict = {};
  for (const p of Object.values(positions)) (byDistrict[p.district] ||= new Set()).add(p.neighborhood);
  const colors = {};
  for (const [district, names] of Object.entries(byDistrict)) {
    const sorted = [...names].sort();
    const base = {};
    new THREE.Color(COLORS[district]).getHSL(base);
    sorted.forEach((name, idx) => {
      const t = sorted.length > 1 ? idx / (sorted.length - 1) - 0.5 : 0;
      const hue = ((base.h + t * 0.22) % 1 + 1) % 1;
      const saturation = Math.max(0.4, Math.min(1.0, base.s + t * 0.4));
      colors[`${district}|${name}`] = new THREE.Color().setHSL(hue, saturation, 0.5 + t * 0.165);
    });
  }
  return colors;
}

function roofColor(p) {
  const share = p.netFlow / p.volume;
  if (share > 0.1) return new THREE.Color(ROOF_COLORS.in);
  if (share < -0.1) return new THREE.Color(ROOF_COLORS.out);
  return new THREE.Color(ROOF_COLORS.flat);
}

function matrixFor(x, y, z, sx, sy, sz) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
}

const HIDDEN_MATRIX = matrixFor(0, -1000, 0, 0, 0, 0);

function createDistrictMeshes(district, count, textures) {
  let geometry, material, roofMesh = null;
  if (district === CENTER_DISTRICT) {
    geometry = new THREE.BoxGeometry(1, 1, 1);
    material = new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: COLORS.Cash, emissiveIntensity: 0.1, shininess: 10 });
  } else {
    geometry = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 8; i < 12; i++) geometry.attributes.uv.setXY(i, 0, 0);
    geometry.setAttribute('aLitCutoff', new THREE.InstancedBufferAttribute(new Float32Array(count), 1));
    material = makeWindowMaterial(textures);
    roofMesh = track(new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshPhongMaterial({ color: 0xffffff }), count));
    roofMesh.castShadow = true;
  }
  const mesh = track(new THREE.InstancedMesh(geometry, material, count));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData = { type: 'buildings', district };
  return { mesh, roofMesh };
}

function createBuildingInstance(p, color, index, { mesh, roofMesh }) {
  const instance = {
    key: p.key, district: p.district, index, color, hidden: false,
    matrix: matrixFor(p.x, p.height / 2, p.z, p.width, p.height, p.depth),
  };
  if (roofMesh) {
    instance.roofMatrix = matrixFor(p.x, p.height + 0.75, p.z, p.width * 0.6, 1.5, p.depth * 0.6);
    instance.roofColor = roofColor(p);
    mesh.geometry.attributes.aLitCutoff.setX(index, p.litCutoff);
  }
  const text = p.ticker.length > 15 ? p.ticker.slice(0, 15) + '...' : p.ticker;
  instance.label = textSprite(text, { width: 256, height: 48, font: 'bold 28px JetBrains Mono, monospace', alpha: 0.85 });
  instance.label.position.set(p.x, p.height + 4, p.z);
  instance.label.scale.set(24, 4.4, 1);
  instance.label.visible = false;
  return instance;
}

function createBuildings() {
  const colors = neighborhoodColors();
  const textures = createWindowTextures(createPRNG(city.seed ?? 1));
  const byDistrict = {};
  for (const p of Object.values(positions)) (byDistrict[p.district] ||= []).push(p);

  for (const [district, members] of Object.entries(byDistrict)) {
    const meshes = createDistrictMeshes(district, members.length, textures);
    const instances = members.map((p, index) => {
      const color = district === CENTER_DISTRICT ? new THREE.Color(COLORS.Cash) : colors[`${district}|${p.neighborhood}`];
      return createBuildingInstance(p, color, index, meshes);
    });
    buildingInstanceData[district] = { ...meshes, instances };
  }
  textures.colorMap.dispose();
  textures.emissiveMap.dispose();
}

function createNeighborhoodLabels() {
  const clusters = {};
  const tallest = {};
  for (const p of Object.values(positions)) {
    const cluster = (clusters[`${p.district}|${p.neighborhood}`] ||= { district: p.district, name: p.neighborhood, sumX: 0, sumZ: 0, count: 0 });
    cluster.sumX += p.x;
    cluster.sumZ += p.z;
    cluster.count++;
    tallest[p.district] = Math.max(tallest[p.district] || 0, p.height);
  }
  for (const cluster of Object.values(clusters)) {
    if (cluster.district === CENTER_DISTRICT) continue;
    const label = textSprite(cluster.name, { width: 512, height: 64, font: 'bold 28px Inter, system-ui, sans-serif', alpha: 0.85 });
    const scale = 40 + Math.min(cluster.count * 1.5, 30);
    label.position.set(cluster.sumX / cluster.count, tallest[cluster.district] + 8, cluster.sumZ / cluster.count);
    label.scale.set(scale, scale / 8, 1);
    neighborhoodLabels.push(label);
  }
  for (const [name, label] of Object.entries(districtLabels)) label.position.y = (tallest[name] || 0) + 33;
}

function createDotMesh() {
  dotMesh = track(new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }), MAX_DOTS));
  dotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  dotMesh.frustumCulled = false;
  // Dots move every frame, so raycasting uses one fixed sphere covering the city.
  dotMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10000);
  dotMesh.userData = { type: 'dots' };
  for (let i = 0; i < MAX_DOTS; i++) {
    dotMesh.setMatrixAt(i, HIDDEN_MATRIX);
    dotMesh.setColorAt(i, WHITE);
  }
}

// ── City build ──
function sizeBuildings(placed) {
  const buildings = Object.values(agg.buildings);
  const logVolumes = buildings.map(b => Math.log10(b.volume + 1));
  const minLog = Math.min(...logVolumes), logSpan = Math.max(...logVolumes) - minLog || 1;

  const sized = {};
  for (const [key, spot] of Object.entries(placed)) {
    const b = agg.buildings[key];
    const isCash = b.district === CENTER_DISTRICT;
    const relative = (Math.log10(b.volume + 1) - minLog) / logSpan;
    const footprint = isCash ? 35 : 5 + relative * 2;
    sized[key] = {
      ...b, ...spot,
      height: isCash ? CASH_HEIGHT : 3 + relative * 52,
      width: footprint, depth: footprint,
      litCutoff: b.gini * 0.85,
    };
  }
  return sized;
}

function cashByDistrict() {
  const totals = {};
  for (const trade of city.trades) {
    if (trade.minutesInCash <= 0) continue;
    const district = city.securities[trade.fromKey].district;
    totals[district] = (totals[district] || 0) + trade.amount;
  }
  return totals;
}

function sum(values) {
  return values.reduce((total, v) => total + v, 0);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1] || 1;
}

function buildCity(nextCity) {
  city = nextCity;
  clearScene();
  agg = aggregate(city.trades, city.securities);

  const counts = {};
  for (const b of Object.values(agg.buildings)) counts[b.district] = (counts[b.district] || 0) + 1;
  layout = computeDistrictLayout(counts);
  parkingLots = computeParkingLots(layout, cashByDistrict());
  positions = sizeBuildings(placeBuildings(agg.buildings, layout, parkingLots));
  cityRadius = Math.max(...Object.values(layout).map(d => Math.hypot(d.center.x, d.center.z) + d.radius));

  for (const [name, district] of Object.entries(layout)) createDistrictPlate(name, district);
  for (const [name, lot] of Object.entries(parkingLots)) createParkingLot(name, lot);
  createBuildings();
  createNeighborhoodLabels();
  createDotMesh();

  dotMedianAmount = median(city.trades.map(t => t.amount));
  setTimelineBounds();

  updateHeader();
  updateStats();
  populateNeighborhoods();
  configureMinTradesSlider();
  playbackMinute = timelineStart;
  resetExploration();
  updateTimelineUi();
  cameraPreset(8);
}

function setTimelineBounds() {
  const landed = city.trades.map(t => t.minute + t.minutesInCash);
  timelineStart = landed.length ? Math.floor(city.trades[0].minute) : MARKET_OPEN;
  timelineEnd = landed.length ? Math.ceil(Math.max(...landed)) + SETTLE_MINUTES : MARKET_CLOSE;
}

function updateHeader() {
  const date = city.tradeDate ? new Date(city.tradeDate + 'T12:00:00') : null;
  const long = date ? date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : '';
  $('toolbar-date').textContent = date ? date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }).toUpperCase() : 'CUSTOM DATA';
  $('stat-date').textContent = long || '-';
  document.title = long ? `Capital Flow Cityscape — ${long}` : 'Capital Flow Cityscape';
  const scenario = SCENARIOS[city.scenario];
  $('title-subtitle').textContent = usingCustomData
    ? 'Custom data from data/trades.json'
    : `Synthetic trades · seed ${city.seed} · ${scenario.label}: ${scenario.blurb}`;
}

function updateStats() {
  const placed = Object.keys(positions).length, total = Object.keys(agg.buildings).length;
  $('stat-securities').textContent = placed === total ? total.toLocaleString() : `${placed} of ${total} shown`;
  $('stat-trades').textContent = agg.totals.trades.toLocaleString();
  $('stat-accounts').textContent = agg.totals.accounts.toLocaleString();
  $('stat-volume').textContent = formatCurrency(agg.totals.volume);
  $('stat-cross').textContent = agg.totals.crossDistrictPct.toFixed(1) + '%';
  $('stat-cash').textContent = formatDuration(agg.totals.avgMinutesInCash);
}

function populateNeighborhoods() {
  const byDistrict = {};
  for (const p of Object.values(positions)) (byDistrict[p.district] ||= new Set()).add(p.neighborhood);

  const select = $('filter-neighborhood');
  select.length = 1;
  for (const district of Object.keys(byDistrict).sort()) {
    const group = document.createElement('optgroup');
    group.label = district;
    const dropdown = $(`nb-dropdown-${district}`);
    if (dropdown) dropdown.replaceChildren();
    for (const name of [...byDistrict[district]].sort()) {
      group.appendChild(new Option(name, `${district}|${name}`));
      if (!dropdown) continue;
      const button = document.createElement('button');
      button.className = 'nb-dropdown-item';
      button.textContent = name;
      button.addEventListener('click', () => setFilter({ neighborhood: `${district}|${name}` }));
      dropdown.appendChild(button);
    }
    select.appendChild(group);
  }
}

function configureMinTradesSlider() {
  const counts = Object.values(agg.routes).map(r => r.count).sort((a, b) => a - b);
  $('filter-min-trades').max = Math.max(2, counts[Math.floor(counts.length * 0.995)] || 2);
}

// ── Exploration state: filters, selection, hover ──
function visibleRoutes(key) {
  return (agg.routesByBuilding[key] || []).filter(({ route, otherKey }) =>
    filtered.passingRoutes.has(route.key) && positions[otherKey]);
}

function setFilter(change) {
  filterState = { ...filterState, ...change };
  filtered = applyFilters(agg, filterState);
  if (selectedKey && !filtered.visibleBuildings.has(selectedKey)) selectedKey = null;

  $('filter-ticker').value = filterState.ticker;
  $('filter-min-trades').value = filterState.minTrades;
  $('min-trades-label').textContent = filterState.minTrades;
  $('filter-neighborhood').value = filterState.neighborhood;
  $('filter-cross').className = `pill pill--sm ${filterState.crossOnly ? 'pill--primary' : 'pill--secondary'}`;

  refreshExploration();
  rebuildDots();
  if (change.neighborhood) focusNeighborhood(change.neighborhood);
}

function resetExploration() {
  selectedKey = null;
  hoveredKey = null;
  hideTooltip();
  setFilter({ ticker: '', crossOnly: false, minTrades: 0, neighborhood: '' });
}

function select(key) {
  selectedKey = key === selectedKey ? null : key;
  hideTooltip();
  refreshExploration();
}

function instanceColor(instance, emphasized, partners) {
  if (emphasized.has(instance.key) || instance.key === hoveredKey) return instance.color.clone().lerp(WHITE, 0.35);
  if (selectedKey && !partners.has(instance.key)) return DIM_COLOR;
  return instance.color;
}

function emphasisSets() {
  const emphasized = new Set();
  const partners = new Set();
  if (selectedKey) {
    emphasized.add(selectedKey);
    visibleRoutes(selectedKey).slice(0, MAX_ARCS).forEach(({ otherKey }) => partners.add(otherKey));
  } else if (filterState.neighborhood) {
    for (const key of Object.keys(positions)) if (key.startsWith(filterState.neighborhood + '|')) emphasized.add(key);
  }
  return { emphasized, partners };
}

function paintInstance(instance, { mesh, roofMesh }, { emphasized, partners }) {
  const related = emphasized.has(instance.key) || partners.has(instance.key);
  instance.hidden = !filtered.visibleBuildings.has(instance.key);
  mesh.setMatrixAt(instance.index, instance.hidden ? HIDDEN_MATRIX : instance.matrix);
  mesh.setColorAt(instance.index, instanceColor(instance, emphasized, partners));
  instance.label.visible = !instance.hidden && related;
  if (!roofMesh) return;
  roofMesh.setMatrixAt(instance.index, instance.hidden ? HIDDEN_MATRIX : instance.roofMatrix);
  roofMesh.setColorAt(instance.index, selectedKey && !related ? DIM_COLOR : instance.roofColor);
}

// Every building's visibility, color and label derive from the current state here.
function refreshExploration() {
  const sets = emphasisSets();
  for (const districtData of Object.values(buildingInstanceData)) {
    districtData.instances.forEach(instance => paintInstance(instance, districtData, sets));
    for (const mesh of [districtData.mesh, districtData.roofMesh].filter(Boolean)) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    }
  }
  const showAreaLabels = !selectedKey && !filterState.neighborhood;
  neighborhoodLabels.forEach(label => { label.visible = showAreaLabels; });

  showArcs(selectedKey || hoveredKey);
  renderCard();
}

// ── Arcs ──
function clearArcs() {
  for (const arc of arcMeshes) {
    scene.remove(arc);
    arc.geometry.dispose();
    arc.material.dispose();
  }
  arcMeshes = [];
}

function showArcs(key) {
  clearArcs();
  const from = positions[key];
  if (!from) return;
  const routes = visibleRoutes(key).slice(0, MAX_ARCS);
  const maxAmount = Math.max(...routes.map(r => r.route.amount), 1);

  for (const { route, otherKey, isOutflow } of routes) {
    const to = positions[otherKey];
    const dx = to.x - from.x, dz = to.z - from.z;
    const distance = Math.hypot(dx, dz) || 1;
    // Outflow and inflow bow to opposite sides so a two-way pair stays readable.
    const bow = (isOutflow ? 1 : -1) * distance * 0.08;
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(from.x, from.height + 2, from.z),
      new THREE.Vector3((from.x + to.x) / 2 - dz / distance * bow, Math.max(from.height, to.height) + 17 + distance * 0.15, (from.z + to.z) / 2 + dx / distance * bow),
      new THREE.Vector3(to.x, to.height + 2, to.z)
    );
    const geometry = new LineGeometry();
    geometry.setPositions(curve.getPoints(32).flatMap(p => [p.x, p.y, p.z]));
    const material = new LineMaterial({
      color: isOutflow ? OUTFLOW_COLOR : INFLOW_COLOR,
      transparent: true, opacity: 0.75,
      linewidth: 1.5 + (route.amount / maxAmount) * 6.5,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
    });
    const arc = new Line2(geometry, material);
    scene.add(arc);
    arcMeshes.push(arc);
  }
}

// ── Tooltip and detail card ──
function placeTooltip(x, y) {
  const rect = tooltipEl.getBoundingClientRect();
  const left = x + 16 + rect.width > window.innerWidth ? x - rect.width - 12 : x + 16;
  const top = y + 16 + rect.height > window.innerHeight ? y - rect.height - 12 : y + 16;
  tooltipEl.style.left = Math.max(8, left) + 'px';
  tooltipEl.style.top = Math.max(8, top) + 'px';
}

function showTooltip(html, x, y) {
  tooltipEl.innerHTML = html;
  tooltipEl.style.display = 'block';
  placeTooltip(x, y);
}

function hideTooltip() {
  pinnedTooltip = false;
  tooltipEl.style.display = 'none';
}

function buildingTooltip(p) {
  return `<h4>${esc(p.label)}</h4>`
    + row('Where', `${esc(p.neighborhood)} · ${esc(p.district)}`)
    + row('Traded', formatCurrency(p.volume))
    + row('Net flow', netFlowHtml(p.netFlow))
    + `<div class="tip-hint">Click for routes and details</div>`;
}

function tradeTooltip(trade) {
  const from = city.securities[trade.fromKey], to = city.securities[trade.toKey];
  return `<h4 style="color:var(--color-heading-accent)">Trade at ${formatClock(trade.minute)}</h4>`
    + row('Sold', esc(from.label))
    + row('Bought', esc(to.label))
    + row('Amount', formatCurrency(trade.amount))
    + row('Time in cash', formatDuration(trade.minutesInCash))
    + row('Account', esc(trade.account));
}

function routeList(entries, isOutflow) {
  const list = entries.filter(e => e.isOutflow === isOutflow);
  if (list.length === 0) return '';
  const rows = list.slice(0, CARD_ROUTES).map(({ route, otherKey }) =>
    `<button class="route-row" data-key="${esc(otherKey)}"><span>${esc(positions[otherKey].label)}</span>`
    + `<span class="route-meta">${formatCurrency(route.amount)} · ${route.count} trade${route.count === 1 ? '' : 's'}</span></button>`).join('');
  const more = list.length > CARD_ROUTES ? `<div class="tip-hint">top ${CARD_ROUTES} of ${list.length}</div>` : '';
  return `<div class="route-heading ${isOutflow ? 'route-out' : 'route-in'}">${isOutflow ? 'Money out to' : 'Money in from'}</div>${rows}${more}`;
}

function renderCard() {
  const p = positions[selectedKey];
  if (!p) {
    cardEl.style.display = 'none';
    return;
  }
  const routes = visibleRoutes(selectedKey);
  cardEl.innerHTML = `<button class="card-close" aria-label="Close details">&times;</button>`
    + `<h4>${esc(p.label)}</h4><div class="card-sub">${esc(p.neighborhood)} · ${esc(p.district)}</div>`
    + row('Traded', formatCurrency(p.volume))
    + row('Net flow', netFlowHtml(p.netFlow))
    + row('Trades', p.tradeCount.toLocaleString())
    + row('Accounts', p.accountCount.toLocaleString())
    + row('Concentration', `${p.gini.toFixed(2)} (${describeConcentration(p.gini)})`)
    + row('Avg time in cash', formatDuration(p.avgMinutesInCash))
    + routeList(routes, true) + routeList(routes, false)
    + (routes.length > MAX_ARCS ? `<div class="tip-hint">Arcs show the ${MAX_ARCS} largest of ${routes.length} routes</div>` : '');
  cardEl.style.display = 'block';
}

cardEl.addEventListener('click', event => {
  if (event.target.closest('.card-close')) return select(selectedKey);
  const routeRow = event.target.closest('.route-row');
  if (!routeRow) return;
  select(routeRow.dataset.key);
  flyToBuilding(routeRow.dataset.key);
});

// ── Dots: each one is a trade, positioned purely from the playback time ──
function lotOffset(index, spread) {
  const a = Math.sin(index * 12.9898) * 43758.5453, b = Math.sin(index * 78.233) * 12345.6789;
  return new THREE.Vector3((a - Math.floor(a) - 0.5) * spread, 0, (b - Math.floor(b) - 0.5) * spread);
}

// Stops on the Cash platform ride above it so dots are not buried inside.
function waypoint(spot, onPlatform) {
  return new THREE.Vector3(spot.x, onPlatform ? CASH_HEIGHT + 2 : DOT_HEIGHT, spot.z);
}

function legTo(points, stop, corner, onPlatform = false) {
  const last = points.at(-1);
  if (corner && (Math.abs(last.x - stop.x) > 1 || Math.abs(last.z - stop.z) > 1)) points.push(waypoint(corner));
  points.push(waypoint(stop, onPlatform));
}

// Money walks to its district's lot, crosses the central cash plaza when it
// changes district, and waits at the lot or plaza for its time in cash.
function tradePath(trade, from, to) {
  const points = [waypoint(from, from.district === CENTER_DISTRICT)];
  const fromLot = parkingLots[from.district], toLot = parkingLots[to.district];
  if (trade.minutesInCash <= 0 || !fromLot || !toLot) {
    legTo(points, to, null, to.district === CENTER_DISTRICT);
    return { points, parkIndex: -1, spread: 0 };
  }
  legTo(points, fromLot, { x: fromLot.x, z: from.z });
  let parkIndex = points.length - 1, spread = fromLot.size * 0.7;
  if (from.district !== to.district) {
    legTo(points, layout[CENTER_DISTRICT].center, null, true);
    parkIndex = points.length - 1;
    spread = 24;
    legTo(points, toLot);
  }
  legTo(points, to, { x: to.x, z: points.at(-1).z });
  return { points, parkIndex, spread };
}

function makeDot(index) {
  const trade = city.trades[index];
  const from = positions[trade.fromKey], to = positions[trade.toKey];
  if (!from || !to || !filtered.passingRoutes.has(routeKey(trade))) return null;

  const { points, parkIndex, spread } = tradePath(trade, from, to);
  const lengths = points.slice(1).map((p, i) => p.distanceTo(points[i]));
  const totalLength = sum(lengths);
  if (totalLength < 0.1) return null;
  const parks = parkIndex >= 0;
  const travel = 3 + totalLength / 80;
  const dwell = parks ? trade.minutesInCash : 0;
  return {
    trade, points, lengths, totalLength, travel, dwell,
    parkAt: parks ? sum(lengths.slice(0, parkIndex)) / totalLength * travel : Infinity,
    parkPoint: parks ? points[parkIndex].clone().add(lotOffset(index, spread)) : null,
    end: trade.minute + travel + dwell,
    scale: Math.max(0.5, Math.min(5, trade.amount / dotMedianAmount * 3)),
    color: new THREE.Color(COLORS[from.district]),
  };
}

function activateTrade(index) {
  if (freeSlots.length === 0) return;
  const dot = makeDot(index);
  if (!dot || dot.end <= playbackMinute) return;
  dot.slot = freeSlots.pop();
  dotBySlot[dot.slot] = dot;
  dotMesh.setColorAt(dot.slot, dot.color);
  dotMesh.instanceColor.needsUpdate = true;
  activeDots.push(dot);
}

function releaseDot(dot) {
  dotMesh.setMatrixAt(dot.slot, HIDDEN_MATRIX);
  dotBySlot[dot.slot] = null;
  freeSlots.push(dot.slot);
}

// Rebuilds the in-flight set for the current time, so seeking, looping and
// filter changes all show exactly what plain playback would have shown.
function rebuildDots() {
  if (!dotMesh) return;
  activeDots.forEach(releaseDot);
  activeDots = [];
  dotBySlot = [];
  freeSlots = Array.from({ length: MAX_DOTS }, (_, i) => MAX_DOTS - 1 - i);
  tradeCursor = 0;
  spawnDueTrades();
}

function spawnDueTrades() {
  while (tradeCursor < city.trades.length && city.trades[tradeCursor].minute <= playbackMinute) {
    activateTrade(tradeCursor++);
  }
}

function pointAlong(dot, distance) {
  let remaining = distance;
  for (let i = 0; i < dot.lengths.length; i++) {
    if (remaining <= dot.lengths[i]) {
      return new THREE.Vector3().lerpVectors(dot.points[i], dot.points[i + 1], dot.lengths[i] ? remaining / dot.lengths[i] : 0);
    }
    remaining -= dot.lengths[i];
  }
  return dot.points.at(-1).clone();
}

const _dotScale = new THREE.Vector3();
const _dotMatrix = new THREE.Matrix4();
const _noRotation = new THREE.Quaternion();

function placeDot(dot, pulse) {
  const elapsed = playbackMinute - dot.trade.minute;
  const parked = elapsed >= dot.parkAt && elapsed < dot.parkAt + dot.dwell;
  const travelled = elapsed < dot.parkAt ? elapsed : elapsed - dot.dwell;
  dot.position = parked ? dot.parkPoint : pointAlong(dot, travelled / dot.travel * dot.totalLength);
  _dotScale.setScalar(dot.scale * (parked ? 0.5 + 0.2 * pulse : 0.6));
  dotMesh.setMatrixAt(dot.slot, _dotMatrix.compose(dot.position, _noRotation, _dotScale));
}

function updateDots() {
  spawnDueTrades();
  const pulse = Math.sin(performance.now() / 1500 * Math.PI * 2);
  activeDots = activeDots.filter(dot => {
    if (playbackMinute >= dot.end) {
      releaseDot(dot);
      return false;
    }
    placeDot(dot, pulse);
    return true;
  });
  dotMesh.instanceMatrix.needsUpdate = true;
}

// ── Timeline ──
function seek(minute) {
  playbackMinute = Math.max(timelineStart, Math.min(timelineEnd, minute));
  rebuildDots();
  updateTimelineUi();
}

function updateTimelineUi() {
  $('timeline-scrubber').value = (playbackMinute - timelineStart) / (timelineEnd - timelineStart) * 100;
  $('timeline-time').textContent = formatClock(playbackMinute);
  $('play-pause-btn').innerHTML = playbackPaused ? '&#x25B6;' : '&#x23F8;';
}

function togglePlayback() {
  playbackPaused = !playbackPaused;
  updateTimelineUi();
}

function advancePlayback(delta) {
  if (playbackPaused) return;
  playbackMinute += delta * playbackRate;
  if (playbackMinute > timelineEnd) seek(timelineStart);
  else updateTimelineUi();
}

// ── Camera ──
function animateCamera(targetPos, targetLookAt, duration = 800) {
  const startPos = camera.position.clone();
  const startTarget = controls.target.clone();
  const startTime = performance.now();
  (function step() {
    const t = Math.min((performance.now() - startTime) / duration, 1);
    const ease = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
    camera.position.lerpVectors(startPos, targetPos, ease);
    controls.target.lerpVectors(startTarget, targetLookAt, ease);
    if (t < 1) requestAnimationFrame(step);
  })();
}

const PRESET_DISTRICTS = [...OUTER_DISTRICTS, CENTER_DISTRICT];

function cameraPreset(n) {
  const district = layout[PRESET_DISTRICTS[n - 1]];
  if (!district) {
    // Tall screens see less width, so the overview pulls back to keep the city in frame.
    const reach = cityRadius * Math.max(1, 0.9 / camera.aspect);
    animateCamera(new THREE.Vector3(0, reach * 0.95, reach * 1.1), new THREE.Vector3());
    return;
  }
  const { x, z } = district.center;
  const outward = Math.hypot(x, z) || 1;
  const offset = district.radius * 0.6 + 60;
  animateCamera(
    new THREE.Vector3(x + x / outward * offset, 200, z + (outward > 1 ? z / outward : 1) * offset),
    new THREE.Vector3(x, 0, z)
  );
}

function focusNeighborhood(neighborhoodKey) {
  const members = Object.values(positions).filter(p => p.key.startsWith(neighborhoodKey + '|'));
  if (members.length === 0) return;
  const xs = members.map(p => p.x), zs = members.map(p => p.z);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs), 30);
  animateCamera(new THREE.Vector3(cx, span * 1.5 + 40, cz + span / 2 + 30), new THREE.Vector3(cx, 0, cz));
}

function flyToBuilding(key) {
  const p = positions[key];
  const direction = camera.position.clone().sub(controls.target).setLength(260);
  const target = new THREE.Vector3(p.x, p.height / 2, p.z);
  animateCamera(target.clone().add(direction), target);
}

// ── Pointer interaction (canvas only, so panels never click through) ──
function pick(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const targets = Object.values(buildingInstanceData).map(d => d.mesh);
  if (dotMesh) targets.push(dotMesh);
  for (const hit of raycaster.intersectObjects(targets, false)) {
    if (hit.object.userData.type === 'dots') {
      const dot = dotBySlot[hit.instanceId];
      if (dot) return { trade: dot.trade };
      continue;
    }
    const instance = buildingInstanceData[hit.object.userData.district].instances[hit.instanceId];
    if (instance && !instance.hidden) return { key: instance.key };
  }
  return {};
}

let lastPointerEvent = null;
let pointerDownAt = null;

canvas.addEventListener('pointermove', event => {
  lastPointerEvent = event;
  pointerMoved = event.pointerType === 'mouse';
});

canvas.addEventListener('pointerleave', () => {
  lastPointerEvent = null;
  if (!pinnedTooltip) tooltipEl.style.display = 'none';
  setHovered(null);
});

canvas.addEventListener('pointerdown', event => {
  pointerDownAt = { x: event.clientX, y: event.clientY };
});

canvas.addEventListener('click', event => {
  if (pointerDownAt && Math.hypot(event.clientX - pointerDownAt.x, event.clientY - pointerDownAt.y) > 5) return;
  const hit = pick(event);
  if (hit.trade) {
    showTooltip(tradeTooltip(hit.trade), event.clientX, event.clientY);
    pinnedTooltip = true;
  } else if (hit.key) {
    select(hit.key);
  } else if (pinnedTooltip) {
    hideTooltip();
  } else if (selectedKey) {
    select(selectedKey);
  }
});

function setHovered(key) {
  if (key === hoveredKey) return;
  hoveredKey = key;
  refreshExploration();
}

function updateHover() {
  if (!pointerMoved || !lastPointerEvent) return;
  pointerMoved = false;
  const hit = pick(lastPointerEvent);
  setHovered(hit.key || null);
  if (pinnedTooltip) return;
  if (hit.trade) showTooltip(tradeTooltip(hit.trade), lastPointerEvent.clientX, lastPointerEvent.clientY);
  else if (hit.key) showTooltip(buildingTooltip(positions[hit.key]), lastPointerEvent.clientX, lastPointerEvent.clientY);
  else tooltipEl.style.display = 'none';
}

// ── Controls ──
function toggleNightMode() {
  nightMode = !nightMode;
  for (const [district, { mesh }] of Object.entries(buildingInstanceData)) {
    if (district !== CENTER_DISTRICT) applyNightMode(mesh.material);
  }
  $('night-mode-btn').textContent = nightMode ? 'Day' : 'Night';
}

function toggleTheme() {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('cfcTheme', next);
  applySceneTheme();
}

function toggleFilterPanel() {
  const panel = $('filter-panel');
  panel.style.display = panel.style.display === 'flex' ? 'none' : 'flex';
}

function randomSeed() {
  return Math.floor(Math.random() * 1e9) + 1;
}

function regenerate(seed, scenario) {
  buildCity(generateCity({ seed, scenario }));
}

function bindControls() {
  $('filter-toggle').addEventListener('click', toggleFilterPanel);
  $('filter-ticker').addEventListener('input', e => setFilter({ ticker: e.target.value }));
  $('filter-cross').addEventListener('click', () => setFilter({ crossOnly: !filterState.crossOnly }));
  $('filter-min-trades').addEventListener('input', e => setFilter({ minTrades: Number(e.target.value) }));
  $('filter-neighborhood').addEventListener('change', e => setFilter({ neighborhood: e.target.value }));
  $('filter-clear').addEventListener('click', resetExploration);

  // The expanded classes only have an effect under the small-screen styles.
  for (const panel of ['legend', 'stats']) {
    document.querySelector(`#${panel} h3`).addEventListener('click', () => $(panel).classList.toggle(`${panel}-expanded`));
  }

  $('theme-toggle').addEventListener('click', toggleTheme);
  $('night-mode-btn').addEventListener('click', toggleNightMode);
  document.querySelectorAll('[data-preset]').forEach(button =>
    button.addEventListener('click', () => cameraPreset(Number(button.dataset.preset))));

  $('play-pause-btn').addEventListener('click', togglePlayback);
  $('playback-speed').addEventListener('change', e => { playbackRate = MINUTES_PER_SECOND * Number(e.target.value); });
  $('timeline-scrubber').addEventListener('input', e =>
    seek(timelineStart + Number(e.target.value) / 100 * (timelineEnd - timelineStart)));

  const scenarioSelect = $('scenario-select');
  for (const [id, scenario] of Object.entries(SCENARIOS)) scenarioSelect.appendChild(new Option(scenario.label, id));
  scenarioSelect.addEventListener('change', () => regenerate(city.seed, scenarioSelect.value));
  $('new-city-btn').addEventListener('click', () => regenerate(randomSeed(), scenarioSelect.value));
}

const KEY_ACTIONS = {
  'n': toggleNightMode,
  'f': toggleFilterPanel,
  ' ': togglePlayback,
  'ArrowRight': () => seek(playbackMinute + 5),
  'ArrowLeft': () => seek(playbackMinute - 5),
  'Escape': resetExploration,
};

window.addEventListener('keydown', event => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key >= '1' && key <= '8') return cameraPreset(Number(key));
  if (!KEY_ACTIONS[key]) return;
  event.preventDefault();
  KEY_ACTIONS[key]();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  arcMeshes.forEach(arc => arc.material.resolution.set(window.innerWidth, window.innerHeight));
});

// ── Startup ──
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  // Capped so a backgrounded tab does not jump the timeline when it returns.
  const delta = Math.min(clock.getDelta(), 0.1);
  controls.update();
  if (city) {
    advancePlayback(delta);
    updateDots();
    updateHover();
  }
  renderer.render(scene, camera);
}

function showError(message) {
  $('title-heading').textContent = 'Could not load the city';
  $('title-subtitle').textContent = message;
}

// Opt-in with ?data so ordinary visitors never request a file that is not there.
async function loadCustomCity() {
  const response = await fetch('./data/trades.json');
  if (!response.ok) throw new Error(`data/trades.json returned HTTP ${response.status}`);
  return validateCity(await response.json());
}

function seedFromUrl(params) {
  const seed = Number(params.get('seed'));
  return params.get('seed') && Number.isInteger(seed) ? seed : randomSeed();
}

async function init() {
  bindControls();
  applySceneTheme();
  animate();
  const params = new URLSearchParams(window.location.search);
  try {
    usingCustomData = params.has('data');
    if (usingCustomData) {
      $('scenario-select').style.display = $('new-city-btn').style.display = 'none';
      buildCity(await loadCustomCity());
      return;
    }
    const scenario = SCENARIOS[params.get('scenario')] ? params.get('scenario') : 'balanced';
    $('scenario-select').value = scenario;
    regenerate(seedFromUrl(params), scenario);
  } catch (error) {
    console.error(error);
    showError(error.message);
  }
}

init();
