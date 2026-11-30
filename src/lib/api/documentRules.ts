import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/lib/auth/context'
import { DEFAULT_DOCUMENT_RULES, type DocRule, type DocumentCondition } from '@/lib/prequal/nextStep'
import { NO_RULE_FILTERS, type RuleFilters } from '@/lib/conditions/ruleFilters'
import { newInfoKey, type InfoAnswers, type InfoQuestion } from '../../../supabase/functions/document-upload/info'
import type { DocumentKind } from './documents'
import { db, keys, unwrap } from './client'

// ---------------------------------------------------------------------------
// Checklist rules (Settings)
// ---------------------------------------------------------------------------

export interface SavedRule extends Omit<DocRule, keyof RuleFilters>, RuleFilters {
  id: string
  builtIn: boolean
}

interface RuleRow {
  id: string
  key: string
  condition: DocumentCondition
  short_text: string
  full_text: string
  kind: DocumentKind
  sort_order: number
  active: boolean
  built_in: boolean
  // Phase 8 (missing before the suggested conditions script).
  use_for?: RuleFilters['useFor']
  scope?: RuleFilters['scope']
  party?: RuleFilters['party']
  stage?: RuleFilters['stage']
  mortgage_types?: RuleFilters['mortgageTypes']
  purposes?: RuleFilters['purposes']
  occupancies?: RuleFilters['occupancies']
  property_types?: RuleFilters['propertyTypes']
  income_doc_types?: RuleFilters['incomeDocTypes']
  texas_cash_out?: boolean | null
  entity_vesting?: boolean | null
  va_exempt?: boolean | null
  lender_id?: string | null
  program_id?: string | null
}

const fromRuleRow = (r: RuleRow): SavedRule => ({
  id: r.id,
  key: r.key,
  condition: r.condition,
  shortText: r.short_text,
  fullText: r.full_text,
  kind: r.kind,
  sortOrder: r.sort_order,
  active: r.active,
  builtIn: r.built_in,
  useFor: r.use_for ?? 'both',
  scope: r.scope ?? 'person',
  party: r.party ?? 'borrower',
  stage: r.stage ?? 'processing',
  mortgageTypes: r.mortgage_types ?? null,
  purposes: r.purposes ?? null,
  occupancies: r.occupancies ?? null,
  propertyTypes: r.property_types ?? null,
  incomeDocTypes: r.income_doc_types ?? null,
  texasCashOut: r.texas_cash_out ?? null,
  entityVesting: r.entity_vesting ?? null,
  vaExempt: r.va_exempt ?? null,
  lenderId: r.lender_id ?? null,
  programId: r.program_id ?? null,
})

/** The Phase 8 columns to save (only once the script has added them). */
export const ruleFilterRow = (r: RuleFilters) => ({
  use_for: r.useFor,
  scope: r.scope,
  party: r.party,
  stage: r.stage,
  mortgage_types: r.mortgageTypes?.length ? r.mortgageTypes : null,
  purposes: r.purposes?.length ? r.purposes : null,
  occupancies: r.occupancies?.length ? r.occupancies : null,
  property_types: r.propertyTypes?.length ? r.propertyTypes : null,
  income_doc_types: r.incomeDocTypes?.length ? r.incomeDocTypes : null,
  texas_cash_out: r.texasCashOut,
  entity_vesting: r.entityVesting,
  va_exempt: r.vaExempt,
  lender_id: r.lenderId,
  program_id: r.programId,
})

export const CONDITION_LABEL: Record<DocumentCondition, string> = {
  everyone: 'Everyone',
  wage_earner: 'Paid by an employer (full doc)',
  self_employed: 'Self-employed (full doc)',
  bank_statement_income: 'Bank-statement income',
  form_1099_income: '1099-only income',
  asset_based_income: 'Asset-based income',
  award_income: 'Social Security, pension, disability or VA income',
  support_income: 'Child support or alimony income',
  bank_accounts: 'Has bank accounts',
  investment_accounts: 'Has investment or retirement accounts',
  gift: 'Gift or grant',
  bankruptcy: 'Bankruptcy',
  foreclosure: 'Foreclosure, short sale or deed in lieu',
  late_or_collection: 'Late payment or collection',
  owns_home: 'Owns a home (whole file)',
  rental_or_dscr: 'Rents a home out, or DSCR (whole file)',
}

