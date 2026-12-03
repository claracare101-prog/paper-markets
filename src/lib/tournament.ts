// ---------------------------------------------------------------------------
// WEEKLY SPRINT — a timed paper-trading tournament. No server, no prizes.
// ---------------------------------------------------------------------------
// Every paper trader in this browser joins automatically — guest accounts
// and connected wallets alike — because every entry is derived from the
// paper trades that actually happened in this app (see recordTournament*).
// There is no real prize and none is promised anywhere in the UI: this is
// play money, and the sprint is a reason to come back and trade better.
//
// Windows are deterministic: sprints are 7 days long, anchored at
// Mon 1 Dec 2026 00:00 UTC, so every visitor sees the same sprint, the
// same countdown, and the same end time. When a sprint ends, its winner
// (best PnL% among traders with at least one closed trade) is archived
// into pastWinners and announced in the UI; the next sprint starts fresh
// with each trader's equity at rollover as their new baseline.
//
// Everything persists to localStorage only — entries are the traders of
// THIS browser, and the UI says so instead of pretending to be global.
// ---------------------------------------------------------------------------

export const TOURNAMENT_LENGTH_MS = 7 * 24 * 60 * 60 * 1000
/** Mon 1 Dec 2026 00:00 UTC — first sprint starts here. */
export const TOURNAMENT_ANCHOR_MS = Date.UTC(2026, 11, 1, 0, 0, 0)

export interface SprintWindow {
  /** e.g. 'sprint-1' — stable across reloads and browsers. */
  id: string
  /** 1-based sprint number. */
  number: number
  startMs: number
  endMs: number
}

export function sprintWindow(nowMs: number): SprintWindow {
  const elapsed = Math.max(0, nowMs - TOURNAMENT_ANCHOR_MS)
  const n = Math.floor(elapsed / TOURNAMENT_LENGTH_MS)
  return {
    id: `sprint-${n + 1}`,
    number: n + 1,
    startMs: TOURNAMENT_ANCHOR_MS + n * TOURNAMENT_LENGTH_MS,
    endMs: TOURNAMENT_ANCHOR_MS + (n + 1) * TOURNAMENT_LENGTH_MS,
  }
}

export function sprintLabel(w: SprintWindow): string {
  const fmt = (ms: number) =>
    new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  return `Weekly Sprint #${w.number} · ${fmt(w.startMs)}–${fmt(w.endMs)} UTC`
}

