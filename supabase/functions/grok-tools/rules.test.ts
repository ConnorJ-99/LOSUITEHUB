import { describe, expect, it } from 'vitest'
import {
  findTool,
  bearerKey,
  changeReason,
  checkClient,
  checkCondition,
  checkMilestones,
  checkPartner,
  checkPartnerLink,
  checkUpload,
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
  sniffType,
  storagePathFor,
  TOOLS,
  type Access,
  wantsEventStream,
} from './rules'

const KEY = 'mpsg_' + 'a1'.repeat(32)
const LOAN = '11111111-2222-4333-8444-555555555555'
const none: Access = { read: false, tasks: false, notes: false, stage: false, loanDetails: false, documents: false, clients: false, partners: false, milestones: false, conditions: false, upload: false }
const all: Access = { read: true, tasks: true, notes: true, stage: true, loanDetails: true, documents: true, clients: true, partners: true, milestones: true, conditions: true, upload: true }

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
      value: {
        existingContactId: null, firstName: 'Jane', lastName: 'TEST', email: 'jane@example.com', phone: '(214) 555-0100', phone10: '2145550100', purpose: 'purchase', referralSource: null,
        loanType: null, purchasePrice: null, loanAmount: null, stage: 'lead', note: null,
      },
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
      value: { existingContactId: LOAN, firstName: '', lastName: '', email: null, phone: null, phone10: null, purpose: 'refinance_rate_term', referralSource: null,
        loanType: null, purchasePrice: null, loanAmount: null, stage: 'lead', note: null,
      },
    })
    expect(checkClient({ existingContactId: 'abc' }).ok).toBe(false)
  })
  it("takes the file's first facts: loan type, price, amount, stage and a note", () => {
    const r = checkClient({ firstName: 'Jane', lastName: 'TEST', phone: '2145550100', loanType: 'fha', purchasePrice: '$425,000', loanAmount: 410112.5, stage: 'pre_qualified', note: ' From an email ' })
    expect(r.ok && r.value).toMatchObject({ loanType: 'fha', purchasePrice: 425000, loanAmount: 410112.5, stage: 'pre_qualified', note: NOTE_PREFIX + 'From an email' })
    const base = { firstName: 'Jane', lastName: 'TEST', phone: '2145550100' }
    expect(checkClient({ ...base, loanType: 'jumbo' }).ok).toBe(false)
    expect(checkClient({ ...base, purchasePrice: 425 }).ok).toBe(false)
    expect(checkClient({ ...base, stage: 'closed' }).ok).toBe(false)
    expect(checkClient({ ...base, stage: 'lost' }).ok).toBe(false)
    expect(checkClient({ ...base, note: 'SSN 123-45-6789' })).toEqual({ ok: false, error: SSN_REFUSED })
  })
})

