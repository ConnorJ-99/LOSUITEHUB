import { describe, expect, it } from 'vitest'
import { costDetail, costLabel, documentCosts, runCost } from './cost'

const run = (id: string, task: string, model: string, inputTokens: number, outputTokens: number, ...documentIds: string[]) => ({ id, task, model, inputTokens, outputTokens, documentIds })

describe('AI cost', () => {
  it('prices a run by its model, and never guesses', () => {
    expect(runCost({ model: 'claude-opus-5-5', inputTokens: 45_000, outputTokens: 3_000 })).toBeCloseTo(0.24)
    expect(runCost({ model: 'claude-sonnet-5-5', inputTokens: 10_000, outputTokens: 400 })).toBeCloseTo(0.024)
    expect(runCost({ model: 'something-new', inputTokens: 10, outputTokens: 1 })).toBeNull()
    expect(runCost({ model: 'TEST (no Claude call)', inputTokens: 0, outputTokens: 0 })).toBe(0)
  })
  it('labels', () => {
    expect([0, 0.004, 0.024, 0.994, 0.996, 1.254].map(costLabel)).toEqual(['no cost', 'under 1¢', '2¢', '99¢', '$1.00', '$1.25'])
  })
  it("adds up each document's scans and its share of shared readings", () => {
    const c = documentCosts([run('1', 'document_page_read', 'claude-sonnet-5-5', 5_000, 1_000, 'a'), run('2', 'contract_read', 'claude-opus-5-5', 10_000, 2_000, 'a', 'b')])
    expect(c.get('a')!.total).toBeCloseTo(0.06)
    expect(c.get('b')).toMatchObject({ scannedPages: 0, scans: 0 })
    expect(costDetail(c.get('a')!)).toBe('AI cost so far: 6¢ (4¢ for readings, 2¢ to copy out 1 scanned page)')
  })
})
