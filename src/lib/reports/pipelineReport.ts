// The pipeline report (Connor, 2026-12-14): for a date range and loan officer,
// the active pipeline by stage, files opened, closed and lost (with reasons),
// and average days in each stage. Worked out from the files and their stage
// history every time; nothing is stored. The screen, CSV and PDF all show the
// same sections (reportSections). Pure, tested.

import { productionDate } from '@/lib/closed/production'
import { lostReasonHeading } from '@/lib/pipeline/lostReason'
import { purposeLabel, stageLabel, STAGES, type LoanPurpose, type PipelineStage } from '@/lib/pipeline/stages'

export interface ReportFile {
  id: string
  /** When the file was made (a timestamp). */
  createdAt: string
  stage: PipelineStage
  stageChangedAt: string
  /** Brought in as an old loan (a bulk import, or entered already closed), so its "opened" day isn't a real one. */
  imported: boolean
  loId: string | null
  loName: string | null
  borrower: string
  purpose: LoanPurpose
  loanAmount: number | null
  lender: string | null
  program: string | null
  rate: number | null
  closingDate: string | null
  fundingDate: string | null
  lostReason: string | null
}

/** One stage move, from loan_stage_history. */
export interface StageMove {
  loanId: string
  toStage: PipelineStage
  lostReason: string | null
  at: string
}

export interface ReportFilters {
  /** YYYY-MM-DD, inclusive, in Central time. */
  from: string
  to: string
  /** A loan officer's id, 'none' for unassigned files, or null for everyone. */
  loId: string | null
}

/** Lead through Clear to Close. Closed, Nurture and Lost aren't the active pipeline. */
export const REPORT_STAGES: PipelineStage[] = STAGES.filter((s) => s.kind === 'main' && s.value !== 'closed').map((s) => s.value)

export const NO_REASON = 'No reason recorded'

export interface StageRow {
  stage: PipelineStage
  label: string
  /** Files in this stage at the end of the range. */
  count: number
  amount: number
  /** Average days of the stays that ended in the range; null when none did. */
  averageDays: number | null
  /** How many stays that average covers. */
  stays: number
}

export interface PipelineReport {
  filters: ReportFilters
  /** The day the active pipeline is as of: the end of the range, never after today. */
  asOf: string
  stages: StageRow[]
  active: { file: ReportFile; stage: PipelineStage; since: string }[]
  /** In Nurture that day: not counted as active. */
  nurture: number
  opened: ReportFile[]
  closed: { file: ReportFile; day: string }[]
  lost: { file: ReportFile; day: string; reason: string }[]
  reasons: { reason: string; count: number; amount: number }[]
}

const central = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' })
const dayOf = (timestamp: string) => central.format(new Date(timestamp))
const DAY_MS = 86_400_000
const sumAmounts = (files: ReportFile[]) => files.reduce((s, f) => s + (f.loanAmount ?? 0), 0)

