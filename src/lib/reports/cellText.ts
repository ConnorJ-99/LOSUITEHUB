import { formatIsoDate } from '@/lib/dates'
import { formatCurrency, formatPercent } from '@/lib/format'
import type { CellKind } from './pipelineReport'

/** One report value as printed on screen and in the PDF. */
export const cellText = (value: string | number | null, kind: CellKind): string => {
  if (value === null || value === '') return '—'
  if (kind === 'date') return formatIsoDate(String(value))
  if (kind === 'money') return formatCurrency(Number(value))
  if (kind === 'rate') return formatPercent(Number(value), 3)
  return String(value)
}
