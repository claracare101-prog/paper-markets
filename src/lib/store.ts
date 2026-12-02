// Paper-account state: positions, trades, prediction bets, balance.
// Everything persists to localStorage so a refresh keeps your paper account.
import { MAINTENANCE_MARGIN_RATE, STARTING_BALANCE, TAKER_FEE_RATE } from './markets'
import type { PredOutcome } from './resolution'

export type Side = 'long' | 'short'

export interface Position {
  id: string
  symbol: string
  side: Side
  entry: number
  leverage: number
  margin: number
  notional: number
  openedAt: number
  copiedFrom?: string
}

export interface Trade {
  id: string
  symbol: string
  side: Side
  action: 'OPEN' | 'CLOSE' | 'LIQUIDATED'
  entry: number
  exit?: number
  leverage: number
  margin: number
  pnl?: number
  fee: number
  at: number
  note?: string
}

export interface PredBet {
  id: string
  marketId: string
  side: PredOutcome
  shares: number
  price: number // price paid per share
  cost: number
  at: number
  paidOut?: boolean
  payout?: number
}

export interface AccountState {
  balance: number
  positions: Position[]
  trades: Trade[]
  predBets: PredBet[]
  copying: string | null // trader id being copied, or null
  copiedPositionIds: string[]
}

const KEY = 'papermarkets-v1'

export function loadAccount(): AccountState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as AccountState
      if (typeof parsed.balance === 'number' && Array.isArray(parsed.positions)) {
        return {
          balance: parsed.balance,
          positions: parsed.positions,
          trades: parsed.trades ?? [],
          predBets: parsed.predBets ?? [],
          copying: parsed.copying ?? null,
          copiedPositionIds: parsed.copiedPositionIds ?? [],
        }
      }
    }
  } catch {
    // corrupted storage — start fresh rather than crash
  }
  return {
    balance: STARTING_BALANCE,
    positions: [],
    trades: [],
    predBets: [],
    copying: null,
    copiedPositionIds: [],
  }
}

export function saveAccount(state: AccountState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // storage full / unavailable — app keeps working in memory
  }
}

export function resetAccount(): AccountState {
  const fresh: AccountState = {
    balance: STARTING_BALANCE,
    positions: [],
    trades: [],
    predBets: [],
    copying: null,
    copiedPositionIds: [],
  }
  saveAccount(fresh)
  return fresh
}

// --- Perp math (isolated margin) -------------------------------------------
export function liqPrice(entry: number, side: Side, leverage: number): number {
  if (side === 'long') return entry * (1 - 1 / leverage + MAINTENANCE_MARGIN_RATE)
  return entry * (1 + 1 / leverage - MAINTENANCE_MARGIN_RATE)
}

export function unrealizedPnl(pos: Position, mark: number): number {
  const ret = pos.side === 'long' ? (mark - pos.entry) / pos.entry : (pos.entry - mark) / pos.entry
  return ret * pos.notional
}

export function openFee(notional: number): number {
  return notional * TAKER_FEE_RATE
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 9) + Date.now().toString(36)
}
