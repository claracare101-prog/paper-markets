// ---------------------------------------------------------------------------
// MARGIN-CALL ALERTS + POSITION HEALTH — the app's ONE alert system.
// An alert fires automatically when an open paper position's liquidation
// distance (from src/lib/risk.ts, live mark price) falls BELOW the user's
// threshold (default 10%). Each position fires at most once per dip:
// while it stays below the threshold it never re-fires, and only after it
// recovers above the threshold can it fire again. Alerts are recorded in
// a persistent history (localStorage) and shown in the terminal.
// Position health reuses the EXACT bands the Positions table already
// colours by: >=20% green, 5–20% yellow, <5% red. No second alert system.
// Everything here derives from real paper positions + live prices —
// nothing is seeded.
// ---------------------------------------------------------------------------

export const DEFAULT_MARGIN_CALL_THRESHOLD_PCT = 10
export const ALERT_THRESHOLD_MIN_PCT = 1
export const ALERT_THRESHOLD_MAX_PCT = 50
export const MAX_ALERT_HISTORY = 50

const THRESHOLD_KEY = 'papermarkets-alert-threshold-v1'
const HISTORY_KEY = 'papermarkets-alert-history-v1'

export type PositionHealth = 'HEALTHY' | 'AT RISK' | 'CRITICAL'

/**
 * Health from liquidation distance, using the same bands the Positions
 * table already colours by (risk.ts / App.tsx): <5% red, <20% yellow,
 * otherwise green. So 20% exactly is HEALTHY and 5% exactly is AT RISK —
 * the boundaries follow the existing colours, not a second set of bands.
 */
export function positionHealth(liqDistancePct: number): PositionHealth {
  if (liqDistancePct < 5) return 'CRITICAL'
  if (liqDistancePct < 20) return 'AT RISK'
  return 'HEALTHY'
}

/** True when the position has crossed below the alert threshold. At exactly the threshold, no alert. */
export function isMarginCall(liqDistancePct: number, thresholdPct: number): boolean {
  return liqDistancePct < thresholdPct
}

/** Clamp a user-entered threshold to 1–50%; anything non-numeric becomes the 10% default. */
export function clampThreshold(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MARGIN_CALL_THRESHOLD_PCT
  return Math.min(ALERT_THRESHOLD_MAX_PCT, Math.max(ALERT_THRESHOLD_MIN_PCT, value))
}

export interface MarginCallAlert {
  id: string
  positionId: string
  symbol: string
  side: 'long' | 'short'
  leverage: number
  /** Liquidation distance (%) at the moment the alert fired. */
  liqDistancePct: number
  /** Threshold (%) in force when the alert fired. */
  thresholdPct: number
  at: number
}

export interface PositionDistance {
  positionId: string
  symbol: string
  side: 'long' | 'short'
  leverage: number
  liqDistancePct: number
}

/**
 * Fresh margin-call alerts for positions below the threshold that have
 * NOT already fired for this dip. `alreadyFired` holds the position ids
 * that fired while below the threshold — pass the set back through
 * pruneFiredIds() on every tick so a recovered position can fire again.
 */
export function newMarginCallAlerts(
  distances: PositionDistance[],
  thresholdPct: number,
  alreadyFired: ReadonlySet<string>,
): MarginCallAlert[] {
  const now = Date.now()
  return distances
    .filter((d) => isMarginCall(d.liqDistancePct, thresholdPct) && !alreadyFired.has(d.positionId))
    .map((d) => ({
      id: `mc-${d.positionId}-${now}`,
      positionId: d.positionId,
      symbol: d.symbol,
      side: d.side,
      leverage: d.leverage,
      liqDistancePct: d.liqDistancePct,
      thresholdPct,
      at: now,
    }))
}

/**
 * Drop fired ids that no longer apply: the position closed, or its
 * distance recovered to (or above) the threshold — either way the next
 * dip below the threshold is a new event and may fire again.
 */
export function pruneFiredIds(
  alreadyFired: ReadonlySet<string>,
  distances: PositionDistance[],
  thresholdPct: number,
): Set<string> {
  const live = new Map(distances.map((d) => [d.positionId, d.liqDistancePct]))
  const next = new Set<string>()
  for (const id of alreadyFired) {
    const dist = live.get(id)
    if (dist !== undefined && dist < thresholdPct) next.add(id)
  }
  return next
}

/** One-line alert text for the banner / toast / history. */
export function formatAlert(a: MarginCallAlert): string {
  return `${a.symbol} ${a.side.toUpperCase()} ${a.leverage}x — liquidation distance ${a.liqDistancePct.toFixed(1)}% (below ${a.thresholdPct}% threshold)`
}

// --- Persistence (same localStorage pattern as leaderboard.ts) -------------

export function loadAlertThreshold(): number {
  try {
    const raw = localStorage.getItem(THRESHOLD_KEY)
    if (raw === null) return DEFAULT_MARGIN_CALL_THRESHOLD_PCT
    return clampThreshold(Number(JSON.parse(raw)))
  } catch {
    return DEFAULT_MARGIN_CALL_THRESHOLD_PCT
  }
}

export function saveAlertThreshold(pct: number): void {
  try {
    localStorage.setItem(THRESHOLD_KEY, JSON.stringify(clampThreshold(pct)))
  } catch {
    // storage unavailable — threshold just doesn't persist
  }
}

export function loadAlertHistory(): MarginCallAlert[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as MarginCallAlert[]
    if (!Array.isArray(parsed)) return []
    return parsed.filter((a) => typeof a.positionId === 'string' && typeof a.liqDistancePct === 'number')
  } catch {
    return []
  }
}

export function saveAlertHistory(alerts: MarginCallAlert[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(alerts.slice(0, MAX_ALERT_HISTORY)))
  } catch {
    // storage unavailable — history just doesn't persist
  }
}

/** Prepend fresh alerts (newest first), capped at 50 entries. */
export function recordAlerts(history: MarginCallAlert[], fresh: MarginCallAlert[]): MarginCallAlert[] {
  return [...fresh, ...history].slice(0, MAX_ALERT_HISTORY)
}
