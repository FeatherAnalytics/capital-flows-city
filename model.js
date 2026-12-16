// Pure aggregation of a trade list into buildings, routes and totals.

function gini(values) {
  const n = values.length;
  if (n <= 1) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const total = sorted.reduce((sum, v) => sum + v, 0);
  if (total === 0) return 0;
  let weighted = 0;
  for (let i = 0; i < n; i++) weighted += (2 * (i + 1) - n - 1) * sorted[i];
  return weighted / (n * total);
}

const DISTRICTS = ['Stocks', 'ETFs', 'Options', 'Bonds', 'Mutual Funds', 'Futures', 'Cash'];

function validateSecurities(securities) {
  for (const [key, s] of Object.entries(securities)) {
    if (!DISTRICTS.includes(s.district)) throw new Error(`security "${key}" has an unknown district "${s.district}"`);
    if (!s.neighborhood || !s.ticker) throw new Error(`security "${key}" needs a neighborhood and ticker`);
    s.key = key;
    s.label = s.label || s.ticker;
  }
  if (Object.values(securities).filter(s => s.district === 'Cash').length > 1) {
    throw new Error('only one Cash security is supported');
  }
}

function validateEndpoints(t, i, securities) {
  if (!securities[t.fromKey] || !securities[t.toKey]) throw new Error(`trade ${i} references an unknown security`);
  if (t.fromKey === t.toKey) throw new Error(`trade ${i} sells and buys the same security`);
}

function validateTrade(t, i, securities) {
  validateEndpoints(t, i, securities);
  t.amount = Number(t.amount);
  t.minute = Number(t.minute);
  t.minutesInCash = Number(t.minutesInCash ?? 0);
  const finite = [t.amount, t.minute, t.minutesInCash].every(Number.isFinite);
  if (!finite || t.amount <= 0 || t.minutesInCash < 0) {
    throw new Error(`trade ${i} needs a positive amount, a numeric minute and a non-negative minutesInCash`);
  }
  t.account = String(t.account ?? i);
}

export function validateCity(city) {
  if (!Array.isArray(city?.trades) || city.trades.length === 0 || typeof city.securities !== 'object') {
    throw new Error('expected an object with "securities" and a non-empty "trades" array');
  }
  validateSecurities(city.securities);
  city.trades.forEach((t, i) => validateTrade(t, i, city.securities));
  city.trades.sort((a, b) => a.minute - b.minute);
  return city;
}

export function routeKey(trade) {
  return `${trade.fromKey}->${trade.toKey}`;
}

function recordOnBuilding(buildings, perAccount, securities, key, trade) {
  if (!buildings[key]) {
    buildings[key] = { ...securities[key], inflow: 0, outflow: 0, tradeCount: 0, cashMinutes: 0 };
    perAccount[key] = new Map();
  }
  const b = buildings[key];
  if (key === trade.fromKey) b.outflow += trade.amount;
  else b.inflow += trade.amount;
  b.tradeCount++;
  b.cashMinutes += trade.minutesInCash;
  perAccount[key].set(trade.account, (perAccount[key].get(trade.account) || 0) + trade.amount);
  return b;
}

function recordOnRoute(routes, trade) {
  const key = routeKey(trade);
  routes[key] ||= { key, fromKey: trade.fromKey, toKey: trade.toKey, amount: 0, count: 0, cashMinutes: 0, accounts: new Set() };
  const route = routes[key];
  route.amount += trade.amount;
  route.count++;
  route.cashMinutes += trade.minutesInCash;
  route.accounts.add(trade.account);
}

function finishBuildings(buildings, perAccount) {
  for (const b of Object.values(buildings)) {
    const amounts = [...perAccount[b.key].values()];
    b.volume = b.inflow + b.outflow;
    b.netFlow = b.inflow - b.outflow;
    b.accountCount = amounts.length;
    b.gini = amounts.length > 1 ? gini(amounts) : 1;
    b.avgMinutesInCash = b.cashMinutes / b.tradeCount;
  }
}

function indexRoutesByBuilding(routes) {
  const byBuilding = {};
  for (const route of Object.values(routes)) {
    route.accountCount = route.accounts.size;
    delete route.accounts;
    (byBuilding[route.fromKey] ||= []).push({ route, otherKey: route.toKey, isOutflow: true });
    (byBuilding[route.toKey] ||= []).push({ route, otherKey: route.fromKey, isOutflow: false });
  }
  for (const list of Object.values(byBuilding)) list.sort((a, b) => b.route.amount - a.route.amount);
  return byBuilding;
}

export function aggregate(trades, securities) {
  const buildings = {};
  const routes = {};
  const perAccount = {};
  const accounts = new Set();
  let volume = 0, crossDistrict = 0, cashMinutes = 0;

  for (const trade of trades) {
    const from = recordOnBuilding(buildings, perAccount, securities, trade.fromKey, trade);
    const to = recordOnBuilding(buildings, perAccount, securities, trade.toKey, trade);
    recordOnRoute(routes, trade);
    accounts.add(trade.account);
    volume += trade.amount;
    cashMinutes += trade.minutesInCash;
    if (from.district !== to.district) crossDistrict++;
  }
  finishBuildings(buildings, perAccount);

  const count = trades.length || 1;
  return {
    buildings, routes,
    routesByBuilding: indexRoutesByBuilding(routes),
    totals: {
      trades: trades.length,
      accounts: accounts.size,
      volume,
      crossDistrictPct: crossDistrict / count * 100,
      avgMinutesInCash: cashMinutes / count,
    },
  };
}

// A route passes when it meets every active filter; a building is visible when
// it is in the focused neighborhood (if any) or touches a passing route.
export function applyFilters(agg, { ticker = '', crossOnly = false, minTrades = 0, neighborhood = '' }) {
  const query = ticker.trim().toUpperCase();
  const inNeighborhood = key => key.startsWith(neighborhood + '|');
  const tickerMatches = b => b.ticker.toUpperCase().includes(query);

  function passes(route) {
    const from = agg.buildings[route.fromKey];
    const to = agg.buildings[route.toKey];
    if (crossOnly && from.district === to.district) return false;
    if (route.count < minTrades) return false;
    if (query && !tickerMatches(from) && !tickerMatches(to)) return false;
    return !neighborhood || inNeighborhood(route.fromKey) || inNeighborhood(route.toKey);
  }

  const passingRoutes = new Set();
  const visibleBuildings = new Set();
  for (const route of Object.values(agg.routes).filter(passes)) {
    passingRoutes.add(route.key);
    visibleBuildings.add(route.fromKey);
    visibleBuildings.add(route.toKey);
  }
  return { passingRoutes, visibleBuildings };
}
