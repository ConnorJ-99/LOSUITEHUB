// Estimates on a borrower's file (Connor, 2026-12-14): the read-only list on
// the file, comparisons saved as a group, and an estimate copied from the
// Estimates page onto a file. Pure.

import type { FeeTemplate } from '@/lib/calc'
import type { LoanPurpose } from '@/lib/pipeline/stages'
import type { ScenarioDraft } from '@/lib/pricing/scenario'
import { leadOption } from '@/lib/quickquote/handoff'
import { DEFAULT_ANNUAL_INSURANCE, DEFAULT_TAX_RATE_PCT, optionFigures, type QuoteOption, type QuoteScenario } from '@/lib/quickquote/quote'
import { estimateLender, estimateProgramName, type Estimate, type EstimateDraft, type LoanFacts, type SavedFigures } from './estimate'

/** A comparison holds this many options side by side. */
export const MAX_COMPARED = 3

export type EstimateMode = 'estimate' | 'quick' | 'compare'
export const MODE_LABEL: Record<EstimateMode, string> = { estimate: 'Estimate', quick: 'Quick quote', compare: 'Comparison' }

export interface SavedRow {
  key: string
  /** When it was last saved. */
  savedAt: string
  mode: EstimateMode
  name: string
  /** One figure, or the lowest and highest of a comparison. */
  rates: number[]
  payments: number[]
  /** The estimate the file uses. */
  selected: boolean
  /** Opens it in Estimates. */
  link: string
}

const range = (xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => x != null && x > 0)
  if (!v.length) return []
  const low = Math.min(...v)
  const high = Math.max(...v)
  return low === high ? [low] : [low, high]
}

/** The saved comparison an estimate belongs to, if any. */
export const comparisonOf = (e: Pick<Estimate, 'loanSnapshot'>) => e.loanSnapshot?.comparisonId ?? null

/** True when these estimates, and only these, are one saved comparison. */
export function isSavedComparison(picked: Pick<Estimate, 'id' | 'loanSnapshot'>[], all: Pick<Estimate, 'id' | 'loanSnapshot' | 'archivedAt'>[]): boolean {
  const id = picked.length > 1 ? comparisonOf(picked[0]) : null
  return !!id && picked.every((e) => comparisonOf(e) === id) && all.filter((e) => !e.archivedAt && comparisonOf(e) === id).length === picked.length
}

interface SavedQuote {
  id: string
  scenario: QuoteScenario
  options: QuoteOption[]
  updatedAt: string
}

/** Everything saved on the file, newest first: each estimate, each comparison as one line, and each quick quote. Archived ones are left out. */
export function savedRows(loanId: string, estimates: Estimate[], quotes: SavedQuote[], selectedId: string | null, templates: FeeTemplate[], figuresOf: (e: Estimate) => SavedFigures | null = (e) => e.figures): SavedRow[] {
  const active = estimates.filter((e) => !e.archivedAt)
  const groups = new Map<string, Estimate[]>()
  for (const e of active) {
    const id = comparisonOf(e)
    // One option left of a comparison is just an estimate again.
    const key = id && active.filter((x) => comparisonOf(x) === id).length > 1 ? id : e.id
    groups.set(key, [...(groups.get(key) ?? []), e])
  }
  const rows: SavedRow[] = [...groups].map(([key, es]) => ({
    key,
    savedAt: es.map((e) => e.updatedAt).sort().at(-1)!,
    mode: es.length > 1 ? 'compare' : 'estimate',
    name: es.length > 1 ? es.map((e) => estimateProgramName(e) ?? e.name).join(' / ') : es[0].name,
    rates: range(es.map((e) => figuresOf(e)?.ratePct ?? e.noteRate)),
    payments: range(es.map((e) => figuresOf(e)?.pitia)),
    selected: es.some((e) => e.id === selectedId),
    link: es.length > 1 ? `/estimates?mode=compare&loan=${loanId}&options=${es.map((e) => e.id).join(',')}` : `/estimates?loan=${loanId}&estimate=${es[0].id}`,
  }))
  for (const q of quotes) {
    const lead = leadOption(q.options)
    const shown = q.options.filter((o) => o.onQuote).length
    rows.push({
      key: q.id,
      savedAt: q.updatedAt,
      mode: 'quick',
      name: [lead ? [lead.programName, lead.lenderName].filter(Boolean).join(' · ') || 'Quick quote' : 'No options yet', shown > 1 ? `${shown} options` : null].filter(Boolean).join(' · '),
      rates: range([lead?.ratePct]),
      payments: range([lead ? optionFigures(q.scenario, lead, templates)?.totalMonthly : null]),
      selected: false,
      link: `/estimates?mode=quick&loan=${loanId}&id=${q.id}`,
    })
  }
  return rows.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
}

