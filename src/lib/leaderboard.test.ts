// Unit tests for the wallet-keyed leaderboard (src/lib/leaderboard.ts).
import { describe, expect, it } from 'vitest'
import { recordBoardEntry, shortWallet, winRateOf } from './leaderboard'
import type { AccountState } from './store'

function accountWith(trades: AccountState['trades']): AccountState {
  return {
    balance: 10000, positions: [], trades, predBets: [], copying: null, copiedPositionIds: [],
  }
}

const close = (pnl: number, fee = 0.3) => ({
  id: `t${Math.random()}`, symbol: 'SOL', side: 'long' as const, action: 'CLOSE' as const,
  entry: 60, exit: 63, leverage: 5, margin: 100, pnl, fee, at: Date.now(),
})

describe('winRateOf', () => {
  it('is 0 with no closed trades', () => {
    expect(winRateOf(accountWith([]))).toBe(0)
  })
  it('counts a close as a win only when net PnL (after fee) is > 0', () => {
    // +$10 - $0.30 fee = win; -$5 - $0.30 = loss; +$0.20 - $0.30 = loss (fee eats it)
    const a = accountWith([close(10), close(-5), close(0.2)])
    expect(winRateOf(a)).toBe(33) // 1 of 3
  })
  it('counts liquidations as closed trades (and losses)', () => {
    const liq = { ...close(-100, 0), action: 'LIQUIDATED' as const }
    expect(winRateOf(accountWith([close(10), liq]))).toBe(50)
  })
  it('ignores OPEN trades', () => {
    const open = { ...close(10), action: 'OPEN' as const, pnl: undefined }
    expect(winRateOf(accountWith([open]))).toBe(0)
  })
})

describe('recordBoardEntry', () => {
  it('upserts by wallet and ranks by PnL', () => {
    const store = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v) },
        removeItem: (k: string) => { store.delete(k) },
      },
      configurable: true,
    })
    const a = accountWith([close(10)])
    const b1 = recordBoardEntry('walletAAA', a, 10)
    expect(b1).toHaveLength(1)
    expect(b1[0].trades).toBe(1)
    expect(b1[0].winRate).toBe(100)
    // Same wallet again updates in place, no duplicate row.
    const b2 = recordBoardEntry('walletAAA', accountWith([close(10), close(-5)]), 5)
    expect(b2).toHaveLength(1)
    expect(b2[0].pnl).toBe(5)
    expect(b2[0].trades).toBe(2)
    // Second wallet adds a row.
    const b3 = recordBoardEntry('walletBBB', accountWith([close(50)]), 50)
    expect(b3).toHaveLength(2)
  })
})

describe('shortWallet', () => {
  it('truncates long addresses, leaves short ones alone', () => {
    expect(shortWallet('y5jWZ7rZHFcqmdLuToyo7Vn5USGJP6mBzUtSQ5ZXH3L')).toBe('y5jW…XH3L')
    expect(shortWallet('abc')).toBe('abc')
  })
})
