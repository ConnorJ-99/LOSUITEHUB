// The Today dashboard's rules (Connor, 2026-12-01): whose work shows (the
// workspace), the Action Center's rows with their order and filters, and the
// closings figures. Nothing is stored or sent here. Pure, tested.

import { answersView, formTitle, leadSummary, type OpenWebForm } from '@/lib/api/webForms'
import type { PipelineLoan } from '@/lib/api/types'
import { isSnoozed, KIND_LABEL, readLeadContext } from '@/lib/leads/followups'
import { formatCompactCurrency } from '@/lib/format'
import { NURTURE_KIND_LABEL, readNurtureContext } from '@/lib/nurture/followups'
import { calendarClosings, closingStatus } from '@/lib/pipeline/closings'
import { cardAmount, stageLabelFor } from '@/lib/pipeline/pipelines'
import { purposeLabel, stageLabel } from '@/lib/pipeline/stages'
import { readDraft, type ActionItem } from '@/lib/queue/today'

/** My workspace, everyone I'm allowed to see, or one team member (their id). */
export type Workspace = 'mine' | 'all' | (string & {})

export interface Viewer {
  id: string
  isAdmin: boolean
  /** Files you process or assist on for another loan officer. */
  processing: ReadonlySet<string>
}

/** A file's work in this workspace. Work with no file at all (a partner inquiry) is everyone's, never one team member's. */
export function inWorkspace(ws: Workspace, w: { loanId: string | null; loId: string | null }, v: Viewer): boolean {
  if (ws === 'all') return true
  if (ws === 'mine') return w.loanId === null || w.loId === v.id || v.processing.has(w.loanId)
  return w.loId === ws
}

/**
 * A queue item in this workspace. One addressed to a person (an LO Assistant's
 * notice) is only ever theirs, or the Admin login's. Drafts on a file you only
 * process wait for its loan officer, so they aren't in your own workspace.
 */
export function itemInWorkspace(ws: Workspace, item: { kind: string; payload: unknown; loanId: string; loId: string | null }, v: Viewer): boolean {
  const forUser = item.payload && typeof item.payload === 'object' ? (item.payload as { forUserId?: unknown }).forUserId : undefined
  if (typeof forUser === 'string') {
    if (forUser !== v.id && !v.isAdmin) return false
    return ws === 'all' || (ws === 'mine' ? forUser === v.id : forUser === ws)
  }
  if (ws === 'mine' && item.kind === 'draft_message') return item.loId === v.id
  return inWorkspace(ws, item, v)
}

export type ContactStatus = 'uncontacted' | 'contacted' | 'unknown'

/** Whether anyone reached them since the form came in. Unknown = the file is past the lead stages, or has no file. */
export function contactStatus(receivedAt: string, lastContactAt: string | null | undefined): ContactStatus {
  if (lastContactAt === undefined) return 'unknown'
  return lastContactAt && Date.parse(lastContactAt) >= Date.parse(receivedAt) ? 'contacted' : 'uncontacted'
}

export type DueState = 'overdue' | 'today' | 'upcoming'

interface RowBase {
  key: string
  name: string
  loanId: string | null
  loId: string | null
  /** The line under the name: purpose and source, or why it was drafted. */
  detail: string
  urgent: boolean
  due: DueState
  /** For ordering inside its group. */
  at: string
  lastContactAt: string | null | undefined
}

export interface LeadRow extends RowBase {
  type: 'lead'
  form: OpenWebForm
  amount: string | null
  contact: ContactStatus
  phone: string | null
}

export interface DraftRow extends RowBase {
  type: 'draft'
  channel: 'text' | 'email'
  stage: string | null
  high: boolean
  dueOn: string | null
  itemId: string
}

/** A suggested task or a review: not a message, so it shows under All only. */
export interface ApprovalRow extends RowBase {
  type: 'approval'
  stage: string | null
  high: boolean
  dueOn: string | null
  itemId: string
}

export type ActionRow = LeadRow | DraftRow | ApprovalRow

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const day = (iso: string) => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const dueState = (on: string, today: string): DueState => (on < today ? 'overdue' : on === today ? 'today' : 'upcoming')

export function leadRow(form: OpenWebForm, loan: PipelineLoan | null, lastContactAt: string | null | undefined, today: string): LeadRow {
  const view = answersView(form.answers, form.tracking)
  const summary = leadSummary(view)
  const partner = form.kind === 'partner'
  const contact = partner ? 'unknown' : contactStatus(form.receivedAt, lastContactAt)
  const on = day(form.receivedAt)
  const role = text(form.answers.contact_type ?? form.answers.partner_type ?? form.answers.contactType)
  const what = partner ? ['Partner inquiry', role].filter(Boolean).join(': ') : loan ? purposeLabel(loan.purpose) : (summary.goal ?? formTitle(form.formType))
  const source = view.originShort ?? formTitle(form.formType)
  const own = loan ? cardAmount(loan) : null
  const phone = text(form.answers.phone ?? form.answers.phone_number ?? form.answers.phoneNumber) || loan?.borrower?.phone || null
  return {
    type: 'lead',
    key: `lead:${form.id}`,
    name: form.name,
    loanId: form.loanId,
    loId: loan?.assignedLo?.id ?? null,
    detail: [what, source !== what ? source : null].filter(Boolean).join(' · '),
    urgent: contact === 'uncontacted',
    due: contact === 'uncontacted' && on < today ? 'overdue' : 'today',
    at: form.receivedAt,
    lastContactAt,
    form,
    amount: own !== null ? formatCompactCurrency(own) : (summary.tiles.find((t) => t.money)?.value ?? null),
    contact,
    phone,
  }
}

export type QueueItemForRow = ActionItem & { borrowerName: string; assignedLoId: string | null }

