import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router'
import { RotateCcwIcon, UserIcon, XIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { confirmAction, CurrencyInput, Select } from '@/components/shared'
import { OCCUPANCY_OPTIONS } from '@/components/profile/options'
import { EstimateWorkspace, FileEstimates } from '@/components/estimates/EstimatesTab'
import { PickBorrowerDialog } from '@/components/estimates/PickBorrowerDialog'
import { useScratchEstimates } from '@/components/estimates/useScratchEstimates'
import { useLoan } from '@/lib/api/loans'
import { useAuth } from '@/lib/auth/context'
import { ESTIMATE_DEFAULTS } from '@/lib/estimates/estimate'
import { MODE_LABEL, type EstimateMode } from '@/lib/estimates/saved'
import { fullName } from '@/lib/pipeline/helpers'
import { purposeLabel, PURPOSES } from '@/lib/pipeline/stages'
import { scenarioFrom } from '@/lib/pricing/scenario'
import { QuickQuotePage } from './QuickQuotePage'

const MODES: EstimateMode[] = ['estimate', 'quick', 'compare']

/**
 * Estimates (Connor, 2026-12-14): one tool for pricing, off the borrower's
 * file. Estimate, Quick quote and Comparison, each started blank or from a
 * borrower (?loan=), and saved to one with "Save to borrower".
 */
export function EstimatesPage() {
  const [params, setParams] = useSearchParams()
  const { state } = useAuth()
  const mode = MODES.find((m) => m === params.get('mode')) ?? 'estimate'
  const loanId = params.get('loan') ?? ''
  const loan = useLoan(loanId)
  const [picking, setPicking] = useState(false)
  if (state.status !== 'signedIn') return null
  const { id: userId, organizationId } = state.user

  // Switching modes keeps the borrower and starts that mode fresh.
  const open = (m: EstimateMode, id = loanId) => setParams({ ...(m !== 'estimate' && { mode: m }), ...(id && { loan: id }) })

  return (
    <div className={cn('file-page flex flex-col gap-2', mode !== 'quick' && 'xl:-my-4 xl:h-svh xl:min-h-[600px] xl:py-3')}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-xl font-bold tracking-tight">Estimates</h1>
        <div className="inline-flex rounded-lg bg-muted p-0.5" role="tablist" aria-label="Kind of estimate">
          {MODES.map((m) => (
            <button key={m} type="button" role="tab" aria-selected={m === mode} onClick={() => m !== mode && open(m)} className={cn('rounded-md px-3 py-1 text-sm', m === mode ? 'bg-card font-semibold text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
              {MODE_LABEL[m]}
            </button>
          ))}
        </div>
        {loanId ? (
          loan.data && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border bg-card py-0.5 pr-0.5 pl-2.5 text-sm">
              <UserIcon className="size-3.5 text-muted-foreground" />
              <Link to={`/loans/${loanId}`} className="font-medium text-primary hover:underline" title="Open the file">
                {fullName(loan.data.borrower)}
              </Link>
              <span className="text-xs text-muted-foreground">{purposeLabel(loan.data.purpose)}</span>
              <Button size="icon-xs" variant="ghost" aria-label="Work without a borrower" title="Work without a borrower" onClick={() => open(mode, '')}>
                <XIcon />
              </Button>
            </span>
          )
        ) : (
          <Button size="sm" variant="outline" onClick={() => setPicking(true)}>
            <UserIcon />
            Start from a borrower
          </Button>
        )}
      </div>

      {mode === 'quick' ? (
        <QuickQuotePage />
      ) : !loanId ? (
        organizationId ? (
          <UnsavedEstimates mode={mode} userId={userId} organizationId={organizationId} />
        ) : null
      ) : loan.isLoading ? (
        <p className="py-12 text-center text-sm text-muted-foreground">Loading…</p>
      ) : !loan.data ? (
        <p className="py-12 text-center text-sm text-destructive">{loan.error?.message ?? "That file couldn't be found. It may have been deleted, or it isn't assigned to you."}</p>
      ) : (
        <FileEstimates key={loanId} loan={loan.data} mode={mode} />
      )}

      {picking && <PickBorrowerDialog title="Start from a borrower" description="Opens this tool with their numbers filled in. Nothing on the file changes." onPick={(l) => (setPicking(false), open(mode, l.id))} onClose={() => setPicking(false)} />}
    </div>
  )
}

/** Estimates with no borrower yet, kept in this browser. */
function UnsavedEstimates({ mode, userId, organizationId }: { mode: 'estimate' | 'compare'; userId: string; organizationId: string }) {
  const { loan, deal, setDeal, data, clear } = useScratchEstimates(userId, organizationId)
  const [params, setParams] = useSearchParams()
  const building = params.get('view') === 'build'

  // The first one starts on its own, so the page opens ready to type in.
  const starting = useRef(false)
  const empty = !data.loading && data.list.length === 0
  useEffect(() => {
    if (!empty) return void (starting.current = false)
    if (building || starting.current) return
    starting.current = true
    void data.create({ ...scenarioFrom(loan, null, 'Estimate 1'), ...ESTIMATE_DEFAULTS, dpa: null })
    // Once each time the list is empty.
  }, [empty, building])

  const startOver = async () => {
    if (!(await confirmAction('Clear every estimate here that is not saved to a borrower? Ones already saved to a file stay there.', { confirmLabel: 'Start over', destructive: true }))) return
    clear()
    setParams(mode === 'compare' ? { mode } : {})
  }
  return (
    <>
      <div className="dense flex shrink-0 flex-wrap items-end gap-2 rounded-xl border bg-card px-2 py-1.5">
        <div className="w-40">
          <Select label="Loan purpose" value={deal.purpose} options={PURPOSES} onChange={(purpose) => setDeal({ purpose })} />
        </div>
        <div className="w-40">
          <Select label="Occupancy" value={deal.occupancy} options={OCCUPANCY_OPTIONS} onChange={(occupancy) => setDeal({ occupancy })} />
        </div>
        {deal.purpose !== 'purchase' && (
          <div className="w-44">
            <CurrencyInput label="Mortgage being paid off" value={deal.mortgagePayoff} onChange={(mortgagePayoff) => setDeal({ mortgagePayoff })} />
          </div>
        )}
        <p className="min-w-0 flex-1 pb-1 text-xs text-muted-foreground">No borrower yet, so there&apos;s no DTI. Kept in this browser until you save it to a borrower.</p>
        <Button size="xs" variant="ghost" onClick={() => void startOver()}>
          <RotateCcwIcon />
          Start over
        </Button>
      </div>
      {data.loading || (empty && !building) ? (
        <p className="py-12 text-center text-sm text-muted-foreground">Loading…</p>
      ) : (
        // key: a change to the deal reprices every estimate, so an open one starts from the new numbers.
        <EstimateWorkspace key={`${deal.purpose}·${deal.occupancy}·${deal.mortgagePayoff ?? ''}`} loan={loan} data={data} mode={mode} onSaved={clear} />
      )}
    </>
  )
}

/** The old /quick-quote address, with whatever it was opened with (?id=, ?loan=). */
export function QuickQuoteRedirect() {
  const [params] = useSearchParams()
  const next = new URLSearchParams(params)
  next.set('mode', 'quick')
  return <Navigate to={`/estimates?${next}`} replace />
}
