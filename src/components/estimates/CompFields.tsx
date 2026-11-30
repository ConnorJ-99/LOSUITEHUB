import { EyeOffIcon } from 'lucide-react'
import { PercentInput, Select } from '@/components/shared'
import { pointsAmount } from '@/lib/calc'
import { compAmount, rateCost, type CompPaidBy, type EstimateComp } from '@/lib/calc/estimateComp'
import { formatCurrency } from '@/lib/format'

export const COMP_PAID_BY: { value: CompPaidBy; label: string }[] = [
  { value: 'borrower', label: 'Borrower paid' },
  { value: 'lender', label: 'Lender paid' },
]

/** The LO's comp on an estimate: shown only to the file's LO and the Admin login, never on a document. */
export function CompFields({ comp, onChange, pointsPct, loanAmount }: { comp: EstimateComp; onChange: (c: EstimateComp) => void; pointsPct: number; loanAmount: number }) {
  const cost = rateCost(pointsPct, comp)
  const part = (pct: number) => `${pct.toFixed(3)}% (${formatCurrency(pointsAmount(pct, loanAmount))})`
  return (
    <div className="col-span-full rounded-lg border border-dashed bg-muted/30 p-3">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
        <EyeOffIcon className="size-3.5" /> My comp · only the file's loan officer and Admin see this
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Select label="Comp paid by" value={comp.paidBy} options={COMP_PAID_BY} onChange={(paidBy) => onChange({ ...comp, paidBy })} />
        <PercentInput label="My comp" value={comp.pct || null} onChange={(v) => onChange({ ...comp, pct: Math.min(Math.max(v ?? 0, 0), 10) })} hint={formatCurrency(compAmount(comp, loanAmount))} />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {comp.paidBy === 'borrower'
          ? `Cost for the rate ${part(cost)} + my comp ${part(comp.pct)} = points the borrower sees ${part(pointsPct)}`
          : `The borrower sees only the cost for the rate, ${part(cost)}. The lender pays my comp.`}
      </p>
    </div>
  )
}
