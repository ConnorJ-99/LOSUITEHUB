import { describe, expect, it } from 'vitest'
import { scenarioFrom } from '@/lib/pricing/scenario'
import { blankOption, blankScenario } from '@/lib/quickquote/quote'
import { ESTIMATE_DEFAULTS, refreshFromLoan, withResults, type Estimate, type EstimateDraft } from './estimate'
import { copiedDraft, isSavedComparison, notReady, purposeFits, savedRows } from './saved'
import { blankScratch, forPurpose, readScratch, scratchFacts, scratchLoan, type ScratchDeal } from './scratch'

const NOW = '2026-12-14T15:00:00Z'
const buy: ScratchDeal = { purpose: 'purchase', occupancy: 'primary', mortgagePayoff: null }

const draft = (over: Partial<EstimateDraft> = {}, deal = buy): EstimateDraft =>
  withResults({ ...scenarioFrom(scratchLoan(deal, 'org'), null, 'Estimate 1'), ...ESTIMATE_DEFAULTS, purchasePrice: 400_000, propertyValue: 400_000, loanAmount: 380_000, noteRate: 6.5, ...over }, [], [], scratchFacts(deal), NOW)

const saved = (id: string, over: Partial<Estimate> = {}): Estimate => ({ ...draft(), id, name: id, program: null, createdAt: NOW, updatedAt: NOW, ...over })
const inGroup = (e: Estimate, comparisonId: string): Estimate => ({ ...e, loanSnapshot: { ...e.loanSnapshot!, comparisonId } })

describe('an estimate with no borrower yet', () => {
  it('prices the payment and cash to close, with no DTI', () => {
    const f = draft().figures!
    expect(f.principalAndInterest).toBe(2401.86)
    expect(f.taxes).toBe(733.33)
    expect(f.hoi).toBe(300)
    expect(f.downPayment).toBe(20_000)
    expect(f.dtiBack).toBeNull()
  })
  it('uses the payoff typed for a refinance, and never on a purchase', () => {
    expect(scratchFacts({ ...buy, purpose: 'refinance_rate_term', mortgagePayoff: 250_000 }).mortgagePayoffs).toBe(250_000)
    expect(scratchFacts({ ...buy, mortgagePayoff: 250_000 }).mortgagePayoffs).toBe(0)
  })
  it('turns the price into the value and back when the purpose changes', () => {
    const refi = forPurpose(draft(), 'refinance_cash_out')
    expect(refi).toMatchObject({ purchasePrice: null, propertyValue: 400_000 })
    expect(forPurpose(refi, 'purchase').purchasePrice).toBe(400_000)
  })
  it('starts blank when what the browser kept is missing or broken', () => {
    expect(readScratch(null)).toEqual(blankScratch())
    expect(readScratch('{oops')).toEqual(blankScratch())
    expect(readScratch('{"deal":{"purpose":"purchase"}}')).toEqual(blankScratch())
    const kept = { deal: buy, list: [saved('a')], fees: {} }
    expect(readScratch(JSON.stringify(kept)).list).toHaveLength(1)
  })
})

describe('the saved list on a file', () => {
  it('shows a comparison as one line with the low and high', () => {
    const a = inGroup(saved('a'), 'g1')
    const b = inGroup(saved('b', draft({ noteRate: 7 })), 'g1')
    const rows = savedRows('L', [a, { ...b, name: 'b' }, saved('c', { updatedAt: '2026-12-15T15:00:00Z' })], [], 'c', [])
    expect(rows.map((r) => [r.mode, r.name, r.selected])).toEqual([
      ['estimate', 'c', true],
      ['compare', 'a / b', false],
    ])
    expect(rows[1].rates).toEqual([6.5, 7])
    expect(rows[1].payments).toHaveLength(2)
    expect(rows[1].link).toBe('/estimates?mode=compare&loan=L&options=a,b')
  })
  it('lists the last option left of a comparison as an estimate, and leaves archived ones out', () => {
    const rows = savedRows('L', [inGroup(saved('a'), 'g1'), { ...inGroup(saved('b'), 'g1'), archivedAt: NOW }], [], null, [])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ mode: 'estimate', link: '/estimates?loan=L&estimate=a' })
  })
  it('shows a quick quote by its recommended option', () => {
    const scenario = { ...blankScenario(), purchasePrice: 400_000, downPayment: 20_000 }
    const option = (id: string, ratePct: number, recommended: boolean) => ({ ...blankOption(id), ratePct, recommended, onQuote: true, programName: `Program ${id}` })
    const [row] = savedRows('L', [], [{ id: 'q', scenario, options: [option('1', 7, false), option('2', 6.25, true)], updatedAt: NOW }], null, [])
    expect(row).toMatchObject({ mode: 'quick', rates: [6.25], link: '/estimates?mode=quick&loan=L&id=q' })
    expect(row.name).toContain('Program 2')
    expect(row.payments[0]).toBeGreaterThan(2000)
  })
  it('lists a quote with no options yet without a rate or payment', () => {
    const [row] = savedRows('L', [], [{ id: 'q', scenario: blankScenario(), options: [], updatedAt: NOW }], null, [])
    expect(row).toMatchObject({ name: 'No options yet', rates: [], payments: [] })
  })
})

