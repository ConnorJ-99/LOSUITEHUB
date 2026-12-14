import { describe, expect, it } from 'vitest'
import type { RegisterRow } from '@/lib/closed/register'
import { applicationDay, businessMetrics, endedLoans, enteredClosed, lastMonths, metricSections, metricsByLo, metricYears, periodRange, type PipelineLoan } from './business'

const file = (id: string, createdAt: string, stage: string, extra: Partial<PipelineLoan> = {}): PipelineLoan => ({ id, createdAt, stage, imported: false, loId: 'connor', leadSource: 'company', contactId: `p-${id}`, borrower: `Person ${id}`, applicationOn: null, endedOn: null, ...extra })
const closed = (id: string, productionDate: string, loanAmount: number, gross: number | null, loComp: number | null, extra: Partial<RegisterRow> = {}) =>
  ({ id, productionDate, loanAmount, gross, loComp, net: gross == null || loComp == null ? null : gross - loComp, loId: 'connor', leadSourceType: 'company', ...extra }) as RegisterRow

const nov = { from: '2026-11-01', to: '2026-11-30', loId: null, leadSource: null }

describe('business metrics', () => {
  const files = [
    file('a', '2026-11-03T15:00:00Z', 'lead'),
    file('b', '2026-11-05T15:00:00Z', 'pre_approved'),
    file('c', '2026-11-06T15:00:00Z', 'closed'),
    // Same person twice in the month counts once.
    file('d', '2026-11-07T15:00:00Z', 'lost', { contactId: 'p-a' }),
    // Made Oct 31 at 11 pm Central (Nov 1 UTC): October.
    file('e', '2026-11-01T04:30:00Z', 'processing'),
    // An imported closed client isn't a lead.
    file('f', '2026-11-08T15:00:00Z', 'closed', { imported: true }),
    file('g', '2026-11-09T15:00:00Z', 'under_contract', { loId: 'dave', leadSource: 'self' }),
  ]
  const funded = [closed('c', '2026-11-20', 400_000, 8_000, 2_820), closed('f', '2026-11-02', 200_000, null, null), closed('x', '2026-10-30', 300_000, 6_000, 2_115)]

  it('counts leads, active clients, closed loans, volume and revenue for the period', () => {
    expect(businessMetrics(files, funded, nov)).toEqual({
      newLeads: 4, // a (and d), b, c, g
      activeClients: 3, // b, e, g
      closedLoans: 2,
      fundedVolume: 600_000,
      averageLoan: 300_000,
      conversionPct: 25, // 1 of 4 people closed
      convertedLeads: 1,
      // c has no end date here: see pull-through below.
      endedLoans: 0,
      pulledThrough: 0,
      pullThroughPct: null,
      averageDaysToClose: null,
      daysToCloseLoans: 0,
      grossRevenue: 8_000,
      loComp: 2_820,
      companyRevenue: 5_180,
      missingRevenue: 1,
    })
  })
  it('filters by loan officer and lead source', () => {
    expect(businessMetrics(files, funded, { ...nov, loId: 'dave' })).toMatchObject({ newLeads: 1, activeClients: 1, closedLoans: 0, conversionPct: 0, averageLoan: null })
    expect(businessMetrics(files, funded, { ...nov, leadSource: 'self' }).newLeads).toBe(1)
  })
  it('no leads = no conversion figure', () => {
    expect(businessMetrics([], [], nov).conversionPct).toBeNull()
  })
  it('by loan officer, busiest first', () => {
    const rows = metricsByLo(files, funded, nov, new Map([['connor', 'Connor'], ['dave', 'Dave']]))
    expect(rows.map((r) => [r.name, r.m.newLeads, r.m.closedLoans])).toEqual([['Connor', 3, 2], ['Dave', 1, 0]])
  })
  it('a file in Underwriting is an active client', () => {
    expect(businessMetrics([file('u', '2026-01-01T15:00:00Z', 'underwriting')], [], nov).activeClients).toBe(1)
  })
  it('periods and months', () => {
    expect(periodRange('last_year', '2026-11-13')).toEqual({ from: '2025-01-01', to: '2025-12-31' })
    expect(periodRange('this_quarter', '2026-11-13')).toEqual({ from: '2026-10-01', to: '2026-12-31' })
    expect(periodRange('last_month', '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' })
    expect(periodRange('ytd', '2026-11-13')).toEqual({ from: '2026-01-01', to: '2026-11-13' })
    expect(periodRange('last_12', '2026-11-13')).toEqual({ from: '2025-12-01', to: '2026-11-30' })
    expect(lastMonths('2026-03-05', 3).map((m) => m.label)).toEqual(['Jan 2026', 'Feb 2026', 'Mar 2026'])
    expect(lastMonths('2024-02-10', 1)[0].to).toBe('2024-02-29')
  })
})

