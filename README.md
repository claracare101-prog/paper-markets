# PaperMarkets

**Paper-trade perps and prediction markets on Solana. Play money. Real prices.**

One arena covering both halves of the Solana Perps & Prediction Markets
Hackathon ($51,000, Dec 1–8 2026): a perp terminal, price-target prediction
markets, and copy trading — all with play money, live prices, and an optional
Solana devnet wallet connection.

## Demo

![PaperMarkets demo — terminal, open a position, copy a trader](docs/screenshots/demo.gif)

Video (32s, 1 MB): [demo-video.mp4](https://claracare101-prog.github.io/paper-markets/demo-video.mp4)

### Screenshots (3 Dec 2026, live data)

![Terminal — live chart, Jupiter real-perps panel, order ticket](docs/screenshots/terminal.png)

![Copy trading — wallet-keyed real board above labelled simulated traders](docs/screenshots/copy-trading.png)

![Prediction markets — Yes/No price targets, auto-resolved](docs/screenshots/predictions.png)

## Why this is a real product

Most people will never open a leveraged perp — the first trade is scary,
expensive, and easy to get wrong. PaperMarkets is the practice arena that
perps and prediction markets never had: real prices, real mechanics
(leverage, liquidation, implied odds), zero real money at risk. Learn the
terminal, test a thesis, copy a trader, then decide if you ever want to
trade for real. The same loop works as an onboarding funnel for any Solana
perps DEX: paper traders today are funded traders tomorrow.

Why Solana: cheap, fast settlement makes the play-money loop feel instant;
the app reads live perp data from Jupiter Perpetuals, a real on-chain Solana
perps venue, and benchmarks every paper price against it; it also reads
Pyth's live price-feed accounts straight off Solana mainnet — price,
confidence and publish time per market, no API in between; and devnet gives
the app a real on-chain footprint — trade journals can be anchored on-chain
as memo transactions — without anyone spending a cent.

## Features

- **Perp terminal** — SOL, BTC, ETH, JUP, BONK. Candlestick chart
  (lightweight-charts) + a live price line. Long/short,
  1–20x leverage slider, margin, liquidation price and estimated fees shown
  before you trade. Positions table with live mark price, unrealized PnL,
  ROE and Close. Auto-liquidation when mark hits the liquidation price.
  Trade history. Paper balance starts at **$10,000 play USDC** and updates
  with realized PnL. Everything persists in localStorage.
- **Chart that cannot go blank** — prices come from CoinGecko with a
  CoinPaprika fallback, and every deploy bakes in a build-time snapshot
  (`scripts/fetch-snapshot.mjs`, run by `prebuild`) of prices + 1d/7d
  candles for all five markets. If every live source fails, the chart and
  ticker keep rendering from the snapshot, labelled with its time
  ("CACHED SNAPSHOT", "Cached chart" badge) instead of an error.
- **Real perps — Jupiter (read-only)** — a panel under the chart shows
  live mainnet data from Jupiter Perpetuals, a real on-chain Solana perps
  venue: perp price, 24h range/volume, long/short utilization and borrow
  rates. A spread column benchmarks our paper spot against the real perp
  price. Jupiter's 0.06% open fee is the same fee our paper trades charge.
  No wallet, no signing; the panel degrades to a retry note if Jupiter is
  unreachable.
- **Pyth oracle — read on-chain (read-only)** — a panel under the Jupiter
  panel reads Pyth Network's live pull-oracle price-feed accounts straight
  from Solana mainnet (via public mainnet RPCs — PublicNode first, the
  official endpoint as fallback, since the official endpoint answers 403
  from some networks; no API key, no wallet, no signing): price,
  ± confidence interval and publish time per market, plus the divergence
  from our paper spot and a Solscan link to each feed account. Feed
  addresses were verified live 3 Dec 2026 and cross-checked against
  CoinGecko in the same minute (all within 0.06%).
  The famous legacy SOL account `H6AR…` is frozen and is deliberately NOT
  used; the Pyth Hermes HTTP API is 401 from the build VM, so the app
  reads the accounts directly instead. BONK's pull feed has no live
  updater (last publish 16 days before the check), so it shows STALE with
  its last publish time instead of a fresh-looking number. Prediction
  markets still resolve on the CoinGecko rule — Pyth is an independent
  on-chain witness, not the resolver. Logic in `src/lib/pyth.ts`
  (13 unit tests, including the real captured SOL account bytes as fixture).
- **Velocity SOL-PERP — the live perp engine, read on-chain (read-only)** — a panel under the Pyth panel reads the SOL-PERP market account of Velocity straight from Solana mainnet (program `vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P`, market `FDejXbUrSy6zayBCL5xuk2SXLHZgr8ppfFTLcHbyJorY`): AMM mark price, Pyth Lazer oracle price, 5-min twap, hourly funding, open interest (long vs short) and 24h volume, plus a Solscan link to the account. Velocity is the successor of Drift — Drift's program was paused 1 Apr 2026 after a $285M exploit and its SOL-PERP account is frozen at 2026-04-01 18:00 UTC (mark ~$83.95 vs spot $68.50), so Drift is deliberately NOT used. Velocity was verified live 4 Dec 2026: 49 bytes changed in 60 s, mark 5-min twap $68.429919 vs CoinGecko $68.48, oracle $68.458744. Velocity is a young venue (relaunch Jul 2026, fresh state), so its open interest (~$142k) and 24h volume (~$74k) are small — the panel shows the real numbers, not inflated ones. Logic in `src/lib/velocity.ts` (11 unit tests, including the real captured market account bytes as fixture).
- **Prediction markets** — 6 pre-seeded Yes/No price-target markets
  (e.g. "SOL above $75 by Fri Dec 4?", "BTC above $62,000 by Tue Dec 8?").
  Shares cost their implied probability and pay $1.00 if they win. At
  expiry each market **resolves itself against the live on-chain Pyth
  price** — YES wins iff price is above target. If the Pyth feed is stale
  or missing at expiry it falls back to the live CoinGecko price; if
  neither is available the market stays pending. The rule is one
  deterministic pure function, `resolveMarket()` in `src/lib/resolution.ts`
  (commented, no oracle, no admin override), plus the pure price picker
  `selectResolutionPrice()` (Pyth-first, same 120 s freshness rule as the
  Pyth panel). The seeded targets sit 9–20% from live prices while the
  Pyth-vs-CoinGecko gap is ~0.05%, so the source choice cannot flip any
  seeded outcome. Payouts are credited automatically, and each resolved
  market shows which source resolved it.
- **Copy trading / leaderboard** — the real board is keyed by wallet
  address: connect a wallet and trade, and your paper account takes its
  rank (`src/lib/leaderboard.ts`). Below it, 8 seeded personas are kept
  for instant copy trading but labelled honestly as
  **"Simulated traders — demo personas, not real people"** and never mixed
  into the real board. Hit **Copy** on any simulated trader to mirror
  their open positions, scaled to your balance.
- **Weekly Sprint tournament** — a 7-day paper-trading sprint (Mon–Mon
  UTC, deterministic windows from 1 Dec 2026). Every trader in this
  browser joins automatically — guest and wallet alike — ranked by PnL%
  since the sprint started, with a live countdown in the terminal and on
  the Tournament page. The winner (best PnL% with at least one closed
  trade) is announced in the UI when the sprint ends and archived under
  past winners. Play money only — **no real prize**, none is promised.
  The board is localStorage-only (this browser's traders) and says so.
  Logic in `src/lib/tournament.ts`.
- **Risk dashboard** — every open position shows its distance to
  liquidation (%, green/amber/red); the dashboard (terminal + Journal)
  shows win rate, max drawdown, average holding time, profit factor,
  average win/loss, largest win/loss and total fees paid. Every figure is
  computed from the paper trades you actually made (`src/lib/risk.ts`) —
  max drawdown is measured on the equity curve at closed-trade points, so
  it is a lower bound and the UI says so.
- **Margin-call alerts + position health** — every open position shows a
  health status in the Positions table (HEALTHY ≥20% from liquidation,
  AT RISK 5–20%, CRITICAL <5% — the same bands the Liq. dist. column
  already colours). When a position's liquidation distance falls below
  your alert threshold (default 10%, settable 1–50% in the alerts panel),
  a red banner appears above Positions, the row gets a ⚠ MARGIN CALL
  badge, and the alert is recorded in a persistent alert history — one
  alert per position per dip, so it never spams on every price tick.
  Logic in `src/lib/alerts.ts`; all from real paper positions + live
  prices, nothing seeded.
- **Wallet + on-chain footprint** — Connect Phantom on **devnet** via
  wallet-adapter; shows your truncated address and devnet SOL balance. The
  app works fully in **guest mode** with no wallet. The Journal view lists
  your trades and offers **"Anchor journal on devnet"**, which sends a memo
  transaction (SystemProgram + Memo) recording the SHA-256 hash of your
  journal — best effort, never blocking, never requires real funds.
  Successful anchors are stored with their tx signature + explorer link.
  Status 3 Dec 2026: LIVE — a journal anchor is finalized on devnet
  (signature `4BZmAAReLSiKGtenaKQYTEg26LrJZTB2wXGAZNNvt2RKjdbZamLA14oPByY8323V5Lhn9X4xgGiMX14wtHjp2gD1`,
  slot 529056347, fee 5000 lamports, `err: null`; memo log reads
  "PaperMarkets journal f78c329d8db6215f | 1 trades"). It needs a little
  devnet SOL in the wallet (free from faucet.solana.com — it works from a
  phone browser).
- **Polish** — dark pro-terminal layout (left market list, center chart +
  positions, right order ticket + leaderboard), live price ticker, "How it
  works" explainer. No purple gradients, no lorem ipsum, no placeholder
  prices.

## How to run

```bash
npm install
npm run dev      # local dev server, http://localhost:5173
npm test         # 116 unit tests (vitest): store, resolution, markets, prices fallback, leaderboard, tournament, risk, share, alerts, pyth oracle, velocity perp market
npm run build    # production static build in dist/
npm run preview  # serve the production build locally
```

Deploy the contents of `dist/` to any static host (e.g. GitHub Pages).

## Contributing

```bash
npm install
npm test         # unit tests — must pass before any change lands (97 tests, vitest)
npm run build    # typecheck (tsc) + production build; must be clean
```

Notes for contributors:

- Prices come from CoinGecko first, CoinPaprika second, and a build-time snapshot last (`scripts/fetch-snapshot.mjs` runs as `prebuild`). The chart must never show a bare error state — cached data is labelled honestly instead.
- Every number in the tournament board, risk dashboard and share card is computed from the paper trades that actually happened in the app. Never seed, fake or hard-code a result, and never promise a prize — play money only.
- The GitHub Actions workflow in `.github/workflows/ci.yml` runs `npm ci`, `npm run build` and `npm test` on every push to `main`. (It cannot be pushed from this VM's token — the token has no `workflow` scope — so until that is fixed in the web UI, run `npm test` + `npm run build` locally before pushing.)

## Architecture

```
src/
  main.tsx            React entry + wallet-adapter styles
  App.tsx             All views: terminal, tournament, predictions, copy, journal
  index.css           Tailwind + wallet-adapter restyle
  lib/
    markets.ts        Market defs, formatting, fee/liquidation constants
    prices.ts         CoinGecko (primary) + CoinPaprika (fallback) + snapshot
    jupiter.ts        Live Jupiter Perpetuals data (read-only, mainnet)
    pyth.ts           Live Pyth pull-oracle feeds, read off mainnet accounts (read-only)
    leaderboard.ts    Wallet-keyed real board (localStorage)
    tournament.ts     Weekly Sprint: deterministic 7-day windows, local board
    risk.ts           Position + account risk from real paper trades (pure fns)
    alerts.ts         Margin-call alerts + position health (pure fns, localStorage)
    share.ts          Sprint result text + PNG share card (real trades only)
    anchors.ts        Anchored journal records (tx sig + explorer link)
    store.ts          Paper-account state, localStorage, perp math
    resolution.ts     Deterministic prediction-market resolution (pure fns)
    copyTraders.ts    Seeded SIMULATED copy-trading personas (labelled)
scripts/
  fetch-snapshot.mjs  Build-time price/candle snapshot (runs as prebuild)
docs/
  screenshots/        Demo GIF + screenshots (terminal, copy, predictions)
```

- **Stack:** Vite + React 18 + TypeScript, Tailwind CSS, lightweight-charts,
  `@solana/wallet-adapter` (Phantom) + `@solana/web3.js`, cluster = devnet.
- **Static only:** no backend, no server, no database. State lives in the
  browser (localStorage key `papermarkets-v1`).
- **Price sources:** CoinGecko free API, no key. One combined call polls all
  five markets every 5s (well under the free-tier limit). If CoinGecko
  rate-limits, the app falls back to CoinPaprika (`/v1/tickers/{id}` — JUP
  is `jup-jupiter-exchange-token`, verified; `jup-jupiter` is a different
  token and is not used), and finally to the build-time snapshot baked into
  the deploy. The chart never shows an error state: it renders from the
  snapshot, labelled with its fetch time.
  - Correct CoinGecko id for JUP is `jupiter-exchange-solana` — the id
    `jupiter` is a different token and is not used.
  - Deliberately not used: Jupiter price API (404), Binance (geo-blocked
    451), Pyth Hermes (401), Drift DLOB + Phoenix API (unreachable from
    the build VM). Jupiter *Perpetuals* market data (a different API,
    `perps-api.jup.ag`) is used read-only for the real-perps panel, and
    Pyth prices are read directly from the on-chain pull-oracle accounts
    (`src/lib/pyth.ts`) instead of Hermes — the legacy Pyth SOL account
    `H6ARHf6YXhGYeQfUzQNGk6rDNnLBQKrenN712K4AQJEG` is frozen (not updated
    since 2024) and is not used. A live on-chain order book was not built
    from Phoenix (its books are effectively dead: SOL/USDC best bid $60.03
    / ask $133.82, a 122.9% spread) or from Drift (paused 1 Apr 2026, its
    market account frozen) — instead the live perp engine is read from
    Velocity, Drift's successor: the SOL-PERP market account is decoded
    directly from its on-chain bytes (`src/lib/velocity.ts`), verified
    live 4 Dec 2026.
- **Fees:** 0.06% taker fee on notional per open/close — the same 0.06%
  Jupiter Perpetuals charges on mainnet. **Liquidation:**
  isolated margin, 0.5% maintenance margin.

## Disclaimer

PaperMarkets uses **play money only**. Nothing here is real trading, real
advice, or a real financial product. Prices are real (CoinGecko, Jupiter
Perpetuals, Pyth on-chain); balances, positions and payouts are simulated
in your browser. The optional devnet memo transaction uses free devnet SOL
and records only a hash, never your data.

Built Dec 2026 for the Solana Perps & Prediction Markets Hackathon.
