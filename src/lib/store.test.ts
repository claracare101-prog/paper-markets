// Unit tests for the perp math in src/lib/store.ts.
// Run: npm test
import { describe, expect, it } from 'vitest'
import { liqPrice, openFee, resetAccount, saveAccount, loadAccount, uid, unrealizedPnl } from './store'
import type { Position } from './store'

function pos(partial: Partial<Position>): Position {
  return {
    id: 'p1', symbol: 'SOL', side: 'long', entry: 100, leverage: 5,
    margin: 100, notional: 500, openedAt: 0, ...partial,
  }
}

describe('liqPrice', () => {
  it('long 5x at $100 liquidates just above $80 (maintenance 0.5%)', () => {
    // 100 * (1 - 1/5 + 0.005) = 80.5
    expect(liqPrice(100, 'long', 5)).toBeCloseTo(80.5, 10)
  })
  it('short 5x at $100 liquidates just below $120', () => {
    // 100 * (1 + 1/5 - 0.005) = 119.5
    expect(liqPrice(100, 'short', 5)).toBeCloseTo(119.5, 10)
  })
  it('higher leverage liquidates closer to entry', () => {
    expect(liqPrice(100, 'long', 20)).toBeGreaterThan(liqPrice(100, 'long', 5))
    expect(liqPrice(100, 'long', 20)).toBeCloseTo(95.5, 10)
  })
  it('1x long never liquidates above $0.50 on a $100 entry', () => {
    expect(liqPrice(100, 'long', 1)).toBeCloseTo(0.5, 10)
  })
})

describe('unrealizedPnl', () => {
  it('long gains when price rises: +10% on $500 notional = +$50', () => {
    expect(unrealizedPnl(pos({}), 110)).toBeCloseTo(50, 10)
  })
  it('long loses when price falls', () => {
    expect(unrealizedPnl(pos({}), 90)).toBeCloseTo(-50, 10)
  })
  it('short gains when price falls', () => {
    expect(unrealizedPnl(pos({ side: 'short' }), 90)).toBeCloseTo(50, 10)
  })
  it('short loses when price rises', () => {
    expect(unrealizedPnl(pos({ side: 'short' }), 110)).toBeCloseTo(-50, 10)
  })
  it('PnL is zero at entry', () => {
    expect(unrealizedPnl(pos({}), 100)).toBeCloseTo(0, 10)
  })
  it('a -20% move on a 5x long wipes the $100 margin', () => {
    expect(unrealizedPnl(pos({}), 80)).toBeCloseTo(-100, 10)
  })
})

describe('openFee', () => {
  it('charges 0.06% of notional', () => {
    expect(openFee(500)).toBeCloseTo(0.3, 10)
    expect(openFee(10000)).toBeCloseTo(6, 10)
    expect(openFee(0)).toBe(0)
  })
})

describe('uid', () => {
  it('returns distinct ids', () => {
    const ids = new Set(Array.from({ length: 100 }, () => uid()))
    expect(ids.size).toBe(100)
  })
})

describe('account persistence (localStorage stub)', () => {
  it('round-trips through save/load and reset restores $10,000', () => {
    const store = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v) },
        removeItem: (k: string) => { store.delete(k) },
      },
      configurable: true,
    })
    const fresh = resetAccount()
    expect(fresh.balance).toBe(10000)
    expect(fresh.positions).toEqual([])
    saveAccount({ ...fresh, balance: 9500 })
    expect(loadAccount().balance).toBe(9500)
    expect(resetAccount().balance).toBe(10000)
  })
})
