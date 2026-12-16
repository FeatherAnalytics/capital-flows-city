import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { generateCity, SCENARIOS, MARKET_OPEN, MARKET_CLOSE } from './synth.js';
import { aggregate, applyFilters, validateCity, routeKey } from './model.js';
import { computeCityLayout, streetRoute, plazaSlot, tripTiming, OUTER_DISTRICTS, CENTER_DISTRICT, FOOTPRINT, BLOCK, PLAZA_HALF } from './layout.js';

const COLORS = {
  'Stocks': 0xF43F5E, 'ETFs': 0x3B82F6, 'Bonds': 0xF59E0B, 'Mutual Funds': 0x10B981,
  'Options': 0xEC4899, 'Futures': 0x06B6D4, 'Cash': 0x17633E,
};
const OUTFLOW_COLOR = 0xFB923C;
const INFLOW_COLOR = 0x38BDF8;
const FACADE_COLOR = new THREE.Color(0x8B93A1);
const PAVEMENT_COLOR = new THREE.Color(0x4A4F5A);
const DIM_COLOR = new THREE.Color(0x050505);
const WHITE = new THREE.Color(0xffffff);

const MAX_ARCS = 25;
const CARD_ROUTES = 5;
const MINUTES_PER_SECOND = 2;
const VEHICLE_Y = 0.3;
// Pavement and plaza tops sit at y = 0, where buildings start; the streets are this far below.
const CURB = 0.5;
const VEHICLE_HEIGHT = 0.5;
const STACK_STEP = 0.55;
// A building is this many world units tall per square root of one height unit of dollars.
const HEIGHT_PER_ROOT = 20;
const SYNTHETIC_HEIGHT_UNIT = 1e6;
const FLOOR_HEIGHT = 1.6;
const BAY_WIDTH = 1.5;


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
scene.fog = new THREE.FogExp2(0x000000, 0.0007);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 1, 4000);
camera.position.set(0, 300, 380);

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
controls.maxDistance = 900;
controls.maxPolarAngle = Math.PI / 2.1;

const skyLight = new THREE.HemisphereLight(0xffffff, 0x20242C, 1);
scene.add(skyLight);

const sun = new THREE.DirectionalLight(0xffffff, 1);
sun.position.set(140, 220, 90);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -220, right: 220, top: 220, bottom: -220, far: 700 });
scene.add(sun);

