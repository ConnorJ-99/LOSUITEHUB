import { useCallback, useEffect, useMemo, useState } from 'react'
import { useProgramList } from '@/lib/api/estimates'
import { useFeeTemplates } from '@/lib/api/pricing'
import type { FeeOverride } from '@/lib/calc'
import { nowIso } from '@/lib/dates'
import { withResults, type Estimate, type EstimateDraft, type EstimateProgram } from '@/lib/estimates/estimate'
import { blankScratch, forPurpose, readScratch, scratchFacts, scratchLoan, type Scratch, type ScratchDeal } from '@/lib/estimates/scratch'
import { draftOf, estimateDataFrom, type EstimateData } from './useEstimateData'

/**
 * Estimates with no borrower yet: the same data and saves as a file's
 * (useEstimateData), kept in this browser until "Save to borrower". There,
 * programOptionId holds the program itself, since there's no file to put it on.
 */
export function useScratchEstimates(userId: string, organizationId: string) {
  const storageKey = `mps-estimates-unsaved:${userId}`
  const [scratch, setScratch] = useState<Scratch>(() => {
    try {
      return readScratch(localStorage.getItem(storageKey))
    } catch {
      return blankScratch()
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(scratch))
    } catch {
      // Private window: it just isn't kept after the tab closes.
    }
  }, [storageKey, scratch])

  const templates = useFeeTemplates()
  const programs = useProgramList()
  const rules = templates.data ?? []
  const loan = useMemo(() => scratchLoan(scratch.deal, organizationId), [scratch.deal, organizationId])
  const facts = scratchFacts(scratch.deal)

  const programOf = (id: string | null): EstimateProgram | null => {
    const p = id ? programs.data?.find((x) => x.id === id) : undefined
    return p ? { programId: p.id, programName: p.name, family: p.family, lenderId: p.lenderId, lenderName: p.lenderName, lenderShortName: null } : null
  }
  const list = scratch.list.map((e) => ({ ...e, program: programOf(e.programOptionId) ?? e.program }))
  const put = (id: string, next: (e: Estimate) => Estimate, fees?: FeeOverride[]) =>
    setScratch((s) => ({ ...s, list: s.list.map((e) => (e.id === id ? { ...next(e), updatedAt: nowIso() } : e)), ...(fees && { fees: { ...s.fees, [id]: fees } }) }))

  const base = estimateDataFrom(loan, { list, feeMap: new Map(Object.entries(scratch.fees)), rules, application: { borrowers: [], assets: [], liabilities: [] }, homes: [] })
  const data: EstimateData = {
    ...base,
    loading: templates.isLoading || programs.isLoading,
    error: null,
    factsFor: () => facts,
    create: async (draft: EstimateDraft, overrides: FeeOverride[] = [], lenderId: string | null = null) => {
      const ready = withResults(draft, overrides, rules, facts, nowIso(), lenderId)
      const made: Estimate = { ...ready, id: crypto.randomUUID(), program: programOf(ready.programOptionId), createdAt: nowIso(), updatedAt: nowIso() }
      setScratch((s) => ({ ...s, list: [...s.list, made], fees: { ...s.fees, [made.id]: overrides } }))
      return made
    },
    save: async (e: Estimate, draft: EstimateDraft, overrides: FeeOverride[]) => {
      const program = programOf(draft.programOptionId)
      const ready = withResults(draft, overrides, rules, facts, nowIso(), program?.lenderId ?? null)
      put(e.id, (x) => ({ ...x, ...ready, program }), overrides)
      return ready
    },
    update: async (id, changes) => put(id, (x) => ({ ...x, ...changes })),
    optionFor: async (programId) => programId,
    refresh: async () => {},
  }

  /** Purpose, occupancy or payoff: every unsaved estimate is priced again with it. */
  const setDeal = (changes: Partial<ScratchDeal>) =>
    setScratch((s) => {
      const deal = { ...s.deal, ...changes }
      const now = scratchFacts(deal)
      return {
        ...s,
        deal,
        list: s.list.map((e) => {
          const next = forPurpose(e, deal.purpose)
          return { ...next, ...withResults({ ...draftOf(next), loanSnapshot: { facts: now } }, s.fees[e.id] ?? [], rules, now, nowIso()) }
        }),
      }
    })

  /** Takes estimates off the unsaved list (they're on a file now), or clears it with no ids. */
  const clear = useCallback((ids?: string[]) => setScratch((s) => (ids ? { ...s, list: s.list.filter((e) => !ids.includes(e.id)) } : blankScratch())), [])

  return { loan, deal: scratch.deal, setDeal, data, clear }
}
