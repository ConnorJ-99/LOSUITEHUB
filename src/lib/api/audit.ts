// The audit report's data: every closed and lost file the signed-in person can
// see (RLS decides), and the records kept on the files in the report. Read
// only, in pages, so nothing is cut off at the database's row limit.
import { useQuery } from '@tanstack/react-query'
import { MORTGAGE_TYPE_OPTIONS } from '@/components/profile/options'
import type { ConditionParty, ConditionStatus } from '@/lib/loanfile/conditions'
import { fullName } from '@/lib/pipeline/helpers'
import type { LoanPurpose, PipelineStage } from '@/lib/pipeline/stages'
import { changeValue, type AuditFile, type AuditRecords } from '@/lib/reports/audit'
import { occupancyLabel } from '@/lib/products/taxonomy'
import { db, num } from './client'
import { readAll } from './products'
import type { MortgageType, Occupancy } from './types'

interface Row {
  id: string
  stage: 'closed' | 'lost'
  stage_changed_at: string
  purpose: LoanPurpose
  occupancy: Occupancy | null
  mortgage_type: MortgageType | null
  loan_amount: unknown
  note_rate: unknown
  term_months: number | null
  closing_date: string | null
  funding_date: string | null
  lost_reason: string | null
  lender_name: string | null
  program_name: string | null
  lender_loan_number: string | null
  arive_loan_number: string | null
  assigned_lo_id: string | null
  program: { name: string; lender: { name: string } | null } | null
  lo: { full_name: string | null; email: string } | null
  borrowers: { role: string; contact: { first_name: string; last_name: string } | null }[]
  home: { address_line: string; city: string | null; state: string | null; zip: string | null } | null
}

const SELECT = `
  id, stage, stage_changed_at, purpose, occupancy, mortgage_type, loan_amount, note_rate, term_months, closing_date, funding_date, lost_reason,
  lender_name, program_name, lender_loan_number, arive_loan_number, assigned_lo_id,
  program:programs!loans_program_id_fkey ( name, lender:lenders ( name ) ),
  lo:profiles!loans_assigned_lo_id_fkey ( full_name, email ),
  borrowers:loan_borrowers ( role, contact:contacts!loan_borrowers_contact_id_fkey ( first_name, last_name ) ),
  home:properties!loans_subject_property_id_fkey ( address_line, city, state, zip )
`

