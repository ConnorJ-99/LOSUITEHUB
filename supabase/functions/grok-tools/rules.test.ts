import { describe, expect, it } from 'vitest'
import {
  bearerKey,
  changeReason,
  checkClient,
  describeActions,
  EXAMPLE_ARGS,
  checkDate,
  checkLoanChanges,
  checkNote,
  checkStage,
  checkTask,
  gateTool,
  hasSsn,
  initializeResult,
  isNotification,
  listResult,
  NOTE_PREFIX,
  PERMISSIONS,
  readRpc,
  renamedFile,
  SSN_REFUSED,
  TOOLS,
  type Access,
  wantsEventStream,
} from './rules'

const KEY = 'mpsg_' + 'a1'.repeat(32)
const LOAN = '11111111-2222-4333-8444-555555555555'
const none: Access = { read: false, tasks: false, notes: false, stage: false, loanDetails: false, documents: false, clients: false }
const all: Access = { read: true, tasks: true, notes: true, stage: true, loanDetails: true, documents: true, clients: true }

describe('bearerKey', () => {
  it('reads a personal key from the header', () => {
    expect(bearerKey(`Bearer ${KEY}`)).toBe(KEY)
    expect(bearerKey(`bearer ${KEY.toUpperCase().replace('MPSG_', 'mpsg_')}`)).toBe(KEY)
  })
  it('refuses anything else', () => {
    expect(bearerKey(null)).toBeNull()
    expect(bearerKey(KEY)).toBeNull()
    expect(bearerKey('Bearer eyJhbGciOi.some.jwt')).toBeNull()
    expect(bearerKey(`Bearer ${KEY}x`)).toBeNull()
  })
})

describe('tools and switches', () => {
  it('every switch has tools, and every tool has one switch', () => {
    for (const p of PERMISSIONS) expect(TOOLS.some((t) => t.permission === p)).toBe(true)
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length)
  })
  it('lists only what is switched on', () => {
    expect(listResult(none).tools).toEqual([])
    expect(listResult({ ...none, notes: true }).tools.map((t) => t.name)).toEqual(['add_note'])
    expect(listResult(all).tools).toHaveLength(TOOLS.length)
  })
  it('refuses a tool whose switch is off, and unknown tools', () => {
    const r = gateTool('add_note', none)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('Add notes')
    expect(gateTool('add_note', { ...none, notes: true }).ok).toBe(true)
    expect(gateTool('delete_file', all).ok).toBe(false)
  })
  it('has no tool that deletes or sends', () => {
    for (const t of TOOLS) expect(t.name).not.toMatch(/delete|remove|send|email|text|publish/)
  })
})

describe('Social Security numbers', () => {
  it('spots them', () => {
    expect(hasSsn('SSN 123-45-6789')).toBe(true)
    expect(hasSsn('her number is 123 45 6789')).toBe(true)
    expect(hasSsn('ssn: 123456789')).toBe(true)
    expect(hasSsn('Social Security 123456789')).toBe(true)
  })
  it('leaves ordinary numbers alone', () => {
    expect(hasSsn('Loan amount 350000, rate 6.875')).toBe(false)
    expect(hasSsn('Call 817-555-1234')).toBe(false)
    expect(hasSsn('Social Security award letter received')).toBe(false)
    expect(hasSsn('Order 123456789')).toBe(false)
  })
  it('refuses them in notes, tasks, loan fields and file names', () => {
    expect(checkNote({ loanId: LOAN, body: 'SSN 123-45-6789' })).toEqual({ ok: false, error: SSN_REFUSED })
    expect(checkTask({ loanId: LOAN, title: 'Verify 123-45-6789' }, '2026-12-15')).toEqual({ ok: false, error: SSN_REFUSED })
    expect(checkLoanChanges({ loanId: LOAN, changes: { next_action: 'ssn 123456789' } })).toEqual({ ok: false, error: SSN_REFUSED })
    expect(renamedFile('a.pdf', 'Card 123-45-6789')).toEqual({ ok: false, error: SSN_REFUSED })
    expect(checkClient({ firstName: 'Jane', lastName: 'TEST', phone: '2145550100', referralSource: 'ssn 123456789' })).toEqual({ ok: false, error: SSN_REFUSED })
    expect(checkClient({ firstName: '123-45-6789', lastName: 'TEST', phone: '2145550100' })).toEqual({ ok: false, error: SSN_REFUSED })
  })
})

