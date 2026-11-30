// The loan officer's comp on an estimate (Connor, 2026-11-30). The estimate's
// points are what the borrower sees: the cost for the rate (+ or −) plus the
// comp when the borrower pays it. Only the comp is stored (estimate_comp); the
// cost for the rate is the points less the comp. Lender credit is separate.
import { pointsAmount } from './fees'
import { round } from './round'

export type CompPaidBy = 'borrower' | 'lender'

export interface EstimateComp {
  paidBy: CompPaidBy
  /** Percent of the loan amount (1 = 1%). */
  pct: number
}

export const NO_COMP: EstimateComp = { paidBy: 'borrower', pct: 0 }

const inPoints = (c: EstimateComp) => (c.paidBy === 'borrower' ? c.pct : 0)

/** The points the borrower sees: cost for the rate + borrower-paid comp. */
export const netPoints = (rateCostPct: number, comp: EstimateComp) => round(rateCostPct + inPoints(comp), 3)

/** The cost for the rate behind the points the borrower sees. */
export const rateCost = (pointsPct: number, comp: EstimateComp) => round(pointsPct - inPoints(comp), 3)

/** The points after the comp changes: the cost for the rate stays as it was. */
export const pointsAfterComp = (pointsPct: number, before: EstimateComp, after: EstimateComp) => netPoints(rateCost(pointsPct, before), after)

export const compAmount = (comp: EstimateComp, loanAmount: number) => pointsAmount(comp.pct, loanAmount)
