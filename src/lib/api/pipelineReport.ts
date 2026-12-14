// The pipeline report's data: every file the signed-in person can see, and
// every stage move on them. RLS decides what that is: the Admin login sees
// every file, everyone else their own. Read in pages, so nothing is cut off
// at the database's row limit.
import { useQuery } from '@tanstack/react-query'
import { enteredClosed } from '@/lib/metrics/business'
import { fullName } from '@/lib/pipeline/helpers'
import type { LoanPurpose, PipelineStage } from '@/lib/pipeline/stages'
import type { ReportFile, StageMove } from '@/lib/reports/pipelineReport'
import { db, num } from './client'
import { readAll } from './products'

interface Row {
  id: string
  created_at: string
  stage: PipelineStage
  stage_changed_at: string
  import_key: string | null
  purpose: LoanPurpose
  loan_amount: unknown
  note_rate: unknown
  closing_date: string | null
  funding_date: string | null
  lost_reason: string | null
  lender_name: string | null
  program_name: string | null
  program: { name: string; lender: { name: string } | null } | null
  assigned_lo_id: string | null
  lo: { full_name: string | null; email: string } | null
  borrowers: { role: string; contact: { first_name: string; last_name: string } | null }[]
}

interface MoveRow {
  loan_id: string
  to_stage: PipelineStage
  lost_reason: string | null
  changed_at: string
}

const SELECT = `
  id, created_at, stage, stage_changed_at, import_key, purpose, loan_amount, note_rate, closing_date, funding_date, lost_reason, lender_name, program_name, assigned_lo_id,
  program:programs!loans_program_id_fkey ( name, lender:lenders ( name ) ),
  lo:profiles!loans_assigned_lo_id_fkey ( full_name, email ),
  borrowers:loan_borrowers ( role, contact:contacts!loan_borrowers_contact_id_fkey ( first_name, last_name ) )
`

export function usePipelineReportData() {
  return useQuery({
    // Under ['pipeline'] so a stage move refreshes it.
    queryKey: ['pipeline', 'report'],
    queryFn: async (): Promise<{ files: ReportFile[]; moves: StageMove[] }> => {
      const [rows, moves] = await Promise.all([
        readAll<Row>((a, b) => db().from('loans').select(SELECT).order('id').range(a, b)),
        readAll<MoveRow>((a, b) => db().from('loan_stage_history').select('loan_id, to_stage, lost_reason, changed_at').order('id').range(a, b)),
      ])
      const movesOf = new Map<string, { toStage: PipelineStage; at: string }[]>()
      for (const m of moves) {
        const list = movesOf.get(m.loan_id) ?? []
        list.push({ toStage: m.to_stage, at: m.changed_at })
        movesOf.set(m.loan_id, list)
      }
      return {
        files: rows.map((r) => {
          const person = (r.borrowers.find((b) => b.role === 'primary') ?? r.borrowers[0])?.contact
          return {
            id: r.id,
            createdAt: r.created_at,
            stage: r.stage,
            stageChangedAt: r.stage_changed_at,
            imported: !!r.import_key || enteredClosed(movesOf.get(r.id) ?? []),
            loId: r.assigned_lo_id,
            loName: r.lo ? r.lo.full_name || r.lo.email : null,
            borrower: person ? fullName({ firstName: person.first_name, lastName: person.last_name }) : 'No borrower',
            purpose: r.purpose,
            loanAmount: num(r.loan_amount),
            lender: r.program?.lender?.name ?? r.lender_name,
            program: r.program?.name ?? r.program_name,
            rate: num(r.note_rate),
            closingDate: r.closing_date,
            fundingDate: r.funding_date,
            lostReason: r.lost_reason,
          }
        }),
        moves: moves.map((m) => ({ loanId: m.loan_id, toStage: m.to_stage, lostReason: m.lost_reason, at: m.changed_at })),
      }
    },
  })
}
