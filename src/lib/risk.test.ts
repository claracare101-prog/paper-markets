// Unit tests for the risk dashboard (src/lib/risk.ts).
// All figures derive from real paper trades — the tests use crafted
// accounts, never seeded "typical trader" numbers.
import { describe, expect, it } from 'vitest'
import { accountRisk, equityCurve, formatHolding, maxDrawdown, pairTrades, positionRisk } from './risk'
import type { AccountState, Trade } from './store'

const trade = (partial: Partial<Trade>): Trade => ({
  id: `t${Math.random()}`, symbol: 'SOL', side: 'long', action: 'OPEN',
  entry: 60, leverage: 5, margin: 100, fee: 0.3, at: 1000, ...partial,
})

function accountWith(trades: Trade[]): AccountState {
  return { balance: 10000, positions: [], trades, predBets: [], copying: null, copiedPositionIds: [] }
}

describe('positionRisk', () => {
  it('long 5x at $100: mark $90 is 11.1% from the $80.50 liquidation', () => {
    const r = positionRisk(
      { id: 'p', symbol: 'SOL', side: 'long', entry: 100, leverage: 5, margin: 100, notional: 500, openedAt: 0 },
      90,
    )
    expect(r.liqPrice).toBeCloseTo(80.5, 10)
    expect(r.liqDistancePct).toBeCloseTo(((90 - 80.5) / 90) * 100, 6)
    expect(r.pnl).toBeCloseTo(-50, 10)
    expect(r.roePct).toBeCloseTo(-50, 10)
  })
  it('short 5x at $100: mark $110 is 7.7% from the $119.50 liquidation', () => {
    const r = positionRisk(
      { id: 'p', symbol: 'SOL', side: 'short', entry: 100, leverage: 5, margin: 100, notional: 500, openedAt: 0 },
      110,
    )
    expect(r.liqPrice).toBeCloseTo(119.5, 10)
    expect(r.liqDistancePct).toBeCloseTo(((119.5 - 110) / 110) * 100, 6)
    expect(r.pnl).toBeCloseTo(-50, 10)
  })
  it('distance is 0 exactly at liquidation', () => {
    const r = positionRisk(
      { id: 'p', symbol: 'SOL', side: 'long', entry: 100, leverage: 5, margin: 100, notional: 500, openedAt: 0 },
      80.5,
    )
    expect(r.liqDistancePct).toBeCloseTo(0, 6)
  })
})

describe('pairTrades', () => {
  it('pairs each close with the earliest unmatched open (FIFO)', () => {
    const pairs = pairTrades([
      trade({ action: 'OPEN', at: 1000 }),
      trade({ action: 'OPEN', at: 2000 }),
      trade({ action: 'CLOSE', at: 5000, pnl: 10 }),
      trade({ action: 'CLOSE', at: 9000, pnl: -4 }),
    ])
    expect(pairs).toHaveLength(2)
    expect(pairs[0].holdingMs).toBe(4000) // 1000 -> 5000
    expect(pairs[1].holdingMs).toBe(7000) // 2000 -> 9000
    expect(pairs[0].netPnl).toBeCloseTo(9.7, 10)
  })
  it('does not pair across different symbols', () => {
    const pairs = pairTrades([
      trade({ action: 'OPEN', symbol: 'SOL', at: 1000 }),
      trade({ action: 'CLOSE', symbol: 'BTC', at: 5000, pnl: 10 }),
    ])
    expect(pairs).toHaveLength(0)
  })
  it('pairs liquidations like closes', () => {
    const pairs = pairTrades([
      trade({ action: 'OPEN', at: 1000 }),
      trade({ action: 'LIQUIDATED', at: 3000, pnl: -100, fee: 0 }),
    ])
    expect(pairs).toHaveLength(1)
    expect(pairs[0].netPnl).toBe(-100)
  })
})

describe('maxDrawdown', () => {
  it('measures the largest peak-to-trough fall', () => {
    const dd = maxDrawdown([
      { at: 0, equity: 10000 },
      { at: 1, equity: 11000 },
      { at: 2, equity: 9900 }, // -1100 from 11000 peak = -10%
      { at: 3, equity: 10500 },
    ])
    expect(dd.usd).toBeCloseTo(1100, 10)
    expect(dd.pct).toBeCloseTo(10, 10)
  })
  it('is zero on a monotonically rising curve', () => {
    expect(maxDrawdown([
      { at: 0, equity: 10000 },
      { at: 1, equity: 10100 },
    ])).toEqual({ usd: 0, pct: 0 })
  })
})

describe('accountRisk', () => {
  it('computes win rate, averages and profit factor from closed trades', () => {
    const a = accountWith([
      trade({ action: 'OPEN', at: 1000 }),
      trade({ action: 'CLOSE', at: 2000, pnl: 10, fee: 0.3 }), // net +9.7
      trade({ action: 'OPEN', at: 3000 }),
      trade({ action: 'CLOSE', at: 4000, pnl: -4, fee: 0.3 }), // net -4.3
      trade({ action: 'OPEN', at: 5000 }),
      trade({ action: 'CLOSE', at: 9000, pnl: 20, fee: 0.3 }), // net +19.7
    ])
    const r = accountRisk(a, 10025.1)
    expect(r.closedCount).toBe(3)
    expect(r.wins).toBe(2)
    expect(r.losses).toBe(1)
    expect(r.winRatePct).toBeCloseTo(66.67, 1)
    expect(r.realizedPnlNet).toBeCloseTo(9.7 - 4.3 + 19.7, 6)
    expect(r.avgWin).toBeCloseTo((9.7 + 19.7) / 2, 6)
    expect(r.avgLoss).toBeCloseTo(-4.3, 6)
    expect(r.profitFactor).toBeCloseTo(29.4 / 4.3, 6)
    expect(r.largestWin).toBeCloseTo(19.7, 6)
    expect(r.largestLoss).toBeCloseTo(-4.3, 6)
    expect(r.avgHoldingMs).toBeCloseTo((1000 + 1000 + 4000) / 3, 6)
    expect(r.pairsCount).toBe(3)
    expect(r.totalFeesPaid).toBeCloseTo(6 * 0.3, 10)
  })
  it('returns nulls (not NaN/Infinity) with no closed trades', () => {
    const r = accountRisk(accountWith([]), 10000)
    expect(r.closedCount).toBe(0)
    expect(r.winRatePct).toBe(0)
    expect(r.avgWin).toBeNull()
    expect(r.avgLoss).toBeNull()
    expect(r.profitFactor).toBeNull()
    expect(r.largestWin).toBeNull()
    expect(r.avgHoldingMs).toBeNull()
    expect(r.maxDrawdownPct).toBe(0)
  })
  it('equity curve starts at $10,000 and ends at current equity', () => {
    const a = accountWith([
      trade({ action: 'OPEN', at: 1000 }),
      trade({ action: 'CLOSE', at: 2000, pnl: 10, fee: 0 }),
    ])
    const curve = equityCurve(a, 10050)
    expect(curve[0].equity).toBe(10000)
    expect(curve[curve.length - 1].equity).toBe(10050)
    expect(curve[1].equity).toBe(10010)
  })
})

describe('formatHolding', () => {
  it('formats seconds, minutes, hours, days', () => {
    expect(formatHolding(null)).toBe('—')
    expect(formatHolding(20000)).toBe('20s')
    expect(formatHolding(45 * 60000)).toBe('45m')
    expect(formatHolding((3 * 60 + 12) * 60000)).toBe('3h 12m')
    expect(formatHolding(3 * 86400000)).toBe('3d 0h')
  })
})
