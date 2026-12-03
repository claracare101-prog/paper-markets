// Seeded copy-trading personas — SIMULATED traders, not real people.
// They exist so copy trading can be tried instantly. The UI labels them
// "Simulated traders — demo personas" in a section kept separate from the
// wallet-keyed real board (see src/lib/leaderboard.ts). Never present
// these names, win rates or follower counts as real users.
export interface CopyPosition {
  symbol: string
  side: 'long' | 'short'
  leverage: number
  entry: number
  sizePct: number // % of the copier's balance used as margin for this leg
}

export interface CopyTrader {
  id: string
  name: string
  handle: string
  winRate: number // %
  totalPnl: number // play USDC, all-time
  trades: number
  followers: number
  positions: CopyPosition[]
}

export const COPY_TRADERS: CopyTrader[] = [
  {
    id: 't1', name: 'Maya Chen', handle: '@mayatrades', winRate: 68, totalPnl: 48210, trades: 214, followers: 1284,
    positions: [
      { symbol: 'SOL', side: 'long', leverage: 5, entry: 71.2, sizePct: 4 },
      { symbol: 'BTC', side: 'long', leverage: 3, entry: 59850, sizePct: 3 },
    ],
  },
  {
    id: 't2', name: 'Dario Fontaine', handle: '@darioleverage', winRate: 61, totalPnl: 31480, trades: 187, followers: 942,
    positions: [
      { symbol: 'ETH', side: 'short', leverage: 8, entry: 1698, sizePct: 3 },
      { symbol: 'SOL', side: 'long', leverage: 10, entry: 70.4, sizePct: 2 },
    ],
  },
  {
    id: 't3', name: 'Sofia Reyes', handle: '@sofiascalps', winRate: 73, totalPnl: 27930, trades: 342, followers: 2107,
    positions: [{ symbol: 'BONK', side: 'long', leverage: 5, entry: 0.0000021, sizePct: 2 }],
  },
  {
    id: 't4', name: 'Ken Watanabe', handle: '@kenperps', winRate: 57, totalPnl: 19840, trades: 156, followers: 689,
    positions: [
      { symbol: 'BTC', side: 'short', leverage: 4, entry: 60420, sizePct: 4 },
      { symbol: 'JUP', side: 'long', leverage: 3, entry: 0.238, sizePct: 2 },
    ],
  },
  {
    id: 't5', name: 'Aisha Bello', handle: '@aishahodls', winRate: 64, totalPnl: 15260, trades: 98, followers: 513,
    positions: [{ symbol: 'SOL', side: 'long', leverage: 2, entry: 68.9, sizePct: 5 }],
  },
  {
    id: 't6', name: 'Liam O\u2019Connor', handle: '@liamdegen', winRate: 52, totalPnl: 8740, trades: 267, followers: 1108,
    positions: [
      { symbol: 'ETH', side: 'long', leverage: 12, entry: 1655, sizePct: 2 },
      { symbol: 'BONK', side: 'short', leverage: 6, entry: 0.0000022, sizePct: 1 },
    ],
  },
  {
    id: 't7', name: 'Priya Nair', handle: '@priyapnl', winRate: 59, totalPnl: 6210, trades: 121, followers: 376,
    positions: [{ symbol: 'JUP', side: 'long', leverage: 4, entry: 0.24, sizePct: 3 }],
  },
  {
    id: 't8', name: 'Tom Becker', handle: '@tombear', winRate: 44, totalPnl: -3120, trades: 89, followers: 204,
    positions: [{ symbol: 'BTC', side: 'short', leverage: 6, entry: 60110, sizePct: 3 }],
  },
]