export function useAuditFiles() {
  return useQuery({
    // Under ['pipeline'] so a stage move or a corrected reason refreshes it.
    queryKey: ['pipeline', 'audit'],
    queryFn: async (): Promise<AuditFile[]> =>
      (await readAll<Row>((a, b) => db().from('loans').select(SELECT).in('stage', ['closed', 'lost']).order('id').range(a, b))).map((r) => {
        const person = (r.borrowers.find((b) => b.role === 'primary') ?? r.borrowers[0])?.contact
        return {
          id: r.id,
          stage: r.stage,
          stageChangedAt: r.stage_changed_at,
          borrower: person ? fullName({ firstName: person.first_name, lastName: person.last_name }) : 'No borrower',
          hasBorrower: !!person,
          loId: r.assigned_lo_id,
          loName: r.lo ? r.lo.full_name || r.lo.email : null,
          purpose: r.purpose,
          occupancy: r.occupancy ? occupancyLabel(r.occupancy) : null,
          loanType: r.mortgage_type ? (MORTGAGE_TYPE_OPTIONS.find((o) => o.value === r.mortgage_type)?.label ?? r.mortgage_type) : null,
          property: r.home ? [r.home.address_line, r.home.city, [r.home.state, r.home.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') : null,
          loanAmount: num(r.loan_amount),
          rate: num(r.note_rate),
          termMonths: r.term_months,
          program: r.program?.name ?? r.program_name,
          lender: r.program?.lender?.name ?? r.lender_name,
          lenderLoanNumber: r.lender_loan_number,
          ariveLoanNumber: r.arive_loan_number,
          closingDate: r.closing_date,
          fundingDate: r.funding_date,
          lostReason: r.lost_reason,
        }
      }),
  })
}

type StageRow = { loan_id: string; from_stage: PipelineStage | null; to_stage: PipelineStage; lost_reason: string | null; changed_at: string; changed_by: string | null }
type LetterRow = { loan_id: string; reference_number: string; version: number; issued_on: string; expires_on: string; property_address: string | null; purchase_price: unknown; loan_amount: unknown; qualifying_rate?: unknown; show_qualifying_rate?: boolean; document_id: string | null; created_by: string | null }
type ConditionRow = { loan_id: string; body: string; party: ConditionParty; status: ConditionStatus; status_changed_at: string }
type EventRow = { loan_id: string; event: 'added' | 'status' | 'reworded' | 'removed'; body: string; old_status: string | null; new_status: string | null; note: string | null; changed_at: string; changed_by: string | null }
type ChangeRow = { loan_id: string; field: string; old_value: string | null; new_value: string | null; reason: string | null; changed_at: string; changed_by: string | null }

/** Ids go in the address of each request, so a long list is asked for in parts. */
const PART = 100

async function forFiles<T>(table: string, select: string, ids: string[]): Promise<T[]> {
  const parts = Array.from({ length: Math.ceil(ids.length / PART) }, (_, i) => ids.slice(i * PART, (i + 1) * PART))
  return (await Promise.all(parts.map((part) => readAll<T>((a, b) => db().from(table).select(select).in('loan_id', part).order('id').range(a, b))))).flat()
}

/** Whether the condition history table is there (the audit trail script has run). */
async function hasConditionHistory(): Promise<boolean> {
  const r = await db().from('loan_condition_events').select('id').limit(1)
  if (!r.error) return true
  if (r.error.code === 'PGRST205' || r.error.code === '42P01') return false
  throw new Error(r.error.message)
}

export function useAuditRecords(loanIds: string[]) {
  const ids = [...loanIds].sort()
  return useQuery({
    queryKey: ['pipeline', 'auditRecords', ids],
    enabled: ids.length > 0,
    queryFn: async (): Promise<AuditRecords> => {
      const [people, stages, letters, conditions, events, changes] = await Promise.all([
        readAll<{ id: string; full_name: string | null; email: string }>((a, b) => db().from('profiles').select('id, full_name, email').order('id').range(a, b)),
        forFiles<StageRow>('loan_stage_history', 'loan_id, from_stage, to_stage, lost_reason, changed_at, changed_by', ids),
        forFiles<LetterRow>('preapproval_letters', '*', ids),
        forFiles<ConditionRow>('loan_conditions', 'loan_id, body, party, status, status_changed_at', ids),
        hasConditionHistory().then((has) => (has ? forFiles<EventRow>('loan_condition_events', 'loan_id, event, body, old_status, new_status, note, changed_at, changed_by', ids) : null)),
        forFiles<ChangeRow>('loan_change_log', 'loan_id, field, old_value, new_value, reason, changed_at, changed_by', ids),
      ])
      const names = new Map(people.map((p) => [p.id, p.full_name || p.email]))
      const by = (id: string | null) => (id ? (names.get(id) ?? 'Someone no longer on the team') : null)
      return {
        stages: stages.map((r) => ({ loanId: r.loan_id, from: r.from_stage, to: r.to_stage, reason: r.lost_reason, at: r.changed_at, by: by(r.changed_by) })),
        letters: letters.map((r) => ({
          loanId: r.loan_id,
          reference: r.reference_number,
          version: r.version,
          issuedOn: r.issued_on,
          expiresOn: r.expires_on,
          home: r.property_address,
          price: num(r.purchase_price),
          loanAmount: num(r.loan_amount),
          rate: r.show_qualifying_rate === false ? null : num(r.qualifying_rate),
          hasPdf: !!r.document_id,
          by: by(r.created_by),
        })),
        conditions: conditions.map((r) => ({ loanId: r.loan_id, body: r.body, party: r.party, status: r.status, statusAt: r.status_changed_at })),
        conditionEvents: events?.map((r) => ({ loanId: r.loan_id, event: r.event, body: r.body, from: r.old_status, to: r.new_status, note: r.note, at: r.changed_at, by: by(r.changed_by) })) ?? null,
        changes: changes.map((r) => ({ loanId: r.loan_id, field: r.field, from: changeValue(r.field, r.old_value, names), to: changeValue(r.field, r.new_value, names), reason: r.reason, at: r.changed_at, by: by(r.changed_by) })),
      }
    },
  })
}
