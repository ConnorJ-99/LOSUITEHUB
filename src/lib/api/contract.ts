import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ContactRole, ExtractedContact, ExtractedField } from '../../../supabase/functions/assistant/contract'
import { CONTACT_ROLES, CONTRACT_FIELDS } from '../../../supabase/functions/assistant/contract'
import type { Person, TaskPlanRow, TeamRoleFromContract } from '@/lib/contract/followThrough'
import type { DraftMessage } from '@/lib/queue/today'
import type { LoanDetails } from './types'
import type { Application } from './urla'
import { documentCostsKey } from './aiCosts'
import { invokeAssistant } from './assistant'
import { db, keys, unwrap } from './client'
import { ensureDocumentText, type ReadProgress } from './documentPages'
import { saveLoanDetails } from './loans'

export type ReadingStatus = 'pending_review' | 'applied' | 'discarded'

/** One reading of the contract, as saved. Fields are re-checked on the way in. */
export interface ContractReadingRecord {
  id: string
  status: ReadingStatus
  fields: ExtractedField[]
  contacts: ExtractedContact[]
  notes: string | null
  aiRunId: string | null
  createdAt: string
  decidedAt: string | null
}

interface ReadingRow {
  id: string
  status: ReadingStatus
  fields: unknown
  contacts: unknown
  notes: string | null
  ai_run_id: string | null
  created_at: string
  decided_at: string | null
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const KEYS = new Set<string>(CONTRACT_FIELDS.map((f) => f.key))

/** Keeps only well-formed saved fields and contacts. */
export function readRecord(r: ReadingRow): ContractReadingRecord {
  const fields = (Array.isArray(r.fields) ? r.fields : []).filter(
    (f): f is ExtractedField => isObject(f) && KEYS.has(String(f.key)) && ['number', 'string', 'boolean'].includes(typeof f.value) && ['high', 'medium', 'low'].includes(String(f.confidence)),
  )
  const contacts = (Array.isArray(r.contacts) ? r.contacts : []).filter(
    (c): c is ExtractedContact => isObject(c) && CONTACT_ROLES.includes(c.role as ContactRole) && typeof c.name === 'string',
  )
  return { id: r.id, status: r.status, fields, contacts, notes: r.notes, aiRunId: r.ai_run_id, createdAt: r.created_at, decidedAt: r.decided_at }
}

/** The file's most recent contract reading, if any. */
export function useLatestReading(loanId: string) {
  return useQuery({
    queryKey: keys.readings(loanId),
    queryFn: async () => {
      const rows = unwrap<ReadingRow[]>(
        await db().from('contract_extractions').select('id, status, fields, contacts, notes, ai_run_id, created_at, decided_at').eq('loan_id', loanId).order('created_at', { ascending: false }).limit(1),
      )
      return rows[0] ? readRecord(rows[0]) : null
    },
  })
}

/** The people named in the newest reading that wasn't set aside (applied or still in review). */
export function useContractPeople(loanId: string) {
  return useQuery({
    queryKey: [...keys.readings(loanId), 'people'],
    queryFn: async () => {
      const rows = unwrap<ReadingRow[]>(
        await db().from('contract_extractions').select('id, status, fields, contacts, notes, ai_run_id, created_at, decided_at').eq('loan_id', loanId).neq('status', 'discarded').order('created_at', { ascending: false }).limit(1),
      )
      return rows[0] ? readRecord(rows[0]).contacts : []
    },
  })
}

function useRefreshReading(loanId: string) {
  const queryClient = useQueryClient()
  return () => {
    for (const key of [keys.readings(loanId), keys.queue(loanId), keys.today, keys.loan(loanId), keys.application(loanId), keys.pipeline, documentCostsKey(loanId)]) queryClient.invalidateQueries({ queryKey: key })
  }
}

/** Saves the text of the contract and its addenda (once), then asks the assistant to read it. The reading waits for review; nothing on the file changes. */
export function useReadContract(loanId: string) {
  const refresh = useRefreshReading(loanId)
  return useMutation({
    mutationFn: async (progress: ReadProgress) => {
      const docs = unwrap<{ id: string }[]>(await db().from('loan_documents').select('id').eq('loan_id', loanId).in('kind', ['purchase_contract', 'contract_addendum']).order('created_at'))
      for (const d of docs) await ensureDocumentText(d.id, progress)
      return invokeAssistant<{ extractionId: string }>({ task: 'contract_read', loanId }, 'The assistant could not read the contract.')
    },
    onSettled: refresh,
  })
}

/**
 * The 1003 keeps one earnest money entry: update it, add it for the primary
 * borrower, or remove it when the amount is cleared.
 */
export async function saveEarnestMoney(loanId: string, app: Application, amount: number | null) {
  const existing = app.assets.filter((a) => a.assetType === 'earnest_money')
  const [first, ...extra] = existing
  const remove = async (ids: string[]) => {
    if (ids.length) unwrap(await db().from('assets').delete().in('id', ids).select('id'))
  }
  if (amount === null) return remove(existing.map((a) => a.id))
  if (first) {
    unwrap(await db().from('assets').update({ amount }).eq('id', first.id).select('id'))
    return remove(extra.map((a) => a.id))
  }
  const primary = app.borrowers.find((b) => b.role === 'primary') ?? app.borrowers[0]
  if (!primary) throw new Error('Add a borrower before entering earnest money.')
  unwrap(await db().from('assets').insert({ loan_id: loanId, contact_id: primary.contactId, asset_type: 'earnest_money', amount, use_as: 'down_payment', description: 'From the purchase contract' }).select('id'))
}

/** Marks the queue item and the run log with the decision on a reading. */
async function recordDecision(loanId: string, reading: ContractReadingRecord, status: 'approved' | 'edited' | 'dismissed') {
  const { data: user } = await db().auth.getUser()
  unwrap(
    await db()
      .from('action_items')
      .update({ status, decided_at: new Date().toISOString(), decided_by: user.user?.id ?? null })
      .eq('loan_id', loanId)
      .eq('status', 'pending')
      .eq('payload->>extractionId', reading.id)
      .select('id'),
  )
  if (reading.aiRunId) unwrap(await db().from('ai_runs').update({ outcome: status }).eq('id', reading.aiRunId).select('id'))
}

export interface ApplyReading {
  reading: ContractReadingRecord
  app: Application
  details: Partial<LoanDetails>
  earnestMoney?: number
  /** Each field with Connor's decision, kept on the reading. */
  fields: unknown[]
  outcome: 'approved' | 'edited'
}

/** Saves the terms Connor picked to the file, then records the review. */
export function useApplyReading(loanId: string) {
  const refresh = useRefreshReading(loanId)
  return useMutation({
    mutationFn: async ({ reading, app, details, earnestMoney, fields, outcome }: ApplyReading) => {
      if (Object.keys(details).length) await saveLoanDetails(loanId, details)
      if (earnestMoney !== undefined) await saveEarnestMoney(loanId, app, earnestMoney)
      const { data: user } = await db().auth.getUser()
      const rows = unwrap<{ id: string }[]>(
        await db()
          .from('contract_extractions')
          .update({ status: 'applied', fields, decided_at: new Date().toISOString(), decided_by: user.user?.id ?? null })
          .eq('id', reading.id)
          .eq('status', 'pending_review')
          .select('id'),
      )
      if (rows.length === 0) throw new Error('This reading was already reviewed.')
      await recordDecision(loanId, reading, outcome)
    },
    onSettled: refresh,
  })
}

/** Sets a reading aside without changing the file. */
export function useDiscardReading(loanId: string) {
  const refresh = useRefreshReading(loanId)
  return useMutation({
    mutationFn: async (reading: ContractReadingRecord) => {
      const { data: user } = await db().auth.getUser()
      unwrap(
        await db()
          .from('contract_extractions')
          .update({ status: 'discarded', decided_at: new Date().toISOString(), decided_by: user.user?.id ?? null })
          .eq('id', reading.id)
          .eq('status', 'pending_review')
          .select('id'),
      )
      await recordDecision(loanId, reading, 'dismissed')
    },
    onSettled: refresh,
  })
}

// ---------------------------------------------------------------------------
// After the contract: deadline tasks, the team, intro emails
// ---------------------------------------------------------------------------

/** Creates tasks for new deadlines and moves the due date of tasks whose deadline changed. */
export function useSyncDeadlineTasks(loanId: string, organizationId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (plan: TaskPlanRow[]) => {
      const fresh = plan.filter((p) => p.status === 'new')
      if (fresh.length) {
        unwrap(await db().from('tasks').insert(fresh.map((p) => ({ organization_id: organizationId, loan_id: loanId, title: p.task.title, due_on: p.task.dueOn, source_key: p.task.key }))).select('id'))
      }
      for (const p of plan.filter((x) => x.status === 'moved' && x.existing)) {
        unwrap(await db().from('tasks').update({ due_on: p.task.dueOn, title: p.task.title }).eq('id', p.existing!.id).select('id'))
      }
    },
    onSettled: () => {
      for (const key of [keys.loanTasks(loanId), keys.myTasks, keys.today]) queryClient.invalidateQueries({ queryKey: key })
    },
  })
}

