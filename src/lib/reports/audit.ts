// The audit report (Connor, 2026-12-14): every closed and lost file in a date
// range with what it's missing, and the records behind it: stage history with
// who moved it, pre-approval letters as issued, conditions and their history,
// and the change log. Worked out each time; nothing is stored. The screen, CSV
// and PDF show the same sections. Pure, tested.

import { productionDate } from '@/lib/closed/production'
import { formatIsoDate } from '@/lib/dates'
import { formatCurrency, formatPercent } from '@/lib/format'
import { CONDITION_PARTIES, CONDITION_STATUSES, isCleared, type ConditionParty, type ConditionStatus } from '@/lib/loanfile/conditions'
import { lostOutcomeLabel, lostReasonProblem, parseLostReason } from '@/lib/pipeline/lostReason'
import { purposeLabel, stageLabel, type LoanPurpose, type PipelineStage } from '@/lib/pipeline/stages'
import type { ReportSection } from './pipelineReport'

export interface AuditFile {
  id: string
  stage: 'closed' | 'lost'
  stageChangedAt: string
  borrower: string
  hasBorrower: boolean
  loId: string | null
  loName: string | null
  purpose: LoanPurpose
  /** Already worded: "Primary", "Conventional". */
  occupancy: string | null
  loanType: string | null
  property: string | null
  loanAmount: number | null
  rate: number | null
  termMonths: number | null
  program: string | null
  lender: string | null
  lenderLoanNumber: string | null
  ariveLoanNumber: string | null
  closingDate: string | null
  fundingDate: string | null
  lostReason: string | null
}

export interface AuditRecords {
  stages: { loanId: string; from: PipelineStage | null; to: PipelineStage; reason: string | null; at: string; by: string | null }[]
  letters: { loanId: string; reference: string; version: number; issuedOn: string; expiresOn: string; home: string | null; price: number | null; loanAmount: number | null; rate: number | null; hasPdf: boolean; by: string | null }[]
  conditions: { loanId: string; body: string; party: ConditionParty; status: ConditionStatus; statusAt: string }[]
  /** null = the audit trail script hasn't run, so no history is kept yet. */
  conditionEvents: { loanId: string; event: 'added' | 'status' | 'reworded' | 'removed'; body: string; from: string | null; to: string | null; note: string | null; at: string; by: string | null }[] | null
  changes: { loanId: string; field: string; from: string | null; to: string | null; reason: string | null; at: string; by: string | null }[]
}

export const NO_RECORDS: AuditRecords = { stages: [], letters: [], conditions: [], conditionEvents: null, changes: [] }

export interface AuditFilters {
  from: string
  to: string
  /** A loan officer's id, 'none' for unassigned files, or null for everyone. */
  loId: string | null
  stage: 'closed' | 'lost' | null
}

const central = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' })
const stamp = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const when = (at: string) => stamp.format(new Date(at)).replace(/ /g, ' ')

/** The day a file closed (funding, else closing, else marked Closed) or was marked Lost. */
export const auditDay = (f: AuditFile): string => (f.stage === 'closed' ? productionDate(f) : null) ?? central.format(new Date(f.stageChangedAt))

/** The files an audit covers, newest first. */
export function auditFiles(files: AuditFile[], f: AuditFilters): AuditFile[] {
  return files
    .filter((x) => (!f.stage || x.stage === f.stage) && (!f.loId || (f.loId === 'none' ? !x.loId : x.loId === f.loId)) && auditDay(x) >= f.from && auditDay(x) <= f.to)
    .sort((a, b) => auditDay(b).localeCompare(auditDay(a)) || a.borrower.localeCompare(b.borrower))
}

const blank = (v: string | null) => !v?.trim()

/** Required fields this file is missing, in plain words. Empty = complete. */
export function auditMissing(f: AuditFile, r: AuditRecords = NO_RECORDS): string[] {
  const out: string[] = []
  const need = (ok: boolean, label: string) => void (ok || out.push(label))
  need(f.hasBorrower, 'Borrower')
  need(!!f.loId, 'Loan officer')
  if (f.stage === 'lost') {
    const problem = lostReasonProblem(parseLostReason(f.lostReason))
    if (problem) out.push(problem)
    return out
  }
  need(!!f.closingDate, 'Closing date')
  need(!!f.fundingDate, 'Funding date')
  need(!blank(f.property) && !/^tbd\b/i.test(f.property!.trim()), 'Property address')
  need(!!f.loanAmount, 'Loan amount')
  need(!!f.rate, 'Note rate')
  need(!!f.termMonths, 'Term')
  need(!!f.loanType, 'Loan type')
  need(!!f.occupancy, 'Occupancy')
  need(!blank(f.program), 'Program')
  need(!blank(f.lender), 'Lender')
  need(!blank(f.lenderLoanNumber), 'Lender loan #')
  need(!blank(f.ariveLoanNumber), 'Arive loan #')
  const open = r.conditions.filter((c) => c.loanId === f.id && !isCleared(c.status)).length
  if (open) out.push(`${open} condition${open === 1 ? '' : 's'} not cleared or waived`)
  const noPdf = r.letters.filter((l) => l.loanId === f.id && !l.hasPdf).length
  if (noPdf) out.push(`${noPdf} pre-approval letter${noPdf === 1 ? '' : 's'} with no saved PDF`)
  return out
}

