// ---------------------------------------------------------------------------
// RISK DASHBOARD — per-position and per-trader risk, computed ONLY from the
// paper trades that actually happened in this app. No seeded numbers, no
// simulated traders: every figure below derives from AccountState (the
// user's own positions/trades in localStorage) plus the live mark price.
// ---------------------------------------------------------------------------
// Honest limitations, stated in the UI next to the numbers:
//   - Max drawdown is computed from the equity curve at closed-trade
//     points (+ current unrealized PnL). Intra-trade swings between
//     closes are not in the curve, so it is a lower bound on the true
//     drawdown, not an exact one.
//   - Average holding time pairs each CLOSE with the earliest unmatched
//     OPEN of the same symbol/side/leverage (FIFO). Unmatched closes
//     (e.g. from an older account version) are excluded.
// ---------------------------------------------------------------------------
import { STARTING_BALANCE } from './markets'
import type { AccountState, Position, Side, Trade } from './store'
import { liqPrice, unrealizedPnl } from './store'

export interface PositionRisk {
  liqPrice: number
  /** Distance from mark to liquidation, % of mark. <5% is danger zone. */
  liqDistancePct: number
  pnl: number
  roePct: number
}

export function positionRisk(pos: Position, mark: number): PositionRisk {
  const liq = liqPrice(pos.entry, pos.side, pos.leverage)
  const distance =
    pos.side === 'long' ? ((mark - liq) / mark) * 100 : ((liq - mark) / mark) * 100
  const pnl = unrealizedPnl(pos, mark)
  return {
    liqPrice: liq,
    liqDistancePct: distance,
    pnl,
    roePct: pos.margin > 0 ? (pnl / pos.margin) * 100 : 0,
  }
}

/** Net PnL of one closed trade, after the close fee. */
export function netTradePnl(t: Trade): number {
  return (t.pnl ?? 0) - t.fee
}

export function closedTrades(account: AccountState): Trade[] {
  return account.trades.filter((t) => t.action === 'CLOSE' || t.action === 'LIQUIDATED')
}

export interface HoldingPair {
  openAt: number
  closeAt: number
  holdingMs: number
  symbol: string
  side: Side
  netPnl: number
}

/**
 * Pair each close with the earliest unmatched open of the same
 * symbol/side/leverage (FIFO). Liquidations pair the same way.
 */
export function pairTrades(trades: Trade[]): HoldingPair[] {
  const opens: Trade[] = []
  const pairs: HoldingPair[] = []
  const sorted = [...trades].sort((a, b) => a.at - b.at)
  for (const t of sorted) {
    if (t.action === 'OPEN') {
      opens.push(t)
      continue
    }
    if (t.action !== 'CLOSE' && t.action !== 'LIQUIDATED') continue
    const idx = opens.findIndex(
      (o) => o.symbol === t.symbol && o.side === t.side && o.leverage === t.leverage,
    )
    if (idx < 0) continue // unmatched close — excluded, not invented
    const open = opens.splice(idx, 1)[0]
    pairs.push({
      openAt: open.at,
      closeAt: t.at,
      holdingMs: Math.max(0, t.at - open.at),
      symbol: t.symbol,
      side: t.side,
      netPnl: netTradePnl(t),
    })
  }
  return pairs
}

export interface EquityPoint {
  at: number
  equity: number
}

/**
 * Equity curve from closed trades only: start at $10,000, add each close's
 * net PnL at its close time, then append the current equity (realized +
 * unrealized) as the final point. This is the curve max drawdown is
 * measured on — see the header note.
 */
export function equityCurve(account: AccountState, currentEquity: number): EquityPoint[] {
  const closed = [...closedTrades(account)].sort((a, b) => a.at - b.at)
  const points: EquityPoint[] = [{ at: 0, equity: STARTING_BALANCE }]
  let equity = STARTING_BALANCE
  for (const t of closed) {
    equity += netTradePnl(t)
    points.push({ at: t.at, equity })
  }
  points.push({ at: Date.now(), equity: currentEquity })
  return points
}

/** Largest peak-to-trough fall in the equity curve, in $ and % of the peak. */
export function maxDrawdown(points: EquityPoint[]): { usd: number; pct: number } {
  let peak = -Infinity
  let worstUsd = 0
  let worstPct = 0
  for (const p of points) {
    if (p.equity > peak) peak = p.equity
    if (peak > 0) {
      const ddUsd = peak - p.equity
      const ddPct = (ddUsd / peak) * 100
      if (ddUsd > worstUsd) {
        worstUsd = ddUsd
        worstPct = ddPct
      }
    }
  }
  return { usd: worstUsd, pct: worstPct }
}

export interface AccountRisk {
  closedCount: number
  wins: number
  losses: number
  winRatePct: number
  realizedPnlNet: number
  totalFeesPaid: number
  avgWin: number | null
  avgLoss: number | null // negative number (or null when no losses)
  /** Gross wins / gross losses. Null when there are no losing trades. */
  profitFactor: number | null
  largestWin: number | null
  largestLoss: number | null // negative number (or null when no losses)
  maxDrawdownUsd: number
  maxDrawdownPct: number
  avgHoldingMs: number | null
  pairsCount: number
}

export function accountRisk(account: AccountState, currentEquity: number): AccountRisk {
  const closed = closedTrades(account)
  const nets = closed.map(netTradePnl)
  const wins = nets.filter((n) => n > 0)
  const losses = nets.filter((n) => n < 0)
  const grossWin = wins.reduce((s, n) => s + n, 0)
  const grossLoss = losses.reduce((s, n) => s + Math.abs(n), 0)
  const pairs = pairTrades(account.trades)
  const dd = maxDrawdown(equityCurve(account, currentEquity))
  return {
    closedCount: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: closed.length > 0 ? (wins.length / closed.length) * 100 : 0,
    realizedPnlNet: nets.reduce((s, n) => s + n, 0),
    totalFeesPaid: account.trades.reduce((s, t) => s + t.fee, 0),
    avgWin: wins.length > 0 ? grossWin / wins.length : null,
    avgLoss: losses.length > 0 ? -grossLoss / losses.length : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    largestWin: wins.length > 0 ? Math.max(...wins) : null,
    largestLoss: losses.length > 0 ? Math.min(...losses) : null,
    maxDrawdownUsd: dd.usd,
    maxDrawdownPct: dd.pct,
    avgHoldingMs:
      pairs.length > 0 ? pairs.reduce((s, p) => s + p.holdingMs, 0) / pairs.length : null,
    pairsCount: pairs.length,
  }
}

/** Human holding time: "3h 12m", "45m", "20s", or "—" when unknown. */
export function formatHolding(ms: number | null): string {
  if (ms === null) return '—'
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h ${m % 60}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}