/** The company's checklist rules, in order. Falls back to the starter list before the rules script is run. */
export function useDocumentRules() {
  const { state } = useAuth()
  const orgId = state.status === 'signedIn' ? state.user.organizationId : null
  return useQuery({
    queryKey: [...keys.documentRules, orgId],
    queryFn: async (): Promise<SavedRule[]> => {
      // Someone in more than one company sees each company's rules; use the current one.
      // * so it works before the suggested conditions script adds the filter columns.
      let query = db().from('document_rules').select('*')
      if (orgId) query = query.eq('organization_id', orgId)
      const { data, error } = await query.order('sort_order')
      if (error || !data?.length) return DEFAULT_DOCUMENT_RULES.map((r) => ({ ...NO_RULE_FILTERS, ...r, id: r.key, builtIn: true }))
      return (data as RuleRow[]).map(fromRuleRow)
    },
  })
}

/** withFilters: save the Phase 8 fields too (only once the script has added the columns). */
export type RuleDraft = Omit<SavedRule, 'id' | 'builtIn' | 'key'> & { id: string | null; key: string | null; withFilters?: boolean }

/** A key from the wording: "A written VOE" → "a_written_voe". */
export const ruleKeyFrom = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'custom'

export function useSaveDocumentRule() {
  const queryClient = useQueryClient()
  const { state } = useAuth()
  const orgId = state.status === 'signedIn' ? state.user.organizationId : null
  return useMutation({
    mutationFn: async (r: RuleDraft) => {
      if (!r.shortText.trim() || !r.fullText.trim()) throw new Error('A rule needs both the short and the full wording.')
      const row = { condition: r.condition, short_text: r.shortText.trim(), full_text: r.fullText.trim(), kind: r.kind, sort_order: r.sortOrder, active: r.active, ...(r.withFilters ? ruleFilterRow(r) : {}) }
      const result = r.id
        ? await db().from('document_rules').update(row).eq('id', r.id).select('id')
        : await db().from('document_rules').insert({ ...row, organization_id: orgId, key: `custom_${ruleKeyFrom(r.shortText)}` }).select('id')
      if (result.error?.code === '23505') throw new Error('A rule with that wording already exists.')
      if (unwrap<{ id: string }[]>(result).length === 0) throw new Error('Only owners and admins can change the checklist.')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.documentRules }),
  })
}

export function useDeleteDocumentRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const rows = unwrap<{ id: string }[]>(await db().from('document_rules').delete().eq('id', id).select('id'))
      if (rows.length === 0) throw new Error('Built-in rules are turned off, not deleted. Only owners and admins can delete custom rules.')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.documentRules }),
  })
}

// ---------------------------------------------------------------------------
// Requests on a file
// ---------------------------------------------------------------------------

/** received = uploaded / in; reviewed = accepted; rejected = back on the borrower's page with a reason. */
export type RequestStatus = 'requested' | 'received' | 'reviewed' | 'rejected' | 'waived'

export interface DocumentRequest {
  id: string
  contactId: string | null
  ruleKey: string
  label: string
  kind: DocumentKind
  status: RequestStatus
  requestedAt: string
  receivedAt: string | null
  reviewedAt: string | null
  documentId: string | null
  /** Custom requests (UI pass Part 3); empty before the upload links script. */
  instructions?: string | null
  conditionId?: string | null
  linkId?: string | null
  dueOn?: string | null
  rejectReason?: string | null
  /** 'info' = the borrower types answers (info requests). */
  ask?: 'upload' | 'info'
  questions?: InfoQuestion[] | null
  answers?: InfoAnswers | null
  answeredAt?: string | null
}

interface RequestRow {
  id: string
  contact_id: string | null
  rule_key: string
  label: string
  kind: DocumentKind
  status: RequestStatus
  requested_at: string
  received_at: string | null
  reviewed_at: string | null
  document_id: string | null
  instructions?: string | null
  condition_id?: string | null
  link_id?: string | null
  due_on?: string | null
  reject_reason?: string | null
  ask?: 'upload' | 'info'
  questions?: InfoQuestion[] | null
  answers?: InfoAnswers | null
  answered_at?: string | null
}

export function useDocumentRequests(loanId: string) {
  return useQuery({
    queryKey: keys.documentRequests(loanId),
    queryFn: async () =>
      // * so it works before the upload links script adds its columns.
      unwrap<RequestRow[]>(await db().from('document_requests').select('*').eq('loan_id', loanId).order('requested_at')).map(
        (r): DocumentRequest => ({
          id: r.id,
          contactId: r.contact_id,
          ruleKey: r.rule_key,
          label: r.label,
          kind: r.kind,
          status: r.status,
          requestedAt: r.requested_at,
          receivedAt: r.received_at,
          reviewedAt: r.reviewed_at,
          documentId: r.document_id,
          instructions: r.instructions ?? null,
          conditionId: r.condition_id ?? null,
          linkId: r.link_id ?? null,
          dueOn: r.due_on ?? null,
          rejectReason: r.reject_reason ?? null,
          ask: r.ask ?? 'upload',
          questions: r.questions ?? null,
          answers: r.answers ?? null,
          answeredAt: r.answered_at ?? null,
        }),
      ),
  })
}