describe('checkTask and checkDate', () => {
  it('takes a title and an optional real date', () => {
    expect(checkTask({ loanId: LOAN, title: '  Order appraisal ' }, '2026-12-15')).toEqual({ ok: true, value: { loanId: LOAN, title: 'Order appraisal', dueOn: null } })
    expect(checkTask({ loanId: LOAN, title: 'x', dueOn: '2026-12-20' }, '2026-12-15')).toEqual({ ok: true, value: { loanId: LOAN, title: 'x', dueOn: '2026-12-20' } })
  })
  it('refuses bad ids, empty titles and bad dates', () => {
    expect(checkTask({ loanId: 'abc', title: 'x' }, '2026-12-15').ok).toBe(false)
    expect(checkTask({ loanId: LOAN, title: '   ' }, '2026-12-15').ok).toBe(false)
    expect(checkDate('2026-02-30', '2026-12-15').ok).toBe(false)
    expect(checkDate('12/20/2026', '2026-12-15').ok).toBe(false)
    expect(checkDate('2040-01-01', '2026-12-15').ok).toBe(false)
  })
})

describe('checkNote', () => {
  it('marks the note as from Grok', () => {
    expect(checkNote({ loanId: LOAN, body: 'Borrower sent pay stubs.' })).toEqual({ ok: true, value: { loanId: LOAN, body: `${NOTE_PREFIX}Borrower sent pay stubs.` } })
  })
  it('refuses an empty or huge note', () => {
    expect(checkNote({ loanId: LOAN, body: '' }).ok).toBe(false)
    expect(checkNote({ loanId: LOAN, body: 'x'.repeat(4001) }).ok).toBe(false)
  })
})

describe('checkStage', () => {
  it('moves only between active stages', () => {
    expect(checkStage({ loanId: LOAN, stage: 'processing' })).toEqual({ ok: true, value: { loanId: LOAN, stage: 'processing' } })
    for (const s of ['closed', 'lost', 'nurture', 'bogus']) expect(checkStage({ loanId: LOAN, stage: s }).ok).toBe(false)
  })
})

describe('checkLoanChanges', () => {
  it('takes allowed fields and cleans numbers', () => {
    expect(checkLoanChanges({ loanId: LOAN, changes: { loan_amount: '$350,000', note_rate: 6.875, term_months: 360, lender_name: ' UWM ' } })).toEqual({
      ok: true,
      value: { loanId: LOAN, changes: { loan_amount: 350000, note_rate: 6.875, term_months: 360, lender_name: 'UWM' } },
    })
  })
  it('refuses other fields and silly values', () => {
    expect(checkLoanChanges({ loanId: LOAN, changes: { stage: 'closed' } }).ok).toBe(false)
    expect(checkLoanChanges({ loanId: LOAN, changes: { assigned_lo_id: LOAN } }).ok).toBe(false)
    expect(checkLoanChanges({ loanId: LOAN, changes: {} }).ok).toBe(false)
    expect(checkLoanChanges({ loanId: LOAN, changes: { note_rate: 0.06875 * 1000 } }).ok).toBe(false)
    expect(checkLoanChanges({ loanId: LOAN, changes: { loan_amount: 350 } }).ok).toBe(false)
    expect(checkLoanChanges({ loanId: LOAN, changes: { term_months: 6 } }).ok).toBe(false)
    expect(checkLoanChanges({ loanId: LOAN, changes: { note_rate: 'abc' } }).ok).toBe(false)
  })
})

