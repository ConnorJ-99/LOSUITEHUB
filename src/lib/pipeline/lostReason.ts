// Why a file was lost (Connor, 2026-12-14, for audits): withdrawn, denied or
// lost, one or more reasons, and what happened in words. It's saved as one
// line in loans.lost_reason, "Denied: Credit history; Collateral - details",
// so the stage history, reports and file all show it. A denied (adverse) file
// must name its adverse reason. Files lost before this keep their old words
// and show up in the audit checks. Pure, tested.

export type LostOutcome = 'withdrawn' | 'denied' | 'lost'

export const LOST_OUTCOMES: { value: LostOutcome; label: string; hint: string; reasons: string[] }[] = [
  {
    value: 'withdrawn',
    label: 'Withdrawn',
    hint: 'The borrower asked to stop.',
    reasons: ['Decided not to buy or refinance', 'Went with another lender', 'Rate or fees too high', 'Property or contract fell through', 'Other reason'],
  },
  {
    value: 'denied',
    label: 'Denied (adverse)',
    hint: 'We or the lender turned the loan down. Pick every main reason.',
    reasons: [
      'Debt-to-income ratio',
      'Credit history',
      'Employment history',
      'Insufficient cash (down payment, closing costs)',
      'Collateral',
      'Unverifiable information',
      'Credit application incomplete',
      'Mortgage insurance denied',
      'Other adverse reason',
    ],
  },
  {
    value: 'lost',
    label: 'Lost',
    hint: 'It never got that far, or they went quiet.',
    reasons: ['Stopped responding', 'Went with another lender', 'Rate or fees too high', 'Not ready yet', 'Duplicate or not a real lead', 'Other reason'],
  },
]

const WORD: Record<LostOutcome, string> = { withdrawn: 'Withdrawn', denied: 'Denied', lost: 'Lost' }

/** "Details" means a few real words, not a dash. */
export const MIN_DETAILS = 10

export interface LostReason {
  outcome: LostOutcome | null
  reasons: string[]
  details: string
}

export const formatLostReason = (r: LostReason): string =>
  r.outcome ? `${WORD[r.outcome]}: ${r.reasons.join('; ')} - ${r.details.trim().replace(/\s+/g, ' ')}` : r.details.trim()

/** Reads a saved reason back. Words from before this (or typed elsewhere) come back as details with no outcome. */
export function parseLostReason(text: string | null): LostReason {
  const t = text?.trim() ?? ''
  const m = /^(Withdrawn|Denied|Lost): (.+?) - (.*)$/s.exec(t)
  const option = m && LOST_OUTCOMES.find((o) => WORD[o.value] === m[1])
  const reasons = m ? m[2].split('; ') : []
  if (!m || !option || !reasons.every((r) => option.reasons.includes(r))) return { outcome: null, reasons: [], details: t }
  return { outcome: option.value, reasons, details: m[3].trim() }
}

/** What's missing before it can be saved, or null when it's complete. */
export function lostReasonProblem(r: LostReason): string | null {
  if (!r.outcome) return r.details.trim() ? 'Lost reason needs an outcome' : 'No lost reason'
  if (!r.reasons.length) return r.outcome === 'denied' ? 'No adverse reason' : 'No lost reason picked'
  // Repeating the reason isn't a detail.
  const said = r.details.trim().toLowerCase()
  if (said.length < MIN_DETAILS || r.reasons.some((x) => x.toLowerCase() === said)) return 'Lost reason needs more detail'
  return null
}

/** The reason without its details, for grouping in reports: "Denied: Credit history". */
export function lostReasonHeading(text: string): string {
  const r = parseLostReason(text)
  return r.outcome ? `${WORD[r.outcome]}: ${r.reasons.join('; ')}` : text.trim()
}

/** Withdrawn, Denied (adverse) or Lost, for a saved reason. */
export const lostOutcomeLabel = (text: string | null): string => LOST_OUTCOMES.find((o) => o.value === parseLostReason(text).outcome)?.label ?? 'Lost'
