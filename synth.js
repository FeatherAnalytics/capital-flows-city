// Synthetic trade generator. Securities are real names; every account, trade and
// amount is generated from the seed. Same seed + scenario = same city.

const SECURITIES = {
  'Stocks': {
    'Technology': ['AAPL', 'MSFT', 'NVDA', 'GOOGL', 'META', 'AVGO', 'ORCL', 'CRM', 'ADBE', 'AMD', 'INTC', 'CSCO', 'QCOM', 'IBM', 'TXN', 'NOW', 'MU', 'PLTR', 'UBER', 'SHOP', 'SNOW', 'PANW', 'ANET'],
    'Consumer': ['AMZN', 'TSLA', 'WMT', 'HD', 'COST', 'MCD', 'NKE', 'SBUX', 'TGT', 'LOW', 'DIS', 'NFLX', 'PG', 'KO', 'PEP', 'BKNG', 'ABNB', 'CMG', 'LULU', 'F', 'GM'],
    'Financials': ['JPM', 'BAC', 'WFC', 'GS', 'MS', 'C', 'V', 'MA', 'AXP', 'BLK', 'SCHW', 'BRK.B', 'COIN', 'HOOD', 'PYPL', 'SOFI'],
    'Healthcare': ['UNH', 'JNJ', 'LLY', 'PFE', 'MRK', 'ABBV', 'TMO', 'ABT', 'AMGN', 'CVS', 'ISRG', 'GILD', 'MRNA'],
    'Energy': ['XOM', 'CVX', 'COP', 'SLB', 'OXY', 'EOG', 'PSX', 'MPC'],
    'Industrials': ['BA', 'CAT', 'GE', 'HON', 'UPS', 'DE', 'LMT', 'RTX', 'UNP', 'FDX', 'MMM'],
    'Utilities & Real Estate': ['NEE', 'DUK', 'SO', 'AMT', 'PLD', 'O', 'SPG'],
    'Communication': ['T', 'VZ', 'TMUS', 'CMCSA'],
  },
  'ETFs': {
    'Broad Market': ['SPY', 'VOO', 'IVV', 'VTI', 'QQQ', 'DIA', 'IWM'],
    'Sector': ['XLK', 'XLF', 'XLE', 'XLV', 'XLY', 'XLI', 'XLU', 'XLP', 'SMH'],
    'International': ['VEA', 'VWO', 'EFA', 'EEM'],
    'Bond ETF': ['BND', 'AGG', 'TLT', 'IEF', 'SHY', 'LQD', 'HYG'],
    'Dividend': ['SCHD', 'VYM', 'JEPI'],
    'Commodity': ['GLD', 'SLV', 'USO'],
    'Leveraged & Inverse': ['TQQQ', 'SQQQ', 'SOXL', 'UVXY'],
    'Crypto': ['IBIT', 'ETHA'],
  },
  'Options': {
    'Index Options': ['SPX', 'NDX', 'VIX', 'RUT'],
    'ETF Options': ['SPY', 'QQQ', 'IWM', 'TLT', 'GLD'],
    'Equity Options': ['AAPL', 'NVDA', 'TSLA', 'AMZN', 'MSFT', 'META', 'AMD', 'GOOGL', 'NFLX', 'PLTR', 'COIN'],
  },
  'Bonds': {
    'Treasury': ['UST 3M', 'UST 2Y', 'UST 5Y', 'UST 10Y', 'UST 30Y', 'TIPS 10Y'],
    'Corporate': ['AAPL 4.5% 2036', 'MSFT 3.3% 2035', 'JPM 5.0% 2034', 'BAC 4.6% 2033', 'T 4.9% 2037', 'VZ 4.4% 2034', 'WMT 4.1% 2033', 'XOM 3.5% 2040', 'GS 5.2% 2035', 'C 4.7% 2032', 'PFE 4.8% 2038', 'F 6.1% 2032'],
    'Municipal': ['CA GO 2035', 'NY GO 2040', 'TX GO 2033', 'IL GO 2038', 'FL GO 2036'],
    'Agency': ['FNMA 2031', 'FHLMC 2029', 'FHLB 2028'],
  },
  'Mutual Funds': {
    'Index Fund': ['VFIAX', 'FXAIX', 'SWPPX', 'VTSAX', 'VTIAX'],
    'Bond Fund': ['VBTLX', 'PTTRX', 'FXNAX'],
    'Target Date': ['VFIFX', 'VTTSX', 'FFFHX'],
    'Active Equity': ['AGTHX', 'FCNTX', 'PRGFX', 'DODGX'],
    'Money Market': ['SPAXX', 'VMFXX', 'SWVXX'],
  },
  'Futures': {
    'Equity Index': ['ES', 'NQ', 'YM', 'RTY'],
    'Rates': ['ZN', 'ZB', 'ZT', 'SR3'],
    'Energy': ['CL', 'NG'],
    'Metals': ['GC', 'SI', 'HG'],
    'Agriculture': ['ZC', 'ZS'],
  },
  'Cash': {
    'Uninvested': ['CASH'],
  },
};

