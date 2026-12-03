// Unit tests for the price-feed fallback chain (src/lib/prices.ts):
// CoinGecko -> CoinPaprika -> build-time snapshot. The snapshot must
// always answer, so the chart never ends up with "Chart unavailable".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SNAPSHOT = {
  fetchedAt: '2026-12-03T12:00:00.000Z',
  source: 'snapshot',
  prices: {
    SOL: { price: 63, change24h: 1.5 },
    BTC: { price: 52000, change24h: -2 },
    ETH: { price: 1500, change24h: 0.5 },
    JUP: { price: 0.24, change24h: 3 },
    BONK: { price: 0.0000021, change24h: -1 },
  },
  candles: {
    SOL: {
      '1': [
        { time: 1700000000, open: 60, high: 64, low: 59, close: 63 },
        { time: 1700003600, open: 63, high: 65, low: 62, close: 64 },
      ],
    },
  },
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchLivePrices', () => {
  it('uses CoinGecko when it answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('data/snapshot.json')) return jsonResponse(SNAPSHOT)
      return jsonResponse({
        solana: { usd: 64, usd_24h_change: 2 },
        bitcoin: { usd: 53000, usd_24h_change: -1 },
        ethereum: { usd: 1510, usd_24h_change: 0 },
        'jupiter-exchange-solana': { usd: 0.25, usd_24h_change: 1 },
        bonk: { usd: 0.0000022, usd_24h_change: 0 },
      })
    }))
    const { fetchLivePrices } = await import('./prices')
    const { prices, source } = await fetchLivePrices()
    expect(source).toBe('coingecko')
    expect(prices.SOL.price).toBe(64)
    expect(prices.JUP.price).toBe(0.25)
  })

  it('falls back to CoinPaprika when CoinGecko rate-limits (429)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('data/snapshot.json')) return jsonResponse(SNAPSHOT)
      if (url.includes('coingecko')) return new Response('rate limited', { status: 429 })
      // CoinPaprika per-coin tickers
      return jsonResponse({ quotes: { USD: { price: 62.5, percent_change_24h: 1.1 } } })
    }))
    const { fetchLivePrices } = await import('./prices')
    const { prices, source } = await fetchLivePrices()
    expect(source).toBe('coinpaprika')
    expect(prices.SOL.price).toBe(62.5)
  })

  it('falls back to the build-time snapshot when both live sources fail', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('data/snapshot.json')) return jsonResponse(SNAPSHOT)
      throw new Error('network down')
    }))
    const { fetchLivePrices } = await import('./prices')
    const { prices, source } = await fetchLivePrices()
    expect(source).toBe('snapshot')
    expect(prices.SOL.price).toBe(63)
    expect(prices.BTC.price).toBe(52000)
  })

  it('throws only when even the snapshot is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down') }))
    const { fetchLivePrices } = await import('./prices')
    await expect(fetchLivePrices()).rejects.toThrow('all price sources unavailable')
  })
})

describe('fetchCandles', () => {
  it('returns live candles from CoinGecko market_chart', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('data/snapshot.json')) return jsonResponse(SNAPSHOT)
      return jsonResponse({
        prices: [
          [1700000000000, 60],
          [1700003600000, 63],
          [1700007200000, 61],
        ],
      })
    }))
    const { fetchCandles } = await import('./prices')
    const { candles, source } = await fetchCandles('solana', 1)
    expect(source).toBe('coingecko')
    expect(candles).toHaveLength(2)
    expect(candles[0]).toEqual({ time: 1700003600, open: 60, high: 63, low: 60, close: 63 })
  })

  it('falls back to snapshot candles when CoinGecko fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('data/snapshot.json')) return jsonResponse(SNAPSHOT)
      throw new Error('network down')
    }))
    const { fetchCandles } = await import('./prices')
    const { candles, source } = await fetchCandles('solana', 1)
    expect(source).toBe('snapshot')
    expect(candles).toHaveLength(2)
    expect(candles[0].close).toBe(63)
  })
})

describe('loadSnapshot', () => {
  it('returns null (not a throw) when the snapshot file is missing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not found', { status: 404 })))
    const { loadSnapshot } = await import('./prices')
    await expect(loadSnapshot()).resolves.toBeNull()
  })
})
