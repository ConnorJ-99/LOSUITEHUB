import { describe, expect, it } from 'vitest'
import { amountOf, columnOf, dropOn, limitsLine, matchesChip, needsAttention, nextStep, sortFiles, stageAge, statusOf, tabOf, typeLine, typeTag, type ViewFile } from './views'

const now = new Date('2026-12-14T18:00:00Z')
const ago = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString()
const file = (o: Partial<ViewFile> = {}): ViewFile => ({
  id: 'a', name: 'Jordan TEST', purpose: 'purchase', stage: 'lead', stageChangedAt: ago(5), createdAt: ago(5), currentStep: 1, priority: false, onHoldAt: null, occupancy: null,
  loanAmount: null, purchasePrice: null, homeValue: null, maxPrice: null, timeline: null, contractDate: null, closingDate: null, preapprovalExpiresOn: null,
  leadType: null, programFamily: null, mortgageType: null, incomeDocType: null, nextAction: null, lastContactAt: null, nextTask: null, openConditions: 0, ...o,
})

describe('tabs and columns', () => {
  it('puts each stage in its column', () => {
    const at = (o: Partial<ViewFile>) => columnOf(file(o), now)
    expect(at({ stage: 'contacted' })).toBe('new_lead')
    expect(at({ stage: 'pre_qualified' })).toBe('prequal')
    expect(at({ stage: 'home_search' })).toBe('pre_approved')
    expect(at({ stage: 'under_contract' })).toBe('under_contract')
    expect(at({ stage: 'nurture' })).toBeNull()
    expect(at({ stage: 'lost' })).toBeNull()
    expect(tabOf('application')).toBe('origination')
    expect(tabOf('processing')).toBe('fulfillment')
    expect(tabOf('clear_to_close')).toBe('closing')
  })
  it('Application holds started applications and refinances at that stage', () => {
    expect(columnOf(file({ stage: 'lead', nextAction: 'application_in_progress' }), now)).toBe('application')
    expect(columnOf(file({ stage: 'pre_qualified', nextAction: 'needs_lo_review' }), now)).toBe('application')
    expect(columnOf(file({ stage: 'pre_approved', nextAction: 'application_in_progress' }), now)).toBe('pre_approved')
    expect(columnOf(file({ stage: 'under_contract', purpose: 'refinance_cash_out' }), now)).toBe('application')
  })
  it('closed loans leave after 30 days', () => {
    expect(columnOf(file({ stage: 'closed', stageChangedAt: ago(30) }), now)).toBe('closed')
    expect(columnOf(file({ stage: 'closed', stageChangedAt: ago(31) }), now)).toBeNull()
  })
  it('dropping a card moves the stage, or says why not', () => {
    expect(dropOn(file(), 'prequal', now)).toEqual({ stage: 'pre_qualified' })
    expect(dropOn(file({ stage: 'contacted' }), 'new_lead', now)).toBeNull()
    expect(dropOn(file({ purpose: 'refinance_rate_term' }), 'application', now)).toEqual({ stage: 'under_contract' })
    expect(dropOn(file(), 'application', now)).toHaveProperty('why')
    expect(dropOn(file({ nextAction: 'application_in_progress' }), 'prequal', now)).toHaveProperty('why')
    expect(dropOn(file({ nextAction: 'application_in_progress' }), 'pre_approved', now)).toEqual({ stage: 'pre_approved' })
  })
})