const kindOf = (p: LoanPurpose) => (p === 'purchase' ? 'purchase' : p === 'heloc' || p === 'heloan' ? 'second' : 'refinance')

/** An estimate's math depends on its purpose, so a purchase only saves to a purchase file, a refinance to a refinance, a second lien to a second lien. */
export const purposeFits = (from: LoanPurpose, to: LoanPurpose) => kindOf(from) === kindOf(to)

export interface CopyTarget {
  loanId: string
  /** A new scenario as the file itself would start one (its home, taxes, insurance and dates). */
  base: ScenarioDraft
  facts: LoanFacts
}

/**
 * An estimate as it goes onto a file. The pricing (price, loan, rate, points,
 * program, fees) is kept. The borrower side (income, debts, assets, credits
 * left blank) comes from the file, and so do taxes, insurance, HOA and the
 * closing date where the estimate only had our stand-in figures, or (copied
 * from another borrower) another home's.
 */
export function copiedDraft(e: EstimateDraft, source: LoanFacts, to: CopyTarget, opts: { name: string; fromFile: boolean; comparisonId: string | null }): EstimateDraft {
  const { base } = to
  const stockTaxes = e.taxesValue == null || (e.taxesFactor === 'pct_of_value' && e.taxesValue === DEFAULT_TAX_RATE_PCT)
  const stockInsurance = e.insuranceValue == null || (e.insuranceFactor === 'annual' && e.insuranceValue === DEFAULT_ANNUAL_INSURANCE)
  return {
    ...e,
    loanId: to.loanId,
    name: opts.name,
    propertyId: base.propertyId,
    programOptionId: null,
    archivedAt: null,
    fromLoanId: null,
    figures: null,
    pricedAt: null,
    ...(base.taxesValue != null && (opts.fromFile || stockTaxes) && { taxesValue: base.taxesValue, taxesFactor: base.taxesFactor }),
    ...(base.insuranceValue != null && (opts.fromFile || stockInsurance) && { insuranceValue: base.insuranceValue, insuranceFactor: base.insuranceFactor }),
    monthlyHoa: opts.fromFile ? (base.monthlyHoa ?? e.monthlyHoa) : (e.monthlyHoa ?? base.monthlyHoa),
    estimatedFundingDate: e.estimatedFundingDate ?? base.estimatedFundingDate,
    loanSnapshot: {
      // The payoff typed on a borrower-less refinance stands until the file has its own mortgage.
      facts: { ...to.facts, mortgagePayoffs: to.facts.mortgagePayoffs || (opts.fromFile ? 0 : source.mortgagePayoffs) },
      ...(opts.comparisonId && { comparisonId: opts.comparisonId }),
    },
  }
}

/** Why an estimate can't be saved to a borrower yet, or null. */
export function notReady(e: Pick<EstimateDraft, 'name' | 'noteRate' | 'loanAmount'>): string | null {
  const missing = [e.loanAmount ? null : 'loan amount', e.noteRate == null ? 'rate' : null].filter(Boolean)
  return missing.length ? `"${e.name}" needs a ${missing.join(' and a ')} first.` : null
}

/** "Program · Lender", else its name, for the pick list. */
export const optionLabel = (e: Pick<Estimate, 'name' | 'program' | 'programName' | 'lenderName'>) => [estimateProgramName(e), estimateLender(e)].filter(Boolean).join(' · ') || e.name
