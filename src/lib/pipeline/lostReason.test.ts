import { describe, expect, it } from 'vitest'
import { formatLostReason, LOST_OUTCOMES, lostOutcomeLabel, lostReasonHeading, lostReasonProblem, parseLostReason, type LostReason } from './lostReason'

const denied: LostReason = { outcome: 'denied', reasons: ['Debt-to-income ratio', 'Credit history'], details: 'DTI 58% - two open collections' }

describe('lost reasons', () => {
  it('saves as one line and reads back the same, details with a dash included', () => {
    const text = formatLostReason(denied)
    expect(text).toBe('Denied: Debt-to-income ratio; Credit history - DTI 58% - two open collections')
    expect(parseLostReason(text)).toEqual(denied)
  })
  it('reads every reason on the lists back', () => {
    for (const o of LOST_OUTCOMES)
      for (const r of o.reasons) {
        const reason = { outcome: o.value, reasons: [r], details: 'what happened here' }
        expect(parseLostReason(formatLostReason(reason))).toEqual(reason)
      }
  })
  it('keeps older words as details', () => {
    expect(parseLostReason('Did not qualify')).toEqual({ outcome: null, reasons: [], details: 'Did not qualify' })
    expect(parseLostReason('Lost: my own words - here')).toEqual({ outcome: null, reasons: [], details: 'Lost: my own words - here' })
    expect(parseLostReason(null).details).toBe('')
  })
  it('says what is missing', () => {
    expect(lostReasonProblem(denied)).toBeNull()
    expect(lostReasonProblem({ ...denied, reasons: [] })).toBe('No adverse reason')
    expect(lostReasonProblem({ ...denied, details: 'too low' })).toBe('Lost reason needs more detail')
    expect(lostReasonProblem({ outcome: 'lost', reasons: ['Stopped responding'], details: 'stopped responding' })).toBe('Lost reason needs more detail')
    expect(lostReasonProblem(parseLostReason('Did not qualify'))).toBe('Lost reason needs an outcome')
    expect(lostReasonProblem(parseLostReason(null))).toBe('No lost reason')
  })
  it('groups without the details', () => {
    expect(lostReasonHeading(formatLostReason(denied))).toBe('Denied: Debt-to-income ratio; Credit history')
    expect(lostReasonHeading(' Did not qualify ')).toBe('Did not qualify')
    expect(lostOutcomeLabel(formatLostReason(denied))).toBe('Denied (adverse)')
    expect(lostOutcomeLabel('Did not qualify')).toBe('Lost')
  })
})
