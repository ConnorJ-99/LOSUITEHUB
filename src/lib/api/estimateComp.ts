import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { CompPaidBy, EstimateComp } from '@/lib/calc/estimateComp'
import { db, num, unwrap } from './client'

// The LO's comp per estimate (estimate_comp). The database gives it only to the
// file's loan officer and the Admin login; it's never joined to an estimate.

const key = (loanId: string) => ['estimateComp', loanId] as const

interface CompRow {
  pricing_scenario_id: string
  paid_by: CompPaidBy
  comp_pct: unknown
}

const NOT_INSTALLED = ['42P01', 'PGRST205']

/** Each estimate's comp, by estimate id; null before the script has run. */
export async function fetchEstimateComp(loanId: string): Promise<Map<string, EstimateComp> | null> {
  const r = await db().from('estimate_comp').select('pricing_scenario_id, paid_by, comp_pct').eq('loan_id', loanId)
  if (r.error && NOT_INSTALLED.includes(r.error.code)) return null
  const rows = unwrap<CompRow[]>(r)
  return new Map(rows.map((x) => [x.pricing_scenario_id, { paidBy: x.paid_by, pct: num(x.comp_pct) ?? 0 }]))
}

export async function saveEstimateComp(loanId: string, organizationId: string, estimateId: string, comp: EstimateComp): Promise<void> {
  unwrap(await db().from('estimate_comp').upsert({ pricing_scenario_id: estimateId, loan_id: loanId, organization_id: organizationId, paid_by: comp.paidBy, comp_pct: comp.pct }).select('pricing_scenario_id'))
}

export function useEstimateComp(loanId: string, enabled: boolean) {
  return useQuery({ queryKey: key(loanId), enabled, queryFn: () => fetchEstimateComp(loanId) })
}

export function useSaveEstimateComp(loanId: string, organizationId: string) {
  const qc = useQueryClient()
  return async (estimateId: string, comp: EstimateComp) => {
    await saveEstimateComp(loanId, organizationId, estimateId, comp)
    qc.setQueryData<Map<string, EstimateComp> | null>(key(loanId), (m) => new Map(m ?? []).set(estimateId, comp))
  }
}
