// What an assistant run cost, from the tokens logged in ai_runs (step 7).
// Pure, tested. Prices are Anthropic's list prices per million tokens, checked
// 2026-12-14; a model not listed has no cost shown rather than a guess.

const PRICES: Record<string, { input: number; output: number }> = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-sonnet-5': { input: 2, output: 10 },
}

export interface RunTokens {
  model: string | null
  inputTokens: number | null
  outputTokens: number | null
}

/** Dollars for one run, or null when the model's price isn't known. */
export function runCost(r: RunTokens): number | null {
  const tokens = (r.inputTokens ?? 0) + (r.outputTokens ?? 0)
  if (tokens === 0) return 0
  const price = r.model ? PRICES[r.model] : undefined
  return price ? ((r.inputTokens ?? 0) * price.input + (r.outputTokens ?? 0) * price.output) / 1_000_000 : null
}

/** "under 1¢", "12¢", "$1.25". */
export function costLabel(dollars: number): string {
  if (dollars <= 0) return 'no cost'
  const cents = dollars * 100
  if (cents < 1) return 'under 1¢'
  return cents < 99.5 ? `${Math.round(cents)}¢` : `$${dollars.toFixed(2)}`
}

export interface LoggedRun extends RunTokens {
  id: string
  task: string
  documentIds: string[]
}

export interface DocumentCost {
  /** Copying out its scanned pages (once). */
  scans: number
  scannedPages: number
  /** Every reading of it, its share when several were read together. */
  readings: number
  total: number
}

/** What each document has cost so far, failed runs included (they're billed too). */
export function documentCosts(runs: LoggedRun[]): Map<string, DocumentCost> {
  const out = new Map<string, DocumentCost>()
  for (const r of runs) {
    const cost = runCost(r)
    if (!cost) continue
    for (const id of r.documentIds) {
      const c = out.get(id) ?? { scans: 0, scannedPages: 0, readings: 0, total: 0 }
      const share = cost / r.documentIds.length
      if (r.task === 'document_page_read') {
        c.scans += share
        c.scannedPages++
      } else c.readings += share
      c.total += share
      out.set(id, c)
    }
  }
  return out
}

/** The detail behind a document's cost, for its hover text. */
export function costDetail(c: DocumentCost): string {
  const scans = c.scannedPages ? `, ${costLabel(c.scans)} to copy out ${c.scannedPages} scanned page${c.scannedPages === 1 ? '' : 's'}` : ''
  return `AI cost so far: ${costLabel(c.total)} (${costLabel(c.readings)} for readings${scans})`
}
