// Where a lender guide stands among its versions (Scenario Desk step 1): in
// use, waiting for its effective date, or superseded. The database keeps the
// facts (guideline_documents.current, superseded_by, superseded_at); this only
// words them. Pure, tested.
import { formatIsoDate } from '@/lib/dates'

export interface GuideVersion {
  id: string
  title: string
  current: boolean
  effectiveDate: string | null
  /** Undefined until the guideline pages script has run. */
  supersededAt?: string | null
  supersededBy?: string | null
}

export type GuideState = 'in_use' | 'waiting' | 'superseded'

export function guideState(d: GuideVersion, today: string): GuideState {
  if (d.current) return 'in_use'
  return d.supersededAt === null && startsLater(d.effectiveDate, today) ? 'waiting' : 'superseded'
}

/** The chip beside a guide's title, or null for one simply in use. */
export function guideLabel(d: GuideVersion, all: readonly GuideVersion[], today: string): string | null {
  const next = d.supersededBy ? all.find((x) => x.id === d.supersededBy) : undefined
  switch (guideState(d, today)) {
    case 'in_use':
      return next?.effectiveDate ? `In use until ${formatIsoDate(next.effectiveDate)}` : null
    case 'waiting':
      return `Takes effect ${formatIsoDate(d.effectiveDate)}`
    case 'superseded':
      return 'Superseded'
  }
}

/** Whether a guide being uploaded should wait for its effective date. Dates are YYYY-MM-DD. */
export const startsLater = (effectiveDate: string | null, today: string) => effectiveDate !== null && effectiveDate > today
