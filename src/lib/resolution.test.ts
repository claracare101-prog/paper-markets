// Unit tests for prediction-market resolution (src/lib/resolution.ts).
import { describe, expect, it } from 'vitest'
import { payoutPerShare, resolveMarket, seedPredMarkets } from './resolution'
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
