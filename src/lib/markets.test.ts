// Unit tests for market definitions + formatting (src/lib/markets.ts).
import { describe, expect, it } from 'vitest'
import { MARKETS, STARTING_BALANCE, fmtPrice, fmtSigned, fmtUsd } from './markets'

describe('MARKETS', () => {
  it('lists 5 markets with the verified CoinGecko ids', () => {
    expect(MARKETS.map((m) => m.symbol)).toEqual(['SOL', 'BTC', 'ETH', 'JUP', 'BONK'])
    // JUP must be jupiter-exchange-solana — the id "jupiter" is a different token.
    expect(MARKETS.find((m) => m.symbol === 'JUP')?.coingeckoId).toBe('jupiter-exchange-solana')
    expect(MARKETS.find((m) => m.symbol === 'SOL')?.coingeckoId).toBe('solana')
  })
  it('starting balance is $10,000 play money', () => {
    expect(STARTING_BALANCE).toBe(10000)
  })
})

describe('fmtPrice', () => {
  it('respects per-market decimals', () => {
    expect(fmtPrice('BTC', 52852.4)).toBe('52,852')
    expect(fmtPrice('SOL', 63.062)).toBe('63.06')
    expect(fmtPrice('JUP', 0.24167)).toBe('0.2417')
  })
  it('formats zero as "0"', () => {
    expect(fmtPrice('SOL', 0)).toBe('0')
  })
})

describe('fmtUsd / fmtSigned', () => {
  it('formats dollars with two decimals and a sign', () => {
    expect(fmtUsd(1234.5)).toBe('$1,234.50')
    expect(fmtUsd(-50)).toBe('-$50.00')
    expect(fmtUsd(0)).toBe('$0.00')
  })
  it('fmtSigned always shows + or -', () => {
    expect(fmtSigned(12.3)).toBe('+$12.30')
    expect(fmtSigned(-12.3)).toBe('-$12.30')
  })
})
