// Unit tests for prediction-market resolution (src/lib/resolution.ts).
import { describe, expect, it } from 'vitest'
import { payoutPerShare, resolveMarket, seedPredMarkets, selectResolutionPrice } from './resolution'
import type { PredMarketDef } from './resolution'

const market: PredMarketDef = {
  id: 't1', question: 'SOL above $75?', symbol: 'SOL', target: 75,
  expiryMs: 0, yesPrice: 0.42, noPrice: 0.58, volume: 100,
}

describe('resolveMarket', () => {
  it('YES wins when price is above target', () => {
    expect(resolveMarket(market, 75.01)).toBe('YES')
    expect(resolveMarket(market, 200)).toBe('YES')
  })
  it('NO wins when price is below target', () => {
    expect(resolveMarket(market, 74.99)).toBe('NO')
    expect(resolveMarket(market, 10)).toBe('NO')
  })
  it('exactly at target resolves NO — the "above" bar was not cleared', () => {
    expect(resolveMarket(market, 75)).toBe('NO')
  })
  it('is deterministic: same inputs, same outcome', () => {
    expect(resolveMarket(market, 80)).toBe(resolveMarket(market, 80))
  })
})

describe('payoutPerShare', () => {
  it('winning side pays $1.00, losing side pays $0', () => {
    expect(payoutPerShare('YES', 'YES')).toBe(1)
    expect(payoutPerShare('NO', 'NO')).toBe(1)
    expect(payoutPerShare('YES', 'NO')).toBe(0)
    expect(payoutPerShare('NO', 'YES')).toBe(0)
  })
})

describe('selectResolutionPrice — Pyth on-chain first, CoinGecko fallback', () => {
  it('fresh Pyth wins over CoinGecko', () => {
    expect(selectResolutionPrice({ price: 68.73, ageSec: 15 }, 68.5)).toEqual({ price: 68.73, source: 'pyth' })
  })
  it('Pyth exactly at the staleness boundary still wins', () => {
    expect(selectResolutionPrice({ price: 68.73, ageSec: 120 }, 68.5)).toEqual({ price: 68.73, source: 'pyth' })
  })
  it('stale Pyth (BONK: no live updater) falls back to CoinGecko', () => {
    expect(selectResolutionPrice({ price: 0.00000238, ageSec: 16 * 86400 }, 0.00000209)).toEqual({
      price: 0.00000209,
      source: 'coingecko',
    })
  })
  it('stale Pyth one second past the boundary falls back', () => {
    expect(selectResolutionPrice({ price: 68.73, ageSec: 121 }, 68.5)).toEqual({ price: 68.5, source: 'coingecko' })
  })
  it('missing Pyth falls back to CoinGecko', () => {
    expect(selectResolutionPrice(null, 68.5)).toEqual({ price: 68.5, source: 'coingecko' })
  })
  it('a non-positive Pyth price is ignored', () => {
    expect(selectResolutionPrice({ price: 0, ageSec: 5 }, 68.5)).toEqual({ price: 68.5, source: 'coingecko' })
  })
  it('both missing returns null — the market stays PENDING', () => {
    expect(selectResolutionPrice(null, null)).toBeNull()
    expect(selectResolutionPrice({ price: 68.73, ageSec: 9999 }, null)).toBeNull()
  })
  it('a fresh Pyth price cannot flip an outcome the target is far from', () => {
    // Seeded targets sit 9–20% from live prices; the Pyth-vs-CoinGecko
    // gap is ~0.05%, so source choice cannot change any seeded outcome.
    // SOL $75 target vs live ~$68.7: both sources resolve NO.
    const live = selectResolutionPrice({ price: 68.73, ageSec: 15 }, 68.5)!
    const cg = selectResolutionPrice(null, 68.5)!
    expect(resolveMarket(market, live.price)).toBe('NO')
    expect(resolveMarket(market, cg.price)).toBe('NO')
  })
})

describe('seedPredMarkets', () => {
  it('seeds 6 markets with yes+no prices summing to 1', () => {
    const markets = seedPredMarkets()
    expect(markets).toHaveLength(6)
    for (const m of markets) {
      expect(m.yesPrice + m.noPrice).toBeCloseTo(1, 10)
      expect(m.yesPrice).toBeGreaterThan(0)
      expect(m.yesPrice).toBeLessThan(1)
      expect(m.status).toBe('open')
      expect(m.target).toBeGreaterThan(0)
    }
  })
  it('every seed market is a known symbol', () => {
    for (const m of seedPredMarkets()) {
      expect(['SOL', 'BTC', 'ETH', 'JUP', 'BONK']).toContain(m.symbol)
    }
  })
})