export function itemRow(item: QueueItemForRow, loan: PipelineLoan | null, high: boolean, liveContact: string | null | undefined, today: string): DraftRow | ApprovalRow {
  const lead = readLeadContext(item.payload)
  const nurture = readNurtureContext(item.payload)
  const draft = item.kind === 'draft_message' ? readDraft(item.payload) : null
  const due = dueState(item.dueOn ?? today, today)
  const base = {
    key: `item:${item.id}`,
    itemId: item.id,
    name: item.borrowerName,
    loanId: item.loanId,
    loId: item.assignedLoId,
    detail: lead ? KIND_LABEL[lead.nextAction] : nurture ? NURTURE_KIND_LABEL[nurture.kind] : item.title,
    urgent: high || due === 'overdue',
    due,
    at: item.dueOn ?? day(item.createdAt),
    lastContactAt: liveContact !== undefined ? liveContact : (lead?.lastContactAt ?? nurture?.lastContactAt),
    stage: loan ? stageLabelFor(loan.stage, loan.purpose, stageLabel(loan.stage)) : null,
    high,
    dueOn: item.dueOn,
  }
  return draft ? { ...base, type: 'draft', channel: draft.channel } : { ...base, type: 'approval' }
}

/** Waiting items that aren't snoozed, in this workspace. */
export const waitingItems = <T extends QueueItemForRow>(items: T[], ws: Workspace, v: Viewer, snoozedUntil: (id: string) => string | null | undefined, today: string): T[] =>
  items.filter((i) => i.status === 'pending' && !isSnoozed(snoozedUntil(i.id), today) && itemInWorkspace(ws, { kind: i.kind, payload: i.payload, loanId: i.loanId, loId: i.assignedLoId }, v))

const rank = (r: ActionRow) => (r.type === 'lead' ? (r.urgent ? 0 : 3) : r.urgent ? 1 : r.due === 'today' ? 2 : 4)

/** Uncontacted leads first (newest first), then high priority and overdue (oldest first), then today's, other leads, and what's coming up. */
export function sortRows(rows: ActionRow[]): ActionRow[] {
  return [...rows].sort((a, b) => rank(a) - rank(b) || (a.type === 'lead' && b.type === 'lead' ? Date.parse(b.at) - Date.parse(a.at) : a.at.localeCompare(b.at)) || a.name.localeCompare(b.name))
}

export type ActionTab = 'all' | 'leads' | 'drafts'

export const inTab = (r: ActionRow, tab: ActionTab) => tab === 'all' || (tab === 'leads' ? r.type === 'lead' : r.type === 'draft')

export const tabCounts = (rows: ActionRow[]): Record<ActionTab, number> => ({ all: rows.length, leads: rows.filter((r) => inTab(r, 'leads')).length, drafts: rows.filter((r) => inTab(r, 'drafts')).length })

export interface ActionFilters {
  priority: 'any' | 'urgent'
  channel: 'any' | 'text' | 'email'
  due: 'any' | DueState
  /** A loan officer's id, or 'none' for files with nobody assigned. */
  lo: 'any' | 'none' | (string & {})
}

export const NO_FILTERS: ActionFilters = { priority: 'any', channel: 'any', due: 'any', lo: 'any' }

export const matchesFilters = (r: ActionRow, f: ActionFilters) =>
  (f.priority === 'any' || r.urgent) &&
  (f.channel === 'any' || (r.type === 'draft' && r.channel === f.channel)) &&
  (f.due === 'any' || r.due === f.due) &&
  (f.lo === 'any' || (f.lo === 'none' ? r.loId === null : r.loId === f.lo))

/** Leads nobody has reached yet. Partner inquiries aren't leads. */
export const uncontactedLeads = (rows: ActionRow[]) => rows.filter((r) => r.type === 'lead' && r.contact === 'uncontacted').length

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Open files closing from today through the next 30 days, soonest first, and the dates that went by without closing. */
export function upcomingClosings<F extends Pick<PipelineLoan, 'stage' | 'closingDate' | 'loanAmount' | 'purchasePrice'>>(loans: F[], today: string, days = 30) {
  const all = calendarClosings(loans)
  const until = addDays(today, days)
  const upcoming = all.filter((c) => closingStatus(c, today) === 'upcoming' && c.closingDate <= until)
  return { upcoming, volume: upcoming.reduce((sum, c) => sum + (cardAmount(c) ?? 0), 0), datePassed: all.filter((c) => closingStatus(c, today) === 'date_passed') }
}

/** Received messages nobody opened, in this workspace. A message with no file counts for whoever can see it, except under one team member. */
export function unreadInWorkspace<M extends { loanId: string | null; contactId: string | null }>(messages: M[], loans: PipelineLoan[], ws: Workspace, v: Viewer): M[] {
  const byId = new Map(loans.map((l) => [l.id, l]))
  const byPerson = new Map<string, PipelineLoan>()
  for (const l of loans) if (l.borrower && !byPerson.has(l.borrower.id)) byPerson.set(l.borrower.id, l)
  return messages.filter((m) => {
    const loan = (m.loanId ? byId.get(m.loanId) : undefined) ?? (m.contactId ? byPerson.get(m.contactId) : undefined) ?? null
    return inWorkspace(ws, { loanId: loan?.id ?? null, loId: loan?.assignedLo?.id ?? null }, v)
  })
}

/** Loan officers with files you can see, for the workspace list. */
export function teamMembers(loans: PipelineLoan[], me: string): { id: string; name: string }[] {
  const found = new Map<string, string>()
  for (const l of loans) if (l.assignedLo && l.assignedLo.id !== me) found.set(l.assignedLo.id, l.assignedLo.name)
  return [...found].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
}
