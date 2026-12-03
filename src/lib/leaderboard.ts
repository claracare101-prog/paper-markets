// Wallet-keyed leaderboard (real traders).
// The old board was eight seeded personas presented as if they were real
// traders. That is fake social proof. The real board is now keyed by wallet
// address: when a wallet is connected, this browser's paper account is
// recorded under that wallet key (PnL, trades, win rate) and ranked against
// other wallet-keyed entries stored locally. Seeded personas still exist
// for copy trading, but they live in a separate section labelled
// "Simulated traders" and are never mixed into the real board.
// NOTE: this is a client-side board (localStorage) — entries are only the
// wallets that have traded in this browser. That limitation is stated in
// the UI instead of being hidden behind fake names.
import type { AccountState } from './store'

export interface BoardEntry {
  wallet: string // full base58 address (display is truncated in the UI)
  pnl: number // total paper PnL (realized + unrealized at record time)
  trades: number // closed trades
  winRate: number // % of closed trades with net PnL > 0
  updatedAt: number
}

const KEY = 'papermarkets-board-v1'

export function loadBoard(): BoardEntry[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as BoardEntry[]
    if (!Array.isArray(parsed)) return []
    return parsed.filter((e) => typeof e.wallet === 'string' && typeof e.pnl === 'number')
  } catch {
    return []
  }
}

export function saveBoard(entries: BoardEntry[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries))
  } catch {
    // storage unavailable — board just doesn't persist
  }
}

/** Win rate from closed trades: a close counts as a win when net PnL > 0. */
export function winRateOf(account: AccountState): number {
  const closed = account.trades.filter((t) => t.action === 'CLOSE' || t.action === 'LIQUIDATED')
  if (closed.length === 0) return 0
  const wins = closed.filter((t) => (t.pnl ?? 0) - t.fee > 0).length
  return Math.round((wins / closed.length) * 100)
}

/** Upsert this wallet's entry from the current paper account. Returns the new board. */
export function recordBoardEntry(
  wallet: string,
  account: AccountState,
  totalPnl: number,
): BoardEntry[] {
  const board = loadBoard()
  const closed = account.trades.filter((t) => t.action === 'CLOSE' || t.action === 'LIQUIDATED')
  const entry: BoardEntry = {
    wallet,
    pnl: totalPnl,
    trades: closed.length,
    winRate: winRateOf(account),
    updatedAt: Date.now(),
  }
  const idx = board.findIndex((e) => e.wallet === wallet)
  if (idx >= 0) board[idx] = entry
  else board.push(entry)
  saveBoard(board)
  return board
}

export function shortWallet(wallet: string): string {
  return wallet.length > 8 ? `${wallet.slice(0, 4)}…${wallet.slice(-4)}` : wallet
}