/** How many files are missing each thing, most common first. Counted items ("2 conditions…") group together. */
export function missingCounts(missing: string[][]): { label: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const list of missing) {
    for (const m of list) {
      const label = m.replace(/^\d+ condition(s)? /, 'Conditions ').replace(/^\d+ pre-approval letter(s)? /, 'Pre-approval letters ')
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
  }
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

/** The change log's fields an audit shows. Follow-up tags, nurture planning and review requests aren't loan records. */
export const CHANGE_FIELDS: Record<string, string> = {
  closing_date: 'Closing date',
  funding_date: 'Funding date',
  assigned_lo_id: 'Loan officer',
  loan_amount: 'Loan amount',
  purchase_price: 'Purchase price',
  note_rate: 'Note rate',
  term_months: 'Term (months)',
  mortgage_type: 'Loan type',
  purpose: 'Purpose',
  occupancy: 'Occupancy',
  program_name: 'Program',
  lender_name: 'Lender',
  lender_loan_number: 'Lender loan #',
  arive_loan_number: 'Arive loan #',
  lost_reason: 'Lost reason',
  letter_removed: 'Pre-approval letter removed',
  revenue_type: 'Revenue type',
  revenue_value: 'Revenue',
  lead_source_type: 'Lead source',
  comp_plan_id: 'Comp plan',
  comp_base_mode: 'Comp base',
  comp_base_bps: 'Comp base (bps)',
  comp_split_pct: 'Comp split %',
  comp_member_type: 'Comp type',
  comp_confirmed_at: 'Commission confirmed',
  comp_paid_on: 'Commission paid on',
}

const TYPE_WORDS: Record<string, string> = { conventional: 'Conventional', fha: 'FHA', va: 'VA', usda_rural: 'USDA', other: 'Other', primary: 'Primary', second_home: 'Second home', investment: 'Investment' }

/** A logged value in words. names: user id → name. */
export function changeValue(field: string, v: string | null, names: Map<string, string> = new Map()): string | null {
  if (v === null || v === '') return null
  if (['closing_date', 'funding_date', 'comp_paid_on'].includes(field)) return formatIsoDate(v)
  if (field === 'comp_confirmed_at') return when(v)
  if (field === 'loan_amount' || field === 'purchase_price') return formatCurrency(Number(v))
  if (field === 'note_rate') return formatPercent(Number(v), 3)
  if (field === 'assigned_lo_id') return names.get(v) ?? 'Someone no longer on the team'
  if (field === 'purpose') return purposeLabel(v as LoanPurpose) ?? v
  if (field === 'mortgage_type' || field === 'occupancy') return TYPE_WORDS[v] ?? v
  // A plan's id means nothing on paper.
  if (field === 'comp_plan_id') return 'A plan'
  return v
}

const statusWord = (s: string | null) => CONDITION_STATUSES.find((x) => x.value === s)?.label ?? s
const EVENT = { added: 'Added', status: 'Status', reworded: 'Reworded', removed: 'Removed' }
const NOBODY = 'Not recorded'
const col = (label: string, width: number, kind: ReportSection['columns'][number]['kind'] = 'text') => ({ label, kind, width })

/** The audit as tables, in order. `details` adds every loan field per file (the CSV). */
export function auditSections(files: AuditFile[], r: AuditRecords, { details = false } = {}): ReportSection[] {
  const byId = new Map(files.map((f, i) => [f.id, { name: f.borrower, i }]))
  const name = (id: string) => byId.get(id)?.name ?? ''
  // One file's rows together, in the files' order, oldest first.
  const rows = <T extends { loanId: string }>(list: T[], at: (x: T) => string) =>
    list.filter((x) => byId.has(x.loanId)).sort((a, b) => byId.get(a.loanId)!.i - byId.get(b.loanId)!.i || Date.parse(at(a)) - Date.parse(at(b)))
  const ids = (list: { loanId: string }[]) => list.map((x) => x.loanId)

  const stages = rows(r.stages, (x) => x.at)
  const letters = rows(r.letters, (x) => x.issuedOn).sort((a, b) => byId.get(a.loanId)!.i - byId.get(b.loanId)!.i || a.reference.localeCompare(b.reference) || a.version - b.version)
  const conditions = rows(r.conditions, (x) => x.statusAt)
  const events = rows(r.conditionEvents ?? [], (x) => x.at)
  const changes = rows(
    r.changes.filter((c) => c.field in CHANGE_FIELDS),
    (x) => x.at,
  )

  return [
    {
      id: 'files',
      title: 'Files and checks',
      note: 'Every closed and lost file in these dates, and what each is missing.',
      columns: [col('Date', 1.2, 'date'), col('Borrower', 2), col('Outcome', 1.4), col('Loan officer', 1.6), col('Loan amount', 1.3, 'money'), col('Missing', 4.5)],
      rows: files.map((f) => [auditDay(f), f.borrower, f.stage === 'closed' ? 'Closed' : lostOutcomeLabel(f.lostReason), f.loName, f.loanAmount, auditMissing(f, r).join('; ') || 'Complete']),
      fileIds: files.map((f) => f.id),
      empty: 'No files closed or were lost in these dates.',
    },
    ...(details
      ? [
          {
            id: 'details',
            title: 'Loan details',
            note: 'The loan as it stands today.',
            columns: ['Borrower', 'Outcome', 'Closing date', 'Funding date', 'Marked closed or lost', 'Property', 'Purpose', 'Occupancy', 'Loan type', 'Program', 'Lender', 'Lender loan #', 'Arive loan #', 'Loan amount', 'Note rate', 'Term (months)', 'Loan officer', 'Lost reason'].map((l) => col(l, 1)),
            rows: files.map((f) => [f.borrower, f.stage === 'closed' ? 'Closed' : lostOutcomeLabel(f.lostReason), f.closingDate, f.fundingDate, central.format(new Date(f.stageChangedAt)), f.property, purposeLabel(f.purpose), f.occupancy, f.loanType, f.program, f.lender, f.lenderLoanNumber, f.ariveLoanNumber, f.loanAmount, f.rate, f.termMonths, f.loName, f.lostReason]),
            fileIds: files.map((f) => f.id),
            empty: 'No files.',
          } satisfies ReportSection,
        ]
      : []),
    {
      id: 'stages',
      title: 'Stage history',
      note: 'Every stage move, with who made it. Times are Central.',
      columns: [col('Borrower', 2), col('When', 2), col('From', 1.6), col('To', 1.6), col('By', 1.8), col('Reason', 3.5)],
      rows: stages.map((x) => [name(x.loanId), when(x.at), x.from ? stageLabel(x.from) : 'New file', stageLabel(x.to), x.by ?? NOBODY, x.reason]),
      fileIds: ids(stages),
      empty: 'No stage history.',
    },
    {
      id: 'letters',
      title: 'Pre-approval letters',
      note: 'Every letter issued, as it was issued.',
      columns: [col('Borrower', 2), col('Issued', 1.2, 'date'), col('Reference', 1.8), col('Version', 0.8), col('Home', 2.8), col('Price', 1.3, 'money'), col('Loan amount', 1.3, 'money'), col('Rate shown', 1, 'rate'), col('Expires', 1.2, 'date'), col('By', 1.6)],
      rows: letters.map((x) => [name(x.loanId), x.issuedOn, x.reference, `v${x.version}`, x.home ?? 'Up to (no home)', x.price, x.loanAmount, x.rate, x.expiresOn, x.by ?? NOBODY]),
      fileIds: ids(letters),
      empty: 'No pre-approval letters.',
    },
    {
      id: 'conditions',
      title: 'Conditions',
      note: 'Where each condition stands.',
      columns: [col('Borrower', 2), col('Condition', 5), col('On', 1.3), col('Status', 1.2), col('Since', 1.3, 'date')],
      rows: conditions.map((x) => [name(x.loanId), x.body, CONDITION_PARTIES.find((p) => p.value === x.party)?.label ?? x.party, statusWord(x.status), central.format(new Date(x.statusAt))]),
      fileIds: ids(conditions),
      empty: 'No conditions.',
    },
    {
      id: 'conditionHistory',
      title: 'Condition history',
      note: 'Each time a condition was added, changed or removed, with who did it.',
      columns: [col('Borrower', 1.8), col('When', 2), col('Condition', 4), col('What', 1), col('From', 1.1), col('To', 1.1), col('By', 1.6), col('Note', 2)],
      rows: events.map((x) => [name(x.loanId), when(x.at), x.body, EVENT[x.event], statusWord(x.from), statusWord(x.to), x.by ?? NOBODY, x.note]),
      fileIds: ids(events),
      empty: r.conditionEvents ? 'No condition history.' : "Condition history isn't being kept yet: the audit trail script (20270322000000) hasn't been run.",
    },
    {
      id: 'changes',
      title: 'Change log',
      note: 'Changes to dates, loan terms, loan officer, revenue and comp.',
      columns: [col('Borrower', 1.8), col('When', 2), col('What', 1.6), col('From', 2.2), col('To', 2.2), col('By', 1.6), col('Reason', 2)],
      rows: changes.map((x) => [name(x.loanId), when(x.at), CHANGE_FIELDS[x.field], x.from ?? 'blank', x.to ?? 'blank', x.by ?? NOBODY, x.reason]),
      fileIds: ids(changes),
      empty: 'No changes logged.',
    },
  ]
}