const sky = new THREE.Mesh(
  new THREE.SphereGeometry(3000, 24, 12),
  new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })
);
scene.add(sky);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000), new THREE.MeshStandardMaterial({ color: 0x23262D, roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
ground.position.y = -CURB;
ground.receiveShadow = true;
scene.add(ground);

// Shared with the facade shader, so the theme can turn the windows up at night.
const windowGlow = { value: 1 };

const SCENE_THEMES = {
  dark: {
    zenith: 0x060B1A, horizon: 0x2B3558, ground: 0x23262D, fogDensity: 0.0007, windowGlow: 0.9,
    skyColor: 0x8FA3D9, skyIntensity: 0.9, sunColor: 0xB7C4FF, sunIntensity: 0.7,
  },
  light: {
    zenith: 0x4F8FD6, horizon: 0xDCE6F2, ground: 0x6F757F, fogDensity: 0.0006, windowGlow: 0.12,
    skyColor: 0xFFFFFF, skyIntensity: 1.6, sunColor: 0xFFF2DC, sunIntensity: 2.2,
  },
};

function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function paintSky(horizon, zenith) {
  const position = sky.geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  const color = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    color.copy(horizon).lerp(zenith, THREE.MathUtils.clamp(position.getY(i) / 1200, 0, 1)).toArray(colors, i * 3);
  }
  sky.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

// The dark theme is the city at night and the light theme is the city by day.
function applySceneTheme() {
  const t = SCENE_THEMES[currentTheme()];
  const horizon = new THREE.Color(t.horizon);
  paintSky(horizon, new THREE.Color(t.zenith));
  scene.fog.color.copy(horizon);
  scene.fog.density = t.fogDensity;
  ground.material.color.set(t.ground);
  skyLight.color.set(t.skyColor);
  skyLight.intensity = t.skyIntensity;
  sun.color.set(t.sunColor);
  sun.intensity = t.sunIntensity;
  windowGlow.value = t.windowGlow;
  $('theme-toggle').innerHTML = currentTheme() === 'dark' ? '&#x1F319;' : '&#x2600;&#xFE0F;';
}

// ── State ──
let city = null;
let agg = null;
let cityLayout = { lots: {}, blocks: [] };
let positions = {};
let heightUnit = SYNTHETIC_HEIGHT_UNIT;
let usingCustomData = false;

let filterState = { ticker: '', crossOnly: false, minTrades: 0, neighborhood: '' };
let filtered = { passingRoutes: new Set(), visibleBuildings: new Set() };
let selectedKey = null;
let hoveredKey = null;
let pinnedTooltip = false;

let sceneObjects = [];
let neighborhoodLabels = [];
let buildings = { mesh: null, instances: [] };
let arcMeshes = [];


let timelineStart = MARKET_OPEN;
let timelineEnd = MARKET_CLOSE;
let playbackMinute = MARKET_OPEN;
let playbackRate = MINUTES_PER_SECOND;
let playbackPaused = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let dotMesh = null;
let dotMedianAmount = 1;
let activeDots = [];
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

function clearScene() {
  clearArcs();
  for (const object of sceneObjects) {
    scene.remove(object);
    object.geometry?.dispose();
    object.material.map?.dispose();
    object.material.dispose();
  }
  sceneObjects = [];
  neighborhoodLabels = [];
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

function matrixFor(x, y, z, sx, sy, sz) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
}

const HIDDEN_MATRIX = matrixFor(0, -1000, 0, 0, 0, 0);

// The asphalt ground shows through as the streets between the block slabs.
function createGround() {
  const blocks = cityLayout.blocks.filter(block => block.district);
  const slabs = track(new THREE.InstancedMesh(
    new THREE.BoxGeometry(BLOCK + 2, CURB, BLOCK + 2), new THREE.MeshStandardMaterial({ roughness: 0.95 }), blocks.length));
  slabs.receiveShadow = true;
  blocks.forEach((block, i) => {
    slabs.setMatrixAt(i, matrixFor(block.x, -CURB / 2, block.z, 1, 1, 1));
    slabs.setColorAt(i, PAVEMENT_COLOR.clone().lerp(new THREE.Color(COLORS[block.district]), 0.22));
  });

  const plaza = track(new THREE.Mesh(
    new THREE.BoxGeometry(PLAZA_HALF * 2, CURB, PLAZA_HALF * 2), new THREE.MeshStandardMaterial({ color: 0x5B6170, roughness: 0.9 })));
  plaza.position.y = -CURB / 2;
  plaza.receiveShadow = true;
}

// Windows are drawn in the shader at a fixed floor height and bay width, so a
// taller building has more floors instead of taller windows. The share of
// windows lit is how evenly trading is spread across accounts (1 - Gini), so a
// building a few accounts dominate has few lit windows. How brightly they
// shine is net flow.
function makeFacadeMaterial() {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.1 });
  material.onBeforeCompile = shader => {
    shader.uniforms.uWindowGlow = windowGlow;
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'attribute float aHeight;\nattribute vec2 aLit;\nvarying vec3 vWindow;\nvarying float vSeed;\nvarying vec2 vLit;\nvoid main() {')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vWindow = vec3(
          uv.x * floor(${(FOOTPRINT / BAY_WIDTH).toFixed(1)}),
          uv.y * max(1.0, floor(aHeight / ${FLOOR_HEIGHT.toFixed(1)})),
          1.0 - abs(normal.y));
        vSeed = aHeight * 13.7 + normal.x * 3.1 + normal.z * 5.3;
        vLit = aLit;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform float uWindowGlow;\nvarying vec3 vWindow;\nvarying float vSeed;\nvarying vec2 vLit;\nvoid main() {')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 pane = fract(vWindow.xy);
        // Far away, where a window is smaller than a pixel, fade to the average so the facade does not shimmer.
        float sharp = clamp(1.5 - 2.0 * max(fwidth(vWindow.x), fwidth(vWindow.y)), 0.0, 1.0);
        float glass = vWindow.z * mix(0.33, step(0.2, pane.x) * step(pane.x, 0.8) * step(0.3, pane.y) * step(pane.y, 0.85), sharp);
        float lit = mix(vLit.x, step(fract(sin(dot(floor(vWindow.xy) + vSeed, vec2(12.9898, 78.233))) * 43758.5453), vLit.x), sharp);
        // A dimmed building switches its lights off too.
        float glow = glass * lit * vLit.y * uWindowGlow * clamp(dot(diffuseColor.rgb, vec3(4.0)), 0.0, 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.07, 0.1), glass * 0.8);`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += glow * vec3(1.0, 0.72, 0.38);');
  };
  return material;
}

// From nearly dark when all the money left to almost twice normal when it all came in.
function windowBrightness(p) {
  return 0.15 + 0.85 * (1 + p.netFlow / p.volume);
}

function createBuildings() {
  const members = Object.values(positions);
  const box = new THREE.BoxGeometry(1, 1, 1);
  box.setAttribute('aHeight', new THREE.InstancedBufferAttribute(new Float32Array(members.map(p => p.height)), 1));
  box.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(members.flatMap(p => [1 - p.gini, windowBrightness(p)])), 2));
  const mesh = track(new THREE.InstancedMesh(box, makeFacadeMaterial(), members.length));
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const instances = members.map((p, index) => {
    const text = p.ticker.length > 15 ? p.ticker.slice(0, 15) + '...' : p.ticker;
    const label = textSprite(text, { width: 256, height: 48, font: 'bold 28px JetBrains Mono, monospace', alpha: 0.85 });
    label.position.set(p.x, p.height + 4, p.z);
    label.scale.set(24, 4.4, 1);
    label.visible = false;
    return {
      key: p.key, index, label, hidden: false,
      color: FACADE_COLOR.clone().lerp(new THREE.Color(COLORS[p.district]), 0.3),
      matrix: matrixFor(p.x, p.height / 2, p.z, FOOTPRINT, p.height, FOOTPRINT),
    };
  });
  buildings = { mesh, instances };
}

function centroids(nameOf) {
  const areas = {};
  for (const block of cityLayout.blocks) {
    if (!block.district) continue;
    const area = (areas[nameOf(block)] ||= { district: block.district, name: block.neighborhood, x: 0, z: 0, count: 0 });
    area.x += block.x;
    area.z += block.z;
    area.count++;
  }
  for (const area of Object.values(areas)) {
    area.x /= area.count;
    area.z /= area.count;
  }
  return areas;
}

function createLabels() {
  const tallest = {};
  for (const p of Object.values(positions)) tallest[p.district] = Math.max(tallest[p.district] || 0, p.height);

  const districts = { ...centroids(block => block.district), [CENTER_DISTRICT]: { x: 0, z: 0 } };
  for (const [name, area] of Object.entries(districts)) {
    const label = textSprite(name.toUpperCase(), { width: 512, height: 80, font: 'bold 42px Inter, system-ui, sans-serif' });
    label.position.set(area.x, (tallest[name] || 0) + 12, area.z);
    label.scale.set(40, 6.25, 1);
  }
  for (const area of Object.values(centroids(block => `${block.district}|${block.neighborhood}`))) {
    const label = textSprite(area.name, { width: 512, height: 64, font: 'bold 28px Inter, system-ui, sans-serif', alpha: 0.85 });
    label.position.set(area.x, (tallest[area.district] || 0) + 8, area.z);
    label.scale.set(28, 3.5, 1);
    neighborhoodLabels.push(label);
  }
}

// Every trade has its own instance, so none is ever left out for lack of room.
// The unlit material keeps district colors true at night; shading the sides
// gives each vehicle, and each slab in a stack, a visible edge.
function createDotMesh() {
  const material = new THREE.MeshBasicMaterial();
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying float vShade;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShade = 0.55 + 0.45 * normal.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'varying float vShade;\nvoid main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vShade;');
  };
  dotMesh = track(new THREE.InstancedMesh(new THREE.BoxGeometry(0.9, VEHICLE_HEIGHT, 1.8), material, city.trades.length));
  dotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  dotMesh.frustumCulled = false;
  // Vehicles move every frame, so raycasting uses one fixed sphere covering the city.
  dotMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10000);
  for (let i = 0; i < city.trades.length; i++) {
    dotMesh.setMatrixAt(i, HIDDEN_MATRIX);
    dotMesh.setColorAt(i, WHITE);
  }
}

// ── City build ──
// Height is the square root of dollars traded on one fixed scale, so a building
// keeps its height when filters or playback change. Custom data has no known
// dollar range, so its tallest building is set to the height $16M has here,
// which keeps any file inside the camera's reach.
function sizeBuildings() {
  const traded = Object.values(agg.buildings);
  heightUnit = usingCustomData ? Math.max(...traded.map(b => b.volume)) / 16 : SYNTHETIC_HEIGHT_UNIT;
  const sized = {};
  for (const b of traded) {
    sized[b.key] = { ...b, ...cityLayout.lots[b.key], height: HEIGHT_PER_ROOT * Math.sqrt(b.volume / heightUnit) };
  }
  return sized;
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
  cityLayout = computeCityLayout(city.securities);
  positions = sizeBuildings();

  createGround();
  createBuildings();
  createLabels();
  createDotMesh();

  dotMedianAmount = median(city.trades.map(t => t.amount));
  setTimelineBounds();

  updateHeader();
  updateStats();
  updateLegend();
  populateNeighborhoods();
  configureMinTradesSlider();
  playbackMinute = timelineStart;
  resetExploration();
  updateTimelineUi();
  cameraPreset(8);
}


function setTimelineBounds() {
  const landed = city.trades.map(t => t.minute + tripTiming(t.minutesInCash, 0).duration);
  timelineStart = landed.length ? Math.floor(city.trades[0].minute) : MARKET_OPEN;
  timelineEnd = landed.length ? Math.ceil(Math.max(...landed)) : MARKET_CLOSE;
}

function updateHeader() {
  const date = city.tradeDate ? new Date(city.tradeDate + 'T12:00:00') : null;
  const long = date ? date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : '';
  $('toolbar-date').textContent = date ? date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }).toUpperCase() : 'CUSTOM DATA';
  $('stat-date').textContent = long || '-';
  document.title = long ? `Capital Flow Cityscape — ${long}` : 'Capital Flow Cityscape';
}

function updateStats() {
  $('stat-securities').textContent = Object.keys(positions).length.toLocaleString();
  $('stat-trades').textContent = agg.totals.trades.toLocaleString();
  $('stat-accounts').textContent = agg.totals.accounts.toLocaleString();
  $('stat-volume').textContent = formatCurrency(agg.totals.volume);
  $('stat-cross').textContent = agg.totals.crossDistrictPct.toFixed(1) + '%';
  $('stat-cash').textContent = formatDuration(agg.totals.avgMinutesInCash);
}

function updateLegend() {
  const netFlow = {};
  for (const p of Object.values(positions)) netFlow[p.district] = (netFlow[p.district] || 0) + p.netFlow;
  document.querySelectorAll('.legend-flow').forEach(el => {
    el.innerHTML = el.dataset.district in netFlow ? netFlowHtml(netFlow[el.dataset.district]) : '';
  });

  // Bars are drawn to the same square-root scale as the buildings, at half a pixel per world unit.
  $('height-key-scope').textContent = usingCustomData ? ', relative to this file\'s largest building' : '';
  $('height-key').innerHTML = [0.1, 1, 10].map(multiple =>
    `<div><div class="height-key-bar" style="height:${HEIGHT_PER_ROOT * Math.sqrt(multiple) / 2}px"></div>${formatCurrency(heightUnit * multiple)}</div>`).join('');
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

function instanceColor(instance, { emphasized, partners }) {
  if (emphasized.has(instance.key) || instance.key === hoveredKey) return instance.color.clone().lerp(WHITE, 0.35);
  if (selectedKey && !partners.has(instance.key)) return DIM_COLOR;
  return instance.color;
}

function emphasisSets() {
  const emphasized = new Set();
  const partners = new Set();
  const labeled = new Set();
  if (selectedKey) {
    // Every building the selection traded with stays lit, so the link shows from
    // either end; only the ones with an arc are named, to keep the labels readable.
    const routes = visibleRoutes(selectedKey);
    emphasized.add(selectedKey);
    routes.forEach(({ otherKey }) => partners.add(otherKey));
    routes.slice(0, MAX_ARCS).forEach(({ otherKey }) => labeled.add(otherKey));
  } else if (filterState.neighborhood) {
    for (const key of Object.keys(positions)) if (key.startsWith(filterState.neighborhood + '|')) emphasized.add(key);
  }
  return { emphasized, partners, labeled };
}

function paintInstance(instance, sets) {
  instance.hidden = !filtered.visibleBuildings.has(instance.key);
  buildings.mesh.setMatrixAt(instance.index, instance.hidden ? HIDDEN_MATRIX : instance.matrix);
  buildings.mesh.setColorAt(instance.index, instanceColor(instance, sets));
  instance.label.visible = !instance.hidden && (sets.emphasized.has(instance.key) || sets.labeled.has(instance.key));
}

// Every building's visibility, color and label derive from the current state here.
function refreshExploration() {
  const sets = emphasisSets();
  buildings.instances.forEach(instance => paintInstance(instance, sets));
  buildings.mesh.instanceMatrix.needsUpdate = true;
  buildings.mesh.instanceColor.needsUpdate = true;
  const showNeighborhoods = !selectedKey && !filterState.neighborhood;
  neighborhoodLabels.forEach(label => { label.visible = showNeighborhoods; });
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
    + row('District', esc(p.district))
    + row('Neighborhood', esc(p.neighborhood))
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
    + `<h4>${esc(p.label)}</h4>`
    + row('District', esc(p.district))
    + row('Neighborhood', esc(p.neighborhood))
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
  frameBuildings([positions[routeRow.dataset.key]]);
});

// ── Vehicles: each one is a trade, positioned purely from the playback time ──
// Money that sat in cash drives to a stack in the plaza and on to what it bought.
function tradePath(trade, index, from, to) {
  if (trade.minutesInCash <= 0) return { route: streetRoute(from, to), parkIndex: -1 };
  const slot = plazaSlot(index, from);
  const inbound = streetRoute(from, slot);
  return { route: [...inbound, ...streetRoute(slot, to).slice(1)], parkIndex: inbound.length - 1, stack: `${slot.x},${slot.z}` };
}

function makeDot(index) {
  const trade = city.trades[index];
  const from = positions[trade.fromKey], to = positions[trade.toKey];
  if (!from || !to || !filtered.passingRoutes.has(routeKey(trade))) return null;

  const { route, parkIndex, stack } = tradePath(trade, index, from, to);
  const points = route.map(p => new THREE.Vector3(p.x, VEHICLE_Y, p.z));
  const lengths = points.slice(1).map((p, i) => p.distanceTo(points[i]));
  const totalLength = sum(lengths);
  if (totalLength < 0.1) return null;
  const parks = parkIndex >= 0;
  const { duration, travel, dwell } = tripTiming(trade.minutesInCash, totalLength);
  const color = new THREE.Color(COLORS[from.district]);
  return {
    index, trade, points, lengths, totalLength, travel, dwell, stack, color,
    // Every other slab in a stack is darker, so the slabs can be counted.
    bandColor: color.clone().multiplyScalar(0.62),
    position: new THREE.Vector3(),
    parkAt: parks ? sum(lengths.slice(0, parkIndex)) / totalLength * travel : Infinity,
    end: trade.minute + duration,
    // Both sides scale with the square root, so the area seen from above is proportional to dollars.
    scale: THREE.MathUtils.clamp(Math.sqrt(trade.amount / dotMedianAmount), 0.5, 2.5),
  };
}

function activateTrade(index) {
  const dot = makeDot(index);
  if (dot && dot.end > playbackMinute) activeDots.push(dot);
}

// Rebuilds the in-flight set for the current time, so seeking, looping and
// filter changes all show exactly what plain playback would have shown.
function rebuildDots() {
  if (!dotMesh) return;
  for (const dot of activeDots) dotMesh.setMatrixAt(dot.index, HIDDEN_MATRIX);
  activeDots = [];
  tradeCursor = 0;
  spawnDueTrades();
}

function spawnDueTrades() {
  while (tradeCursor < city.trades.length && city.trades[tradeCursor].minute <= playbackMinute) {
    activateTrade(tradeCursor++);
  }
}

const _dotScale = new THREE.Vector3();
const _dotMatrix = new THREE.Matrix4();
const FACING_Z = new THREE.Quaternion();
const FACING_X = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);

// Waiting trades pile up in the order they were traded, so a stack's height is
// the number of trades waiting there and no two ever share a place.
function placeDot(dot, stackHeights) {
  const elapsed = playbackMinute - dot.trade.minute;
  const waiting = elapsed >= dot.parkAt && elapsed < dot.parkAt + dot.dwell;
  const driven = elapsed < dot.parkAt ? elapsed : Math.max(dot.parkAt, elapsed - dot.dwell);
  let remaining = driven / dot.travel * dot.totalLength, leg = 0;
  while (leg < dot.lengths.length - 1 && remaining > dot.lengths[leg]) remaining -= dot.lengths[leg++];
  const from = dot.points[leg], to = dot.points[leg + 1];
  dot.position.lerpVectors(from, to, Math.min(1, remaining / (dot.lengths[leg] || 1)));

  const level = waiting ? stackHeights.get(dot.stack) || 0 : 0;
  if (waiting) stackHeights.set(dot.stack, level + 1);
  dot.position.y += level * STACK_STEP;
  const facing = waiting || from.x === to.x ? FACING_Z : FACING_X;
  dotMesh.setMatrixAt(dot.index, _dotMatrix.compose(dot.position, facing, _dotScale.set(dot.scale, 1, dot.scale)));
  const unrelated = selectedKey && dot.trade.fromKey !== selectedKey && dot.trade.toKey !== selectedKey;
  dotMesh.setColorAt(dot.index, unrelated ? DIM_COLOR : level % 2 ? dot.bandColor : dot.color);
}

function updateDots() {
  spawnDueTrades();
  const stackHeights = new Map();
  activeDots = activeDots.filter(dot => {
    if (playbackMinute < dot.end) placeDot(dot, stackHeights);
    else dotMesh.setMatrixAt(dot.index, HIDDEN_MATRIX);
    return playbackMinute < dot.end;
  });
  dotMesh.instanceMatrix.needsUpdate = true;
  dotMesh.instanceColor.needsUpdate = true;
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
const CAMERA_PITCH = 0.6;
const LABEL_HEADROOM = 20;

// Flies to where a set of buildings fills the view, from the tallest roof and
// its label down to the streets around them, looking in from outside the city.
function frameBuildings(members) {
  const xs = members.map(p => p.x), zs = members.map(p => p.z);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2, z = (Math.min(...zs) + Math.max(...zs)) / 2;
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) + BLOCK * 2;
  const top = Math.max(...members.map(p => p.height)) + LABEL_HEADROOM;

  const view = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const tall = span * Math.sin(CAMERA_PITCH) + top * Math.cos(CAMERA_PITCH);
  // The extra 40% keeps the subject clear of the panels around the edge of the screen.
  const distance = 1.4 * Math.max(span / camera.aspect, tall) / view;
  const outward = Math.hypot(x, z);
  const [dx, dz] = outward > PLAZA_HALF ? [x / outward, z / outward] : [0, 1];
  const flat = distance * Math.cos(CAMERA_PITCH);
  animateCamera(
    new THREE.Vector3(x + dx * flat, top / 2 + distance * Math.sin(CAMERA_PITCH), z + dz * flat),
    new THREE.Vector3(x, top / 2, z));
}

function cameraPreset(n) {
  const everything = Object.values(positions);
  const members = everything.filter(p => p.district === PRESET_DISTRICTS[n - 1]);
  frameBuildings(members.length ? members : everything);
}

function focusNeighborhood(neighborhoodKey) {
  const members = Object.values(positions).filter(p => p.key.startsWith(neighborhoodKey + '|'));
  if (members.length) frameBuildings(members);
}

// ── Pointer interaction (canvas only, so panels never click through) ──
function pick(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  for (const hit of raycaster.intersectObjects([buildings.mesh, dotMesh], false)) {
    if (hit.object === dotMesh) return { trade: city.trades[hit.instanceId] };
    const instance = buildings.instances[hit.instanceId];
    if (!instance.hidden) return { key: instance.key };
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

// The address bar always names the city on screen, so copying it shares that exact city.
function regenerate(seed, scenario) {
  history.replaceState(null, '', `?seed=${seed}&scenario=${scenario}`);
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
  // One panel opens at a time, because an open panel takes the full width of a small screen.
  const panels = ['legend', 'stats'];
  panels.forEach((panel, i) => document.querySelector(`#${panel} h3`).addEventListener('click', () => {
    $(panels[1 - i]).classList.remove(`${panels[1 - i]}-expanded`);
    $(panel).classList.toggle(`${panel}-expanded`);
  }));

  $('theme-toggle').addEventListener('click', toggleTheme);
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