/** "6d 04:12:33" — days, hours, minutes, seconds left. Never negative. */
export function formatCountdown(remainingMs: number): string {
  const ms = Math.max(0, remainingMs)
  const s = Math.floor(ms / 1000)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d}d ${pad(h)}:${pad(m)}:${pad(sec)}`
}

export interface TournamentEntry {
  /** Wallet address, or 'guest' for the guest paper account. */
  traderId: string
  /** Display label: truncated wallet, or 'Guest (this browser)'. */
  label: string
  /** Equity when this trader first appeared in this sprint — the baseline. */
  startEquity: number
  equity: number
  /** (equity - startEquity) / startEquity * 100. */
  pnlPct: number
  closedTrades: number
  wins: number
  updatedAt: number
}

export interface PastWinner {
  sprintId: string
  sprintLabel: string
  winnerId: string
  winnerLabel: string
  pnlPct: number
  closedTrades: number
  endedAtMs: number
}

export interface TournamentState {
  sprintId: string
  entries: TournamentEntry[]
  pastWinners: PastWinner[]
}

const KEY = 'papermarkets-tournament-v1'

export function emptyTournamentState(sprintId: string): TournamentState {
  return { sprintId, entries: [], pastWinners: [] }
}

export function loadTournament(): TournamentState | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as TournamentState
    if (typeof parsed.sprintId !== 'string' || !Array.isArray(parsed.entries)) return null
    return {
      sprintId: parsed.sprintId,
      entries: parsed.entries.filter((e) => typeof e.traderId === 'string' && typeof e.pnlPct === 'number'),
      pastWinners: Array.isArray(parsed.pastWinners) ? parsed.pastWinners : [],
    }
  } catch {
    return null
  }
}

export function saveTournament(state: TournamentState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // storage unavailable — tournament just doesn't persist
  }
}

/**
 * Upsert one trader's entry from their CURRENT paper equity. The first
 * record in a sprint fixes startEquity; later records only move equity,
 * so pnlPct always measures "since this sprint started" — never cherry-
 * picked. Returns the new entries array (sorted by rank).
 */
export function upsertTournamentEntry(
  entries: TournamentEntry[],
  traderId: string,
  label: string,
  equity: number,
  closedTrades: number,
  wins: number,
): TournamentEntry[] {
  const now = Date.now()
  const idx = entries.findIndex((e) => e.traderId === traderId)
  if (idx >= 0) {
    const prev = entries[idx]
    const startEquity = prev.startEquity > 0 ? prev.startEquity : equity
    const next: TournamentEntry = {
      ...prev,
      label,
      equity,
      pnlPct: startEquity > 0 ? ((equity - startEquity) / startEquity) * 100 : 0,
      closedTrades,
      wins,
      updatedAt: now,
    }
    const out = [...entries]
    out[idx] = next
    return rankTournament(out)
  }
  const startEquity = equity > 0 ? equity : 0
  return rankTournament([
    ...entries,
    { traderId, label, startEquity, equity, pnlPct: 0, closedTrades, wins, updatedAt: now },
  ])
}

/** Rank: best PnL% first; ties break on more closed trades, then more wins. */
export function rankTournament(entries: TournamentEntry[]): TournamentEntry[] {
  return [...entries].sort(
    (a, b) => b.pnlPct - a.pnlPct || b.closedTrades - a.closedTrades || b.wins - a.wins,
  )
}

/**
 * The sprint winner: best PnL% among traders with at least one closed
 * trade. A trader with zero closed trades can sit at 0% on the board but
 * can never "win" a sprint they never traded in.
 */
export function tournamentWinner(entries: TournamentEntry[]): TournamentEntry | null {
  const ranked = rankTournament(entries)
  return ranked.find((e) => e.closedTrades >= 1) ?? null
}

/**
 * If the stored state belongs to an older sprint, archive that sprint's
 * winner (if any) into pastWinners and start the current sprint empty.
 * Returns the (possibly rolled-over) state and the archived winner, if one.
 */
export function rolloverIfNeeded(
  state: TournamentState,
  nowMs: number,
): { state: TournamentState; archived: PastWinner | null } {
  const current = sprintWindow(nowMs)
  if (state.sprintId === current.id) return { state, archived: null }
  const oldStart = startOfSprintId(state.sprintId)
  const oldNumber = Math.floor((oldStart - TOURNAMENT_ANCHOR_MS) / TOURNAMENT_LENGTH_MS) + 1
  const oldWindow: SprintWindow = {
    id: state.sprintId,
    number: oldNumber,
    startMs: oldStart,
    endMs: oldStart + TOURNAMENT_LENGTH_MS,
  }
  const winner = tournamentWinner(state.entries)
  const archived: PastWinner | null = winner
    ? {
        sprintId: state.sprintId,
        sprintLabel: sprintLabel(oldWindow),
        winnerId: winner.traderId,
        winnerLabel: winner.label,
        pnlPct: winner.pnlPct,
        closedTrades: winner.closedTrades,
        endedAtMs: oldWindow.endMs,
      }
    : null
  const next: TournamentState = {
    sprintId: current.id,
    entries: [],
    pastWinners: archived ? [archived, ...state.pastWinners].slice(0, 12) : state.pastWinners,
  }
  saveTournament(next)
  return { state: next, archived }
}

/** Recover a sprint's start from its id ('sprint-3' -> anchor + 2 lengths). */
function startOfSprintId(sprintId: string): number {
  const n = parseInt(sprintId.replace('sprint-', ''), 10)
  if (!Number.isFinite(n) || n < 1) return TOURNAMENT_ANCHOR_MS
  return TOURNAMENT_ANCHOR_MS + (n - 1) * TOURNAMENT_LENGTH_MS
}