describe('a saved comparison', () => {
  const a = inGroup(saved('a'), 'g1')
  const b = inGroup(saved('b'), 'g1')
  it('is the same options, no more and no fewer', () => {
    expect(isSavedComparison([a, b], [a, b, saved('c')])).toBe(true)
    expect(isSavedComparison([a], [a, b])).toBe(false)
    expect(isSavedComparison([a, saved('c')], [a, b, saved('c')])).toBe(false)
    expect(isSavedComparison([saved('c'), saved('d')], [saved('c'), saved('d')])).toBe(false)
  })
  it('stays together when an option is refreshed from the loan', () => {
    expect(refreshFromLoan(a, a.loanSnapshot!.facts, scratchFacts(buy)).loanSnapshot?.comparisonId).toBe('g1')
  })
})

describe('Save to borrower', () => {
  const fileLoan = scratchLoan(buy, 'org')
  const base = { ...scenarioFrom(fileLoan, null, ''), propertyId: 'home', taxesValue: 9_000, taxesFactor: 'annual' as const, insuranceValue: 2_400, monthlyHoa: 50, estimatedFundingDate: '2027-01-20' }
  const facts = { ...scratchFacts(buy), incomes: [10_000], sellerCredits: 5_000 }
  const to = { loanId: 'L', base, facts }
  const opts = { name: 'Estimate 1', fromFile: false, comparisonId: null }

  it("keeps the pricing and takes the borrower's side from the file", () => {
    const e = draft({ pointsPct: 1, monthlyHoa: 75 })
    const c = copiedDraft(e, scratchFacts(buy), to, opts)
    expect(c).toMatchObject({ loanId: 'L', propertyId: 'home', purchasePrice: 400_000, loanAmount: 380_000, noteRate: 6.5, pointsPct: 1, monthlyHoa: 75, taxesValue: 9_000, taxesFactor: 'annual', insuranceValue: 2_400, estimatedFundingDate: '2027-01-20', programOptionId: null })
    const priced = withResults(c, [], [], facts, NOW)
    expect(priced.figures!.dtiBack).toBeGreaterThan(0)
    expect(priced.figures!.cashToClose).toBe(Math.round((e.figures!.cashToClose - 5_000 + (priced.figures!.closingCosts - e.figures!.closingCosts)) * 100) / 100)
  })
  it('keeps taxes and insurance that were typed', () => {
    const c = copiedDraft(draft({ taxesValue: 1.8, taxesFactor: 'pct_of_value', insuranceValue: 4_000 }), scratchFacts(buy), to, opts)
    expect(c).toMatchObject({ taxesValue: 1.8, taxesFactor: 'pct_of_value', insuranceValue: 4_000 })
  })
  it("uses the new borrower's home costs when copied from another borrower", () => {
    const c = copiedDraft(draft({ taxesValue: 12_345, taxesFactor: 'annual' }), scratchFacts(buy), to, { ...opts, fromFile: true, comparisonId: 'g2' })
    expect(c).toMatchObject({ taxesValue: 9_000, monthlyHoa: 50 })
    expect(c.loanSnapshot?.comparisonId).toBe('g2')
  })
  it('only carries a typed payoff to a file with no mortgage of its own', () => {
    const refi = { ...buy, purpose: 'refinance_rate_term' as const, mortgagePayoff: 250_000 }
    const from = scratchFacts(refi)
    const own = { ...scratchFacts({ ...refi, mortgagePayoff: 0 }), mortgagePayoffs: 0 }
    expect(copiedDraft(draft({}, refi), from, { ...to, facts: own }, opts).loanSnapshot!.facts.mortgagePayoffs).toBe(250_000)
    expect(copiedDraft(draft({}, refi), from, { ...to, facts: { ...own, mortgagePayoffs: 240_000 } }, opts).loanSnapshot!.facts.mortgagePayoffs).toBe(240_000)
  })
  it('matches purchases with purchases, refinances with refinances and second liens with second liens', () => {
    expect(purposeFits('purchase', 'purchase')).toBe(true)
    expect(purposeFits('refinance_rate_term', 'refinance_cash_out')).toBe(true)
    expect(purposeFits('purchase', 'refinance_rate_term')).toBe(false)
    expect(purposeFits('heloc', 'refinance_cash_out')).toBe(false)
  })
  it('says what is missing first', () => {
    expect(notReady(draft())).toBeNull()
    expect(notReady({ name: 'A', noteRate: null, loanAmount: null })).toBe('"A" needs a loan amount and a rate first.')
  })
})