export function pipelineReport(files: ReportFile[], moves: StageMove[], filters: ReportFilters, today: string): PipelineReport {
  const { from, to, loId } = filters
  const asOf = to > today ? today : to
  const mine = files.filter((f) => !loId || (loId === 'none' ? !f.loId : f.loId === loId))

  const movesOf = new Map<string, StageMove[]>()
  for (const m of moves) movesOf.set(m.loanId, [...(movesOf.get(m.loanId) ?? []), m])
  for (const list of movesOf.values()) list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))

  const active: PipelineReport['active'] = []
  const lost: PipelineReport['lost'] = []
  const stays = new Map<PipelineStage, number[]>()
  let nurture = 0

  for (const f of mine) {
    // A file with no history reads as in its stage since it last changed.
    const list = movesOf.get(f.id) ?? [{ loanId: f.id, toStage: f.stage, lostReason: f.lostReason, at: f.stageChangedAt }]

    list.forEach((m, i) => {
      const next = list[i + 1]
      // An import's first stage starts on the import's day, not when the file really got there.
      if (!next || (f.imported && i === 0)) return
      const left = dayOf(next.at)
      if (left >= from && left <= asOf) stays.set(m.toStage, [...(stays.get(m.toStage) ?? []), (Date.parse(next.at) - Date.parse(m.at)) / DAY_MS])
    })

    // Where the file stood at the end of the range.
    const at = list.findLastIndex((m) => dayOf(m.at) <= asOf)
    if (at < 0) continue
    const then = list[at]
    if (then.toStage === 'nurture') nurture++
    else if (REPORT_STAGES.includes(then.toStage)) active.push({ file: f, stage: then.toStage, since: dayOf(then.at) })
    else if (then.toStage === 'lost') {
      const day = dayOf(then.at)
      // An import that came in as Lost wasn't lost that day.
      if (day < from || (f.imported && at === 0)) continue
      // The file's own reason is the latest wording, while it's still lost from this move.
      const reason = (at === list.length - 1 && f.stage === 'lost' ? f.lostReason : null) ?? then.lostReason
      lost.push({ file: f, day, reason: reason?.trim() || NO_REASON })
    }
  }

  const reasons = new Map<string, { reason: string; files: ReportFile[] }>()
  for (const l of lost) {
    const heading = lostReasonHeading(l.reason)
    const key = heading.toLowerCase()
    const group = reasons.get(key) ?? { reason: heading, files: [] }
    group.files.push(l.file)
    reasons.set(key, group)
  }

  return {
    filters,
    asOf,
    nurture,
    active: active.sort((a, b) => REPORT_STAGES.indexOf(b.stage) - REPORT_STAGES.indexOf(a.stage) || a.since.localeCompare(b.since)),
    stages: REPORT_STAGES.map((stage) => {
      const here = active.filter((a) => a.stage === stage)
      const days = stays.get(stage) ?? []
      return {
        stage,
        label: stageLabel(stage),
        count: here.length,
        amount: sumAmounts(here.map((a) => a.file)),
        averageDays: days.length ? Math.round((days.reduce((s, d) => s + d, 0) / days.length) * 10) / 10 : null,
        stays: days.length,
      }
    }),
    opened: mine.filter((f) => !f.imported && dayOf(f.createdAt) >= from && dayOf(f.createdAt) <= to).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    closed: mine
      .filter((f) => f.stage === 'closed')
      .flatMap((file) => {
        const day = productionDate(file)
        return day && day >= from && day <= to ? [{ file, day }] : []
      })
      .sort((a, b) => b.day.localeCompare(a.day)),
    lost: lost.sort((a, b) => b.day.localeCompare(a.day)),
    reasons: [...reasons.values()].map((r) => ({ reason: r.reason, count: r.files.length, amount: sumAmounts(r.files) })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
  }
}

export type CellKind = 'text' | 'date' | 'money' | 'rate' | 'number'

export interface ReportSection {
  id: string
  title: string
  /** What's counted, in plain words. */
  note: string
  columns: { label: string; kind: CellKind; /** Share of the width in the PDF. */ width: number }[]
  rows: (string | number | null)[][]
  /** Shown when there are no rows. */
  empty: string
  /** The file behind each row, for the lists. */
  fileIds?: string[]
}

const col = (label: string, width: number, kind: CellKind = 'text') => ({ label, kind, width })