describe('checkClient', () => {
  it('takes what New Lead asks for, cleaned', () => {
    expect(checkClient({ firstName: ' Jane ', lastName: 'TEST', email: ' Jane@Example.com ', phone: '+1 (214) 555-0100' })).toEqual({
      ok: true,
      value: { existingContactId: null, firstName: 'Jane', lastName: 'TEST', email: 'jane@example.com', phone: '(214) 555-0100', phone10: '2145550100', purpose: 'purchase', referralSource: null },
    })
    const r = checkClient({ firstName: 'Jo', lastName: 'TEST', phone: '214.555.0100', purpose: 'heloc', referralSource: ' Pat Lee ' })
    expect(r.ok && r.value).toMatchObject({ email: null, phone10: '2145550100', purpose: 'heloc', referralSource: 'Pat Lee' })
  })
  it('needs both names and an email or phone', () => {
    expect(checkClient({ firstName: 'Jane', email: 'j@x.com' }).ok).toBe(false)
    expect(checkClient({ firstName: 'Jane', lastName: 'TEST' }).ok).toBe(false)
    expect(checkClient({ firstName: 'Jane', lastName: 'TEST', email: 'not-an-email' }).ok).toBe(false)
    expect(checkClient({ firstName: 'Jane', lastName: 'TEST', phone: '555-0100' }).ok).toBe(false)
    expect(checkClient({ firstName: 'Jane', lastName: 'TEST', phone: '214555010x' }).ok).toBe(false)
    expect(checkClient({ firstName: 'Jane', lastName: 'TEST', phone: '2145550100', purpose: 'investment_dscr' }).ok).toBe(false)
    expect(checkClient({ firstName: 'Jane 2145550100', lastName: 'TEST', phone: '2145550100' }).ok).toBe(false)
  })
  it('a new file for someone already here needs only their id', () => {
    expect(checkClient({ existingContactId: LOAN, purpose: 'refinance_rate_term' })).toEqual({
      ok: true,
      value: { existingContactId: LOAN, firstName: '', lastName: '', email: null, phone: null, phone10: null, purpose: 'refinance_rate_term', referralSource: null },
    })
    expect(checkClient({ existingContactId: 'abc' }).ok).toBe(false)
  })
})

describe('renamedFile', () => {
  it('keeps the file type', () => {
    expect(renamedFile('scan001.pdf', 'Pay stub Nov 2026')).toEqual({ ok: true, value: 'Pay stub Nov 2026.pdf' })
    expect(renamedFile('scan001.PDF', 'W-2 2025.pdf')).toEqual({ ok: true, value: 'W-2 2025.PDF' })
    expect(renamedFile('notes', 'Notes')).toEqual({ ok: true, value: 'Notes' })
  })
  it('refuses empty names and path characters', () => {
    expect(renamedFile('a.pdf', '').ok).toBe(false)
    expect(renamedFile('a.pdf', '../x').ok).toBe(false)
    expect(renamedFile('a.pdf', '.pdf').ok).toBe(false)
  })
})

describe('MCP messages', () => {
  it('reads requests and notifications', () => {
    expect(readRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).toEqual({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: undefined })
    const n = readRpc({ jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(n && isNotification(n)).toBe(true)
    expect(readRpc({ method: 'x' })).toBeNull()
    expect(readRpc([{ jsonrpc: '2.0', id: 1, method: 'x' }])).toBeNull()
  })
  it('answers initialize with a version Grok asked for, or the newest', () => {
    expect(initializeResult('2025-03-26').protocolVersion).toBe('2025-03-26')
    expect(initializeResult('2099-01-01').protocolVersion).toBe('2025-06-18')
    expect(initializeResult(undefined).capabilities).toEqual({ tools: { listChanged: false } })
  })
  it('writes the change log reason', () => {
    expect(changeReason('Connor', 'add_note')).toBe('Done by Grok for Connor (add_note)')
  })
})

describe('GET help', () => {
  it('lists every action with its JSON, marking what this key may use', () => {
    const help = describeActions({ ...none, notes: true })
    expect(help.actions.map((a) => a.name)).toEqual(TOOLS.map((t) => t.name))
    const note = help.actions.find((a) => a.name === 'add_note')!
    expect(note.allowedForThisKey).toBe(true)
    expect(help.actions.find((a) => a.name === 'list_files')!.allowedForThisKey).toBe(false)
    expect(note.request).toEqual({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'add_note', arguments: EXAMPLE_ARGS.add_note } })
  })
  it('every example passes its own checks', () => {
    for (const t of TOOLS) expect(EXAMPLE_ARGS[t.name], t.name).toBeDefined()
    expect(checkTask(EXAMPLE_ARGS.create_task, '2026-12-15').ok).toBe(true)
    expect(checkNote(EXAMPLE_ARGS.add_note).ok).toBe(true)
    expect(checkStage(EXAMPLE_ARGS.move_stage).ok).toBe(true)
    expect(checkLoanChanges(EXAMPLE_ARGS.update_loan_details).ok).toBe(true)
    expect(checkClient(EXAMPLE_ARGS.create_client).ok).toBe(true)
  })
  it("tells an MCP client's stream request apart from a plain GET", () => {
    expect(wantsEventStream('text/event-stream')).toBe(true)
    expect(wantsEventStream('application/json, text/event-stream')).toBe(false)
    expect(wantsEventStream(null)).toBe(false)
    expect(wantsEventStream('*/*')).toBe(false)
  })
})
