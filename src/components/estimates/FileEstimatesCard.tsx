import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/shared'
import { useEstimates } from '@/lib/api/estimates'
import { useFeeTemplates } from '@/lib/api/pricing'
import { useLoanQuotes } from '@/lib/api/quickQuotes'
import type { LoanProfile } from '@/lib/api/types'
import { formatIsoDate } from '@/lib/dates'
import { MODE_LABEL, savedRows } from '@/lib/estimates/saved'
import { formatCurrency, formatPercent } from '@/lib/format'

/** Estimates saved on this file, read only (Connor, 2026-12-14). Pricing happens in Estimates; each line opens there. */
export function FileEstimatesCard({ loan, hideEmpty }: { loan: LoanProfile; hideEmpty?: boolean }) {
  const estimates = useEstimates(loan.id)
  const quotes = useLoanQuotes(loan.id)
  const templates = useFeeTemplates()
  const loading = estimates.isLoading || quotes.isLoading || templates.isLoading
  const error = estimates.error ?? quotes.error ?? null
  const rows = loading ? [] : savedRows(loan.id, estimates.data ?? [], quotes.data ?? [], loan.details.pricingScenarioId, templates.data ?? [])
  if (hideEmpty && !error && rows.length === 0) return null
  const closed = loan.stage === 'closed'
  return (
    <Card
      title="Saved estimates"
      action={
        !closed && (
          <Button size="sm" variant="outline" asChild>
            <Link to={`/estimates?loan=${loan.id}`}>New estimate</Link>
          </Button>
        )
      }
    >
      {error ? (
        <p className="text-sm text-destructive">{error.message}</p>
      ) : loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">None yet. Estimates, quick quotes and comparisons saved to this borrower show here.</p>
      ) : (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-1 pr-2 font-medium">Date</th>
                <th className="py-1 pr-2 font-medium">Type</th>
                <th className="py-1 pr-2 text-right font-medium">Rate</th>
                <th className="py-1 pr-2 text-right font-medium">Payment</th>
                <th className="py-1" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="py-1.5 pr-2 whitespace-nowrap">{formatIsoDate(r.savedAt.slice(0, 10))}</td>
                  <td className="max-w-0 min-w-28 py-1.5 pr-2">
                    <span className="flex items-center gap-1.5">
                      {MODE_LABEL[r.mode]}
                      {r.selected && <span className="rounded bg-emerald-50 px-1.5 text-[10px] font-semibold whitespace-nowrap text-emerald-700">Selected</span>}
                    </span>
                    {r.name !== MODE_LABEL[r.mode] && (
                      <span className="block truncate text-xs text-muted-foreground" title={r.name}>
                        {r.name}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 pr-2 text-right whitespace-nowrap tabular-nums">{r.rates.map((x) => formatPercent(x)).join(' – ') || '—'}</td>
                  <td className="py-1.5 pr-2 text-right whitespace-nowrap tabular-nums">{r.payments.map((x) => formatCurrency(x)).join(' – ') || '—'}</td>
                  <td className="py-1.5 text-right whitespace-nowrap">
                    <Link to={r.link} className="text-xs text-primary hover:underline">
                      Open in Estimates
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
