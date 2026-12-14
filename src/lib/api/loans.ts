import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FEATURES } from '@/lib/features'
import { useAuth } from '@/lib/auth/context'
import { conditionCounts, type ConditionStatus } from '@/lib/loanfile/conditions'
import type { LoanPurpose, PipelineStage } from '@/lib/pipeline/stages'
import { db, keys, num, unwrap } from './client'
import { transferGhlOwner } from './ghl'
import type { Contact, LoanDetails, LoanProfile, OrgMember, PipelineLoan, StageHistoryEntry } from './types'

// ---------------------------------------------------------------------------
// Row shapes returned by Supabase, and mappers to the app's types
// ---------------------------------------------------------------------------

interface ContactRow {
  id: string
  first_name: string
  last_name: string
  email: string | null
  phone: string | null
}

interface LoanRow {
  id: string
  purpose: LoanPurpose
  stage: PipelineStage
  lost_reason: string | null
  referral_source: string | null
  stage_changed_at: string
  created_at: string
  prior_loan_id: string | null
  priority: boolean
  on_hold_at: string | null
  hold_reason: string | null
  status_detail: string | null
  card_timeline: string | null
  card_loan_amount: unknown
  card_purchase_price: unknown
  card_closing_date: string | null
  assigned_lo: { id: string; full_name: string | null; email: string } | null
  borrowers: { role: 'primary' | 'co_borrower'; contact: ContactRow | null }[]
  conditions?: { status: ConditionStatus }[]
}

const LOAN_SELECT = `
  id, purpose, stage, lost_reason, referral_source, stage_changed_at, created_at, prior_loan_id,
  priority, on_hold_at, hold_reason, status_detail, card_timeline:timeline, card_loan_amount:loan_amount, card_purchase_price:purchase_price, card_closing_date:closing_date,
  assigned_lo:profiles!loans_assigned_lo_id_fkey ( id, full_name, email ),
  borrowers:loan_borrowers ( role, contact:contacts!loan_borrowers_contact_id_fkey ( id, first_name, last_name, email, phone ) ),
  conditions:loan_conditions ( status )
`

/**
 * Every deal-fact column on loans: [database column, is it numeric?].
 * The profile query, the row conversion and the save all come from this list.
 */
const DETAIL_COLUMNS: Record<keyof LoanDetails, [string, boolean]> = {
  occupancy: ['occupancy', false],
  purchasePrice: ['purchase_price', true],
  loanAmount: ['loan_amount', true],
  noteRate: ['note_rate', true],
  termMonths: ['term_months', true],
  cashOutAmount: ['cash_out_amount', true],
  contractDate: ['contract_date', false],
  optionEndDate: ['option_end_date', false],
  closingDate: ['closing_date', false],
  vestingEntity: ['vesting_entity', false],
  financedPropertiesCount: ['financed_properties_count', true],
  subjectPropertyId: ['subject_property_id', false],
  mortgageType: ['mortgage_type', false],
  amortizationType: ['amortization_type', false],
  titleNames: ['title_names', false],
  titleManner: ['title_manner', false],
  estateType: ['estate_type', false],
  hasBalloon: ['has_balloon', false],
  hasInterestOnly: ['has_interest_only', false],
  hasNegativeAmortization: ['has_negative_amortization', false],
  hasPrepaymentPenalty: ['has_prepayment_penalty', false],
  improvementsAmount: ['improvements_amount', true],
  estimatedClosingCosts: ['estimated_closing_costs', true],
  prepaidItemsAmount: ['prepaid_items_amount', true],
  discountPointsAmount: ['discount_points_amount', true],
  sellerCredits: ['seller_credits', true],
  lenderCredits: ['lender_credits', true],
  estimatedTaxRatePct: ['estimated_tax_rate_pct', true],
  estimatedAnnualInsurance: ['estimated_annual_insurance', true],
  estimatedMonthlyHoa: ['estimated_monthly_hoa', true],
  miRatePct: ['mi_rate_pct', true],
  upfrontFeePct: ['upfront_fee_pct', true],
  ariveLoanNumber: ['arive_loan_number', false],
  optionFee: ['option_fee', true],
  contractFinancingAmount: ['contract_financing_amount', true],
  financingDeadline: ['financing_deadline', false],
  surveyDeadline: ['survey_deadline', false],
  titlePolicyPaidBy: ['title_policy_paid_by', false],
  possession: ['possession', false],
  hasHoaAddendum: ['has_hoa_addendum', false],
  incomeDocType: ['income_doc_type', false],
  timeline: ['timeline', false],
  crossCollateral: ['cross_collateral', false],
  estimatedFundingDate: ['estimated_funding_date', false],
  firstPaymentDate: ['first_payment_date', false],
  impoundWaiver: ['impound_waiver', false],
  qualifyingRate: ['qualifying_rate', true],
  buydown: ['buydown', false],
  supplementalInsuranceMonthly: ['supplemental_insurance_monthly', true],
  otherPaymentMonthly: ['other_payment_monthly', true],
  otherPaymentLabel: ['other_payment_label', false],
  pricingScenarioId: ['pricing_scenario_id', false],
  programId: ['program_id', false],
  chosenQuoteId: ['chosen_quote_id', false],
  preapprovalMaxPrice: ['preapproval_max_price', true],
  preapprovalMaxLoanAmount: ['preapproval_max_loan_amount', true],
  preapprovalExpiresOn: ['preapproval_expires_on', false],
  lenderName: ['lender_name', false],
  programName: ['program_name', false],
  monthlyPayment: ['monthly_payment', true],
  revenueType: ['revenue_type', false],
  revenueValue: ['revenue_value', true],
  compPlanId: ['comp_plan_id', false],
}