describe('pull-through and days to close', () => {
  const ended = (id: string, stage: string, applicationOn: string | null, endedOn: string | null, extra: Partial<PipelineLoan> = {}) => file(id, '2026-09-01T15:00:00Z', stage, { applicationOn, endedOn, ...extra })
  const files = [
    ended('a', 'closed', '2026-10-21', '2026-11-20'),
    ended('b', 'closed', '2026-10-02', '2026-11-11'),
    // Closed with no application date: it pulled through, but adds no days.
    ended('c', 'closed', null, '2026-11-12'),
    ended('d', 'lost', '2026-10-05', '2026-11-13'),
    ended('e', 'nurture', '2026-10-05', '2026-11-14', { loId: 'dave' }),
    // Lost as a lead: never a loan.
    ended('f', 'lost', null, '2026-11-13'),
    // An old loan entered already closed, one that closed in another month, and one still open.
    ended('g', 'closed', null, '2026-11-13', { imported: true }),
    ended('h', 'closed', '2026-09-05', '2026-10-31'),
    ended('i', 'processing', '2026-11-02', null),
    // An application dated after closing.
    ended('j', 'closed', '2026-11-25', '2026-11-15'),
  ]
  it('counts loans that ended in the period', () => {
    expect(businessMetrics(files, [], nov)).toMatchObject({ endedLoans: 6, pulledThrough: 4, pullThroughPct: 66.7, averageDaysToClose: 35, daysToCloseLoans: 2 })
    expect(endedLoans(files, nov).map((e) => [e.file.id, e.days])).toEqual([['a', 30], ['j', null], ['e', null], ['d', null], ['c', null], ['b', 40]])
  })
  it('by loan officer', () => {
    expect(businessMetrics(files, [], { ...nov, loId: 'dave' })).toMatchObject({ endedLoans: 1, pullThroughPct: 0, averageDaysToClose: null })
  })
  it('knows an old loan and an application date from the stage history', () => {
    const m = (toStage: 'lead' | 'closed' | 'processing' | 'under_contract', at: string) => ({ toStage, at })
    expect(enteredClosed([m('closed', '2026-10-29T15:00:00Z')])).toBe(true)
    expect(enteredClosed([m('closed', '2026-11-29T15:00:00Z'), m('lead', '2026-10-29T15:00:00Z')])).toBe(false)
    expect(enteredClosed([])).toBe(false)
    // 11 PM Central on the 2nd.
    const moves = [m('processing', '2026-11-05T15:00:00Z'), m('under_contract', '2026-11-03T05:00:00Z'), m('lead', '2026-10-29T15:00:00Z')]
    expect(applicationDay(moves, null)).toBe('2026-11-02')
    expect(applicationDay(moves, '2026-10-30')).toBe('2026-10-30')
    expect(applicationDay([m('lead', '2026-10-29T15:00:00Z')], null)).toBeNull()
  })
  it('lays out the tables: months and years with the loan officer filter, every row as wide as its columns', () => {
    const loans = [closed('a', '2026-11-20', 400_000, null, null), closed('old', '2024-02-01', 100_000, null, null)]
    expect(metricYears(files, loans)).toEqual([2026, 2024])
    const sections = metricSections(files, loans, nov, new Map([['connor', 'Connor'], ['dave', 'Dave']]), '2026-12-14')
    expect(sections.map((s) => [s.id, s.rows.length])).toEqual([['lo', 2], ['month', 12], ['year', 2], ['ended', 6]])
    for (const s of sections) for (const r of s.rows) expect(r).toHaveLength(s.columns.length)
    expect(sections[1].rows[1].slice(0, 6)).toEqual(['Nov 2026', 1, 400_000, 400_000, 66.7, 35])
    // No revenue typed is a blank, not $0.
    expect(sections[1].rows[1].slice(-3)).toEqual([null, null, null])
    expect(sections[2].rows[1].slice(0, 3)).toEqual(['2024', 1, 100_000])
    // This year stops at the current month.
    expect(metricSections(files, loans, nov, new Map(), '2026-03-14', 2026)[1].rows.map((r) => r[0])).toEqual(['Mar 2026', 'Feb 2026', 'Jan 2026'])
  })
})