/** Puts a person from the contract on the file's team (replacing whoever had that role). The database links them to their partner, or adds one. */
export function useAddToTeam(loanId: string, organizationId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ role, person, partnerId }: { role: TeamRoleFromContract; person: Person; partnerId?: string | null }) => {
      if (!person.name?.trim()) throw new Error('This person has no name.')
      const before = unwrap<{ partner_id: string | null } | null>(await db().from('loan_team_members').select('partner_id').eq('loan_id', loanId).eq('role', role).maybeSingle())?.partner_id ?? null
      const saved = unwrap<{ partner_id: string | null }[]>(
        await db()
          .from('loan_team_members')
          .upsert(
            { loan_id: loanId, organization_id: organizationId, role, profile_id: null, name: person.name.trim(), company: person.company?.trim() || null, email: person.email?.trim() || null, phone: person.phone?.trim() || null, partner_id: partnerId ?? null },
            { onConflict: 'loan_id,role' },
          )
          .select('partner_id'),
      )
      // The partner the database linked them to, when they're new on this file (for the intro text).
      const now = saved[0]?.partner_id ?? null
      return now && now !== before ? now : null
    },
    onSettled: () => {
      for (const key of [keys.loanFile(loanId), keys.partners]) queryClient.invalidateQueries({ queryKey: key })
    },
  })
}

/** Puts intro emails in the Action Queue for Connor to approve and send himself. */
export function useQueueIntroEmails(loanId: string, organizationId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (drafts: { title: string; draft: DraftMessage }[]) => {
      unwrap(
        await db()
          .from('action_items')
          .insert(drafts.map((d) => ({ organization_id: organizationId, loan_id: loanId, kind: 'draft_message', title: d.title, payload: d.draft, sources: [], confidence: null, due_on: null, ai_run_id: null })))
          .select('id'),
      )
    },
    onSettled: () => {
      for (const key of [keys.queue(loanId), keys.today]) queryClient.invalidateQueries({ queryKey: key })
    },
  })
}