interface LoanProfileRow extends LoanRow {
  organization_id: string
  [column: string]: unknown
}

// Revenue and comp aren't readable directly (20270208000000_file_roles.sql): they come from loan_comp_rows(),
// which leaves them out on a file you process.
const COMP_COLUMNS = ['revenue_type', 'revenue_value', 'comp_plan_id']
const PROFILE_SELECT = `${LOAN_SELECT}, organization_id, ${Object.values(DETAIL_COLUMNS)
  .map(([c]) => c)
  .filter((c) => !COMP_COLUMNS.includes(c))
  .join(', ')}`

export interface LoanCompRow {
  loan_id: string
  revenue_type: 'percent' | 'amount' | null
  revenue_value: unknown
  comp_plan_id: string | null
  lead_source_type: 'company' | 'self' | null
  comp_base_mode: 'revenue' | 'loan_bps' | null
  comp_base_bps: unknown
  comp_split_pct: unknown
  comp_member_type: 'commission' | 'salary' | null
  comp_snapshot_at: string | null
  comp_confirmed_at: string | null
  comp_confirmed_by_name: string | null
  comp_paid_on: string | null
}

/** The revenue and comp of these files (null = every file you can see), leaving out files you process. */
export async function fetchLoanComp(loanIds: string[] | null): Promise<Map<string, LoanCompRow>> {
  const r = await db().rpc('loan_comp_rows', { p_loan_ids: loanIds })
  // Before the file roles script has run there's no function yet; the columns are still readable then.
  if (r.error?.code === 'PGRST202') {
    let q = db().from('loans').select('loan_id:id, revenue_type, revenue_value, comp_plan_id, lead_source_type, comp_base_mode, comp_base_bps, comp_split_pct, comp_member_type, comp_snapshot_at')
    if (loanIds) q = q.in('id', loanIds)
    const old = unwrap<Omit<LoanCompRow, 'comp_confirmed_at' | 'comp_confirmed_by_name' | 'comp_paid_on'>[]>(await q.limit(20000))
    return new Map(old.map((o) => [o.loan_id, { ...o, comp_confirmed_at: null, comp_confirmed_by_name: null, comp_paid_on: null }]))
  }
  const rows = unwrap<LoanCompRow[]>(r)
  return new Map(rows.map((x) => [x.loan_id, x]))
}

export function toContact(row: ContactRow): Contact {
  return { id: row.id, firstName: row.first_name, lastName: row.last_name, email: row.email, phone: row.phone }
}

