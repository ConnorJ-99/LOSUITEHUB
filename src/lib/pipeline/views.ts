// The pipeline page's rules (Connor's design, 2026-12-14): which tab and
// column a file sits in, its one status and one next action, the stage
// deadlines that turn its days red, and what needs attention today. Worked out
// from the file; nothing here is stored. Pure, tested.

import type { NextActionId } from '@/lib/leads/nextAction'
import { cardType, daysInStage, stepInfo, type CardFile } from './card'
import { leadTypeInfo } from './leadType'
import { purposePipeline } from './pipelines'
import type { PipelineStage } from './stages'

export type TabId = 'origination' | 'fulfillment' | 'closing'
export type ColumnId = 'new_lead' | 'prequal' | 'application' | 'pre_approved' | 'under_contract' | 'processing' | 'underwriting' | 'clear_to_close' | 'closed'

export interface ViewFile extends CardFile {
  name: string
  nextAction?: NextActionId | null
  lastContactAt?: string | null
  nextTask: { id: string; title: string; dueOn: string | null } | null
  /** Conditions still to come in or clear. */
  openConditions: number
}

export interface ViewColumn {
  id: ColumnId
  label: string
  /** Days in stage past this are over the stage's deadline (null = none set). */
  limit: number | null
}

export const TABS: readonly { id: TabId; label: string; hint: string; columns: ViewColumn[] }[] = [
  {
    id: 'origination',
    label: 'Origination',
    hint: 'Borrowers who have not yet entered active loan fulfillment.',
    columns: [
      { id: 'new_lead', label: 'New lead', limit: 14 },
      { id: 'prequal', label: 'Prequal', limit: 21 },
      { id: 'application', label: 'Application', limit: null },
      { id: 'pre_approved', label: 'Pre-approved', limit: 60 },
    ],
  },
  {
    id: 'fulfillment',
    label: 'Loan fulfillment',
    hint: 'Active loans, from contract through underwriting.',
    columns: [
      { id: 'under_contract', label: 'Under contract', limit: null },
      { id: 'processing', label: 'Processing', limit: 30 },
      { id: 'underwriting', label: 'Underwriting', limit: null },
    ],
  },
  {
    id: 'closing',
    label: 'Closing & post-closing',
    hint: 'Cleared to close, and loans closed in the last 30 days.',
    columns: [
      { id: 'clear_to_close', label: 'Clear to close', limit: null },
      { id: 'closed', label: 'Closed, last 30 days', limit: null },
    ],
  },
]

export const COLUMNS = TABS.flatMap((t) => t.columns)
export const columnInfo = (id: ColumnId) => COLUMNS.find((c) => c.id === id)!
export const tabOf = (id: ColumnId): TabId => TABS.find((t) => t.columns.some((c) => c.id === id))!.id

export const isActive = (f: Pick<CardFile, 'stage'>) => f.stage !== 'closed' && f.stage !== 'lost' && f.stage !== 'nurture'

type Placed = Pick<ViewFile, 'stage' | 'purpose' | 'nextAction' | 'stageChangedAt'>

/** The application is started or in, and there's no letter yet: what the Application column holds. */
const applying = (f: Placed) => (f.stage === 'lead' || f.stage === 'contacted' || f.stage === 'pre_qualified') && (f.nextAction === 'application_in_progress' || f.nextAction === 'needs_lo_review')

/** A file's column; null for Nurture, Lost and loans closed over 30 days ago (they have their own pages). */
export function columnOf(f: Placed, now: Date): ColumnId | null {
  if (f.stage === 'nurture' || f.stage === 'lost') return null
  if (f.stage === 'closed') return daysInStage(f.stageChangedAt, now) <= 30 ? 'closed' : null
  if (applying(f)) return 'application'
  if (f.stage === 'lead' || f.stage === 'contacted') return 'new_lead'
  if (f.stage === 'pre_qualified') return 'prequal'
  if (f.stage === 'pre_approved' || f.stage === 'home_search') return 'pre_approved'
  // A refinance or HELOC has no contract: that stage is its application.
  if (f.stage === 'under_contract') return purposePipeline(f.purpose) === 'purchase' ? 'under_contract' : 'application'
  return f.stage
}

const DROP_STAGE: Record<ColumnId, PipelineStage> = {
  new_lead: 'lead',
  prequal: 'pre_qualified',
  application: 'under_contract',
  pre_approved: 'pre_approved',
  under_contract: 'under_contract',
  processing: 'processing',
  underwriting: 'underwriting',
  clear_to_close: 'clear_to_close',
  closed: 'closed',
}

/** The stage a card moves to when dropped on a column, or why it can't go there. */
export function dropOn(f: Placed, to: ColumnId, now: Date): { stage: PipelineStage } | { why: string } | null {
  if (columnOf(f, now) === to) return null
  if (to === 'application' && purposePipeline(f.purpose) === 'purchase') return { why: 'A purchase shows under Application on its own once the borrower starts their application.' }
  if ((to === 'new_lead' || to === 'prequal') && applying(f)) return { why: 'This file stays under Application while the borrower’s application is open. Change its status to move it.' }
  return { stage: DROP_STAGE[to] }
}

