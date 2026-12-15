import { describe, expect, it } from 'vitest'
import { attentionReason, pruneHidden, splitHidden } from './attentionHidden'

const late = { key: 'f1', what: 'Resend application link', stage: 'Prequal', when: '31d in stage' }
const task = { key: 't1', what: 'Collect conditions', stage: 'Processing', when: 'Today' }

describe('closing Needs attention lines', () => {
  it('hides a closed line and counts it', () => {
    const r = splitHidden([late, task], { f1: attentionReason(late) })
    expect(r.shown).toEqual([task])
    expect(r.hiddenCount).toBe(1)
  })

  it('keeps it hidden as the day count grows', () => {
    const hidden = { f1: attentionReason(late) }
    expect(splitHidden([{ ...late, when: '32d in stage' }], hidden).shown).toEqual([])
  })

  it('shows it again when the reason or stage changes', () => {
    const hidden = { f1: attentionReason(late) }
    expect(splitHidden([{ ...late, stage: 'Pre-approved' }], hidden).hiddenCount).toBe(0)
    expect(splitHidden([{ ...late, what: 'Confirm the closing details' }], hidden).hiddenCount).toBe(0)
  })

  it('forgets lines that are gone or changed', () => {
    const hidden = { f1: attentionReason(late), t1: attentionReason(task), gone: 'x|y' }
    expect(pruneHidden(hidden, [late, { ...task, stage: 'Underwriting' }])).toEqual({ f1: attentionReason(late) })
  })
})
