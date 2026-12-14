import { describe, expect, it } from 'vitest'
import type { PipelineStage } from '@/lib/pipeline/stages'
import { NO_REASON, pipelineReport, reportCsv, reportSections, type ReportFile, type StageMove } from './pipelineReport'

const TODAY = '2026-12-14'
const nov = { from: '2026-11-01', to: '2026-11-30', loId: null }

const file = (id: string, over: Partial<ReportFile> = {}): ReportFile => ({
  id,
  createdAt: '2026-11-02T15:00:00Z',
  stage: 'lead',
  stageChangedAt: '2026-11-02T15:00:00Z',
  imported: false,
  loId: 'lo1',
  loName: 'LO One',
  borrower: `Person ${id}`,
  purpose: 'purchase',
  loanAmount: 300_000,
  lender: null,
  program: null,
  rate: null,
  closingDate: null,
  fundingDate: null,
  lostReason: null,
  ...over,
})
const move = (loanId: string, toStage: PipelineStage, at: string, lostReason: string | null = null): StageMove => ({ loanId, toStage, at: at.length === 10 ? `${at}T18:00:00Z` : at, lostReason })
const stage = (r: ReturnType<typeof pipelineReport>, s: PipelineStage) => r.stages.find((x) => x.stage === s)!

describe('active pipeline by stage', () => {
  const f = file('a', { stage: 'processing', createdAt: '2026-10-20T15:00:00Z' })
  const moves = [move('a', 'lead', '2026-10-20'), move('a', 'under_contract', '2026-11-10'), move('a', 'processing', '2026-12-05')]
  it('is where each file stood at the end of the range, not today', () => {
    expect(stage(pipelineReport([f], moves, nov, TODAY), 'under_contract')).toMatchObject({ count: 1, amount: 300_000 })
    expect(stage(pipelineReport([f], moves, { ...nov, from: '2026-12-01', to: '2026-12-31' }, TODAY), 'processing').count).toBe(1)
  })
  it('leaves out files not made yet, and stops at today', () => {
    const r = pipelineReport([f], moves, { ...nov, from: '2026-09-01', to: '2026-09-30' }, TODAY)
    expect(r.active).toEqual([])
    expect(pipelineReport([f], moves, { ...nov, to: '2026-12-31' }, TODAY).asOf).toBe(TODAY)
  })
  it('does not count Nurture, Closed or Lost as active', () => {
    const files = [file('n', { stage: 'nurture' }), file('c', { stage: 'closed' }), file('l', { stage: 'lost' })]
    const r = pipelineReport(files, files.map((x) => move(x.id, x.stage, '2026-11-03')), nov, TODAY)
    expect(r.active).toEqual([])
    expect(r.nurture).toBe(1)
  })
  it('uses the current stage for a file with no history', () => {
    expect(stage(pipelineReport([file('a')], [], nov, TODAY), 'lead').count).toBe(1)
  })
})

describe('average days in each stage', () => {
  it('averages the stays that ended in the range', () => {
    const moves = [move('a', 'lead', '2026-10-30'), move('a', 'contacted', '2026-11-03'), move('b', 'lead', '2026-11-05'), move('b', 'contacted', '2026-11-11'), move('b', 'pre_qualified', '2026-12-02')]
    const r = pipelineReport([file('a', { stage: 'contacted' }), file('b', { stage: 'pre_qualified' })], moves, nov, TODAY)
    expect(stage(r, 'lead')).toMatchObject({ averageDays: 5, stays: 2 })
    // Still there, or left after the range.
    expect(stage(r, 'contacted')).toMatchObject({ averageDays: null, stays: 0 })
  })
})

describe('average days for imported files', () => {
  it('leaves out the first stage, which starts on the import day', () => {
    const moves = [move('a', 'lead', '2026-11-03'), move('a', 'contacted', '2026-11-04'), move('a', 'pre_qualified', '2026-11-10')]
    const r = pipelineReport([file('a', { stage: 'pre_qualified', imported: true })], moves, nov, TODAY)
    expect(stage(r, 'lead').stays).toBe(0)
    expect(stage(r, 'contacted')).toMatchObject({ averageDays: 6, stays: 1 })
  })
})

