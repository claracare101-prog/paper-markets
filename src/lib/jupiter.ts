// Real perp data from Jupiter Perpetuals (read-only, no wallet, no signing).
// Jupiter is a real on-chain perps venue on Solana mainnet. Its public
// API (https://perps-api.jup.ag/v1) is reachable from this VM (verified
// 3 Dec 2026) and returns live perp prices, 24h range/volume and pool
// utilization/borrow rates. PaperMarkets benchmarks its paper prices
// against this real venue — the paper 0.06% open fee even mirrors
// Jupiter's real openFeePercent.
// NOTE: only SOL, ETH and BTC have Jupiter perp markets (JUP/BONK do not).
// Drift's DLOB (dlob.drift.trade) and Phoenix (api.phoenix.trade) are
// UNREACHABLE from this VM (connection failures, verified 3 Dec 2026),
// which is why Jupiter is the live source instead.
export interface JupiterMarket {
  symbol: string
  price: number // Jupiter perp price (USD)
  change24h: number // %
  high24h: number
  low24h: number
  volume24h: number // USD
  longUtilization: number // %
  shortUtilization: number // %
  longBorrowRate: number // % per hour (as reported)
  shortBorrowRate: number // %
  openFee: number // % (0.06 on Jupiter — same as our paper fee)
}

const JUP_MINTS: Record<string, string> = {
  SOL: 'So11111111111111111111111111111111111111112',
  ETH: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
  BTC: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
}

const BASE = 'https://perps-api.jup.ag/v1'

export async function fetchJupiterMarket(symbol: string): Promise<JupiterMarket> {
  const mint = JUP_MINTS[symbol]
  if (!mint) throw new Error(`no Jupiter perp market for ${symbol}`)
  const [statsRes, poolRes] = await Promise.all([
    fetch(`${BASE}/market-stats?mint=${mint}`),
    fetch(`${BASE}/pool-info?mint=${mint}`),
  ])
  if (!statsRes.ok) throw new Error(`jupiter market-stats ${statsRes.status}`)
  if (!poolRes.ok) throw new Error(`jupiter pool-info ${poolRes.status}`)
  const stats = (await statsRes.json()) as {
    price: string
    priceChange24H: string
    priceHigh24H: string
    priceLow24H: string
    volume: string
  }
  const pool = (await poolRes.json()) as {
    longUtilizationPercent: string
    shortUtilizationPercent: string
    longBorrowRatePercent: string
    shortBorrowRatePercent: string
    openFeePercent: string
  }
  const num = (v: string | undefined): number => {
    const n = parseFloat(v ?? '')
    if (!Number.isFinite(n)) throw new Error('bad jupiter number')
    return n
  }
  return {
    symbol,
    price: num(stats.price),
    change24h: num(stats.priceChange24H),
    high24h: num(stats.priceHigh24H),
    low24h: num(stats.priceLow24H),
    volume24h: num(stats.volume),
    longUtilization: num(pool.longUtilizationPercent),
    shortUtilization: num(pool.shortUtilizationPercent),
    longBorrowRate: num(pool.longBorrowRatePercent),
    shortBorrowRate: num(pool.shortBorrowRatePercent),
    openFee: num(pool.openFeePercent),
  }
}

export async function fetchJupiterMarkets(): Promise<Record<string, JupiterMarket>> {
  const out: Record<string, JupiterMarket> = {}
  await Promise.all(
    Object.keys(JUP_MINTS).map(async (symbol) => {
      try {
        out[symbol] = await fetchJupiterMarket(symbol)
      } catch {
        // One market failing must not kill the whole panel.
      }
    }),
  )
  return out
}