export type Tone = 'amber' | 'green' | 'blue' | 'grey'
export interface CardStatus {
  label: string
  tone: Tone
  /** What to do next when no task says so. */
  next: string
}

const LEAD_STATUS: Record<NextActionId, CardStatus> = {
  waiting_application: { label: 'Awaiting application', tone: 'amber', next: 'Resend application link' },
  application_in_progress: { label: 'Application started', tone: 'blue', next: 'Application follow-up' },
  waiting_documents: { label: 'Awaiting documents', tone: 'amber', next: 'Collect documents' },
  needs_lo_review: { label: 'Needs your review', tone: 'amber', next: 'Review the application' },
  ready_to_shop: { label: 'Shopping for property', tone: 'grey', next: 'Check property search' },
  property_found: { label: 'Property found', tone: 'green', next: 'Confirm contract status' },
  waiting_borrower: { label: 'Waiting on borrower', tone: 'amber', next: 'Schedule follow-up' },
}

/** The file's one status. */
export function statusOf(f: ViewFile): CardStatus {
  if (f.onHoldAt) return { label: 'On hold', tone: 'amber', next: 'Check if it can resume' }
  const refi = purposePipeline(f.purpose) !== 'purchase'
  if (f.stage === 'closed') return { label: 'Closed', tone: 'green', next: 'Send a thank-you' }
  if (['under_contract', 'processing', 'underwriting', 'clear_to_close'].includes(f.stage)) {
    if (f.openConditions > 0) return { label: `${f.openConditions} ${f.openConditions === 1 ? 'condition' : 'conditions'} out`, tone: 'amber', next: 'Collect outstanding conditions' }
    const step = stepInfo(f)
    if (step?.name === 'Conditions requested') return { label: step.name, tone: 'amber', next: 'Collect outstanding conditions' }
    const next: Partial<Record<PipelineStage, string>> = {
      under_contract: refi ? 'Submit to the lender' : 'Order title and appraisal',
      processing: 'Send to underwriting',
      underwriting: 'Check with the underwriter',
      clear_to_close: f.closingDate ? 'Confirm the closing details' : 'Set the closing date',
    }
    return { label: step?.name ?? 'In progress', tone: f.stage === 'clear_to_close' ? 'green' : 'blue', next: next[f.stage]! }
  }
  const set = f.nextAction ? LEAD_STATUS[f.nextAction] : null
  if (set) return refi && f.nextAction === 'ready_to_shop' ? { label: 'Quote sent', tone: 'grey', next: 'Follow up on the quote' } : set
  if (f.stage === 'pre_approved' || f.stage === 'home_search') return refi ? { label: 'Pre-approved', tone: 'grey', next: 'Follow up on the quote' } : LEAD_STATUS.ready_to_shop
  if (f.stage === 'pre_qualified') return LEAD_STATUS.waiting_application
  return f.lastContactAt ? { label: 'Follow-up', tone: 'amber', next: 'Send prequal reminder' } : { label: 'Initial follow-up', tone: 'amber', next: 'Call to finish prequal' }
}

/** One next action: the file's next task, else what its status calls for. */
export const nextStep = (f: ViewFile) => f.nextTask?.title.trim() || statusOf(f).next

/** "Purchase · CONV", "HELOC". */
export function typeLine(f: CardFile): string {
  const t = typeTag(f)
  return t.purpose ? `${t.purpose} · ${t.label}` : t.label
}

/** The same as typeLine in parts, for the colored loan-type tag: purpose words (none for a HELOC), the type's label and its color. */
export function typeTag(f: CardFile): { purpose: string | null; label: string; color: string } {
  const p = purposePipeline(f.purpose)
  const info = leadTypeInfo(p === 'heloc' ? 'heloc' : cardType(f))
  if (p === 'heloc') return { purpose: null, label: f.purpose === 'heloan' ? 'HELOAN' : 'HELOC', color: info.color }
  return { purpose: p === 'purchase' ? 'Purchase' : 'Refinance', label: info.label, color: info.color }
}

