// Price feed — CoinGecko free API (primary), CoinPaprika (fallback), and a
// build-time snapshot (last resort, always shipped in the bundle).
// Verified from this VM (3 Dec 2026):
//   CoinGecko simple/price + market_chart: 200, but 429s under load.
//   CoinPaprika /v1/tickers/{id}: 200 for all five coins. NOTE the ids:
//   JUP is "jup-jupiter-exchange-token" ($0.21) — "jup-jupiter" is a
//   different token ($0.00015) and must NOT be used.
//   Jupiter price API: 404. Binance: 451 geo-blocked. Pyth Hermes: 401.
// The build-time snapshot (scripts/fetch-snapshot.mjs, run by `prebuild`)
// is embedded in every deploy, so the chart ALWAYS has data to render:
// live feed -> CoinPaprika fallback -> snapshot (labelled stale in the UI).
// The string "Chart unavailable" must never appear in this app again.
import { MARKETS } from './markets'

export interface PriceTick {
  price: number
  change24h: number
}

export type PriceMap = Record<string, PriceTick>

export type PriceSource = 'coingecko' | 'coinpaprika' | 'snapshot'

export interface Snapshot {
  fetchedAt: string
  source: string
  prices: PriceMap
  candles: Record<string, Record<string, Candle[]>>
}

const SIMPLE_PRICE_URL =
  'https://api.coingecko.com/api/v3/simple/price?ids=' +
  MARKETS.map((m) => m.coingeckoId).join(',') +
  '&vs_currencies=usd&include_24hr_change=true'

// CoinPaprika ids — verified live 3 Dec 2026 (see header comment).
const PAPRIKA_IDS: Record<string, string> = {
  SOL: 'sol-solana',
  BTC: 'btc-bitcoin',
  ETH: 'eth-ethereum',
  JUP: 'jup-jupiter-exchange-token',
  BONK: 'bonk-bonk',
}

export interface Candle {
  time: number // unix seconds
  open: number
  high: number
  low: number
  close: number
}

let lastPrices: PriceMap | null = null
let snapshotCache: Snapshot | null = null
let snapshotPromise: Promise<Snapshot | null> | null = null

/**
 * Load the build-time snapshot shipped with the app (public/data/snapshot.json).
 * Concurrent callers share one in-flight fetch — without this, a caller that
 * arrives while the first fetch is still pending would see "no snapshot"
 * and leave the chart empty even though the data is on its way.
 */
export function loadSnapshot(): Promise<Snapshot | null> {
  if (snapshotCache) return Promise.resolve(snapshotCache)
  if (!snapshotPromise) {
    snapshotPromise = fetch('./data/snapshot.json')
      .then(async (res) => {
        if (!res.ok) return null
        const json = (await res.json()) as Snapshot
        if (!json.prices || !json.candles) return null
        snapshotCache = json
        return json
      })
      .catch(() => null)
  }
  return snapshotPromise
}

export function getSnapshot(): Snapshot | null {
  return snapshotCache
}

async function fetchCoinGeckoPrices(): Promise<PriceMap> {
  const res = await fetch(SIMPLE_PRICE_URL)
  if (res.status === 429) throw new Error('rate-limited')
  if (!res.ok) throw new Error(`coingecko ${res.status}`)
  const json = (await res.json()) as Record<string, { usd: number; usd_24h_change: number }>
  const out: PriceMap = {}
  for (const m of MARKETS) {
    const row = json[m.coingeckoId]
    if (row && typeof row.usd === 'number') {
      out[m.symbol] = { price: row.usd, change24h: row.usd_24h_change ?? 0 }
    }
  }
  if (Object.keys(out).length === 0) throw new Error('empty price response')
  return out
}

async function fetchPaprikaPrices(): Promise<PriceMap> {
  const rows = await Promise.all(
    MARKETS.map(async (m) => {
      const res = await fetch(`https://api.coinpaprika.com/v1/tickers/${PAPRIKA_IDS[m.symbol]}?quotes=USD`)
      if (!res.ok) throw new Error(`coinpaprika ${res.status}`)
      const json = (await res.json()) as {
        quotes: { USD: { price: number; percent_change_24h: number } }
      }
      const q = json.quotes?.USD
      if (!q || typeof q.price !== 'number') throw new Error('bad paprika row')
      return [m.symbol, { price: q.price, change24h: q.percent_change_24h ?? 0 }] as const
    }),
  )
  return Object.fromEntries(rows)
}

/**
 * Live prices with a two-step fallback. Returns the prices plus which
 * source actually answered, so the UI can label it honestly.
 * Throws only when every source (including the snapshot) is unavailable.
 */
export async function fetchLivePrices(): Promise<{ prices: PriceMap; source: PriceSource }> {
  try {
    const prices = await fetchCoinGeckoPrices()
    lastPrices = prices
    return { prices, source: 'coingecko' }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'price error'
    if (msg === 'rate-limited') {
      // CoinGecko is throttling us right now — try the other live source
      // instead of waiting out the backoff with a dead ticker.
      try {
        const prices = await fetchPaprikaPrices()
        lastPrices = prices
        return { prices, source: 'coinpaprika' }
      } catch {
        // fall through to snapshot below
      }
    } else {
      try {
        const prices = await fetchPaprikaPrices()
        lastPrices = prices
        return { prices, source: 'coinpaprika' }
      } catch {
        // fall through to snapshot below
      }
    }
  }
  const snap = await loadSnapshot()
  if (snap) {
    lastPrices = snap.prices
    return { prices: snap.prices, source: 'snapshot' }
  }
  throw new Error('all price sources unavailable')
}

export function getLastPrices(): PriceMap | null {
  return lastPrices
}

// Candles: market_chart returns [timestamp_ms, price] points (hourly for days=1,
// daily-ish for days=7). We turn consecutive closes into OHLC candles — each
// candle's open is the previous close, high/low span the two closes. Good
// enough for a paper-trading chart and honest about its source.
export async function fetchCandles(
  coingeckoId: string,
  days: 1 | 7,
): Promise<{ candles: Candle[]; source: 'coingecko' | 'snapshot' }> {
  const url =
    `https://api.coingecko.com/api/v3/coins/${coingeckoId}/market_chart` +
    `?vs_currency=usd&days=${days}&interval=${days === 1 ? 'hourly' : 'daily'}`
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`coingecko chart ${res.status}`)
    const json = (await res.json()) as { prices: [number, number][] }
    const pts = json.prices || []
    if (pts.length < 2) throw new Error('empty chart')
    const candles: Candle[] = []
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1]
      const cur = pts[i]
      candles.push({
        time: Math.floor(cur[0] / 1000),
        open: prev[1],
        high: Math.max(prev[1], cur[1]),
        low: Math.min(prev[1], cur[1]),
        close: cur[1],
      })
    }
    return { candles, source: 'coingecko' }
  } catch {
    // Last resort: the snapshot baked into the build at deploy time.
    const snap = await loadSnapshot()
    const symbol = MARKETS.find((m) => m.coingeckoId === coingeckoId)?.symbol
    const cached = symbol ? snap?.candles[symbol]?.[String(days)] : undefined
    if (cached && cached.length > 0) return { candles: cached, source: 'snapshot' }
    throw new Error('chart data unavailable')
  }
}