/** The report as tables, in order: what the screen, the CSV and the PDF show. Values are raw; `kind` says how to print them. */
export function reportSections(r: PipelineReport): ReportSection[] {
  const total = r.stages.reduce((s, x) => ({ count: s.count + x.count, amount: s.amount + x.amount }), { count: 0, amount: 0 })
  return [
    {
      id: 'stages',
      title: 'Active pipeline by stage',
      note: `Files in each stage at the end of the last day.${r.nurture ? ` ${r.nurture} in Nurture ${r.nurture === 1 ? "isn't" : "aren't"} counted.` : ''} Average days covers files that moved on from the stage in these dates.`,
      columns: [col('Stage', 3), col('Files', 1, 'number'), col('Loan amount', 2, 'money'), col('Average days', 1.5, 'number'), col('Files moved on', 1.5, 'number')],
      rows: [...r.stages.map((s) => [s.label, s.count, s.amount, s.averageDays, s.stays]), ['Total', total.count, total.amount, null, null]],
      empty: '',
    },
    {
      id: 'reasons',
      title: 'Why files were lost',
      note: 'Withdrawn, denied and lost files, by the reason entered.',
      columns: [col('Reason', 5), col('Files', 1, 'number'), col('Loan amount', 2, 'money')],
      rows: r.reasons.map((x) => [x.reason, x.count, x.amount]),
      empty: 'No files were lost in these dates.',
    },
    {
      id: 'opened',
      title: 'Files opened',
      note: 'Files made in these dates. Old loans entered already closed are left out.',
      columns: [col('Opened', 1.3, 'date'), col('Borrower', 2.4), col('Purpose', 1.6), col('Loan amount', 1.4, 'money'), col('Stage today', 1.9), col('Loan officer', 2)],
      rows: r.opened.map((f) => [dayOf(f.createdAt), f.borrower, purposeLabel(f.purpose), f.loanAmount, stageLabel(f.stage), f.loName]),
      fileIds: r.opened.map((f) => f.id),
      empty: 'No files were opened in these dates.',
    },
    {
      id: 'closed',
      title: 'Closed',
      note: 'Counted on the funding date, else the closing date.',
      columns: [col('Closing', 1.3, 'date'), col('Funding', 1.3, 'date'), col('Borrower', 2.2), col('Loan amount', 1.4, 'money'), col('Note rate', 1, 'rate'), col('Program', 2), col('Lender', 1.7), col('Loan officer', 1.7)],
      rows: r.closed.map(({ file: f }) => [f.closingDate, f.fundingDate, f.borrower, f.loanAmount, f.rate, f.program, f.lender, f.loName]),
      fileIds: r.closed.map((x) => x.file.id),
      empty: 'No loans closed in these dates.',
    },
    {
      id: 'lost',
      title: 'Withdrawn, denied and lost',
      note: 'Files marked Lost in these dates and not reopened by the last day.',
      columns: [col('Lost on', 1.3, 'date'), col('Borrower', 2.2), col('Reason', 3.6), col('Purpose', 1.6), col('Loan amount', 1.4, 'money'), col('Loan officer', 1.8)],
      rows: r.lost.map(({ file: f, day, reason }) => [day, f.borrower, reason, purposeLabel(f.purpose), f.loanAmount, f.loName]),
      fileIds: r.lost.map((x) => x.file.id),
      empty: 'No files were lost in these dates.',
    },
    {
      id: 'active',
      title: 'Active files',
      note: 'Every file behind the stage counts, furthest along first.',
      columns: [col('Stage', 1.9), col('In stage since', 1.3, 'date'), col('Borrower', 2.4), col('Purpose', 1.6), col('Loan amount', 1.4, 'money'), col('Loan officer', 2)],
      rows: r.active.map(({ file: f, stage, since }) => [stageLabel(stage), since, f.borrower, purposeLabel(f.purpose), f.loanAmount, f.loName]),
      fileIds: r.active.map((x) => x.file.id),
      empty: 'No active files.',
    },
  ]
}

/** Typed words that start like a formula stay words in Excel (names can come from a web form). */
const asWords = (cell: string | number | null) => (typeof cell === 'string' && /^[=+\-@]/.test(cell) ? `'${cell}` : cell)

/** One CSV with every section under its title. */
export function reportCsv(sections: ReportSection[], heading: [string, string][]): (string | number | null)[][] {
  return [...heading, ...sections.flatMap((s) => [[], [s.title], s.columns.map((c) => c.label), ...(s.rows.length ? s.rows.map((r) => r.map(asWords)) : [[s.empty]])])]
}
