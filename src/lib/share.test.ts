import { describe, expect, it } from 'vitest'
import { buildSprintShareText, SHARE_URL, type ShareResult } from './share'

const base: ShareResult = {
  sprintNumber: 1,
  sprintLabel: 'Weekly Sprint #1 · Dec 1–Dec 8 UTC',
  traderLabel: 'Guest (this browser)',
  pnlPct: -0.01,
  closedTrades: 1,
  wins: 0,
  winRatePct: 0,
  rank: 1,
  totalTraders: 1,
}

describe('buildSprintShareText', () => {
  it('includes sprint, PnL, closed trades, win rate and rank from real trades', () => {
    const text = buildSprintShareText(base)
    expect(text).toContain('Weekly Sprint #1')
    expect(text).toContain('-0.01%')
    expect(text).toContain('1 closed trade')
    expect(text).toContain('0% win rate')
    expect(text).toContain('rank #1 of 1')
    expect(text).toContain(SHARE_URL)
  })

  it('never claims a prize', () => {
    const text = buildSprintShareText({ ...base, pnlPct: 12.34, wins: 3, closedTrades: 4, winRatePct: 75, rank: 2, totalTraders: 5 })
    expect(text).toContain('no real prize')
    expect(text).toContain('+12.34%')
    expect(text).toContain('4 closed trades')
    expect(text).toContain('75% win rate')
    expect(text).toContain('rank #2 of 5')
    expect(text.toLowerCase()).not.toContain('won $')
    expect(text.toLowerCase()).not.toContain('prize won')
  })

  it('omits the rank when not ranked yet', () => {
    const text = buildSprintShareText({ ...base, rank: null, totalTraders: 0 })
    expect(text).not.toContain('rank #')
    expect(text).toContain('0% win rate')
  })

  it('pluralizes closed trades correctly', () => {
    expect(buildSprintShareText({ ...base, closedTrades: 0 })).toContain('0 closed trades')
    expect(buildSprintShareText({ ...base, closedTrades: 1 })).toContain('1 closed trade')
    expect(buildSprintShareText({ ...base, closedTrades: 2 })).toContain('2 closed trades')
  })
})
