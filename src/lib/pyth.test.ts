import { describe, expect, it } from 'vitest'
import { PublicKey } from '@solana/web3.js'
import {
  PYTH_FEED_ACCOUNTS,
  PYTH_RPC_ENDPOINTS,
  PYTH_STALE_AFTER_SEC,
  fetchPythPrices,
  fetchPythPricesLive,
  formatPythAge,
  isPythStale,
  parsePythPriceUpdate,
  pythAgeSec,
  pythDivergencePct,
  type PythConnectionLike,
} from './pyth'

// REAL bytes: the live SOL/USD pull-oracle account
// 7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE, read from mainnet RPC
// 3 Dec 2026 (slot 477027871). CoinGecko SOL in the same minute: $67.47.
// The fixture pins the on-chain layout — if Pyth ever changes it, this
// test fails instead of the UI silently showing a wrong price.
const SOL_FIXTURE_HEX =
  '22f123639d7ef4cd60314704340deddf371fd42472148f248e9d1a6d1a5eb2ac3acd8b7fd5d6b24301' +
  'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d4b8eef9301000000' +
  '358a250000000000f8ffffff1e90116b000000001d90116b00000000541c898c01000000c2c93200' +
  '000000000cde6e1c0000000000'
const SOL_FEED_ID = PYTH_FEED_ACCOUNTS.SOL.feedId

function fixtureBytes(): Uint8Array {
  const b = Buffer.from(SOL_FIXTURE_HEX, 'hex')
  expect(b.length).toBe(134)
  return b
}

/** Build a synthetic 134-byte feed account (same layout as the fixture). */
function syntheticFeed(feedIdHex: string, priceRaw: bigint, confRaw: bigint, expo: number, publishTime: number): Uint8Array {
  const b = Buffer.alloc(134)
  b.set(Buffer.from(SOL_FIXTURE_HEX.slice(0, 16), 'hex'), 0) // discriminator
  b.set(Buffer.from(feedIdHex, 'hex'), 41)
  b.writeBigInt64LE(priceRaw, 73)
  b.writeBigUInt64LE(confRaw, 81)
  b.writeInt32LE(expo, 89)
  b.writeBigInt64LE(BigInt(publishTime), 93)
  return b
}

describe('parsePythPriceUpdate — real on-chain bytes', () => {
  it('decodes the live SOL account to the CoinGecko-checked price', () => {
    const q = parsePythPriceUpdate(fixtureBytes(), SOL_FEED_ID)
    expect(q.price).toBeCloseTo(67.76917579, 6)
    expect(q.conf).toBeCloseTo(0.02460213, 8)
    expect(q.expo).toBe(-8)
    expect(q.publishTime).toBe(1796313118)
  })

  it('rejects a feed-id mismatch (wrong account for the feed)', () => {
    expect(() => parsePythPriceUpdate(fixtureBytes(), PYTH_FEED_ACCOUNTS.BTC.feedId)).toThrow('feed id mismatch')
  })

  it('rejects a short buffer', () => {
    expect(() => parsePythPriceUpdate(new Uint8Array(40), SOL_FEED_ID)).toThrow('short pyth account')
  })

  it('rejects a zero price instead of rendering it', () => {
    const b = fixtureBytes()
    b.fill(0, 73, 81)
    expect(() => parsePythPriceUpdate(b, SOL_FEED_ID)).toThrow('bad pyth price')
  })

  it('decodes a synthetic stale BONK feed (expo -10, 16-day-old publish)', () => {
    const old = 1796313313 - 16 * 86400
    const b = syntheticFeed(PYTH_FEED_ACCOUNTS.BONK.feedId, 23842n, 20n, -10, old)
    const q = parsePythPriceUpdate(b, PYTH_FEED_ACCOUNTS.BONK.feedId)
    expect(q.price).toBeCloseTo(0.0000023842, 12)
    expect(q.expo).toBe(-10)
    expect(pythAgeSec(q.publishTime, 1796313313)).toBe(16 * 86400)
    expect(isPythStale(pythAgeSec(q.publishTime, 1796313313))).toBe(true)
  })
})

