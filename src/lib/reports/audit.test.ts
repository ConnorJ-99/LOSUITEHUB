import { describe, expect, it } from 'vitest'
import { auditDay, auditFiles, auditMissing, auditSections, changeValue, missingCounts, NO_RECORDS, type AuditFile, type AuditRecords } from './audit'

const file = (id: string, over: Partial<AuditFile> = {}): AuditFile => ({
  id,
  stage: 'closed',
  stageChangedAt: '2026-12-04T18:00:00Z',
  borrower: `Person ${id}`,
  hasBorrower: true,
  loId: 'lo1',
  loName: 'LO One',
  purpose: 'purchase',
  occupancy: 'Primary',
  loanType: 'Conventional',
  property: '1 Main St, Dallas',
  loanAmount: 300_000,
  rate: 6.5,
  termMonths: 360,
  program: '30 Year Fixed',
  lender: 'A Lender',
  lenderLoanNumber: 'L1',
  ariveLoanNumber: 'A1',
  closingDate: '2026-11-30',
  fundingDate: '2026-12-03',
  lostReason: null,
  ...over,
})
const lost = (id: string, reason: string | null, over: Partial<AuditFile> = {}) => file(id, { stage: 'lost', lostReason: reason, loanAmount: null, closingDate: null, fundingDate: null, ...over })
const dec = { from: '2026-12-01', to: '2026-12-31', loId: null, stage: null }

describe('which files an audit covers', () => {
  it('uses the funding date, else closing, else the day it was marked', () => {
    expect(auditDay(file('a'))).toBe('2026-12-03')
    expect(auditDay(file('a', { fundingDate: null }))).toBe('2026-11-30')
    // 11 PM Central on the 4th; a lost file never uses a planned closing date.
    expect(auditDay(lost('b', null, { closingDate: '2026-10-01', stageChangedAt: '2026-12-05T05:00:00Z' }))).toBe('2026-12-04')
  })
  it('filters by dates, loan officer and outcome', () => {
    const files = [file('a'), file('old', { fundingDate: '2026-11-30' }), lost('b', null), file('c', { loId: null })]
    expect(auditFiles(files, dec).map((f) => f.id)).toEqual(['b', 'a', 'c'])
    expect(auditFiles(files, { ...dec, stage: 'lost' }).map((f) => f.id)).toEqual(['b'])
    expect(auditFiles(files, { ...dec, loId: 'none' }).map((f) => f.id)).toEqual(['c'])
  })
})

describe('required fields', () => {
  it('a complete closed file is missing nothing', () => expect(auditMissing(file('a'))).toEqual([]))
  it('lists what a closed file is missing', () => {
    expect(auditMissing(file('a', { fundingDate: null, property: 'TBD, TX', rate: null, lenderLoanNumber: ' ', loId: null }))).toEqual(['Loan officer', 'Funding date', 'Property address', 'Note rate', 'Lender loan #'])
  })
  it('counts conditions left open and letters with no PDF, on that file only', () => {
    const c = (loanId: string, status: 'outstanding' | 'cleared' | 'submitted') => ({ loanId, body: 'x', party: 'borrower' as const, status, statusAt: '2026-12-01T18:00:00Z' })
    const l = { loanId: 'a', reference: 'R', version: 1, issuedOn: '2026-10-01', expiresOn: '2026-12-30', home: null, price: 1, loanAmount: 1, rate: null, hasPdf: false, by: null }
    const r: AuditRecords = { ...NO_RECORDS, conditions: [c('a', 'outstanding'), c('a', 'submitted'), c('a', 'cleared'), c('b', 'outstanding')], letters: [l] }
    expect(auditMissing(file('a'), r)).toEqual(['2 conditions not cleared or waived', '1 pre-approval letter with no saved PDF'])
  })
  it('a lost file needs a detailed reason, and a denied one its adverse reason', () => {
    expect(auditMissing(lost('a', 'Denied: Credit history - score fell to 540'))).toEqual([])
    expect(auditMissing(lost('a', 'Did not qualify'))).toEqual(['Lost reason needs an outcome'])
    expect(auditMissing(lost('a', null))).toEqual(['No lost reason'])
  })
  it('counts the most common gaps', () => {
    expect(missingCounts([['Note rate', '2 conditions not cleared or waived'], ['1 condition not cleared or waived'], []])).toEqual([
      { label: 'Conditions not cleared or waived', count: 2 },
      { label: 'Note rate', count: 1 },
    ])
  })
})

describe('the audit as tables', () => {
  const records: AuditRecords = {
    stages: [
      { loanId: 'a', from: 'lead', to: 'closed', reason: null, at: '2026-12-04T18:00:00Z', by: 'LO One' },
      { loanId: 'a', from: null, to: 'lead', reason: null, at: '2026-10-01T18:00:00Z', by: null },
      { loanId: 'zz', from: null, to: 'lead', reason: null, at: '2026-10-01T18:00:00Z', by: null },
    ],
    letters: [2, 1].map((version) => ({ loanId: 'a', reference: 'MPS-1', version, issuedOn: '2026-10-02', expiresOn: '2026-12-30', home: null, price: 400_000, loanAmount: 300_000, rate: 6.5, hasPdf: true, by: 'LO One' })),
    conditions: [{ loanId: 'a', body: 'Pay stubs', party: 'borrower', status: 'cleared', statusAt: '2026-11-01T18:00:00Z' }],
    conditionEvents: [{ loanId: 'a', event: 'status', body: 'Pay stubs', from: 'received', to: 'cleared', note: null, at: '2026-11-01T18:00:00Z', by: 'LO One' }],
    changes: [
      { loanId: 'a', field: 'note_rate', from: '6.25%', to: '6.5%', reason: null, at: '2026-11-02T18:00:00Z', by: 'LO One' },
      { loanId: 'a', field: 'next_action', from: null, to: 'x', reason: null, at: '2026-11-02T18:00:00Z', by: null },
    ],
  }
  it('gives every row as many cells as its columns, and leaves out other files', () => {
    const sections = auditSections([file('a'), lost('b', null)], records, { details: true })
    expect(sections.map((s) => [s.id, s.rows.length])).toEqual([['files', 2], ['details', 2], ['stages', 2], ['letters', 2], ['conditions', 1], ['conditionHistory', 1], ['changes', 1]])
    for (const s of sections) {
      for (const r of s.rows) expect(r).toHaveLength(s.columns.length)
      expect(s.fileIds).toHaveLength(s.rows.length)
    }
  })
  it('puts history oldest first, letters by version, and says who', () => {
    const [, stages, letters] = auditSections([file('a')], records)
    expect(stages.rows.map((r) => r.slice(1, 5))).toEqual([
      ['Oct 1, 2026, 1:00 PM', 'New file', 'Lead', 'Not recorded'],
      ['Dec 4, 2026, 12:00 PM', 'Lead', 'Closed', 'LO One'],
    ])
    expect(letters.rows.map((r) => r[3])).toEqual(['v1', 'v2'])
  })
  it('says when condition history is not kept yet', () => {
    expect(auditSections([], NO_RECORDS).find((s) => s.id === 'conditionHistory')!.empty).toMatch(/isn't being kept yet/)
  })
  it('words logged values', () => {
    expect(changeValue('note_rate', '6.5')).toBe('6.5%')
    expect(changeValue('assigned_lo_id', 'u1', new Map([['u1', 'LO One']]))).toBe('LO One')
    expect(changeValue('purpose', 'purchase')).toBe('Purchase')
    expect(changeValue('loan_amount', null)).toBeNull()
  })
})
