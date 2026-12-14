import { estimateName, type Estimate, type LoanFacts } from '@/lib/estimates/estimate'
import { copiedDraft } from '@/lib/estimates/saved'
import { scenarioFrom } from '@/lib/pricing/scenario'
import type { FeeOverride } from '@/lib/calc'
import { draftOf, loadEstimateData } from '@/components/estimates/useEstimateData'
import { fetchLoanProfile } from './loans'

export interface CopySource {
  feesOf: (id: string) => FeeOverride[]
  factsFor: (propertyId: string | null) => LoanFacts
}

/**
 * "Save to borrower": puts estimates on a file as new Drafts, with their fee
 * edits, priced with that borrower's income, debts and assets. Several at once
 * from Comparison stay together as one. Nothing else on the file changes.
 * Stops at the first one that fails and says which were saved.
 */
export async function saveEstimatesToLoan(loanId: string, estimates: Estimate[], source: CopySource, opts: { fromFile: boolean; comparison: boolean }): Promise<{ saved: { from: string; id: string }[]; error: Error | null }> {
  const saved: { from: string; id: string }[] = []
  try {
    const loan = await fetchLoanProfile(loanId)
    if (!loan) throw new Error("That file couldn't be opened.")
    if (loan.stage === 'closed') throw new Error('That loan is closed, so its estimates are read only.')
    const data = await loadEstimateData(loan)
    const home = data.properties.find((p) => p.id === loan.details.subjectPropertyId) ?? null
    const base = scenarioFrom(loan, home, '', data.properties)
    const names = data.list.map((e) => e.name)
    const comparisonId = opts.comparison && estimates.length > 1 ? crypto.randomUUID() : null
    for (const e of estimates) {
      const name = estimateName(e.name, names)
      const from = e.loanSnapshot?.facts ?? source.factsFor(e.propertyId)
      const draft = copiedDraft(draftOf(e), from, { loanId, base, facts: data.factsFor(base.propertyId) }, { name, fromFile: opts.fromFile, comparisonId })
      const programOptionId = e.program ? await data.optionFor(e.program.programId) : null
      const made = await data.create({ ...draft, programOptionId }, source.feesOf(e.id), e.program?.lenderId ?? null)
      names.push(name)
      saved.push({ from: e.id, id: made.id })
    }
    return { saved, error: null }
  } catch (e) {
    return { saved, error: e as Error }
  }
}
