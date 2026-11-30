import { describe, expect, it } from 'vitest'
import { compAmount, netPoints, pointsAfterComp, rateCost, NO_COMP, type EstimateComp } from './estimateComp'

const one: EstimateComp = { paidBy: 'borrower', pct: 1 }

describe('estimate comp', () => {
  it("Connor's example: 1% borrower-paid comp at a -.750 rate shows .250 points", () => {
    expect(netPoints(-0.75, one)).toBe(0.25)
    expect(rateCost(0.25, one)).toBe(-0.75)
    expect(compAmount(one, 600_000)).toBe(6_000)
  })
  it('the points can end up negative', () => expect(netPoints(-1.25, one)).toBe(-0.25))
  it('lender-paid comp is never in the borrower’s points', () => {
    expect(netPoints(-0.75, { paidBy: 'lender', pct: 1 })).toBe(-0.75)
    expect(rateCost(-0.75, { paidBy: 'lender', pct: 1 })).toBe(-0.75)
  })
  it('changing the comp keeps the cost for the rate', () => {
    expect(pointsAfterComp(0.25, one, { paidBy: 'borrower', pct: 1.5 })).toBe(0.75)
    expect(pointsAfterComp(0.25, one, { paidBy: 'lender', pct: 1 })).toBe(-0.75)
    expect(pointsAfterComp(-0.75, NO_COMP, one)).toBe(0.25)
  })
})
