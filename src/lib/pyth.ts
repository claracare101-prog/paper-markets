// Pyth oracle prices, read straight off Solana mainnet — no Hermes, no
// API key, no signing, no funds. Read-only: one getMultipleAccountsInfo
// call for all five feeds.
//
// How this was verified (3 Dec 2026, from this VM):
//   - The Pyth Hermes HTTP API is 401 from here, and the famous legacy
//     SOL/USD account H6ARHf6YXhGYeQfUzQNGk6rDNnLBQKrenN712K4AQJEG is
//     FROZEN (Pyth dev forum: "a price feed account from the legacy
//     version of Pyth, it is not updated anymore" — its last_slot is
//     ~281M, its aggregate price reads 0). Both dead ends are recorded,
//     not retried.
//   - The LIVE feeds are the pull-oracle accounts owned by the Pyth
//     receiver program rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ.
//     Their 134-byte layout was decoded from the real SOL account
//     7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE and cross-checked
//     against CoinGecko in the same minute (SOL $67.79 vs $67.83,
//     BTC $54,544.75 vs $54,560, ETH $1,607.48 vs $1,606.96,
//     JUP $0.22598 vs $0.226078 — all within 0.06%):
//       bytes 0..8    Anchor discriminator
//       bytes 8..40   write_authority (pubkey)
//       byte  40      verification level
//       bytes 41..73  feed id (32 bytes — must match the feed below)
//       bytes 73..81  price, i64 little-endian
//       bytes 81..89  confidence interval, u64 little-endian
//       bytes 89..93  exponent, i32 little-endian (usually -8)
//       bytes 93..101 publish time, i64 unix seconds
//     price_usd = price_raw * 10^exponent, same for confidence.
//   - Feed addresses below are the FRESHEST account per feed id found by
//     getProgramAccounts on the receiver program (SOL's is Marginfi's
//     published SOL_ORACLE_FEED address — same account). Four feeds were
//     seconds old at check time; BONK's pull feed has NO live updater
//     (last publish 16 days before the check), so BONK reads STALE here
//     by design — the UI says so instead of showing a made-up number.
//   - api.mainnet-beta.solana.com answers CORS preflight for the Pages
//     origin (Access-Control-Allow-Origin reflects the origin), so the
//     browser can call it directly.
import { Connection, PublicKey } from '@solana/web3.js'

export const PYTH_RECEIVER_PROGRAM = 'rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ'
export const PYTH_MAINNET_RPC = 'https://api.mainnet-beta.solana.com'
// RPC endpoints tried IN ORDER until one answers with at least one live
// quote (see fetchPythPricesLive). Proven from the browser itself
// 3 Dec 2026 (in-page probe): PublicNode answers 200 from this VM's
// egress; the official api.mainnet-beta.solana.com answers 403
// "Access forbidden" through this egress (it answers 200 direct from
// shell/Node, and its CORS preflight allows the Pages origin — so the
// 403 is the egress IP, not the app). Real users hit these from their
// own IPs, where the official endpoint normally answers; PublicNode
// first makes the panel work even where it does not.
export const PYTH_RPC_ENDPOINTS: string[] = [
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
]
// Pull feeds are re-posted every few seconds while live. Past this age
// the quote is labelled STALE, never silently served as fresh.
export const PYTH_STALE_AFTER_SEC = 120

export interface PythFeedRef {
  /** On-chain price-feed account (owned by the Pyth receiver program). */
  account: string
  /** Pyth feed id, 32 bytes as lowercase hex (no 0x). */
  feedId: string
}

// Verified live 3 Dec 2026 — see the header comment. Do not swap these
// for the legacy H6AR… / GVXR… / JBu1… accounts: those are frozen.
export const PYTH_FEED_ACCOUNTS: Record<string, PythFeedRef> = {
  SOL: {
    account: '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE',
    feedId: 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d',
  },
  BTC: {
    account: 'GJ2bfPSgXcEBWMfuFXicboWqWf75Xy4dESX36ojBciNV',
    feedId: 'e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43',
  },
  ETH: {
    account: '6YhCw6hZwkQQ22MtYeXn7zLwGRKqM1AUCTLkSiMpuuA9',
    feedId: 'ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace',
  },
  JUP: {
    account: '7dbob1psH1iZBS7qPsm3Kwbf5DzSXK8Jyg31CTgTnxH5',
    feedId: '0a0408d619e9380abad35060f9192039ed5042fa6f82301d0e48bb52be830996',
  },
  BONK: {
    account: 'DBE3N8uNjhKPRHfANdwGvCZghWXyLPdqdSbEW2XFwBiX',
    feedId: '72b021217ca3fe68922a19aaf990109cb9d84e9ad004b4d2025ad6f529314419',
  },
}

export interface PythQuote {
  symbol: string
  price: number // USD
  conf: number // USD, ± confidence interval around the price
  expo: number
  publishTime: number // unix seconds, when Pyth published this price
  feedAccount: string
  fetchedAt: number // unix seconds, when this app read the account
  ageSec: number // fetchedAt - publishTime
  stale: boolean // ageSec > PYTH_STALE_AFTER_SEC
}