export interface NewRequest {
  contactId: string | null
  ruleKey: string
  label: string
  kind: DocumentKind
}

/** Starts tracking these items as requested; items already tracked are left as they are. */
export async function addDocumentRequests(loanId: string, organizationId: string, items: NewRequest[]): Promise<number> {
  const existing = unwrap<{ contact_id: string | null; rule_key: string }[]>(await db().from('document_requests').select('contact_id, rule_key').eq('loan_id', loanId))
  const have = new Set(existing.map((e) => `${e.contact_id ?? ''}:${e.rule_key}`))
  const fresh = items.filter((i) => !have.has(`${i.contactId ?? ''}:${i.ruleKey}`))
  if (fresh.length === 0) return 0
  unwrap(
    await db()
      .from('document_requests')
      .insert(fresh.map((i) => ({ organization_id: organizationId, loan_id: loanId, contact_id: i.contactId, rule_key: i.ruleKey, label: i.label, kind: i.kind })))
      .select('id'),
  )
  return fresh.length
}

export function useAddDocumentRequests(loanId: string, organizationId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (items: NewRequest[]) => addDocumentRequests(loanId, organizationId, items),
    // Each new item gets a condition from the database (conditions only).
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: keys.documentRequests(loanId) })
      queryClient.invalidateQueries({ queryKey: keys.conditions(loanId) })
    },
  })
}

/** Moves a request along: received (optionally with the document), reviewed, waived, or back to requested. */
export function useUpdateDocumentRequest(loanId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, status, documentId }: { id: string; status: RequestStatus; documentId?: string | null }) => {
      const now = new Date().toISOString()
      const changes =
        status === 'requested'
          ? { status, received_at: null, reviewed_at: null, document_id: null }
          : status === 'received'
            ? { status, received_at: now, reviewed_at: null, ...(documentId !== undefined ? { document_id: documentId } : {}) }
            : status === 'reviewed'
              ? { status, reviewed_at: now }
              : { status }
      const rows = unwrap<{ id: string }[]>(await db().from('document_requests').update(changes).eq('id', id).select('id'))
      if (rows.length === 0) throw new Error('You do not have permission to change this request.')
    },
    onSettled: () => {
      // The database moves a condition along with its documents.
      queryClient.invalidateQueries({ queryKey: keys.documentRequests(loanId) })
      queryClient.invalidateQueries({ queryKey: keys.conditions(loanId) })
    },
  })
}

export function useDeleteDocumentRequest(loanId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      unwrap(await db().from('document_requests').delete().eq('id', id).select('id'))
    },
    // Only the request list changes; the condition stays.
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.documentRequests(loanId) }),
  })
}

export interface NewInfoRequest {
  /** Null = every borrower on the file; one answer completes it. */
  contactId: string | null
  /** The condition it goes under; null = the database makes one with these words. */
  conditionId: string | null
  label: string
  instructions: string
  dueOn: string | null
  questions: InfoQuestion[]
}

/** Asks a borrower to type answers (info requests). It shows in MyHome; nothing is sent. */
export function useAskForInfo(loanId: string, organizationId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: NewInfoRequest) => {
      const r = await db()
        .from('document_requests')
        .insert({ organization_id: organizationId, loan_id: loanId, contact_id: v.contactId, rule_key: newInfoKey(), label: v.label.trim(), instructions: v.instructions.trim() || null, due_on: v.dueOn, condition_id: v.conditionId, kind: 'other', ask: 'info', questions: v.questions })
        .select('id')
      if (r.error && /'ask'|'questions'|ask_check/.test(r.error.message)) throw new Error(/ask_check/.test(r.error.message) ? "One of these questions can't be asked: no Social Security, card, routing or full account numbers, or passwords." : 'Run the info requests script (20270312000000) in Supabase first.')
      unwrap(r)
      // Asked now: the condition moves from Outstanding to Requested (never backwards).
      if (v.conditionId) unwrap(await db().from('loan_conditions').update({ status: 'requested' }).eq('id', v.conditionId).eq('status', 'outstanding').select('id'))
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: keys.documentRequests(loanId) })
      queryClient.invalidateQueries({ queryKey: keys.conditions(loanId) })
    },
  })
}
