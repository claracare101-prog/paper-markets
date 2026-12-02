// Price feed — CoinGecko free API, no key required.
// Verified working from this VM (2 Dec 2026). One combined call polls all five
// markets at once so we stay far under the free-tier rate limit (~10-30/min).
// Deliberately NOT used: Jupiter price API (unreachable), Binance (451
// geo-blocked), Pyth Hermes (401). CoinGecko only.
import { MARKETS } from './markets'

export interface PriceTick {
  price: number
  change24h: number
}

export type PriceMap = Record<string, PriceTick>

const SIMPLE_PRICE_URL =
  'https://api.coingecko.com/api/v3/simple/price?ids=' +
  MARKETS.map((m) => m.coingeckoId).join(',') +
  '&vs_currencies=usd&include_24hr_change=true'

export interface Candle {
  time: number // unix seconds
  open: number
  high: number
  low: number
  close: number
}

let lastPrices: PriceMap | null = null

export async function fetchLivePrices(): Promise<PriceMap> {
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
  lastPrices = out
  return out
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
): Promise<Candle[]> {
  const url =
    `https://api.coingecko.com/api/v3/coins/${coingeckoId}/market_chart` +
    `?vs_currency=usd&days=${days}&interval=${days === 1 ? 'hourly' : 'daily'}`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`coingecko chart ${res.status}`)
  const json = (await res.json()) as { prices: [number, number][] }
  const pts = json.prices || []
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
  return candles
}
