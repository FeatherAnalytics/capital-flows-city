# Capital Flow Cityscape

[**Live Demo**](https://www.featheranalytics.dev/capital-flows-city/)

A 3D city where buildings are securities, districts are asset classes, and every moving dot is one trade carrying money from what was sold to what was bought. Tickers and issuers are real names (bond coupons and maturities are illustrative); every account, trade, and dollar amount is generated in your browser.

## How to read it

- **Districts** — asset classes: Stocks, ETFs, Options, Bonds, Mutual Funds, Futures, and Cash at the center.
- **Neighborhoods** — sub-types within a district, such as Technology stocks or Treasury bonds. Building color is its district's color, shaded by neighborhood.
- **Height** — gross dollars traded (bought plus sold), on a log scale.
- **Lit floors** — how evenly trading is spread across accounts (a Gini coefficient over each account's dollars traded; a security traded by a single account counts as fully concentrated). Dark lower floors mean a few accounts did most of it. Easiest to see in Night mode.
- **Roof** — net flow: green when more money came in than went out, red for the reverse, dark when net flow is within 10% of the gross dollars traded.
- **Dots** — individual trades, sized by amount. A dot waits in its district's lot, or in the central cash plaza when it changes district, for as long as the money sat in cash.
- **Arcs** — hover or click a building to see its 25 largest routes: orange for money out, blue for money in.

Click or tap a building for a detail card with its totals and top routes; click a route to fly to the other end.

## One trade list, three scenarios

The generator produces a single list of 14,000 trades across about 2,700 accounts, and everything on screen is computed from that list: building heights, arcs, statistics, and the dots. Pick a scenario from the toolbar:

- **Balanced day** — ordinary two-way trading.
- **Sector rotation** — money leaves technology for energy, financials, and industrials.
- **Flight to safety** — stocks and options are sold into cash, Treasuries, and gold.

**New city** generates a fresh seed. The seed is shown under the title; add it to the URL to get the same trades again:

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
- **Space** play/pause, **←/→** step five minutes, **1–8** camera presets, **N** night mode, **F** filters
- **Filters** — ticker search, cross-district only, minimum trades per route, neighborhood. Filters apply to buildings, arcs, and dots together.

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
| `layout.js` | District polygons, parking lots, and building placement |
| `app.js` | Three.js rendering, playback, and interaction |
| `index.html`, `styles.css`, `mobile.css` | Page and styles |

Three.js r160 loads from a CDN; `synth.js`, `model.js`, and `layout.js` have no dependencies and run under Node for the tests.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md). You may use, modify, and share this for any noncommercial purpose, provided you keep the copyright notice at the top of the license file.