function toLoan(row: LoanRow): PipelineLoan {
  const primary = row.borrowers.find((b) => b.role === 'primary')?.contact ?? null
  return {
    id: row.id,
    purpose: row.purpose,
    stage: row.stage,
    lostReason: row.lost_reason,
    referralSource: row.referral_source,
    stageChangedAt: row.stage_changed_at,
    createdAt: row.created_at,
    priorLoanId: row.prior_loan_id,
    priority: row.priority,
    onHoldAt: row.on_hold_at,
    holdReason: row.hold_reason,
    statusDetail: row.status_detail,
    timeline: row.card_timeline,
    loanAmount: num(row.card_loan_amount),
    purchasePrice: num(row.card_purchase_price),
    closingDate: row.card_closing_date,
    assignedLo: row.assigned_lo
      ? { id: row.assigned_lo.id, name: row.assigned_lo.full_name || row.assigned_lo.email }
      : null,
    borrower: primary ? toContact(primary) : null,
    coBorrowerCount: row.borrowers.filter((b) => b.role === 'co_borrower').length,
    conditions: conditionCounts((row.conditions ?? []).map((c) => c.status)),
  }
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** Every loan the signed-in user is allowed to see (Row Level Security filters it). */
/** Every file the signed-in user can see (the pipeline, and the assistant's list_borrowers). */
export async function fetchPipeline(): Promise<PipelineLoan[]> {
  const rows = unwrap<LoanRow[]>(await db().from('loans').select(LOAN_SELECT).order('stage_changed_at', { ascending: false }))
  return rows.map(toLoan)
}

export function usePipeline() {
  return useQuery({
    queryKey: keys.pipeline,
    queryFn: fetchPipeline,
  })
}

function toProfile(row: LoanProfileRow): LoanProfile {
  const details = Object.fromEntries(
    Object.entries(DETAIL_COLUMNS).map(([key, [column, numeric]]) => [key, numeric ? num(row[column]) : (row[column] ?? null)]),
  ) as unknown as LoanDetails
  return { ...toLoan(row), organizationId: row.organization_id, details }
}

/** One loan with its deal details (the borrower profile, and the assistant's summary). Null if it isn't visible. */
export async function fetchLoanProfile(id: string): Promise<LoanProfile | null> {
  const row = unwrap<LoanProfileRow | null>(await db().from('loans').select(PROFILE_SELECT).eq('id', id).maybeSingle())
  if (!row) return null
  const comp = (await fetchLoanComp([id])).get(id)
  return { ...toProfile({ ...row, revenue_type: comp?.revenue_type ?? null, revenue_value: comp?.revenue_value ?? null, comp_plan_id: comp?.comp_plan_id ?? null }), compHidden: !comp }
}

/** One loan with its deal details, for the borrower profile. */
export function useLoan(id: string) {
  return useQuery({
    queryKey: keys.loan(id),
    // A blank id (Quick Quote with no file yet) asks nothing.
    enabled: !!id,
    queryFn: () => fetchLoanProfile(id),
  })
}

/** All loans for one person, newest first (repeat and refi business). */
export function useContactLoans(contactId: string | undefined) {
  return useQuery({
    queryKey: keys.contactLoans(contactId ?? ''),
    enabled: !!contactId,
    queryFn: async () => {
      const rows = unwrap<LoanRow[]>(
        await db()
          .from('loans')
          .select(LOAN_SELECT.replace('borrowers:loan_borrowers (', 'borrowers:loan_borrowers!inner ('))
          .eq('borrowers.contact_id', contactId!)
          .order('created_at', { ascending: false }),
      )
      return rows.map(toLoan)
    },
  })
}

interface HistoryRow {
  id: number
  from_stage: PipelineStage | null
  to_stage: PipelineStage
  lost_reason: string | null
  changed_at: string
  changed_by: { id: string; full_name: string | null; email: string } | null
}

export function useStageHistory(loanId: string) {
  return useQuery({
    queryKey: keys.stageHistory(loanId),
    queryFn: async () => {
      const rows = unwrap<HistoryRow[]>(
        await db()
          .from('loan_stage_history')
          .select('id, from_stage, to_stage, lost_reason, changed_at, changed_by:profiles!loan_stage_history_changed_by_fkey ( id, full_name, email )')
          .eq('loan_id', loanId)
          .order('changed_at', { ascending: false })
          .order('id', { ascending: false }),
      )
      return rows.map(
        (r): StageHistoryEntry => ({
          id: r.id,
          fromStage: r.from_stage,
          toStage: r.to_stage,
          lostReason: r.lost_reason,
          changedAt: r.changed_at,
          changedBy: r.changed_by ? { id: r.changed_by.id, name: r.changed_by.full_name || r.changed_by.email } : null,
        }),
      )
    },
  })
}

/** People in the signed-in user's organization, for "Assigned LO" pickers and filters. */
export function useOrgMembers() {
  const { state } = useAuth()
  const orgId = state.status === 'signedIn' ? state.user.organizationId : null
  return useQuery({
    queryKey: keys.orgMembers,
    enabled: !!orgId,
    queryFn: async () => {
      // * so this works before the LO assistant roles script (secondary_roles).
      const rows = unwrap<{ role: OrgMember['role']; secondary_roles?: OrgMember['secondaryRoles']; profile: { id: string; full_name: string | null; email: string } | null }[]>(
        await db()
          .from('organization_members')
          .select('*, profile:profiles ( id, full_name, email )')
          .eq('organization_id', orgId!),
      )
      return rows
        .filter((r) => r.profile)
        .map((r): OrgMember => ({
          id: r.profile!.id,
          name: r.profile!.full_name || r.profile!.email,
          email: r.profile!.email,
          role: r.role,
          secondaryRoles: r.secondary_roles,
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    },
  })
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export interface NewLeadInput {
  firstName: string
  lastName: string
  email: string
  phone: string
  purpose: LoanPurpose
  referralSource: string
  assignedLoId: string | null
  /** Set when adding a new loan to someone already in LOSuite. */
  existingContactId: string | null
  priorLoanId: string | null
}

/** Creates the person (or reuses one), the loan and the link in one database step. */
export function useCreateLead() {
  const { state } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: NewLeadInput) => {
      const orgId = state.status === 'signedIn' ? state.user.organizationId : null
      if (!orgId) throw new Error('Your login is not part of an organization yet. Run supabase/seed.sql.')
      return unwrap<string>(
        await db().rpc('create_lead', {
          p_organization_id: orgId,
          p_first_name: input.firstName,
          p_last_name: input.lastName,
          p_email: input.email,
          p_phone: input.phone,
          p_purpose: input.purpose,
          p_referral_source: input.referralSource,
          p_assigned_lo_id: input.assignedLoId,
          p_existing_contact_id: input.existingContactId,
          p_prior_loan_id: input.priorLoanId,
        }),
      )
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.pipeline })
      queryClient.invalidateQueries({ queryKey: keys.contacts })
      queryClient.invalidateQueries({ queryKey: ['contactLoans'] })
    },
  })
}

