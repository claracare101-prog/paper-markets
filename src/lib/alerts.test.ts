// Unit tests for margin-call alerts + position health (src/lib/alerts.ts).
// Threshold logic is pure: distances are crafted inputs, never seeded
// "typical trader" numbers.
import { describe, expect, it } from 'vitest'
import {
  ALERT_THRESHOLD_MAX_PCT,
  ALERT_THRESHOLD_MIN_PCT,
  DEFAULT_MARGIN_CALL_THRESHOLD_PCT,
  clampThreshold,
  isMarginCall,
  newMarginCallAlerts,
  positionHealth,
  pruneFiredIds,
  recordAlerts,
  type MarginCallAlert,
  type PositionDistance,
} from './alerts'

const dist = (partial: Partial<PositionDistance> = {}): PositionDistance => ({
  positionId: 'p1', symbol: 'SOL', side: 'long', leverage: 5, liqDistancePct: 8, ...partial,
})

const alert = (partial: Partial<MarginCallAlert> = {}): MarginCallAlert => ({
  id: 'mc-p1-1', positionId: 'p1', symbol: 'SOL', side: 'long', leverage: 5,
  liqDistancePct: 8, thresholdPct: 10, at: 1000, ...partial,
})

describe('isMarginCall', () => {
  it('fires below the threshold (8% < 10% default)', () => {
    expect(isMarginCall(8, DEFAULT_MARGIN_CALL_THRESHOLD_PCT)).toBe(true)
  })
  it('does not fire above the threshold (12% > 10%)', () => {
    expect(isMarginCall(12, DEFAULT_MARGIN_CALL_THRESHOLD_PCT)).toBe(false)
  })
  it('does not fire exactly at the threshold (10% == 10% is not "below")', () => {
    expect(isMarginCall(10, 10)).toBe(false)
  })
  it('respects a user-raised threshold (19.5% < 25% fires)', () => {
    expect(isMarginCall(19.5, 25)).toBe(true)
  })
})

describe('positionHealth', () => {
  it('HEALTHY at 25% and at exactly 20% (same band the table already colours green)', () => {
    expect(positionHealth(25)).toBe('HEALTHY')
    expect(positionHealth(20)).toBe('HEALTHY')
  })
  it('AT RISK at 19.9% and at exactly 5% (same band the table already colours yellow)', () => {
    expect(positionHealth(19.9)).toBe('AT RISK')
    expect(positionHealth(5)).toBe('AT RISK')
  })
  it('CRITICAL below 5%', () => {
    expect(positionHealth(4.9)).toBe('CRITICAL')
    expect(positionHealth(0)).toBe('CRITICAL')
  })
})

describe('clampThreshold', () => {
  it('keeps a valid threshold and resets garbage to the 10% default', () => {
    expect(clampThreshold(25)).toBe(25)
    expect(clampThreshold(NaN)).toBe(DEFAULT_MARGIN_CALL_THRESHOLD_PCT)
  })
  it('clamps to 1–50%', () => {
    expect(clampThreshold(0)).toBe(ALERT_THRESHOLD_MIN_PCT)
    expect(clampThreshold(99)).toBe(ALERT_THRESHOLD_MAX_PCT)
  })
})

describe('newMarginCallAlerts + pruneFiredIds (one alert per dip)', () => {
  it('fires once for a position below threshold, then never again while it stays below', () => {
    const fired = new Set<string>()
    const first = newMarginCallAlerts([dist()], 10, fired)
    expect(first).toHaveLength(1)
    expect(first[0].symbol).toBe('SOL')
    expect(first[0].thresholdPct).toBe(10)
    fired.add(first[0].positionId)
    expect(newMarginCallAlerts([dist()], 10, fired)).toHaveLength(0)
    expect(newMarginCallAlerts([dist({ liqDistancePct: 3 })], 10, fired)).toHaveLength(0)
  })
  it('fires again after the position recovers above the threshold and dips again', () => {
    const fired = new Set<string>(['p1'])
    const recovered = pruneFiredIds(fired, [dist({ liqDistancePct: 15 })], 10)
    expect(recovered.size).toBe(0)
    expect(newMarginCallAlerts([dist({ liqDistancePct: 9 })], 10, recovered)).toHaveLength(1)
  })
  it('prunes fired ids for closed positions so a new position can alert', () => {
    const fired = new Set<string>(['p1'])
    expect(pruneFiredIds(fired, [], 10).size).toBe(0)
  })
  it('does not fire for positions above the threshold', () => {
    expect(newMarginCallAlerts([dist({ liqDistancePct: 19.5 })], 10, new Set())).toHaveLength(0)
  })
})

describe('recordAlerts', () => {
  it('prepends newest first and caps history at 50', () => {
    const history = Array.from({ length: 49 }, (_, i) => alert({ id: `old-${i}`, positionId: `old-${i}` }))
    const next = recordAlerts(history, [alert({ id: 'new-1' })])
    expect(next).toHaveLength(50)
    expect(next[0].id).toBe('new-1')
    const over = recordAlerts(next, [alert({ id: 'new-2', positionId: 'p2' })])
    expect(over).toHaveLength(50)
    expect(over[0].id).toBe('new-2')
  })
})
