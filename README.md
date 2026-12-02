# PaperMarkets

**Paper-trade perps and prediction markets on Solana. Play money. Real prices.**

One arena covering both halves of the Solana Perps & Prediction Markets
Hackathon ($51,000, Dec 1–8 2026): a perp terminal, price-target prediction
markets, and copy trading — all with play money, live prices, and an optional
Solana devnet wallet connection.

## Why this is a real product

Most people will never open a leveraged perp — the first trade is scary,
expensive, and easy to get wrong. PaperMarkets is the practice arena that
perps and prediction markets never had: real prices, real mechanics
(leverage, liquidation, implied odds), zero real money at risk. Learn the
terminal, test a thesis, copy a trader, then decide if you ever want to
trade for real. The same loop works as an onboarding funnel for any Solana
perps DEX: paper traders today are funded traders tomorrow.

Why Solana: cheap, fast settlement makes the play-money loop feel instant,
and devnet gives the app a real on-chain footprint — trade journals can be
anchored on-chain as memo transactions — without anyone spending a cent.

## Features

- **Perp terminal** — SOL, BTC, ETH, JUP, BONK. Candlestick chart
  (lightweight-charts) + a live price line, both from CoinGecko. Long/short,
  1–20x leverage slider, margin, liquidation price and estimated fees shown
  before you trade. Positions table with live mark price, unrealized PnL,
  ROE and Close. Auto-liquidation when mark hits the liquidation price.
  Trade history. Paper balance starts at **$10,000 play USDC** and updates
  with realized PnL. Everything persists in localStorage.
- **Prediction markets** — 6 pre-seeded Yes/No price-target markets
  (e.g. "SOL above $75 by Fri Dec 4?", "BTC above $62,000 by Tue Dec 8?").
  Shares cost their implied probability and pay $1.00 if they win. At
  expiry each market **resolves itself against the live CoinGecko price**
  — YES wins iff price is above target. The rule is one deterministic pure
  function, `resolveMarket()` in `src/lib/resolution.ts` (commented, no
  oracle, no admin override). Payouts are credited automatically.
- **Copy trading / leaderboard** — 8 seeded paper-trader personas with win
  rates, total PnL and open positions. Your paper account is ranked on the
  same board. Hit **Copy** on any trader to mirror their open positions,
  scaled to your balance.
- **Wallet + on-chain footprint** — Connect Phantom on **devnet** via
  wallet-adapter; shows your truncated address and devnet SOL balance. The
  app works fully in **guest mode** with no wallet. The Journal view lists
  your trades and offers **"Anchor journal on devnet"**, which sends a memo
  transaction (SystemProgram + Memo) recording the SHA-256 hash of your
  journal — best effort, never blocking, never requires real funds.
- **Polish** — dark pro-terminal layout (left market list, center chart +
  positions, right order ticket + leaderboard), live price ticker, "How it
  works" explainer. No purple gradients, no lorem ipsum, no placeholder
  prices.

## How to run

```bash
npm install
npm run dev      # local dev server, http://localhost:5173
npm run build    # production static build in dist/
npm run preview  # serve the production build locally
```

Deploy the contents of `dist/` to any static host (e.g. GitHub Pages).

## Architecture

```
src/
  main.tsx            React entry + wallet-adapter styles
  App.tsx             All views: terminal, predictions, copy, journal
  index.css           Tailwind + wallet-adapter restyle
  lib/
    markets.ts        Market defs, formatting, fee/liquidation constants
    prices.ts         CoinGecko client (live prices + candles)
    store.ts          Paper-account state, localStorage, perp math
    resolution.ts     Deterministic prediction-market resolution (pure fns)
    copyTraders.ts    Seeded copy-trading personas
```

- **Stack:** Vite + React 18 + TypeScript, Tailwind CSS, lightweight-charts,
  `@solana/wallet-adapter` (Phantom) + `@solana/web3.js`, cluster = devnet.
- **Static only:** no backend, no server, no database. State lives in the
  browser (localStorage key `papermarkets-v1`).
- **Price source:** CoinGecko free API, no key. One combined call polls all
  five markets every 5s (well under the free-tier limit); chart data is
  cached per market/timeframe; rate limits back off gracefully and the UI
  says so instead of showing stale numbers as live.
  - Correct CoinGecko id for JUP is `jupiter-exchange-solana` — the id
    `jupiter` is a different token and is not used.
  - Deliberately not used: Jupiter price API (unreachable from the build
    VM), Binance (geo-blocked 451), Pyth Hermes (401).
- **Fees:** 0.06% taker fee on notional per open/close. **Liquidation:**
  isolated margin, 0.5% maintenance margin.

## Disclaimer

PaperMarkets uses **play money only**. Nothing here is real trading, real
advice, or a real financial product. Prices are real (CoinGecko); balances,
positions and payouts are simulated in your browser. The optional devnet
memo transaction uses free devnet SOL and records only a hash, never your
data.

Built Dec 2026 for the Solana Perps & Prediction Markets Hackathon.
