// Every file the signed-in person can see, slimmed down for the Business
// metrics page (leads, active clients, pull-through and days to close). RLS decides what that is: the
// Admin login sees every file, everyone else their own.
import { useQuery } from '@tanstack/react-query'
import { productionDate } from '@/lib/closed/production'
import { applicationDay, createdDay, enteredClosed, type PipelineLoan } from '@/lib/metrics/business'
import { fullName } from '@/lib/pipeline/helpers'
import type { PipelineStage } from '@/lib/pipeline/stages'
import { db } from './client'
import { fetchLoanComp } from './loans'
import { readAll } from './products'

interface Row {
  id: string
  created_at: string
  stage: string
  stage_changed_at: string
  closing_date: string | null
  funding_date: string | null
  import_key: string | null
  assigned_lo_id: string | null
  lo: { full_name: string | null; email: string } | null
  borrowers: { role: string; contact_id: string; contact: { first_name: string; last_name: string } | null }[]
}

const SELECT = `id, created_at, stage, stage_changed_at, closing_date, funding_date, import_key, assigned_lo_id,
  lo:profiles!loans_assigned_lo_id_fkey ( full_name, email ),
  borrowers:loan_borrowers ( role, contact_id, contact:contacts!loan_borrowers_contact_id_fkey ( first_name, last_name ) )`

export function useMetricsFiles() {
  return useQuery({
    // Under ['pipeline'] so a stage move refreshes it.
    queryKey: ['pipeline', 'metrics'],
    queryFn: async (): Promise<{ files: PipelineLoan[]; names: Map<string, string> }> => {
      const [rows, moves, applications] = await Promise.all([
        readAll<Row>((a, b) => db().from('loans').select(SELECT).order('id').range(a, b)),
        readAll<{ loan_id: string; to_stage: PipelineStage; changed_at: string }>((a, b) => db().from('loan_stage_history').select('loan_id, to_stage, changed_at').order('id').range(a, b)),
        readAll<{ loan_id: string; reached_on: string }>((a, b) => db().from('loan_milestones').select('loan_id, reached_on').eq('milestone', 'application').order('loan_id').range(a, b)),
      ])
      const movesOf = new Map<string, { toStage: PipelineStage; at: string }[]>()
      for (const m of moves) {
        const list = movesOf.get(m.loan_id) ?? []
        list.push({ toStage: m.to_stage, at: m.changed_at })
        movesOf.set(m.loan_id, list)
      }
      const appliedOn = new Map(applications.map((a) => [a.loan_id, a.reached_on]))
      // The lead source is comp: read through loan_comp_rows (files you process have none).
      const comp = await fetchLoanComp(null)
      const names = new Map<string, string>()
      for (const r of rows) if (r.assigned_lo_id && r.lo) names.set(r.assigned_lo_id, r.lo.full_name || r.lo.email)
      return {
        names,
        files: rows.map((r) => {
          const history = movesOf.get(r.id) ?? []
          const primary = r.borrowers.find((b) => b.role === 'primary') ?? r.borrowers[0]
          return {
            id: r.id,
            createdAt: r.created_at,
            stage: r.stage,
            imported: !!r.import_key || enteredClosed(history),
            borrower: primary?.contact ? fullName({ firstName: primary.contact.first_name, lastName: primary.contact.last_name }) : 'No borrower',
            applicationOn: applicationDay(history, appliedOn.get(r.id) ?? null),
            endedOn:
              r.stage === 'closed'
                ? productionDate({ fundingDate: r.funding_date, closingDate: r.closing_date, stageChangedAt: r.stage_changed_at })
                : r.stage === 'lost' || r.stage === 'nurture'
                  ? createdDay(r.stage_changed_at)
                  : null,
            loId: r.assigned_lo_id,
            leadSource: comp.get(r.id)?.lead_source_type ?? null,
            contactId: primary?.contact_id ?? null,
          }
        }),
      }
    },
  })
}
