import { describe, expect, it } from 'vitest'
import {
  VELOCITY_SOL_PERP_MARKET,
  fetchVelocityMarket,
  fetchVelocityMarketLive,
  parseVelocityPerpMarket,
  type VelocityConnectionLike,
} from './velocity'

// REAL bytes: the live Velocity SOL-PERP market account
// FDejXbUrSy6zayBCL5xuk2SXLHZgr8ppfFTLcHbyJorY, read from mainnet RPC
// 4 Dec 2026 (slot 477047524). CoinGecko SOL in the same minute: $68.48.
// The fixture pins the on-chain layout — if Velocity ever changes it,
// this test fails instead of the UI silently showing a wrong price.
// Ground truth for every assertion below comes from the Velocity SDK's
// own Anchor decode of these exact bytes (spike2, scratch-velocity).
const MARKET_FIXTURE_B64 = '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'
// Slot at capture time (fetch1): the market's last_update_slot was
// 477047486, i.e. 38 slots behind — live, not stale.
const FIXTURE_SLOT = 477047524

function fixtureBytes(): Uint8Array {
  const b = Buffer.from(MARKET_FIXTURE_B64, 'base64')
  expect(b.length).toBe(1560)
  return b
}

describe('parseVelocityPerpMarket — real on-chain bytes', () => {
  it('decodes the live SOL-PERP account to the CoinGecko-checked prices', () => {
    const m = parseVelocityPerpMarket(fixtureBytes(), FIXTURE_SLOT, 1796316600)
    expect(m.name).toBe('SOL-PERP')
    expect(m.active).toBe(true)
    expect(m.stale).toBe(false)
    expect(m.slotAge).toBe(38)
    // Reserve (mark) price == Pyth Lazer oracle price to 6 decimals.
    expect(m.markPrice).toBeCloseTo(68.458743, 6)
    expect(m.oraclePrice).toBeCloseTo(68.458744, 6)
    expect(m.markTwap5min).toBeCloseTo(68.429919, 6)
    expect(m.markTwap).toBeCloseTo(67.797363, 6)
    expect(m.bidTwap).toBeCloseTo(67.723227, 6)
    expect(m.askTwap).toBeCloseTo(67.871499, 6)
    // Funding -868250 / 1e9 = -0.086825 % per hour.
    expect(m.fundingPctPerHour).toBeCloseTo(-0.086825, 6)
    expect(m.fundingPeriodSec).toBe(3600)
    expect(m.lastFundingTs).toBe(1796317211)
    expect(m.longSol).toBeCloseTo(835.8, 6)
    expect(m.shortSol).toBeCloseTo(-1245, 6)
    expect(m.openInterestSol).toBeCloseTo(2080.8, 6)
    expect(m.openInterestUsd).toBeCloseTo(2080.8 * 68.458743, 3)
    expect(m.volume24hUsd).toBeCloseTo(73691.003098, 6)
    expect(m.lastTradeTs).toBe(1796316599)
    expect(m.lastUpdateSlot).toBe(477047486)
    expect(m.marketAccount).toBe(VELOCITY_SOL_PERP_MARKET)
  })

  it('marks the market stale when the slot age passes the threshold', () => {
    const m = parseVelocityPerpMarket(fixtureBytes(), FIXTURE_SLOT + 10_000, 1796316600)
    expect(m.stale).toBe(true)
    expect(m.slotAge).toBe(10_038)
  })

  it('rejects a short buffer', () => {
    expect(() => parseVelocityPerpMarket(fixtureBytes().slice(0, 1000), FIXTURE_SLOT)).toThrow('short velocity market account')
  })

  it('rejects a wrong market name', () => {
    const b = Buffer.from(fixtureBytes())
    b.write('BTC-PERP', 424, 'ascii')
    expect(() => parseVelocityPerpMarket(b, FIXTURE_SLOT)).toThrow('unexpected velocity market name')
  })

  it('rejects zero reserves', () => {
    const b = Buffer.from(fixtureBytes())
    b.writeBigUInt64LE(0n, 936)
    b.writeBigUInt64LE(0n, 944)
    expect(() => parseVelocityPerpMarket(b, FIXTURE_SLOT)).toThrow('bad velocity reserves')
  })

  it('rejects a non-active market', () => {
    const b = Buffer.from(fixtureBytes())
    b[642] = 2 // ReduceOnly
    expect(() => parseVelocityPerpMarket(b, FIXTURE_SLOT)).toThrow('not active')
  })
})

function fakeConn(data: Uint8Array | null, slot: number): VelocityConnectionLike {
  return {
    getAccountInfo: async () => (data ? { data } : null),
    getSlot: async () => slot,
  }
}

describe('fetchVelocityMarket', () => {
  it('returns the parsed market from a fake connection', async () => {
    const m = await fetchVelocityMarket(fakeConn(fixtureBytes(), FIXTURE_SLOT), 1796316600)
    expect(m).not.toBeNull()
    expect(m!.markPrice).toBeCloseTo(68.458743, 6)
  })

  it('returns null when the account is missing', async () => {
    await expect(fetchVelocityMarket(fakeConn(null, FIXTURE_SLOT))).resolves.toBeNull()
  })

  it('returns null when the account is unparseable', async () => {
    const bad = Buffer.from(fixtureBytes())
    bad[642] = 4 // Delisted
    await expect(fetchVelocityMarket(fakeConn(bad, FIXTURE_SLOT))).resolves.toBeNull()
  })
})

describe('fetchVelocityMarketLive', () => {
  it('falls back to the second endpoint when the first throws', async () => {
    const calls: string[] = []
    const { market, endpoint } = await fetchVelocityMarketLive(1796316600, (url) => {
      calls.push(url)
      if (calls.length === 1) throw new Error('403 from first endpoint')
      return fakeConn(fixtureBytes(), FIXTURE_SLOT)
    })
    expect(market).not.toBeNull()
    expect(market!.name).toBe('SOL-PERP')
    expect(calls.length).toBe(2)
    expect(endpoint).toBe(calls[1])
  })

  it('throws when every endpoint fails', async () => {
    await expect(
      fetchVelocityMarketLive(1796316600, () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
  })
})