export interface StageChange {
  loanId: string
  stage: PipelineStage
  lostReason?: string
}

/**
 * Moves a loan to a new stage. The board updates instantly and rolls back if
 * the save fails. The database logs the change in loan_stage_history itself.
 */
/** Saves a file's stage (and the Lost reason): the stage menu, the pipeline board and the assistant. */
export async function updateStage({ loanId, stage, lostReason }: StageChange): Promise<void> {
  const rows = unwrap<{ id: string }[]>(await db().from('loans').update({ stage, lost_reason: stage === 'lost' ? lostReason ?? null : null }).eq('id', loanId).select('id'))
  if (rows.length === 0) throw new Error('You do not have permission to change this loan.')
}

/** Corrects the reason on a file that is already Lost; nothing else changes. */
export async function updateLostReason(loanId: string, reason: string): Promise<void> {
  const rows = unwrap<{ id: string }[]>(await db().from('loans').update({ lost_reason: reason }).eq('id', loanId).eq('stage', 'lost').select('id'))
  if (rows.length === 0) throw new Error("This file isn't Lost any more, or you do not have permission to change it.")
}

export function useUpdateStage() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: updateStage,
    onMutate: async ({ loanId, stage, lostReason }) => {
      await queryClient.cancelQueries({ queryKey: keys.pipeline })
      const previous = queryClient.getQueryData<PipelineLoan[]>(keys.pipeline)
      queryClient.setQueryData<PipelineLoan[]>(keys.pipeline, (loans) =>
        loans?.map((l) =>
          l.id === loanId
            ? { ...l, stage, lostReason: stage === 'lost' ? lostReason ?? null : null, stageChangedAt: new Date().toISOString() }
            : l,
        ),
      )
      return { previous }
    },
    onError: (_error, _change, context) => {
      if (context?.previous) queryClient.setQueryData(keys.pipeline, context.previous)
    },
    onSettled: (_data, _error, { loanId }) => {
      queryClient.invalidateQueries({ queryKey: keys.pipeline })
      queryClient.invalidateQueries({ queryKey: keys.loan(loanId) })
      queryClient.invalidateQueries({ queryKey: keys.stageHistory(loanId) })
      queryClient.invalidateQueries({ queryKey: ['contactLoans'] })
      queryClient.invalidateQueries({ queryKey: keys.contacts })
    },
  })
}

