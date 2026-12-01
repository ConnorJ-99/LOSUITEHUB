import { describe, expect, it } from 'vitest'
import { achievements, dateProblem, deadlines, highlights, movesTo, type LoanDateFacts } from './loanDates'
import type { Milestone, StepResult } from './workflow'

const step = (key: string, milestone: Milestone | null = null, over: Partial<StepResult> = {}): StepResult => ({ key, name: key, group: 'underwriting', owner: 'lender', purposes: null, sortOrder: 0, requires: [], ruleKey: null, milestone, actionLabel: null, actionTarget: null, status: 'ready', reason: null, auto: false, doneOn: null, ...over })
const done = (key: string, on: string, milestone: Milestone | null = null, requires: string[] = []) => step(key, milestone, { status: 'done', doneOn: on, requires })
const facts = (over: Partial<LoanDateFacts> = {}): LoanDateFacts => ({ stage: 'underwriting', steps: [], milestones: [], history: [], firstLetterOn: null, closingDate: null, fundingDate: null, ...over })
const today = '2026-12-01'

describe('achievements', () => {
  it('the recorded date first, then the milestone, the letter or the status change', () => {
    const list = achievements(
      facts({
        steps: [step('preapproval', null, { status: 'done', auto: true }), step('credit'), done('contract', '2026-11-02', 'application'), step('disclosures', 'disclosures_sent'), step('submit', 'submitted'), step('approval', 'approved_conditions'), step('ctc', 'clear_to_close')],
        milestones: [{ milestone: 'application', reachedOn: '2026-11-03' }, { milestone: 'disclosures_sent', reachedOn: '2026-11-05' }],
        history: [{ toStage: 'processing', on: '2026-11-08' }, { toStage: 'processing', on: '2026-11-10' }],
        firstLetterOn: '2026-10-20',
      }),
    )
    expect(list.map((a) => [a.step.key, a.reached, a.on, a.source])).toEqual([
      ['preapproval', true, '2026-10-20', 'letter'],
      ['contract', true, '2026-11-02', 'recorded'],
      ['disclosures', true, '2026-11-05', 'recorded'],
      ['submit', true, '2026-11-10', 'stage'],
      ['approval', false, null, 'none'],
      ['ctc', false, null, 'none'],
    ])
  })
  it('an open file’s expected closing date is not an achievement; a closed file’s own dates win', () => {
    const steps = [done('closing', '2026-11-25', 'closed'), step('funded', 'funded')]
    expect(achievements(facts({ steps: [step('closing', 'closed')], closingDate: '2026-11-20' }))[0].reached).toBe(false)
    expect(achievements(facts({ steps, stage: 'closed', closingDate: '2026-11-20', fundingDate: '2026-11-21' })).map((a) => [a.on, a.source])).toEqual([['2026-11-20', 'loan'], ['2026-11-21', 'loan']])
  })
  it('a skipped step is not a win, and dates out of order are pointed out', () => {
    const list = achievements(facts({ steps: [done('appraisal', '2026-11-12'), done('appraisal_received', '2026-11-10', null, ['appraisal']), step('title', null, { status: 'na' })] }))
    expect(list[1].warning).toBe('Dated before Appraisal ordered')
    expect(list[2]).toMatchObject({ reached: false, skipped: true })
  })
})

describe('highlights', () => {
  it('the newest win, big ones first, and the facts', () => {
    const list = achievements(facts({ stage: 'clear_to_close', steps: [done('contract', '2026-11-01'), done('submit', '2026-11-10'), done('approval', '2026-11-14'), done('cd', '2026-11-30'), done('ctc', '2026-11-30'), step('closing', 'closed')] }))
    const h = highlights(list, '2026-12-04', today)
    expect([h.latest?.label, h.latestNote, h.reached, h.total]).toEqual(['Clear to close', 'Yesterday', 5, 6])
    expect(h.facts).toEqual(['Submitted to approved in 4 days', 'Contract to clear to close in 29 days', 'Clear to close 4 days before closing'])
  })
  it('nothing reached', () => expect(highlights([], null, today)).toMatchObject({ latest: null, facts: [], total: 0 }))
})

describe('deadlines', () => {
  const v = { optionEndDate: '2026-11-08', surveyDeadline: null, financingDeadline: '2026-11-25', closingDate: '2026-12-04', closed: false, list: [], today }
  it('soonest first, with what is late', () => {
    expect(deadlines(v).map((d) => [d.key, d.state, d.note])).toEqual([['option', 'passed', 'Passed'], ['financing', 'overdue', '6 days overdue'], ['cd', 'soon', 'Today'], ['closing', 'soon', 'In 3 days']])
  })
  it('met ones stop counting down, and a closed file chases nothing', () => {
    const list = achievements(facts({ steps: [done('approval', '2026-11-20'), done('cd', '2026-11-30')] }))
    expect(deadlines({ ...v, list }).filter((d) => d.state === 'met').map((d) => d.key)).toEqual(['financing', 'cd'])
    expect(deadlines({ ...v, closed: true }).some((d) => d.state === 'overdue')).toBe(false)
  })
})

describe('recording a date', () => {
  it('only a day that has happened', () => {
    expect(dateProblem(today, today)).toBeNull()
    expect(dateProblem('2026-12-02', today)).toMatch(/future/)
    expect(dateProblem(null, today)).toMatch(/Pick/)
    expect(dateProblem('0026-11-02', today)).toMatch(/year/)
  })
  it('says when it would move the file, never backward', () => {
    expect(movesTo('clear_to_close', 'underwriting')).toBe('clear_to_close')
    expect(movesTo('approved_conditions', 'underwriting')).toBeNull()
    expect(movesTo('submitted', 'under_contract')).toBe('processing')
    expect(movesTo('submitted', 'lost')).toBeNull()
    expect(movesTo(null, 'lead')).toBeNull()
  })
})
