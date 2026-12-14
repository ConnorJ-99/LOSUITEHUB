import { describe, expect, it } from 'vitest'
import { guideLabel, guideState, startsLater, type GuideVersion } from './guideVersions'

const today = '2026-12-13'
const old: GuideVersion = { id: 'old', title: 'Guide 2025', current: true, effectiveDate: '2025-01-01', supersededAt: null, supersededBy: 'new' }
const next: GuideVersion = { id: 'new', title: 'Guide 2027', current: false, effectiveDate: '2027-01-02', supersededAt: null, supersededBy: null }

describe('guide versions', () => {
  it('a guide dated ahead waits, and the one it replaces stays in use until then', () => {
    expect(guideState(next, today)).toBe('waiting')
    expect(guideLabel(next, [old, next], today)).toBe('Takes effect Jan 2, 2027')
    expect(guideLabel(old, [old, next], today)).toBe('In use until Jan 2, 2027')
  })
  it('one that was replaced is superseded, whatever its date', () => {
    expect(guideLabel({ ...next, supersededAt: '2026-12-01T00:00:00Z' }, [], today)).toBe('Superseded')
    expect(guideLabel({ ...old, current: false }, [], today)).toBe('Superseded')
  })
  it('before the script runs, one not in use is superseded as before', () => {
    expect(guideLabel({ ...next, supersededAt: undefined }, [], today)).toBe('Superseded')
  })
  it('one simply in use has no chip; one effective today is in use', () => {
    expect(guideLabel({ ...old, supersededBy: null }, [], today)).toBeNull()
    expect([startsLater(today, today), startsLater('2026-12-14', today), startsLater(null, today)]).toEqual([false, true, false])
  })
})