export interface CloseLoan {
  loanId: string
  closingDate: string
  fundingDate: string
  reason: string | null
}

/** Mark as Closed: the closed and funded dates and the stage are saved together (close_loan), and the dates are logged with the reason. */
export async function closeLoan({ loanId, closingDate, fundingDate, reason }: CloseLoan): Promise<void> {
  unwrap(await db().rpc('close_loan', { p_loan_id: loanId, p_closing_date: closingDate, p_funding_date: fundingDate, p_reason: reason }))
}

/** Corrects a closed file's dates later. Only logged: it never moves GHL or anything else. */
export async function setLoanDates({ loanId, closingDate, fundingDate, reason }: { loanId: string; closingDate: string | null; fundingDate: string | null; reason: string | null }): Promise<void> {
  unwrap(await db().rpc('set_loan_dates', { p_loan_id: loanId, p_closing_date: closingDate, p_funding_date: fundingDate, p_reason: reason }))
}

const refreshLoan = (queryClient: ReturnType<typeof useQueryClient>, loanId: string) => {
  for (const key of [keys.pipeline, keys.loan(loanId), keys.stageHistory(loanId), ['contactLoans'], keys.contacts, keys.closedLoans, ['closedLoan'], ['loanChanges', loanId], ['lenderLoans']]) queryClient.invalidateQueries({ queryKey: key })
}

export function useCloseLoan() {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: closeLoan, onSettled: (_d, _e, { loanId }) => refreshLoan(queryClient, loanId) })
}

export function useSetLoanDates(loanId: string) {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: (d: { closingDate: string | null; fundingDate: string | null; reason: string | null }) => setLoanDates({ loanId, ...d }), onSettled: () => refreshLoan(queryClient, loanId) })
}

export interface LoanChange {
  id: string
  field: string
  oldValue: string | null
  newValue: string | null
  changedBy: string | null
  changedAt: string
  reason: string | null
}

/** The loan's change log (dates, revenue, loan officer), newest first. Written only by the database. */
export function useLoanChanges(loanId: string) {
  return useQuery({
    queryKey: ['loanChanges', loanId],
    queryFn: async () =>
      unwrap<{ id: string; field: string; old_value: string | null; new_value: string | null; changed_at: string; reason: string | null; by: { full_name: string | null; email: string } | null }[]>(
        await db().from('loan_change_log').select('id, field, old_value, new_value, changed_at, reason, by:profiles!loan_change_log_changed_by_fkey(full_name, email)').eq('loan_id', loanId).order('changed_at', { ascending: false }).limit(50),
      ).map((r): LoanChange => ({ id: r.id, field: r.field, oldValue: r.old_value, newValue: r.new_value, changedBy: r.by ? r.by.full_name || r.by.email : null, changedAt: r.changed_at, reason: r.reason })),
  })
}

export interface LeadEdits {
  loanId: string
  contactId: string
  contact: Pick<Contact, 'firstName' | 'lastName' | 'email' | 'phone'>
  loan: { purpose: LoanPurpose; referralSource: string | null; assignedLoId: string | null; ariveLoanNumber?: string | null }
}

/** Saves edits to the person and the loan from the record page. */
export function useUpdateLead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ loanId, contactId, contact, loan }: LeadEdits) => {
      const contactRows = unwrap<{ id: string }[]>(
        await db()
          .from('contacts')
          .update({
            first_name: contact.firstName.trim(),
            last_name: contact.lastName.trim(),
            email: contact.email?.trim() || null,
            phone: contact.phone?.trim() || null,
          })
          .eq('id', contactId)
          .select('id'),
      )
      const loanRows = unwrap<{ id: string }[]>(
        await db()
          .from('loans')
          .update({
            purpose: loan.purpose,
            referral_source: loan.referralSource?.trim() || null,
            ...(loan.ariveLoanNumber !== undefined ? { arive_loan_number: loan.ariveLoanNumber?.trim() || null } : {}),
          })
          .eq('id', loanId)
          .select('id'),
      )
      if (contactRows.length === 0 || loanRows.length === 0) {
        throw new Error('You do not have permission to edit this record.')
      }
      // Last, because handing the file to someone else takes it out of sight.
      const before = unwrap<{ organization_id: string; assigned_lo_id: string | null } | null>(await db().from('loans').select('organization_id, assigned_lo_id').eq('id', loanId).maybeSingle())
      if (before && before.assigned_lo_id === loan.assignedLoId) return { reassigned: false, ghl: null }
      await reassignLoan(loanId, loan.assignedLoId)
      // GHL follows (Connor, 2026-11-16): the new loan officer owns the GHL contacts and opportunity. A GHL problem never undoes the hand-over.
      if (!before || !loan.assignedLoId || !FEATURES.ghl) return { reassigned: true, ghl: null }
      const ghl = await transferGhlOwner(before.organization_id, loanId, loan.assignedLoId).catch((e: Error) => ({ error: e.message }))
      return { reassigned: true, ghl }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.pipeline })
      queryClient.invalidateQueries({ queryKey: ['loan'] })
      queryClient.invalidateQueries({ queryKey: ['contactLoans'] })
      queryClient.invalidateQueries({ queryKey: keys.contacts })
    },
  })
}

