// An estimate with no borrower yet (the Estimates page, Connor 2026-12-14).
// It is priced like any other, on a stand-in loan that isn't in the database
// (its id is blank), and stays in this browser until "Save to borrower"
// copies it onto a real file. Pure.

import type { LoanDetails, LoanProfile, Occupancy } from '@/lib/api/types'
import type { FeeOverride } from '@/lib/calc'
import type { LoanPurpose } from '@/lib/pipeline/stages'
import { DEFAULT_ANNUAL_INSURANCE, DEFAULT_TAX_RATE_PCT } from '@/lib/quickquote/quote'
import { loanFactsFor } from './facts'
import type { Estimate, LoanFacts } from './estimate'

export interface ScratchDeal {
  purpose: LoanPurpose
  occupancy: Occupancy
  /** Refinances: the mortgage the new loan pays off. */
  mortgagePayoff: number | null
}

export interface Scratch {
  deal: ScratchDeal
  list: Estimate[]
  fees: Record<string, FeeOverride[]>
}

export const blankScratch = (): Scratch => ({ deal: { purpose: 'purchase', occupancy: 'primary', mortgagePayoff: null }, list: [], fees: {} })

const NO_APPLICATION = { borrowers: [], assets: [], liabilities: [] }

/** A stand-in loan for pricing. Its blank id is how screens know nothing can be written to a file. */
export function scratchLoan(deal: ScratchDeal, organizationId: string): LoanProfile {
  const details: LoanDetails = {
    occupancy: deal.occupancy,
    purchasePrice: null,
    loanAmount: null,
    noteRate: null,
    termMonths: 360,
    cashOutAmount: null,
    contractDate: null,
    optionEndDate: null,
    closingDate: null,
    vestingEntity: null,
    financedPropertiesCount: null,
    subjectPropertyId: null,
    mortgageType: 'conventional',
    amortizationType: 'fixed',
    titleNames: null,
    titleManner: null,
    estateType: 'fee_simple',
    hasBalloon: false,
    hasInterestOnly: false,
    hasNegativeAmortization: false,
    hasPrepaymentPenalty: false,
    improvementsAmount: null,
    estimatedClosingCosts: null,
    prepaidItemsAmount: null,
    discountPointsAmount: null,
    sellerCredits: null,
    lenderCredits: null,
    estimatedTaxRatePct: DEFAULT_TAX_RATE_PCT,
    estimatedAnnualInsurance: DEFAULT_ANNUAL_INSURANCE,
    estimatedMonthlyHoa: null,
    miRatePct: null,
    upfrontFeePct: null,
    ariveLoanNumber: null,
    optionFee: null,
    contractFinancingAmount: null,
    financingDeadline: null,
    surveyDeadline: null,
    titlePolicyPaidBy: null,
    possession: null,
    hasHoaAddendum: null,
    incomeDocType: null,
    timeline: null,
    crossCollateral: false,
    estimatedFundingDate: null,
    firstPaymentDate: null,
    impoundWaiver: 'none',
    qualifyingRate: null,
    buydown: null,
    supplementalInsuranceMonthly: null,
    otherPaymentMonthly: null,
    otherPaymentLabel: null,
    pricingScenarioId: null,
    programId: null,
    chosenQuoteId: null,
    preapprovalMaxPrice: null,
    preapprovalMaxLoanAmount: null,
    preapprovalExpiresOn: null,
    lenderName: null,
    programName: null,
    monthlyPayment: null,
    revenueType: null,
    revenueValue: null,
    compPlanId: null,
  }
  return {
    id: '',
    organizationId,
    purpose: deal.purpose,
    stage: 'lead',
    lostReason: null,
    referralSource: null,
    stageChangedAt: '',
    createdAt: '',
    priorLoanId: null,
    priority: false,
    onHoldAt: null,
    holdReason: null,
    statusDetail: null,
    timeline: null,
    loanAmount: null,
    purchasePrice: null,
    closingDate: null,
    assignedLo: null,
    borrower: null,
    coBorrowerCount: 0,
    conditions: { total: 0, cleared: 0, allHandedIn: false },
    details,
  }
}

/** The stand-in loan's facts: no income, debts or assets, and the payoff typed at the top. */
export const scratchFacts = (deal: ScratchDeal): LoanFacts => ({ ...loanFactsFor(scratchLoan(deal, ''), NO_APPLICATION, [], null), mortgagePayoffs: deal.purpose === 'purchase' ? 0 : (deal.mortgagePayoff ?? 0) })

/** What was kept in the browser, or a blank start when it's missing or can't be read. */
export function readScratch(text: string | null): Scratch {
  if (!text) return blankScratch()
  try {
    const s = JSON.parse(text) as Partial<Scratch>
    if (!s.deal?.purpose || !Array.isArray(s.list) || typeof s.fees !== 'object' || !s.fees) return blankScratch()
    return { deal: { ...blankScratch().deal, ...s.deal }, list: s.list, fees: s.fees }
  } catch {
    return blankScratch()
  }
}

/** An estimate follows a change between purchase and refinance: the price becomes the value, and back. */
export function forPurpose<T extends Pick<Estimate, 'purchasePrice' | 'propertyValue'>>(e: T, purpose: LoanPurpose): T {
  if (purpose === 'purchase') return e.purchasePrice == null ? { ...e, purchasePrice: e.propertyValue } : e
  return e.purchasePrice == null ? e : { ...e, purchasePrice: null, propertyValue: e.propertyValue ?? e.purchasePrice }
}