describe('checkPartner and checkPartnerLink', () => {
  it("takes Grok's own tool names and role spellings", () => {
    expect(findTool('add_contact')?.name).toBe('add_partner')
    expect(findTool('update_contact')?.name).toBe('update_partner')
    expect(findTool('link_contact_to_file')?.name).toBe('link_partner_to_file')
    expect(findTool('toString')).toBeNull()
    const id = '00000000-0000-4000-8000-000000000001'
    const role = (r: string) => { const c = checkPartnerLink({ loanId: id, partnerId: id, role: r }); return c.ok ? c.value.role : null }
    expect(role('buyers_agent')).toBe('buyer_agent')
    expect(role("Buyer's agent")).toBe('buyer_agent')
    expect(role('insurance')).toBe('insurance_agent')
    expect(role('escrow')).toBe('escrow_officer')
    expect(role('title')).toBe('title')
    expect(role('lender')).toBeNull()
  })
  it('adds a partner with a kind, a name and an email or phone', () => {
    const r = checkPartner({ kind: 'realtor', name: ' Pat Lee ', company: 'KW', email: 'Pat@X.com', phone: '972 555 0100', licenseNumber: '0123456' }, 'add')
    expect(r).toEqual({
      ok: true,
      value: { partnerId: null, fields: { kind: 'realtor', name: 'Pat Lee', company: 'KW', email: 'pat@x.com', phone: '(972) 555-0100', phone10: '9725550100', licenseNumber: '0123456' } },
    })
    expect(checkPartner({ kind: 'realtor', name: 'Pat' }, 'add').ok).toBe(false)
    expect(checkPartner({ kind: 'lawyer', name: 'Pat', email: 'p@x.com' }, 'add').ok).toBe(false)
    expect(checkPartner({ kind: 'realtor', email: 'p@x.com' }, 'add').ok).toBe(false)
  })
  it('updates only the fields given, never the kind', () => {
    expect(checkPartner({ partnerId: LOAN, phone: '9725550199' }, 'update')).toEqual({ ok: true, value: { partnerId: LOAN, fields: { phone: '(972) 555-0199', phone10: '9725550199' } } })
    expect(checkPartner({ partnerId: LOAN }, 'update').ok).toBe(false)
    expect(checkPartner({ partnerId: LOAN, kind: 'title' }, 'update').ok).toBe(false)
    expect(checkPartner({ partnerId: 'x', phone: '9725550199' }, 'update').ok).toBe(false)
  })
  it('links a partner in a partner role only', () => {
    expect(checkPartnerLink({ loanId: LOAN, partnerId: LOAN, role: 'listing_agent' })).toEqual({ ok: true, value: { loanId: LOAN, partnerId: LOAN, role: 'listing_agent', replace: false } })
    expect(checkPartnerLink({ loanId: LOAN, partnerId: LOAN, role: 'processor' }).ok).toBe(false)
    expect(checkPartnerLink({ loanId: LOAN, partnerId: LOAN, role: 'buyer_agent', replace: true }).ok && true).toBe(true)
  })
})

describe('checkMilestones', () => {
  const today = '2026-12-16'
  it('takes key dates and steps', () => {
    expect(checkMilestones({ loanId: LOAN, dates: { contract_date: '2026-12-10', closing_date: '2027-01-15' }, steps: [{ step: 'appraisal' }, { step: 'ctc', doneOn: '2026-12-16', partnerNotified: true }] }, today)).toEqual({
      ok: true,
      value: {
        loanId: LOAN,
        dates: { contract_date: '2026-12-10', closing_date: '2027-01-15' },
        steps: [{ step: 'appraisal', doneOn: null, partnerNotified: null }, { step: 'ctc', doneOn: '2026-12-16', partnerNotified: true }],
      },
    })
  })
  it('refuses other dates, closing and funding steps, future steps and repeats', () => {
    expect(checkMilestones({ loanId: LOAN, dates: { funding_date: '2026-12-20' } }, today).ok).toBe(false)
    expect(checkMilestones({ loanId: LOAN, dates: { closing_date: '2026-02-30' } }, today).ok).toBe(false)
    expect(checkMilestones({ loanId: LOAN, steps: [{ step: 'closing' }] }, today).ok).toBe(false)
    expect(checkMilestones({ loanId: LOAN, steps: [{ step: 'funded' }] }, today).ok).toBe(false)
    expect(checkMilestones({ loanId: LOAN, steps: [{ step: 'ctc', doneOn: '2026-12-17' }] }, today).ok).toBe(false)
    expect(checkMilestones({ loanId: LOAN, steps: [{ step: 'ctc' }, { step: 'ctc' }] }, today).ok).toBe(false)
    expect(checkMilestones({ loanId: LOAN, steps: [{ step: 'CTC; drop' }] }, today).ok).toBe(false)
    expect(checkMilestones({ loanId: LOAN }, today).ok).toBe(false)
  })
})

describe('checkCondition', () => {
  const today = '2026-12-16'
  it('adds with words, an optional party, due date and notes', () => {
    expect(checkCondition({ loanId: LOAN, body: ' LOE for deposit ', party: 'borrower', dueOn: '2026-12-20' }, 'add', today)).toEqual({
      ok: true,
      value: { id: LOAN, fields: { body: 'LOE for deposit', party: 'borrower', dueOn: '2026-12-20' } },
    })
    expect(checkCondition({ loanId: LOAN }, 'add', today).ok).toBe(false)
    expect(checkCondition({ loanId: LOAN, body: 'x', party: 'lender' }, 'add', today).ok).toBe(false)
    expect(checkCondition({ loanId: LOAN, body: 'SSN 123456789' }, 'add', today)).toEqual({ ok: false, error: SSN_REFUSED })
  })
  it('updates the status or other fields given', () => {
    expect(checkCondition({ conditionId: LOAN, status: 'received' }, 'update', today)).toEqual({ ok: true, value: { id: LOAN, fields: { status: 'received' } } })
    expect(checkCondition({ conditionId: LOAN, status: 'deleted' }, 'update', today).ok).toBe(false)
    expect(checkCondition({ conditionId: LOAN }, 'update', today).ok).toBe(false)
  })
})