/** Hands a file to a loan officer (null = unassigned). The database checks the caller may. */
export async function reassignLoan(loanId: string, loId: string | null): Promise<void> {
  unwrap(await db().rpc('reassign_loan', { p_loan_id: loanId, p_lo_id: loId }))
}

/** Saves any of the loan's deal details. Every screen that edits these values goes through here. */
/** Writes deal details to the loan row (shared by the save hook and MISMO import). */
export async function saveLoanDetails(loanId: string, changes: Partial<LoanDetails>): Promise<void> {
  const row = Object.fromEntries(
    Object.entries(changes).map(([key, value]) => [DETAIL_COLUMNS[key as keyof LoanDetails][0], value === '' ? null : value]),
  )
  if (Object.keys(row).length === 0) return
  const rows = unwrap<{ id: string }[]>(await db().from('loans').update(row).eq('id', loanId).select('id'))
  if (rows.length === 0) throw new Error('You do not have permission to edit this loan.')
}

/** Stars or un-stars a file (Priority Leads). */
export function useSetPriority(loanId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (priority: boolean) => {
      unwrap(await db().from('loans').update({ priority }).eq('id', loanId).select('id'))
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.loan(loanId) })
      queryClient.invalidateQueries({ queryKey: keys.pipeline })
    },
  })
}

export type CardChanges = Partial<Pick<PipelineLoan, 'priority' | 'statusDetail' | 'timeline' | 'onHoldAt' | 'holdReason'>>

/** Saves a pipeline card's star, status detail, timeline or hold; the board updates at once and rolls back if the save fails. */
export function useUpdateCard() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ loanId, changes }: { loanId: string; changes: CardChanges }) => {
      const row = {
        ...(changes.priority !== undefined && { priority: changes.priority }),
        ...(changes.statusDetail !== undefined && { status_detail: changes.statusDetail }),
        ...(changes.timeline !== undefined && { timeline: changes.timeline }),
        ...(changes.onHoldAt !== undefined && { on_hold_at: changes.onHoldAt }),
        ...(changes.holdReason !== undefined && { hold_reason: changes.holdReason }),
      }
      unwrap(await db().from('loans').update(row).eq('id', loanId).select('id'))
    },
    onMutate: async ({ loanId, changes }) => {
      await queryClient.cancelQueries({ queryKey: keys.pipeline })
      const before = queryClient.getQueryData<PipelineLoan[]>(keys.pipeline)
      queryClient.setQueryData<PipelineLoan[]>(keys.pipeline, (loans) => loans?.map((l) => (l.id === loanId ? { ...l, ...changes } : l)))
      return { before }
    },
    onError: (_e, _v, context) => context?.before && queryClient.setQueryData(keys.pipeline, context.before),
    onSettled: (_d, _e, { loanId }) => {
      queryClient.invalidateQueries({ queryKey: keys.pipeline })
      queryClient.invalidateQueries({ queryKey: keys.loan(loanId) })
    },
  })
}

export function useUpdateLoanDetails(loanId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (changes: Partial<LoanDetails>) => saveLoanDetails(loanId, changes),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.loan(loanId) })
      // The lender typed here also sets the lender at the top of the file (database trigger).
      queryClient.invalidateQueries({ queryKey: ['loan-numbers', loanId] })
      queryClient.invalidateQueries({ queryKey: keys.pipeline })
    },
  })
}
