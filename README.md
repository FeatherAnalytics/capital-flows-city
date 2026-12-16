# Capital Flow Cityscape

[**Live Demo**](https://www.featheranalytics.dev/capital-flows-city/)

A 3D city where buildings are securities, districts are asset classes, and every vehicle on the streets is one trade carrying money from what was sold to what was bought. Tickers and issuers are real names (bond coupons and maturities are illustrative); every account, trade, and dollar amount is generated in your browser.

## How to read it

- **Districts** — asset classes: Stocks, ETFs, Options, Bonds, Mutual Funds, and Futures, laid out as city blocks around a central plaza, with a wide cross street between each pair. The Cash security is the tower in the middle of the plaza. A building's net flow is in its tooltip and detail card, and the legend shows each district's net flow for the day; click a district there to fly to it, or hover for its neighborhoods.
- **Neighborhoods** — sub-types within a district, such as Technology stocks or Treasury bonds. Each takes whole blocks. The seed decides which securities a city lists and where its districts and neighborhoods sit, so every seed is a different city, and a security keeps the same address in every scenario of that seed.
- **Height** — gross dollars traded (bought plus sold), on a square-root scale: 20 units per square root of $1M, the same for every scenario. The legend has a key. Custom data is scaled so its largest building is as tall as $16M would be here.
- **Lit windows** — how evenly trading is spread across accounts: the share of windows lit is one minus the Gini coefficient of each account's dollars traded, so a building a few accounts dominate is mostly dark. How brightly the windows shine is net flow: brightest when money came in, dimmest when it left. Both are easiest to see in the dark theme.
- **Vehicles** — individual trades in the color of the district they left. The area seen from above is proportional to the trade's dollars, capped at both ends. They drive on the streets in the right-hand lane. A vehicle leaves when the sale happens and arrives when the buy happens, so it is on the road or in the plaza for exactly the trade's time in cash (a trade with no time in cash is drawn as a one-minute dash).
- **Stacks in the plaza** — a trade whose money sat in cash waits in a stack on the side of the plaza nearest the building it left, for whatever part of its time in cash the drive does not use. Each slab is one trade, so a stack's height is the number waiting. The plaza is a schematic cash holding area, not a place every trade settles through.
- **Arcs** — hover or click a building to see its 25 largest routes: orange for money out, blue for money in. Clicking also dims every building it did not trade with and every vehicle that is not one of its trades.

Buildings and the statistics panel describe the full day; the traffic shows the time on the clock. The light theme shows the city by day and the dark theme by night.

Click or tap a building for a detail card with its totals and top routes; click a route to fly to the other end.

## One trade list, three scenarios

The generator produces a single list of 14,000 trades across about 2,700 accounts, and everything on screen is computed from that list: building heights, arcs, statistics, and the traffic. Pick a scenario from the toolbar:

- **Balanced day** — ordinary two-way trading.
- **Sector rotation** — money leaves technology for energy, financials, and industrials.
- **Flight to safety** — stocks and options are sold into cash, Treasuries, and gold.

**New city** generates a fresh seed. The address bar always carries the seed and scenario of the city on screen, so copying the URL shares that exact city:

```
http://localhost:8000/?seed=42&scenario=flight
```

The trading date is the last weekday before today (market holidays are ignored), so it changes with the calendar while the trades for a seed do not.

## Running locally

Serve the directory with any static HTTP server:

```bash
python3 -m http.server
```

Open [http://localhost:8000](http://localhost:8000). There is no build step.

Run the tests with Node 20 or later:

```bash
node --test tests/
```

### Controls

- **Drag** to rotate, **right-drag** to pan, **scroll** or pinch to zoom
- **Click or tap** a building for details; click empty ground or press **Esc** to reset
- **Space** play/pause, **←/→** step five minutes, **1–8** camera presets, **F** filters
- **Filters** — ticker search, cross-district only, minimum trades per route, neighborhood. Filters apply to buildings, arcs, and traffic together.

## Using your own trades

Put a file at `data/trades.json` and open the page with `?data` in the URL. The file has the same shape the generator produces:

```json
{
  "tradeDate": "2026-05-12",
  "securities": {
    "Stocks|Technology|AAPL": { "district": "Stocks", "neighborhood": "Technology", "ticker": "AAPL" },
    "ETFs|Broad Market|SPY": { "district": "ETFs", "neighborhood": "Broad Market", "ticker": "SPY" }
  },
  "trades": [
    { "account": "A1", "minute": 571.5, "fromKey": "Stocks|Technology|AAPL", "toKey": "ETFs|Broad Market|SPY", "amount": 2500, "minutesInCash": 12 }
  ]
}
```

`minute` is minutes after midnight, `district` must be one of the seven districts above, and only one Cash security is supported. A missing or malformed file shows an error instead of falling back to synthetic data. The `data/` directory is git-ignored.

## Code layout

| File | Role |
|---|---|
| `synth.js` | Seeded trade generator and scenarios |
| `model.js` | Aggregates trades into buildings, routes, and totals; filter logic |
| `layout.js` | City blocks around the plaza, each security's lot, and the street route between two lots |
| `app.js` | Three.js rendering, playback, and interaction |
| `index.html`, `styles.css`, `mobile.css` | Page and styles |

Three.js r160 loads from a CDN; `synth.js`, `model.js`, and `layout.js` have no dependencies and run under Node for the tests.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md). You may use, modify, and share this for any noncommercial purpose, provided you keep the copyright notice at the top of the license file.
