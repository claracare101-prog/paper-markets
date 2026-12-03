// Unit tests for the Weekly Sprint tournament (src/lib/tournament.ts).
import { describe, expect, it } from 'vitest'
import {
  TOURNAMENT_ANCHOR_MS,
  TOURNAMENT_LENGTH_MS,
  emptyTournamentState,
  formatCountdown,
  rankTournament,
  rolloverIfNeeded,
  sprintLabel,
  sprintWindow,
  tournamentWinner,
  upsertTournamentEntry,
} from './tournament'
import type { TournamentEntry } from './tournament'

const entry = (partial: Partial<TournamentEntry>): TournamentEntry => ({
  traderId: 'guest', label: 'Guest', startEquity: 10000, equity: 10000,
  pnlPct: 0, closedTrades: 0, wins: 0, updatedAt: 0, ...partial,
})

describe('sprintWindow', () => {
  it('sprint #1 starts at the anchor (Mon 1 Dec 2026 00:00 UTC)', () => {
    const w = sprintWindow(TOURNAMENT_ANCHOR_MS)
    expect(w.number).toBe(1)
    expect(w.id).toBe('sprint-1')
    expect(w.startMs).toBe(TOURNAMENT_ANCHOR_MS)
    expect(w.endMs).toBe(TOURNAMENT_ANCHOR_MS + TOURNAMENT_LENGTH_MS)
  })
  it('one millisecond before the boundary is still sprint #1', () => {
    expect(sprintWindow(TOURNAMENT_ANCHOR_MS + TOURNAMENT_LENGTH_MS - 1).number).toBe(1)
  })
  it('the boundary itself opens sprint #2', () => {
    const w = sprintWindow(TOURNAMENT_ANCHOR_MS + TOURNAMENT_LENGTH_MS)
    expect(w.number).toBe(2)
    expect(w.id).toBe('sprint-2')
  })
  it('every window is exactly 7 days', () => {
    const w = sprintWindow(Date.UTC(2026, 11, 3, 12, 0, 0))
    expect(w.endMs - w.startMs).toBe(TOURNAMENT_LENGTH_MS)
    expect(w.startMs <= Date.UTC(2026, 11, 3, 12, 0, 0)).toBe(true)
    expect(w.endMs > Date.UTC(2026, 11, 3, 12, 0, 0)).toBe(true)
  })
  it('label names the sprint and its UTC dates', () => {
    expect(sprintLabel(sprintWindow(TOURNAMENT_ANCHOR_MS))).toContain('Weekly Sprint #1')
  })
})

describe('formatCountdown', () => {
  it('formats days, hours, minutes, seconds', () => {
    const ms = (6 * 86400 + 4 * 3600 + 12 * 60 + 33) * 1000
    expect(formatCountdown(ms)).toBe('6d 04:12:33')
  })
  it('never goes negative', () => {
    expect(formatCountdown(-5000)).toBe('0d 00:00:00')
    expect(formatCountdown(0)).toBe('0d 00:00:00')
  })
})

describe('upsertTournamentEntry', () => {
  it('first record fixes startEquity; later records measure PnL% from it', () => {
    let entries = upsertTournamentEntry([], 'guest', 'Guest', 10000, 0, 0)
    expect(entries[0].startEquity).toBe(10000)
    expect(entries[0].pnlPct).toBe(0)
    entries = upsertTournamentEntry(entries, 'guest', 'Guest', 11000, 2, 2)
    expect(entries[0].startEquity).toBe(10000) // baseline did not move
    expect(entries[0].pnlPct).toBeCloseTo(10, 10)
    entries = upsertTournamentEntry(entries, 'guest', 'Guest', 9000, 3, 2)
    expect(entries[0].startEquity).toBe(10000)
    expect(entries[0].pnlPct).toBeCloseTo(-10, 10)
  })
  it('keeps one row per trader', () => {
    let entries = upsertTournamentEntry([], 'guest', 'Guest', 10000, 0, 0)
    entries = upsertTournamentEntry(entries, 'guest', 'Guest', 10100, 1, 1)
    entries = upsertTournamentEntry(entries, 'walletX', 'wall…X', 10000, 0, 0)
    expect(entries).toHaveLength(2)
  })
})

describe('rankTournament / tournamentWinner', () => {
  it('ranks best PnL% first, ties break on more closed trades', () => {
    const ranked = rankTournament([
      entry({ traderId: 'a', pnlPct: 5, closedTrades: 1 }),
      entry({ traderId: 'b', pnlPct: 5, closedTrades: 4 }),
      entry({ traderId: 'c', pnlPct: -2, closedTrades: 9 }),
    ])
    expect(ranked.map((e) => e.traderId)).toEqual(['b', 'a', 'c'])
  })
  it('a trader with zero closed trades can never win', () => {
    expect(tournamentWinner([entry({ pnlPct: 50, closedTrades: 0 })])).toBeNull()
    const w = tournamentWinner([
      entry({ traderId: 'idle', pnlPct: 50, closedTrades: 0 }),
      entry({ traderId: 'real', pnlPct: 2, closedTrades: 3 }),
    ])
    expect(w?.traderId).toBe('real')
  })
  it('no entries means no winner', () => {
    expect(tournamentWinner([])).toBeNull()
  })
})

describe('rolloverIfNeeded', () => {
  it('archives the old sprint winner and starts the new sprint empty', () => {
    const store = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v) },
        removeItem: (k: string) => { store.delete(k) },
      },
      configurable: true,
    })
    const old = emptyTournamentState('sprint-1')
    old.entries = [entry({ traderId: 'w1', label: 'Wall…1', pnlPct: 12, closedTrades: 5, wins: 4 })]
    const now = TOURNAMENT_ANCHOR_MS + TOURNAMENT_LENGTH_MS + 1000 // sprint #2
    const { state, archived } = rolloverIfNeeded(old, now)
    expect(state.sprintId).toBe('sprint-2')
    expect(state.entries).toEqual([])
    expect(archived?.winnerId).toBe('w1')
    expect(archived?.pnlPct).toBe(12)
    expect(state.pastWinners).toHaveLength(1)
  })
  it('does not roll over inside the same sprint', () => {
    const s = emptyTournamentState('sprint-1')
    const { state, archived } = rolloverIfNeeded(s, TOURNAMENT_ANCHOR_MS + 1000)
    expect(state).toBe(s)
    expect(archived).toBeNull()
  })
  it('no winner is archived when nobody closed a trade', () => {
    const old = emptyTournamentState('sprint-1')
    old.entries = [entry({ pnlPct: 0, closedTrades: 0 })]
    const { state, archived } = rolloverIfNeeded(old, TOURNAMENT_ANCHOR_MS + TOURNAMENT_LENGTH_MS)
    expect(archived).toBeNull()
    expect(state.pastWinners).toEqual([])
  })
})
