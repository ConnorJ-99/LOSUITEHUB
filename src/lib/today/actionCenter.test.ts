import { describe, expect, it } from 'vitest'
import type { PipelineLoan } from '@/lib/api/types'
import type { OpenWebForm } from '@/lib/api/webForms'
import { NO_FILTERS, contactStatus, inWorkspace, itemInWorkspace, itemRow, leadRow, matchesFilters, sortRows, tabCounts, teamMembers, uncontactedLeads, unreadInWorkspace, upcomingClosings, waitingItems, type ActionRow, type QueueItemForRow, type Viewer } from './actionCenter'

const today = '2026-12-01'
const me: Viewer = { id: 'me', isAdmin: false, processing: new Set(['p1']) }
const admin: Viewer = { id: 'adm', isAdmin: true, processing: new Set() }
const loan = (over: Partial<PipelineLoan> = {}): PipelineLoan => ({ id: 'l1', purpose: 'purchase', stage: 'lead', lostReason: null, referralSource: null, stageChangedAt: '', createdAt: '', priorLoanId: null, priority: false, onHoldAt: null, holdReason: null, statusDetail: null, timeline: null, loanAmount: 300000, purchasePrice: null, closingDate: null, assignedLo: { id: 'me', name: 'Me' }, borrower: { id: 'c1', firstName: 'Pat', lastName: 'TEST', email: null, phone: '9725550100' }, coBorrowerCount: 0, conditions: { total: 0, cleared: 0, allHandedIn: false }, ...over })
const form = (over: Partial<OpenWebForm> = {}): OpenWebForm => ({ id: 'f1', loanId: 'l1', formType: 'mortgage_preapproval', source: null, tracking: { utm_source: 'google', utm_medium: 'cpc' }, answers: {}, outcome: 'new_lead', receivedAt: '2026-12-01T15:00:00Z', kind: 'lead', name: 'Pat TEST', contactLine: null, ...over })
const item = (over: Partial<QueueItemForRow> = {}): QueueItemForRow => ({ id: 'i1', loanId: 'l1', kind: 'draft_message', title: 'Follow up', payload: { channel: 'text', body: 'Hi' }, sources: [], confidence: null, status: 'pending', dueOn: today, aiRunId: null, createdAt: '2026-12-01T10:00:00Z', decidedAt: null, borrowerName: 'Pat TEST', assignedLoId: 'me', ...over })

describe('workspace', () => {
  it('mine is my files, the ones I process, and work with no file', () => {
    expect(inWorkspace('mine', { loanId: 'l1', loId: 'me' }, me)).toBe(true)
    expect(inWorkspace('mine', { loanId: 'p1', loId: 'other' }, me)).toBe(true)
    expect(inWorkspace('mine', { loanId: null, loId: null }, me)).toBe(true)
    expect(inWorkspace('mine', { loanId: 'l2', loId: 'other' }, me)).toBe(false)
    expect(inWorkspace('mine', { loanId: 'l2', loId: null }, me)).toBe(false)
    expect(inWorkspace('other', { loanId: 'l2', loId: 'other' }, me)).toBe(true)
    expect(inWorkspace('other', { loanId: null, loId: null }, me)).toBe(false)
    expect(inWorkspace('all', { loanId: 'l2', loId: null }, me)).toBe(true)
  })
  it('a draft on a file I only process waits for its loan officer', () => {
    expect(itemInWorkspace('mine', { kind: 'draft_message', payload: {}, loanId: 'p1', loId: 'other' }, me)).toBe(false)
    expect(itemInWorkspace('mine', { kind: 'task_suggestion', payload: {}, loanId: 'p1', loId: 'other' }, me)).toBe(true)
  })
  it('an item for one person never shows to another, except the Admin login', () => {
    const i = { kind: 'task_suggestion', payload: { forUserId: 'other' }, loanId: 'l1', loId: 'me' }
    for (const ws of ['mine', 'all', 'other']) expect(itemInWorkspace(ws, i, me)).toBe(false)
    expect(itemInWorkspace('all', i, admin)).toBe(true)
    expect(itemInWorkspace('mine', i, admin)).toBe(false)
    expect(itemInWorkspace('mine', { ...i, payload: { forUserId: 'me' } }, me)).toBe(true)
  })
  it('snoozed and decided items are left out', () => {
    const list = [item(), item({ id: 'i2' }), item({ id: 'i3', status: 'dismissed' }), item({ id: 'i4' })]
    expect(waitingItems(list, 'mine', me, (id) => (id === 'i2' ? '2026-12-05' : id === 'i4' ? today : null), today).map((i) => i.id)).toEqual(['i1', 'i4'])
  })
  it('lists only people with files you can see', () => {
    expect(teamMembers([loan(), loan({ assignedLo: { id: 'b', name: 'Bo' } }), loan({ assignedLo: null })], 'me')).toEqual([{ id: 'b', name: 'Bo' }])
  })
})