const DISTRICT_SHARE = { 'Stocks': 0.38, 'ETFs': 0.22, 'Options': 0.16, 'Bonds': 0.07, 'Mutual Funds': 0.06, 'Futures': 0.04, 'Cash': 0.07 };
// Share of a district's trades placed by large accounts; drives trading concentration.
const DISTRICT_INSTITUTIONAL = { 'Stocks': 0.06, 'ETFs': 0.08, 'Options': 0.1, 'Bonds': 0.3, 'Mutual Funds': 0.03, 'Futures': 0.35, 'Cash': 0.08 };

const SAFE_HAVENS = { districts: ['Cash'], neighborhoods: ['Treasury', 'Agency', 'Money Market', 'Bond ETF', 'Bond Fund', 'Rates'], tickers: ['GLD', 'GC'] };

export const SCENARIOS = {
  balanced: {
    label: 'Balanced day',
    blurb: 'Ordinary two-way trading with no dominant theme',
    stay: 0.55, boost: 1, afternoonSkew: 0,
  },
  rotation: {
    label: 'Sector rotation',
    blurb: 'Money leaves technology for energy, financials and industrials',
    stay: 0.5, boost: 5, afternoonSkew: 0,
    sell: { neighborhoods: ['Technology'], tickers: ['XLK', 'SMH', 'QQQ', 'TQQQ', 'SOXL', 'NQ', 'NDX'] },
    buy: { neighborhoods: ['Energy', 'Financials', 'Industrials'], tickers: ['XLE', 'XLF', 'XLI', 'DIA', 'YM'] },
  },
  flight: {
    label: 'Flight to safety',
    blurb: 'Stocks and options are sold into cash, Treasuries and gold',
    stay: 0.25, boost: 5, afternoonSkew: 0.35,
    sell: { districts: ['Stocks', 'Options'], neighborhoods: ['Leveraged & Inverse', 'Crypto', 'Equity Index'] },
    buy: SAFE_HAVENS,
  },
};

export const MARKET_OPEN = 570;
export const MARKET_CLOSE = 960;
const TRADE_COUNT = 14000;
const ACCOUNT_COUNT = 3000;
const WHALE_COUNT = 60;

function createPRNG(seed) {
  let a = seed >>> 0;
  return function mulberry32() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng) {
  return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
}

function exponential(rng, mean) {
  return -Math.log(1 - rng()) * mean;
}

function weightedPicker(items, weightOf) {
  const cumulative = [];
  let total = 0;
  for (const item of items) cumulative.push(total += weightOf(item));
  return function pick(rng) {
    const target = rng() * total;
    let lo = 0, hi = cumulative.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumulative[mid] > target) hi = mid; else lo = mid + 1;
    }
    return items[lo];
  };
}

function matches(security, group) {
  if (!group) return false;
  return (group.districts || []).includes(security.district)
    || (group.neighborhoods || []).includes(security.neighborhood)
    || (group.tickers || []).includes(security.ticker);
}

