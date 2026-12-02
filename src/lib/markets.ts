// Market definitions. CoinGecko ids verified live from this VM on 2 Dec 2026:
// NOTE: the JUP token id is "jupiter-exchange-solana" — the id "jupiter" is a
// different, unrelated token ($0.0001) and must NOT be used.
export interface MarketDef {
  symbol: string
  name: string
  coingeckoId: string
  decimals: number
  maxLeverage: number
}

export const MARKETS: MarketDef[] = [
  { symbol: 'SOL', name: 'Solana', coingeckoId: 'solana', decimals: 2, maxLeverage: 20 },
  { symbol: 'BTC', name: 'Bitcoin', coingeckoId: 'bitcoin', decimals: 0, maxLeverage: 20 },
  { symbol: 'ETH', name: 'Ethereum', coingeckoId: 'ethereum', decimals: 2, maxLeverage: 20 },
  { symbol: 'JUP', name: 'Jupiter', coingeckoId: 'jupiter-exchange-solana', decimals: 4, maxLeverage: 10 },
  { symbol: 'BONK', name: 'Bonk', coingeckoId: 'bonk', decimals: 8, maxLeverage: 10 },
]

export const STARTING_BALANCE = 10000
export const TAKER_FEE_RATE = 0.0006 // 0.06% of notional, per open / per close
export const MAINTENANCE_MARGIN_RATE = 0.005 // 0.5% — liquidation when margin left hits this

export function fmtPrice(symbol: string, price: number): string {
  const m = MARKETS.find((x) => x.symbol === symbol)
  const d = m ? m.decimals : 2
  if (price === 0) return '0'
  return price.toLocaleString('en-US', {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  })
}

export function fmtUsd(n: number): string {
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n)
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export function fmtSigned(n: number): string {
  return `${n >= 0 ? '+' : ''}${fmtUsd(n)}`
}