describe('new leads', () => {
  it('contact status compares with when the form came in', () => {
    expect(contactStatus('2026-12-01T15:00:00Z', null)).toBe('uncontacted')
    expect(contactStatus('2026-12-01T15:00:00Z', '2026-11-30T15:00:00Z')).toBe('uncontacted')
    expect(contactStatus('2026-12-01T15:00:00Z', '2026-12-01T16:00:00+00:00')).toBe('contacted')
    expect(contactStatus('2026-12-01T15:00:00Z', undefined)).toBe('unknown')
  })
  it('the row, from the file then the form', () => {
    expect(leadRow(form(), loan(), null, today)).toMatchObject({ detail: 'Purchase · google / cpc', amount: '$300K', urgent: true, due: 'today', phone: '9725550100', loId: 'me' })
    expect(leadRow(form({ answers: { purchase_price: '$450,000' } }), loan({ loanAmount: null }), null, today).amount).toBe('$450,000')
    expect(leadRow(form({ receivedAt: '2026-11-28T15:00:00Z' }), loan(), null, today).due).toBe('overdue')
  })
  it('a partner inquiry is never an uncontacted lead', () => {
    const r = leadRow(form({ kind: 'partner', loanId: null, outcome: 'partner_inquiry', answers: { contact_type: 'realtor' } }), null, undefined, today)
    expect(r).toMatchObject({ urgent: false, contact: 'unknown' })
    expect(r.detail).toMatch(/^Partner inquiry: realtor/)
    expect(uncontactedLeads([r, leadRow(form(), loan(), null, today)])).toBe(1)
  })
})

describe('the Action Center', () => {
  const rows: ActionRow[] = [
    itemRow(item({ id: 'later', dueOn: '2026-12-09' }), loan(), false, undefined, today),
    itemRow(item({ id: 'now' }), loan(), false, undefined, today),
    itemRow(item({ id: 'late', dueOn: '2026-11-20', payload: { channel: 'email', subject: 'x', body: 'Hi' }, assignedLoId: null }), loan(), false, undefined, today),
    itemRow(item({ id: 'task', kind: 'task_suggestion', payload: { title: 'Call' } }), loan(), false, undefined, today),
    itemRow(item({ id: 'high', dueOn: '2026-12-03' }), loan(), true, undefined, today),
    leadRow(form({ id: 'seen' }), loan(), '2026-12-01T18:00:00Z', today),
    leadRow(form({ id: 'old', receivedAt: '2026-11-29T15:00:00Z' }), loan(), null, today),
    leadRow(form({ id: 'new' }), loan(), null, today),
  ]
  it('uncontacted leads, then overdue and high priority, then the rest', () => {
    expect(sortRows(rows).map((r) => r.key)).toEqual(['lead:new', 'lead:old', 'item:late', 'item:high', 'item:now', 'item:task', 'lead:seen', 'item:later'])
  })
  it('counts: a suggested task is under All only', () => expect(tabCounts(rows)).toEqual({ all: 8, leads: 3, drafts: 4 }))
  it('filters', () => {
    const keys = (f: Partial<typeof NO_FILTERS>) => rows.filter((r) => matchesFilters(r, { ...NO_FILTERS, ...f })).map((r) => r.key)
    expect(keys({})).toHaveLength(8)
    expect(keys({ priority: 'urgent' })).toEqual(['item:late', 'item:high', 'lead:old', 'lead:new'])
    expect(keys({ channel: 'email' })).toEqual(['item:late'])
    expect(keys({ due: 'upcoming' })).toEqual(['item:later', 'item:high'])
    expect(keys({ lo: 'none' })).toEqual(['item:late'])
  })
  it('a draft row says why, how, where and when', () => {
    const payload = { channel: 'text', body: 'Hi', lead: { nextAction: 'waiting_documents', stage: 'lead', lastContactAt: '2026-11-25T00:00:00Z', reason: 'x' } }
    expect(itemRow(item({ payload }), loan({ stage: 'pre_approved' }), false, undefined, today)).toMatchObject({ type: 'draft', channel: 'text', detail: 'Waiting on Documents', stage: 'Pre-approved', lastContactAt: '2026-11-25T00:00:00Z' })
    expect(itemRow(item({ payload }), loan(), false, '2026-11-30T00:00:00Z', today).lastContactAt).toBe('2026-11-30T00:00:00Z')
    // A draft that can't be read isn't offered as a message.
    expect(itemRow(item({ payload: {} }), loan(), false, undefined, today).type).toBe('approval')
  })
})

describe('closings and unread', () => {
  it('the next 30 days, soonest first, with the volume', () => {
    const l = (id: string, closingDate: string | null, stage: PipelineLoan['stage'] = 'processing') => loan({ id, closingDate, stage })
    const c = upcomingClosings([l('b', '2026-12-31'), l('a', today), l('late', '2026-11-30'), l('far', '2027-01-01'), l('done', '2026-12-05', 'closed'), l('lost', '2026-12-05', 'lost'), l('none', null)], today)
    expect(c.upcoming.map((x) => x.id)).toEqual(['a', 'b'])
    expect(c.volume).toBe(600000)
    expect(c.datePassed.map((x) => x.id)).toEqual(['late'])
  })
  it('unread messages follow the file, else the person', () => {
    const loans = [loan(), loan({ id: 'l2', assignedLo: { id: 'b', name: 'Bo' }, borrower: { id: 'c2', firstName: 'Sam', lastName: 'TEST', email: null, phone: null } })]
    const msgs = [{ loanId: 'l1', contactId: 'c1' }, { loanId: null, contactId: 'c2' }, { loanId: null, contactId: null }]
    expect(unreadInWorkspace(msgs, loans, 'mine', me)).toEqual([msgs[0], msgs[2]])
    expect(unreadInWorkspace(msgs, loans, 'b', me)).toEqual([msgs[1]])
    expect(unreadInWorkspace(msgs, loans, 'all', me)).toHaveLength(3)
  })
})
