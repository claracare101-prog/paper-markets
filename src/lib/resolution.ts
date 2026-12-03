// ---------------------------------------------------------------------------
// PREDICTION-MARKET RESOLUTION — deterministic, single source of truth.
// ---------------------------------------------------------------------------
// A market asks one yes/no question about a price at a fixed expiry, e.g.
// "SOL above $75 by Fri Dec 4?"  Resolution is a pure function of two inputs
// only: the market definition and the resolution price at (or after)
// expiry. No admin vote, no manual override — anyone can re-run
// resolveMarket() with the same inputs and get the same outcome.
//
// Rules:
//   1. If the current time is before expiry, the market is OPEN (not resolved).
//   2. At/after expiry, YES wins iff resolutionPrice > target. Otherwise NO
//      wins. (Exactly equal to target resolves NO — the "above" bar was
//      not cleared.)
//   3. A winning YES share pays $1.00; a winning NO share pays $1.00.
//      A losing share pays $0. Resolution is final once recorded.
//   4. The resolution price comes from the ON-CHAIN Pyth price first
//      (selectResolutionPrice): the Pyth pull-oracle feed for the symbol,
//      but ONLY while it is fresh (published within PYTH_STALE_AFTER_SEC).
//      A stale Pyth feed never resolves a market — it falls back to the
//      CoinGecko price instead. (BONK's Pyth feed has no live updater and
//      is permanently stale, so BONK always resolves on CoinGecko.)
//      This is the same freshness rule the Pyth panel uses to label a
//      feed STALE, so the panel and the resolver can never disagree
//      about whether a feed is live.
//   5. If neither price is available at expiry, the market stays PENDING
//      and retries on the next price tick — it never resolves on stale
//      or missing data.
// ---------------------------------------------------------------------------

import { PYTH_STALE_AFTER_SEC } from './pyth'

export type PredOutcome = 'YES' | 'NO'

/** Which price source resolved a market — recorded on the market, shown in the UI. */
export type ResolutionSource = 'pyth' | 'coingecko'

export interface PredMarketDef {
  id: string
  question: string
  symbol: string // e.g. 'SOL' — price comes from the live feed for this symbol
  target: number // price the market is judged against
  expiryMs: number // unix ms (UTC)
  yesPrice: number // cost of one YES share, $0–$1 (implies probability)
  noPrice: number // cost of one NO share; yesPrice + noPrice === 1
  volume: number // seeded play-money volume, for display
}

export type PredStatus = 'open' | 'pending' | 'resolved'

export interface PredMarketState extends PredMarketDef {
  status: PredStatus
  outcome?: PredOutcome
  resolvedPrice?: number
  resolvedSource?: ResolutionSource
  resolvedAtMs?: number
}

/** Pure function: given a market and a live price, decide the outcome. */
export function resolveMarket(market: PredMarketDef, livePrice: number): PredOutcome {
  return livePrice > market.target ? 'YES' : 'NO'
}

export interface PythResolutionQuote {
  price: number
  /** Seconds since the Pyth feed published this price. */
  ageSec: number
}

/**
 * Pure function: pick the resolution price for an expired market.
 * Fresh on-chain Pyth wins; stale or missing Pyth falls back to
 * CoinGecko; both missing (or both unusable) resolves to null, which
 * the caller turns into PENDING — never a resolution on bad data.
 */
export function selectResolutionPrice(
  pyth: PythResolutionQuote | null,
  coingeckoPrice: number | null,
): { price: number; source: ResolutionSource } | null {
  if (pyth && Number.isFinite(pyth.price) && pyth.price > 0 && pyth.ageSec <= PYTH_STALE_AFTER_SEC) {
    return { price: pyth.price, source: 'pyth' }
  }
  if (coingeckoPrice !== null && Number.isFinite(coingeckoPrice) && coingeckoPrice > 0) {
    return { price: coingeckoPrice, source: 'coingecko' }
  }
  return null
}

/** Pure function: payout per share for a bet side, given the outcome. */
export function payoutPerShare(side: PredOutcome, outcome: PredOutcome): number {
  return side === outcome ? 1 : 0
}

/** Seed markets. Expiries are near-term and inside the hackathon window. */
export function seedPredMarkets(): PredMarketState[] {
  return [
    {
      id: 'sol-75-dec4',
      question: 'SOL above $75 by Fri Dec 4?',
      symbol: 'SOL',
      target: 75,
      expiryMs: Date.UTC(2026, 11, 4, 16, 0, 0),
      yesPrice: 0.42,
      noPrice: 0.58,
      volume: 4820,
      status: 'open',
    },
    {
      id: 'btc-62k-dec8',
      question: 'BTC above $62,000 by Tue Dec 8?',
      symbol: 'BTC',
      target: 62000,
      expiryMs: Date.UTC(2026, 11, 8, 16, 0, 0),
      yesPrice: 0.38,
      noPrice: 0.62,
      volume: 9130,
      status: 'open',
    },
    {
      id: 'eth-1800-dec8',
      question: 'ETH above $1,800 by Tue Dec 8?',
      symbol: 'ETH',
      target: 1800,
      expiryMs: Date.UTC(2026, 11, 8, 16, 0, 0),
      yesPrice: 0.3,
      noPrice: 0.7,
      volume: 6110,
      status: 'open',
    },
    {
      id: 'sol-80-dec8',
      question: 'SOL above $80 by Tue Dec 8?',
      symbol: 'SOL',
      target: 80,
      expiryMs: Date.UTC(2026, 11, 8, 16, 0, 0),
      yesPrice: 0.34,
      noPrice: 0.66,
      volume: 5270,
      status: 'open',
    },
    {
      id: 'jup-026-dec8',
      question: 'JUP above $0.26 by Tue Dec 8?',
      symbol: 'JUP',
      target: 0.26,
      expiryMs: Date.UTC(2026, 11, 8, 16, 0, 0),
      yesPrice: 0.44,
      noPrice: 0.56,
      volume: 2980,
      status: 'open',
    },
    {
      id: 'bonk-25-dec8',
      question: 'BONK above $0.0000025 by Tue Dec 8?',
      symbol: 'BONK',
      target: 0.0000025,
      expiryMs: Date.UTC(2026, 11, 8, 16, 0, 0),
      yesPrice: 0.46,
      noPrice: 0.54,
      volume: 1740,
      status: 'open',
    },
  ]
}