describe('checkUpload', () => {
  const pdf = btoa('%PDF-1.4\n%test\n')
  it('takes a PDF or photo, its type from its bytes', () => {
    const r = checkUpload({ loanId: LOAN, fileName: 'LOE deposit', contentBase64: pdf, kind: 'explanation_letter' })
    expect(r.ok && { ...r.value, bytes: r.value.bytes.length }).toEqual({ loanId: LOAN, fileName: 'LOE deposit.pdf', bytes: 15, contentType: 'application/pdf', kind: 'explanation_letter', conditionId: null })
    const named = checkUpload({ loanId: LOAN, fileName: 'scan.PDF', contentBase64: 'data:application/pdf;base64,' + pdf })
    expect(named.ok && named.value.fileName).toBe('scan.PDF')
    const jpg = checkUpload({ loanId: LOAN, fileName: 'id.png', contentBase64: btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2)) })
    expect(jpg.ok && [jpg.value.fileName, jpg.value.contentType, jpg.value.kind]).toEqual(['id.jpg', 'image/jpeg', 'other'])
  })
  it('refuses other files, bad base64, big files and SSNs in the name', () => {
    expect(checkUpload({ loanId: LOAN, fileName: 'a.exe', contentBase64: btoa('MZ\x90\x00') }).ok).toBe(false)
    expect(checkUpload({ loanId: LOAN, fileName: 'a.pdf', contentBase64: 'not base64!' }).ok).toBe(false)
    expect(checkUpload({ loanId: LOAN, fileName: 'a.pdf', contentBase64: 'A'.repeat(14_000_004) }).ok).toBe(false)
    expect(checkUpload({ loanId: LOAN, fileName: '123-45-6789.pdf', contentBase64: pdf })).toEqual({ ok: false, error: SSN_REFUSED })
    expect(checkUpload({ loanId: LOAN, fileName: 'a/b.pdf', contentBase64: pdf }).ok).toBe(false)
    expect(checkUpload({ loanId: LOAN, fileName: 'a.pdf', contentBase64: pdf, kind: 'ssn_card' }).ok).toBe(false)
  })
  it('knows HEIC and PNG, and makes app-style storage paths', () => {
    expect(sniffType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.contentType).toBe('image/png')
    expect(sniffType(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]))?.contentType).toBe('image/heic')
    expect(storagePathFor('org', 'loan', 'Pay stub (Nov).pdf', 'id')).toBe('org/loan/id-Pay-stub-Nov-.pdf')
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
    expect(checkPartner(EXAMPLE_ARGS.add_partner, 'add').ok).toBe(true)
    expect(checkPartner(EXAMPLE_ARGS.update_partner, 'update').ok).toBe(true)
    expect(checkPartnerLink(EXAMPLE_ARGS.link_partner_to_file).ok).toBe(true)
    expect(checkMilestones(EXAMPLE_ARGS.update_milestones, '2026-12-16').ok).toBe(true)
    expect(checkCondition(EXAMPLE_ARGS.add_condition, 'add', '2026-12-16').ok).toBe(true)
    expect(checkCondition(EXAMPLE_ARGS.update_condition, 'update', '2026-12-16').ok).toBe(true)
    expect(checkUpload(EXAMPLE_ARGS.upload_document).ok).toBe(true)
  })
  it("tells an MCP client's stream request apart from a plain GET", () => {
    expect(wantsEventStream('text/event-stream')).toBe(true)
    expect(wantsEventStream('application/json, text/event-stream')).toBe(false)
    expect(wantsEventStream(null)).toBe(false)
    expect(wantsEventStream('*/*')).toBe(false)
  })
})