describe('files opened and closed', () => {
  it('uses Central time and leaves out imports', () => {
    const files = [file('late', { createdAt: '2026-12-01T04:00:00Z' }), file('next', { createdAt: '2026-12-01T07:00:00Z' }), file('imp', { imported: true })]
    expect(pipelineReport(files, [], nov, TODAY).opened.map((x) => x.id)).toEqual(['late'])
  })
  it('counts a closing on its funding date, else the closing date', () => {
    const files = [
      file('f', { stage: 'closed', closingDate: '2026-10-30', fundingDate: '2026-11-02' }),
      file('c', { stage: 'closed', closingDate: '2026-11-20', imported: true }),
      file('x', { stage: 'closed', closingDate: '2026-11-29', fundingDate: '2026-12-01' }),
    ]
    expect(pipelineReport(files, [], nov, TODAY).closed.map((x) => x.file.id)).toEqual(['c', 'f'])
  })
})

describe('lost files', () => {
  const lost = (id: string, reason: string | null, over: Partial<ReportFile> = {}) => file(id, { stage: 'lost', lostReason: reason, ...over })
  it('groups by reason, ignoring case, using the wording on the file', () => {
    const files = [lost('a', 'Did not qualify'), lost('b', 'did not qualify'), lost('c', 'Rate or fees too high')]
    const moves = [move('a', 'lost', '2026-11-05', 'old words'), move('b', 'lost', '2026-11-06'), move('c', 'lost', '2026-11-07')]
    expect(pipelineReport(files, moves, nov, TODAY).reasons).toEqual([
      { reason: 'Did not qualify', count: 2, amount: 600_000 },
      { reason: 'Rate or fees too high', count: 1, amount: 300_000 },
    ])
  })
  it('groups detailed reasons without their details', () => {
    const files = [lost('a', 'Denied: Credit history - score fell to 540'), lost('b', 'Denied: Credit history - two late mortgages')]
    const r = pipelineReport(files, files.map((f) => move(f.id, 'lost', '2026-11-05')), nov, TODAY)
    expect(r.reasons).toEqual([{ reason: 'Denied: Credit history', count: 2, amount: 600_000 }])
    expect(r.lost.map((l) => l.reason)).toContain('Denied: Credit history - score fell to 540')
  })
  it('leaves out a file reopened in the range, and keeps one reopened after it', () => {
    const f = file('a', { stage: 'contacted' })
    const back = (day: string) => [move('a', 'lost', '2026-11-05', 'Stopped responding'), move('a', 'contacted', day)]
    expect(pipelineReport([f], back('2026-11-20'), nov, TODAY).lost).toEqual([])
    expect(pipelineReport([f], back('2026-12-02'), nov, TODAY).lost[0]).toMatchObject({ day: '2026-11-05', reason: 'Stopped responding' })
  })
  it('says when there is no reason, and leaves out files imported as Lost', () => {
    const files = [lost('a', null), lost('i', 'Old site', { imported: true })]
    expect(pipelineReport(files, files.map((f) => move(f.id, 'lost', '2026-11-05')), nov, TODAY).lost.map((l) => l.reason)).toEqual([NO_REASON])
  })
})

describe('filters and exports', () => {
  it('keeps to one loan officer, or to unassigned files', () => {
    const files = [file('a'), file('b', { loId: 'lo2' }), file('c', { loId: null, loName: null })]
    const opened = (loId: string | null) => pipelineReport(files, [], { ...nov, loId }, TODAY).opened.map((f) => f.id).sort()
    expect([opened('lo2'), opened('none'), opened(null)]).toEqual([['b'], ['c'], ['a', 'b', 'c']])
  })
  it('gives every row as many cells as its section has columns', () => {
    const files = [file('a'), file('b', { stage: 'closed', fundingDate: '2026-11-02', rate: 6.5 }), file('c', { stage: 'lost' })]
    const sections = reportSections(pipelineReport(files, [], nov, TODAY))
    for (const s of sections) {
      expect(s.rows.length).toBeGreaterThan(0)
      for (const r of s.rows) expect(r).toHaveLength(s.columns.length)
      if (s.fileIds) expect(s.fileIds).toHaveLength(s.rows.length)
    }
    expect(sections[0].rows.at(-1)).toEqual(['Total', 1, 300_000, null, null])
    const csv = reportCsv(sections, [['From', nov.from]])
    expect(csv[0]).toEqual(['From', '2026-11-01'])
    expect(csv.filter((r) => r[0] === 'Files opened')).toHaveLength(1)
  })
  it('keeps a name that looks like a formula as words in the CSV', () => {
    const csv = reportCsv(reportSections(pipelineReport([file('a', { borrower: '=HYPERLINK(1)' })], [], nov, TODAY)), [])
    expect(csv.flat()).toContain("'=HYPERLINK(1)")
    expect(csv.flat()).not.toContain('=HYPERLINK(1)')
  })
})