function hexOf(data: Uint8Array, start: number, end: number): string {
  let out = ''
  for (let i = start; i < end; i++) out += data[i].toString(16).padStart(2, '0')
  return out
}

/**
 * Decode one Pyth pull-oracle price-feed account. Throws on a short
 * buffer, a feed-id mismatch (wrong account), or a non-positive price —
 * a bad feed must fail loudly, never render as a plausible number.
 */
export function parsePythPriceUpdate(
  data: Uint8Array,
  expectedFeedId: string,
): { price: number; conf: number; expo: number; publishTime: number } {
  if (data.length < 101) throw new Error(`short pyth account (${data.length} bytes)`)
  const feedId = hexOf(data, 41, 73)
  if (feedId !== expectedFeedId) throw new Error('pyth feed id mismatch')
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const priceRaw = view.getBigInt64(73, true)
  const confRaw = view.getBigUint64(81, true)
  const expo = view.getInt32(89, true)
  const publishTime = Number(view.getBigInt64(93, true))
  const price = Number(priceRaw) * 10 ** expo
  const conf = Number(confRaw) * 10 ** expo
  if (!Number.isFinite(price) || price <= 0) throw new Error('bad pyth price')
  if (!Number.isFinite(conf) || conf < 0) throw new Error('bad pyth confidence')
  if (!Number.isFinite(publishTime) || publishTime <= 0) throw new Error('bad pyth publish time')
  return { price, conf, expo, publishTime }
}

export function pythAgeSec(publishTime: number, nowSec: number): number {
  return Math.max(0, nowSec - publishTime)
}

export function isPythStale(ageSec: number): boolean {
  return ageSec > PYTH_STALE_AFTER_SEC
}

/** Divergence of the on-chain Pyth price from the paper spot price, in %. */
export function pythDivergencePct(pythPrice: number, paperPrice: number): number | null {
  if (!Number.isFinite(pythPrice) || !Number.isFinite(paperPrice) || paperPrice <= 0) return null
  return ((pythPrice - paperPrice) / paperPrice) * 100
}

export function formatPythAge(ageSec: number): string {
  if (ageSec < 60) return `${ageSec}s ago`
  if (ageSec < 3600) return `${Math.floor(ageSec / 60)}m ago`
  if (ageSec < 86400) return `${Math.floor(ageSec / 3600)}h ago`
  return `${(ageSec / 86400).toFixed(1)}d ago`
}

// Narrow structural type so tests can pass a fake connection without a
// real RPC round-trip. A real web3.js Connection satisfies it.
export interface PythConnectionLike {
  getMultipleAccountsInfo: (keys: PublicKey[]) => Promise<({ data: Uint8Array } | null)[]>
}

/**
 * Read every Pyth feed in ONE RPC call. A feed that is missing
 * or unparseable is skipped (returned as null for that symbol) — one
 * dead feed must never kill the whole panel or the app.
 */
export async function fetchPythPrices(
  conn: PythConnectionLike,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<Record<string, PythQuote | null>> {
  const symbols = Object.keys(PYTH_FEED_ACCOUNTS)
  const keys = symbols.map((s) => new PublicKey(PYTH_FEED_ACCOUNTS[s].account))
  const infos = await conn.getMultipleAccountsInfo(keys)
  const out: Record<string, PythQuote | null> = {}
  symbols.forEach((symbol, i) => {
    const info = infos[i]
    if (!info) {
      out[symbol] = null
      return
    }
    try {
      const ref = PYTH_FEED_ACCOUNTS[symbol]
      const parsed = parsePythPriceUpdate(info.data, ref.feedId)
      const ageSec = pythAgeSec(parsed.publishTime, nowSec)
      out[symbol] = {
        symbol,
        ...parsed,
        feedAccount: ref.account,
        fetchedAt: nowSec,
        ageSec,
        stale: isPythStale(ageSec),
      }
    } catch {
      out[symbol] = null
    }
  })
  return out
}

export function solscanAccountUrl(account: string): string {
  return `https://solscan.io/account/${account}`
}

export interface PythFetchResult {
  quotes: Record<string, PythQuote | null>
  endpoint: string
}

/**
 * App-facing Pyth fetch: try the RPC endpoints in order and return the
 * first one that answers with at least one live quote. An endpoint that
 * throws (403, timeout, CORS) or answers with zero usable quotes is
 * skipped silently — the panel shows which endpoint answered. Throws
 * only when every endpoint failed, in which case the panel shows its
 * retry note and the rest of the app is unaffected.
 */
export async function fetchPythPricesLive(
  nowSec: number = Math.floor(Date.now() / 1000),
  createConn: (url: string) => PythConnectionLike = (url: string) => new Connection(url),
): Promise<PythFetchResult> {
  let lastErr: unknown = new Error('no pyth RPC endpoints configured')
  for (const endpoint of PYTH_RPC_ENDPOINTS) {
    try {
      const quotes = await fetchPythPrices(createConn(endpoint), nowSec)
      if (Object.values(quotes).some((q) => q !== null)) return { quotes, endpoint }
      lastErr = new Error(`no pyth quotes from ${endpoint}`)
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('all pyth RPC endpoints failed')
}