describe('the card', () => {
  it('has one status', () => {
    expect(statusOf(file()).label).toBe('Initial follow-up')
    expect(statusOf(file({ lastContactAt: ago(1) })).label).toBe('Follow-up')
    expect(statusOf(file({ stage: 'pre_qualified' })).label).toBe('Awaiting application')
    expect(statusOf(file({ stage: 'home_search', nextAction: 'property_found' }))).toMatchObject({ label: 'Property found', tone: 'green' })
    expect(statusOf(file({ stage: 'pre_qualified', purpose: 'refinance_rate_term', nextAction: 'ready_to_shop' })).label).toBe('Quote sent')
    expect(statusOf(file({ stage: 'processing', openConditions: 1 }))).toMatchObject({ label: '1 condition out', tone: 'amber' })
    expect(statusOf(file({ stage: 'processing' }))).toMatchObject({ label: 'Conditions requested', tone: 'amber', next: 'Collect outstanding conditions' })
    expect(statusOf(file({ stage: 'processing', currentStep: 2 }))).toMatchObject({ label: 'Conditions submitted', tone: 'blue', next: 'Send to underwriting' })
    expect(statusOf(file({ stage: 'processing', onHoldAt: ago(1) })).label).toBe('On hold')
  })
  it('has one next action: the task, else the status', () => {
    expect(nextStep(file())).toBe('Call to finish prequal')
    expect(nextStep(file({ nextTask: { id: 't', title: 'Send the CD', dueOn: null } }))).toBe('Send the CD')
    expect(nextStep(file({ stage: 'clear_to_close' }))).toBe('Set the closing date')
  })
  it('type and amount', () => {
    expect(typeLine(file({ mortgageType: 'fha' }))).toBe('Purchase · FHA')
    expect(typeLine(file({ purpose: 'refinance_cash_out' }))).toBe('Refinance · CONV')
    expect(typeLine(file({ purpose: 'heloc' }))).toBe('HELOC')
    expect(typeTag(file({ mortgageType: 'va' }))).toEqual({ purpose: 'Purchase', label: 'VA', color: '#6d28d9' })
    expect(typeTag(file({ purpose: 'heloan' }))).toEqual({ purpose: null, label: 'HELOAN', color: '#15803d' })
    expect(amountOf(file())).toEqual({ value: null, max: false })
    expect(amountOf(file({ stage: 'pre_approved', loanAmount: 5, maxPrice: 800000 }))).toEqual({ value: 800000, max: true })
    expect(amountOf(file({ stage: 'pre_approved', loanAmount: 5, maxPrice: 800000, nextAction: 'property_found' }))).toEqual({ value: 5, max: false })
  })
  it('days turn red only past the stage deadline', () => {
    expect(stageAge(file({ stageChangedAt: ago(14) }), now)).toEqual({ days: 14, limit: 14, over: false })
    expect(stageAge(file({ stageChangedAt: ago(15) }), now).over).toBe(true)
    expect(stageAge(file({ stage: 'pre_approved', stageChangedAt: ago(43) }), now).over).toBe(false)
    expect(stageAge(file({ stage: 'underwriting', stageChangedAt: ago(90) }), now).over).toBe(false)
    expect(limitsLine()).toBe('New lead 14d · Prequal 21d · Pre-approved 60d · Processing 30d')
  })
})

describe('filters and order', () => {
  it('chips', () => {
    expect(matchesChip(file({ purpose: 'refinance_cash_out' }), 'refinance')).toBe(true)
    expect(matchesChip(file(), 'hold')).toBe(false)
    expect(matchesChip(file({ purpose: 'heloan' }), 'heloc')).toBe(true)
  })
  it('days in stage: past the deadline first', () => {
    const list = [file({ id: 'shopping', stage: 'pre_approved', stageChangedAt: ago(43) }), file({ id: 'late', stageChangedAt: ago(19) }), file({ id: 'new', stageChangedAt: ago(2) })]
    expect(sortFiles(list, 'days', now).map((f) => f.id)).toEqual(['late', 'shopping', 'new'])
    const came = [file({ id: 'older', createdAt: ago(9), stageChangedAt: ago(0) }), file({ id: 'newest', createdAt: ago(1), stageChangedAt: ago(1) }), file({ id: 'oldest', createdAt: ago(30) })]
    expect(sortFiles(came, 'latest', now).map((f) => f.id)).toEqual(['newest', 'older', 'oldest'])
    expect(sortFiles(list, 'stage', now).map((f) => f.id)).toEqual(['late', 'new', 'shopping'])
  })
})

describe('needs attention today', () => {
  const t = (id: string, loanId: string, dueOn: string | null) => ({ id, loanId, title: `Task ${id}`, dueOn })
  it('due tasks, closings and late files, worst first, one line a file', () => {
    const files = [
      file({ id: 'ok' }),
      file({ id: 'late', name: 'Late', stageChangedAt: ago(40) }),
      file({ id: 'task', name: 'Task', stageChangedAt: ago(40) }),
      file({ id: 'missed', name: 'Missed', stage: 'clear_to_close', closingDate: '2026-12-12' }),
      file({ id: 'soon', name: 'Soon', stage: 'processing', closingDate: '2026-12-16' }),
      file({ id: 'hold', name: 'Hold', stageChangedAt: ago(99), onHoldAt: ago(1) }),
      file({ id: 'gone', stage: 'lost' }),
    ]
    const r = needsAttention(files, [t('1', 'task', '2026-12-14'), t('2', 'ok', '2026-12-15'), t('3', 'ok', '2026-12-20'), t('4', 'ok', null), t('5', 'gone', '2026-12-01')], '2026-12-14', now)
    expect(r.map((x) => [x.loanId, x.when, x.tone])).toEqual([
      ['missed', '2d late', 'red'],
      ['task', 'Today', 'amber'],
      ['soon', 'Closes in 2d', 'amber'],
      ['late', '40d in stage', 'red'],
      ['ok', 'Tomorrow', 'grey'],
    ])
  })
})