/** The card's amount: the approved maximum while they shop, else the loan amount, else the price. */
export function amountOf(f: CardFile & { nextAction?: NextActionId | null }): { value: number | null; max: boolean } {
  const shopping = (f.stage === 'pre_approved' || f.stage === 'home_search') && f.nextAction !== 'property_found'
  if (shopping && f.maxPrice) return { value: f.maxPrice, max: true }
  return { value: f.loanAmount ?? f.purchasePrice ?? null, max: false }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "Dec 20". */
export const shortDay = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`

export interface StageAge {
  days: number
  limit: number | null
  over: boolean
}

export function stageAge(f: Placed, now: Date): StageAge {
  const days = daysInStage(f.stageChangedAt, now)
  const c = columnOf(f, now)
  const limit = c ? columnInfo(c).limit : null
  return { days, limit, over: limit !== null && days > limit }
}

/** "New lead 14d · Prequal 21d…": the tab's deadlines, for the line under the columns. */
export const limitsLine = () => COLUMNS.filter((c) => c.limit).map((c) => `${c.label} ${c.limit}d`).join(' · ')

// ---------------------------------------------------------------------------
// Chips and sorting
// ---------------------------------------------------------------------------

export type ChipId = 'all' | 'purchase' | 'refinance' | 'heloc' | 'hold'
export const CHIPS: readonly { id: ChipId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'purchase', label: 'Purchase' },
  { id: 'refinance', label: 'Refinance' },
  { id: 'heloc', label: 'HELOC' },
  { id: 'hold', label: 'On hold' },
]
export const isChip = (v: string | null): v is ChipId => CHIPS.some((c) => c.id === v)
export const matchesChip = (f: Pick<CardFile, 'purpose' | 'onHoldAt'>, chip: ChipId) => (chip === 'all' ? true : chip === 'hold' ? !!f.onHoldAt : purposePipeline(f.purpose) === chip)

export type SortId = 'days' | 'latest' | 'name' | 'amount' | 'stage' | 'closing'
export const SORTS: readonly { id: SortId; label: string }[] = [
  { id: 'days', label: 'Days in stage' },
  { id: 'latest', label: 'Newest in pipeline' },
  { id: 'stage', label: 'Stage' },
  { id: 'amount', label: 'Amount' },
  { id: 'closing', label: 'Closing date' },
  { id: 'name', label: 'Borrower' },
]

/** The table's order. Days: files past their deadline first, then the longest in stage (Connor's design). */
export function sortFiles<F extends ViewFile>(files: F[], by: SortId, now: Date): F[] {
  const place = (f: F) => COLUMNS.findIndex((c) => c.id === columnOf(f, now))
  const oldest = (a: F, b: F) => a.stageChangedAt.localeCompare(b.stageChangedAt)
  return [...files].sort((a, b) => {
    // The newest files first, by when they were added to the pipeline (not the CRM).
    if (by === 'latest') return b.createdAt.localeCompare(a.createdAt)
    if (by === 'name') return a.name.localeCompare(b.name)
    if (by === 'amount') return (amountOf(b).value ?? -1) - (amountOf(a).value ?? -1) || oldest(a, b)
    if (by === 'stage') return place(a) - place(b) || oldest(a, b)
    if (by === 'closing') return (a.closingDate ?? '9999').localeCompare(b.closingDate ?? '9999') || oldest(a, b)
    return Number(stageAge(b, now).over) - Number(stageAge(a, now).over) || oldest(a, b)
  })
}

// ---------------------------------------------------------------------------
// Needs attention today
// ---------------------------------------------------------------------------

export interface Attention {
  key: string
  loanId: string
  /** A task can be ticked done; a late file is opened instead. */
  taskId: string | null
  name: string
  what: string
  stage: string
  when: string
  tone: 'red' | 'amber' | 'grey'
}

const DAY = 86_400_000
const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY)

/**
 * Open tasks due by tomorrow, closing dates gone by or within 3 days, and
 * files past their stage's deadline. One line per file for the last two, and
 * none when a due task already names the file. Worst first; on-hold files only
 * show for their tasks.
 */
export function needsAttention(files: ViewFile[], tasks: { id: string; loanId: string; title: string; dueOn: string | null }[], today: string, now: Date): Attention[] {
  const byId = new Map(files.filter(isActive).map((f) => [f.id, f]))
  const out: (Attention & { rank: number })[] = []
  const named = new Set<string>()
  const label = (f: ViewFile) => columnInfo(columnOf(f, now)!).label
  for (const t of tasks) {
    const f = byId.get(t.loanId)
    const d = t.dueOn ? dayDiff(today, t.dueOn) : null
    if (!f || d === null || d > 1) continue
    named.add(f.id)
    out.push({ key: t.id, loanId: f.id, taskId: t.id, name: f.name, what: t.title, stage: label(f), when: d < 0 ? `${-d}d late` : d === 0 ? 'Today' : 'Tomorrow', tone: d < 0 ? 'red' : d === 0 ? 'amber' : 'grey', rank: d < 0 ? d : d === 0 ? 1 : 300 })
  }
  for (const f of byId.values()) {
    if (named.has(f.id) || f.onHoldAt) continue
    const c = f.closingDate && ['under_contract', 'processing', 'underwriting', 'clear_to_close'].includes(f.stage) ? dayDiff(today, f.closingDate) : null
    const age = stageAge(f, now)
    const line = { key: f.id, loanId: f.id, taskId: null, name: f.name, stage: label(f) }
    if (c !== null && c <= 3) out.push({ ...line, what: c < 0 ? 'Closing date went by: close it or set a new one' : 'Confirm the closing details', when: c < 0 ? `${-c}d late` : c === 0 ? 'Closes today' : c === 1 ? 'Closes tomorrow' : `Closes in ${c}d`, tone: c < 1 ? 'red' : 'amber', rank: c < 0 ? -1000 + c : c })
    else if (age.over) out.push({ ...line, what: nextStep(f), when: `${age.days}d in stage`, tone: 'red', rank: 100 - Math.min(90, age.days - age.limit!) })
  }
  return out.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name)).map(({ rank: _rank, ...a }) => a)
}