describe('staleness + divergence', () => {
  it('120s is fresh, 121s is stale', () => {
    expect(isPythStale(PYTH_STALE_AFTER_SEC)).toBe(false)
    expect(isPythStale(PYTH_STALE_AFTER_SEC + 1)).toBe(true)
  })

  it('age never goes negative', () => {
    expect(pythAgeSec(1796313313, 1796313300)).toBe(0)
  })

  it('divergence matches the live cross-check (SOL -0.06%)', () => {
    expect(pythDivergencePct(67.7896216, 67.83)).toBeCloseTo(-0.06, 1)
    expect(pythDivergencePct(54544.75, 54560)).toBeCloseTo(-0.03, 1)
    expect(pythDivergencePct(100, 0)).toBeNull()
  })

  it('formats ages for the panel', () => {
    expect(formatPythAge(5)).toBe('5s ago')
    expect(formatPythAge(90)).toBe('1m ago')
    expect(formatPythAge(3600)).toBe('1h ago')
    expect(formatPythAge(16 * 86400)).toBe('16.0d ago')
  })
})

describe('fetchPythPricesLive — RPC fallback order', () => {
  const nowSec = 1796313148 // fixture publishTime (1796313118) + 30s: SOL fresh
  const liveConn: PythConnectionLike = {
    getMultipleAccountsInfo: async () => [{ data: fixtureBytes() }, null, null, null, null],
  }
  const deadConn: PythConnectionLike = {
    getMultipleAccountsInfo: async () => {
      throw new Error('403 Access forbidden')
    },
  }
  const emptyConn: PythConnectionLike = {
    getMultipleAccountsInfo: async () => [null, null, null, null, null],
  }

  it('tries endpoints in order and returns the first that answers', async () => {
    expect(PYTH_RPC_ENDPOINTS[0]).toContain('publicnode')
    const tried: string[] = []
    const { quotes, endpoint } = await fetchPythPricesLive(nowSec, (url) => {
      tried.push(url)
      return url === PYTH_RPC_ENDPOINTS[0] ? deadConn : liveConn
    })
    expect(tried).toEqual([PYTH_RPC_ENDPOINTS[0], PYTH_RPC_ENDPOINTS[1]])
    expect(endpoint).toBe(PYTH_RPC_ENDPOINTS[1])
    expect(quotes.SOL?.price).toBeCloseTo(67.76917579, 6)
  })

  it('skips an endpoint that answers with zero usable quotes', async () => {
    const { endpoint } = await fetchPythPricesLive(nowSec, (url) =>
      url === PYTH_RPC_ENDPOINTS[0] ? emptyConn : liveConn,
    )
    expect(endpoint).toBe(PYTH_RPC_ENDPOINTS[1])
  })

  it('throws only when every endpoint fails', async () => {
    await expect(fetchPythPricesLive(nowSec, () => deadConn)).rejects.toThrow('403 Access forbidden')
  })
})

describe('fetchPythPrices — one RPC call, one bad feed never kills the panel', () => {
  it('returns quotes per symbol, nulls for missing/bad feeds', async () => {
    const nowSec = 1796313148 // fixture publishTime (1796313118) + 30s: SOL fresh
    const seenKeys: PublicKey[][] = []
    const conn: PythConnectionLike = {
      getMultipleAccountsInfo: async (keys: PublicKey[]) => {
        seenKeys.push(keys)
        return [
          { data: fixtureBytes() }, // SOL — live
          null, // BTC — account missing
          { data: syntheticFeed(PYTH_FEED_ACCOUNTS.ETH.feedId, 160748080113n, 154919887n, -8, nowSec - 5) }, // ETH — live
          { data: fixtureBytes() }, // JUP — wrong bytes (SOL feed id) → mismatch → null
          { data: syntheticFeed(PYTH_FEED_ACCOUNTS.BONK.feedId, 23842n, 20n, -10, nowSec - 16 * 86400) }, // BONK — stale
        ]
      },
    }
    const out = await fetchPythPrices(conn, nowSec)
    expect(seenKeys.length).toBe(1)
    expect(seenKeys[0].length).toBe(5)
    expect(out.SOL?.price).toBeCloseTo(67.76917579, 6)
    expect(out.SOL?.stale).toBe(false)
    expect(out.SOL?.feedAccount).toBe(PYTH_FEED_ACCOUNTS.SOL.account)
    expect(out.BTC).toBeNull()
    expect(out.ETH?.price).toBeCloseTo(1607.48080113, 4)
    expect(out.ETH?.ageSec).toBe(5)
    expect(out.JUP).toBeNull()
    expect(out.BONK?.stale).toBe(true)
    expect(out.BONK?.ageSec).toBe(16 * 86400)
  })
})