// Market holidays are ignored: this is the last weekday before today.
function lastTradingDay(today) {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function shuffled(rng, items) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Each city lists its own selection of the catalog and puts its districts and
// neighborhoods in its own order, so the seed decides the layout as well as
// the trades. None of this depends on the scenario.
function buildSecurities(rng) {
  const securities = {};
  for (const district of shuffled(rng, Object.keys(SECURITIES))) {
    const listed = shuffled(rng, Object.entries(SECURITIES[district])).map(([neighborhood, tickers]) => {
      const share = 0.7 + rng() * 0.3;
      const kept = tickers.filter(() => rng() < share);
      return [neighborhood, kept.length ? kept : tickers.slice(0, 1)];
    });
    const districtSize = listed.reduce((n, [, tickers]) => n + tickers.length, 0);
    for (const [neighborhood, tickers] of listed) {
      tickers.forEach((ticker, rank) => {
        const key = `${district}|${neighborhood}|${ticker}`;
        // Listed roughly most-traded first; jitter reshuffles popularity per city.
        const popularity = Math.exp(normal(rng) * 0.6) / Math.pow(rank + 2, 0.8);
        const institutional = Math.min(0.95, Math.max(0, DISTRICT_INSTITUTIONAL[district] + normal(rng) * 0.2));
        securities[key] = {
          key, district, neighborhood, ticker,
          label: district === 'Options' ? `${ticker} options` : ticker,
          weight: popularity * DISTRICT_SHARE[district] / districtSize,
          institutional,
        };
      });
    }
  }
  return securities;
}

function buildAccounts(rng) {
  const accounts = [];
  for (let i = 0; i < ACCOUNT_COUNT; i++) {
    const whale = i < WHALE_COUNT;
    accounts.push({
      id: `SYN${String(i + 1).padStart(5, '0')}`,
      whale,
      activity: Math.pow(1 - rng(), -0.6),
      typicalTrade: Math.exp((whale ? 11.0 : 8.0) + normal(rng) * 0.7),
    });
  }
  return accounts;
}

function sampleMinute(rng, afternoonSkew) {
  const span = MARKET_CLOSE - MARKET_OPEN;
  const r = rng();
  let minute;
  if (r < 0.3 * (1 - afternoonSkew)) minute = MARKET_OPEN + exponential(rng, 40);
  else if (r < 0.55 + 0.4 * afternoonSkew) minute = MARKET_CLOSE - exponential(rng, 45 + 120 * afternoonSkew);
  else minute = MARKET_OPEN + rng() * span;
  return Math.min(MARKET_CLOSE - 0.01, Math.max(MARKET_OPEN, minute));
}

export function generateCity({ seed, scenario = 'balanced', today = new Date() }) {
  const config = SCENARIOS[scenario];
  if (!config) throw new Error(`Unknown scenario "${scenario}"`);
  const rng = createPRNG(seed);

  const securities = buildSecurities(rng);
  const all = Object.values(securities);
  const accounts = buildAccounts(rng);

  const pickSeller = weightedPicker(all, s => s.weight * (matches(s, config.sell) ? config.boost : 1));
  const buyWeight = s => s.weight * (matches(s, config.buy) ? config.boost : 1);
  const pickBuyerAnywhere = weightedPicker(all, buyWeight);
  const pickBuyerInDistrict = {};
  for (const district of Object.keys(SECURITIES)) {
    pickBuyerInDistrict[district] = weightedPicker(all.filter(s => s.district === district), buyWeight);
  }
  const pickRetail = weightedPicker(accounts.filter(a => !a.whale), a => a.activity);
  const pickWhale = weightedPicker(accounts.filter(a => a.whale), a => a.activity);

  const trades = [];
  while (trades.length < TRADE_COUNT) {
    const from = pickSeller(rng);
    const to = rng() < config.stay ? pickBuyerInDistrict[from.district](rng) : pickBuyerAnywhere(rng);
    if (to.key === from.key) continue;

    const institutional = (from.institutional + to.institutional) / 2;
    const account = rng() < institutional ? pickWhale(rng) : pickRetail(rng);
    const minute = sampleMinute(rng, config.afternoonSkew);
    const parksInCash = from.district !== 'Cash' && to.district !== 'Cash';
    const minutesInCash = parksInCash ? Math.min(exponential(rng, 20), MARKET_CLOSE - minute) : 0;

    trades.push({
      account: account.id,
      minute: Math.round(minute * 100) / 100,
      fromKey: from.key,
      toKey: to.key,
      amount: Math.round(account.typicalTrade * Math.exp(normal(rng) * 0.5) * 100) / 100,
      minutesInCash: Math.round(minutesInCash * 100) / 100,
    });
  }
  trades.sort((a, b) => a.minute - b.minute);

  for (const s of all) { delete s.weight; delete s.institutional; }
  return { seed, scenario, tradeDate: lastTradingDay(today), securities, trades };
}
