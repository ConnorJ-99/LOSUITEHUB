import { useState } from 'react'
import { PlusIcon, RotateCcwIcon, SlidersHorizontalIcon, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CurrencyInput, FormGrid, Input, NumberInput, Select, ToggleChip } from '@/components/shared'
import { pointsPct, round, type FeeLine, type FeeOverride, type FeeSection, type PaidBy, type SectionTotals } from '@/lib/calc'
import { FEE_SECTION_LABEL, PAID_BY_LABEL } from '@/lib/api/pricing'
import { formatCurrency, parseNumber } from '@/lib/format'
import type { LoanPurpose } from '@/lib/pipeline/stages'
import { defaultMonths, type ScenarioDraft } from '@/lib/pricing/scenario'

const SECTIONS: FeeSection[] = ['A', 'B', 'C', 'E', 'F', 'G', 'H']
/** Side by side like the Loan Estimate: loan costs, then other costs. */
const COLUMNS: { title: string; sections: FeeSection[] }[] = [
  { title: 'Loan costs', sections: ['A', 'B', 'C'] },
  { title: 'Other costs', sections: ['E', 'F', 'G', 'H'] },
]
const PAID_BY: PaidBy[] = ['B', 'S', 'L', 'O']

interface Props<D extends ScenarioDraft> {
  purpose: LoanPurpose
  draft: D
  setDraft: React.Dispatch<React.SetStateAction<D>>
  /** Saves an edit to one fee, or an added fee (replacing an earlier edit of it). */
  onSaveFee: (o: FeeOverride) => Promise<unknown> | void
  /** Removes an edit (back to the calculated amount) or an added fee. */
  onResetFee: (key: string) => Promise<unknown> | void
  /** Where each line's amount came from, by fee key (shown on hover). */
  sources?: Map<string, string>
  title?: string
  description?: string
  action?: React.ReactNode
  lines: FeeLine[]
  totals: SectionTotals
  overrides: FeeOverride[]
  closingCosts: number
  /** Lender credit in dollars, when it isn't only the draft's (e.g. negative points). */
  lenderCredit?: number
  totalLoanAmount: number
  noFeeList: boolean
}

// Every row lines up: fee, who pays, at closing, before closing, reset.
const ROW = 'grid items-center gap-x-1'
const COLS = { plain: 'grid-cols-[minmax(0,1fr)_4.6rem_4.8rem_1rem]', before: 'grid-cols-[minmax(0,1fr)_4.6rem_4.8rem_4.2rem_1rem]' }

/**
 * Review Fees, laid out like the Loan Estimate so it fits one screen (Connor,
 * 2026-12-01): A–C on the left, E–H on the right, totals underneath. Typing
 * over a fee saves an edit for this scenario (with a reset); points edit the
 * scenario's points. On a computer the list scrolls inside if it has to.
 */
export function ReviewFees<D extends ScenarioDraft>({ purpose, draft, setDraft, onSaveFee, onResetFee, sources, title, description, action, lines, totals, overrides, closingCosts, lenderCredit = draft.lenderCredit, totalLoanAmount, noFeeList }: Props<D>) {
  const [adding, setAdding] = useState(false)
  const [pending, setPending] = useState(false)
  /** The section whose months are being changed. */
  const [months, setMonths] = useState<FeeSection | null>(null)
  // The before-closing column only when something's in it, or asked for: the fee names get its room.
  const [wantBefore, setWantBefore] = useState(false)
  const before = wantBefore || lines.some((l) => l.beforeClosing !== 0)
  const row = cn(ROW, before ? COLS.before : COLS.plain)
  const usual = defaultMonths(purpose)
  const set = <K extends keyof ScenarioDraft>(key: K) => (value: ScenarioDraft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const run = async (work: () => Promise<unknown> | void) => {
    setPending(true)
    try {
      await work()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }
  const reset = (key: string) => run(() => onResetFee(key))

  /** Saves a change to one line. Amounts not typed keep following the calculation. */
  // Purchases can split a borrower fee with the seller (Connor, 2026-11-14: title insurance).
  const canSplit = purpose === 'purchase'
  const change = (line: FeeLine, patch: Partial<Pick<FeeOverride, 'atClosing' | 'beforeClosing' | 'paidBy' | 'sellerPaid'>>) => {
    if (line.key === 'points') {
      if (patch.atClosing !== undefined) set('pointsPct')(pointsPct(patch.atClosing ?? 0, totalLoanAmount))
      return
    }
    const existing = overrides.find((o) => o.key === line.key)
    const base: FeeOverride = existing ?? { key: line.key, section: line.section, name: line.name, atClosing: null, beforeClosing: null, paidBy: line.paidBy, apr: line.apr, paidTo: line.paidTo, custom: line.custom, ...(line.sellerPaid ? { sellerPaid: line.sellerPaid } : {}) }
    run(() => onSaveFee({ ...base, ...patch }))
  }

  const extras: Partial<Record<FeeSection, React.ReactNode>> = {
    F: (
      <>
        <NumberInput label="Interest days" value={draft.prepaidInterestDays} onChange={set('prepaidInterestDays')} maxDecimals={0} placeholder="From funding" />
        <NumberInput label="Insurance months" value={draft.hoiPrepaidMonths} onChange={set('hoiPrepaidMonths')} maxDecimals={0} placeholder={String(usual.hoiPrepaid)} />
        <NumberInput label="Tax months" value={draft.taxPrepaidMonths} onChange={set('taxPrepaidMonths')} maxDecimals={0} placeholder={String(usual.taxPrepaid)} />
      </>
    ),
    G: (
      <>
        <NumberInput label="Insurance months" value={draft.hoiReserveMonths} onChange={set('hoiReserveMonths')} maxDecimals={0} placeholder={String(usual.hoiReserve)} />
        <NumberInput label="Tax months" value={draft.taxReserveMonths} onChange={set('taxReserveMonths')} maxDecimals={0} placeholder={String(usual.taxReserve)} />
        <NumberInput label="MI months" value={draft.miReserveMonths} onChange={set('miReserveMonths')} maxDecimals={0} placeholder={String(usual.miReserve)} />
        <CurrencyInput label="Aggregate adj." value={draft.aggregateAdjustment} onChange={(v) => set('aggregateAdjustment')(v ?? 0)} />
      </>
    ),
  }

  const feeRow = (l: FeeLine) => (
    <li key={l.key} className={cn(row, 'fee-row border-b border-border/50 px-1.5 text-[0.8rem] last:border-b-0 hover:bg-muted/40', l.paidBy !== 'B' && 'text-muted-foreground')}>
      <span className="flex min-w-0 items-center gap-1.5" title={[l.name, l.paidTo && `to ${l.paidTo}`, l.apr && 'counts in the APR', l.edited ? `edited by you (calculated ${formatCurrency(l.calculated)})` : sources?.get(l.key)].filter(Boolean).join(' · ')}>
        {l.edited && <span className="size-1.5 shrink-0 rounded-full bg-money" aria-label="Edited" />}
        <span className="truncate">{l.name}</span>
        {l.apr && <span className="shrink-0 text-[10px] text-muted-foreground">APR</span>}
        {!l.edited && !l.custom && sources?.get(l.key) && <span className="hidden min-w-0 truncate rounded bg-sky-50 px-1 text-[10px] leading-4 text-sky-800 @md:inline">{sources.get(l.key)}</span>}
      </span>
      {l.key === 'points' ? (
        <span className="px-1 text-[0.7rem]">Borrower</span>
      ) : (
        <select
          aria-label={`${l.name} paid by`}
          value={l.sellerPaid ? 'split' : l.paidBy}
          onChange={(e) =>
            e.target.value === 'split'
              ? change(l, { paidBy: 'B', sellerPaid: Math.round(((l.atClosing + l.beforeClosing) / 2) * 100) / 100 })
              : change(l, { paidBy: e.target.value as PaidBy, ...(l.sellerPaid ? { sellerPaid: null } : {}) })
          }
          className="fee-cell w-full rounded border border-transparent bg-transparent text-[0.7rem] text-foreground hover:border-border"
        >
          {PAID_BY.map((p) => (
            <option key={p} value={p}>
              {PAID_BY_LABEL[p]}
            </option>
          ))}
          {canSplit && <option value="split">Split with seller</option>}
        </select>
      )}
      <MoneyCell label={`${l.name} at closing`} value={l.atClosing} onCommit={(v) => change(l, { atClosing: v })} />
      {!before ? null : l.key === 'points' ? <span /> : <MoneyCell label={`${l.name} before closing`} value={l.beforeClosing} faint onCommit={(v) => change(l, { beforeClosing: v })} />}
      {l.custom ? (
        <button type="button" title="Remove this fee" aria-label={`Remove ${l.name}`} disabled={pending} onClick={() => void reset(l.key)} className="text-muted-foreground hover:text-destructive">
          <XIcon className="size-3.5" />
        </button>
      ) : l.edited ? (
        <button type="button" title={`Back to ${formatCurrency(l.calculated)}`} aria-label={`Reset ${l.name}`} disabled={pending} onClick={() => void reset(l.key)} className="text-muted-foreground hover:text-foreground">
          <RotateCcwIcon className="size-3.5" />
        </button>
      ) : (
        <span />
      )}
      {!!l.sellerPaid && (
        <span className="col-span-full flex items-center justify-end gap-1 text-[0.7rem] text-muted-foreground">
          Seller pays
          <span className="w-20">
            <MoneyCell label={`${l.name} seller's share`} value={l.sellerPaid} onCommit={(v) => change(l, { sellerPaid: v && v > 0 ? v : null })} />
          </span>
        </span>
      )}
    </li>
  )

  return (
    <section aria-label={title ?? 'Review fees'} className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-2 py-1">
        <h3 className="text-sm font-semibold whitespace-nowrap">{title ?? 'Review fees'}</h3>
        <p className="min-w-0 flex-1 basis-24 truncate text-xs text-muted-foreground" title={description}>
          {noFeeList ? 'Your fee list in Settings is empty, so only points, prepaids and escrows are shown.' : description}
        </p>
        {action}
        {!lines.some((l) => l.beforeClosing !== 0) && (
          <Button size="xs" variant="ghost" aria-pressed={wantBefore} onClick={() => setWantBefore((b) => !b)} title="Show a column for fees paid before closing">
            {wantBefore ? 'Hide' : 'Paid'} before closing
          </Button>
        )}
        <Button size="xs" variant="outline" onClick={() => setAdding(true)}>
          <PlusIcon />
          Add fee
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="grid grid-cols-1 divide-y lg:grid-cols-2 lg:divide-x lg:divide-y-0">
          {COLUMNS.map((c) => (
            <div key={c.title} className="@container min-w-0">
              <div className={cn(row, 'sticky top-0 z-[1] border-b bg-card px-1.5 py-0.5 text-[0.65rem] font-medium text-muted-foreground')}>
                <span className="font-semibold text-primary uppercase">{c.title}</span>
                <span className="px-1">Paid by</span>
                <span className="pr-1 text-right">At closing</span>
                {before && <span className="pr-1 text-right">Before</span>}
                <span />
              </div>
              {c.sections.map((section) => {
                const rows = lines.filter((l) => l.section === section)
                return (
                  <div key={section}>
                    <div className="flex items-center gap-2 fee-row border-b bg-muted/50 px-1.5 text-xs font-semibold">
                      <span className="truncate">{FEE_SECTION_LABEL[section]}</span>
                      {extras[section] && (
                        <button type="button" aria-expanded={months === section} onClick={() => setMonths((m) => (m === section ? null : section))} className="inline-flex shrink-0 items-center gap-1 font-normal text-primary hover:underline">
                          <SlidersHorizontalIcon className="size-3" />
                          {months === section ? 'Hide months' : 'Months'}
                        </button>
                      )}
                      <span className="ml-auto tabular-nums">{formatCurrency(totals[section])}</span>
                    </div>
                    {months === section && <div className="grid grid-cols-2 gap-2 border-b px-1.5 py-1 @md:grid-cols-4">{extras[section]}</div>}
                    {section === 'G' && draft.impoundWaiver === 'all' && <p className="px-1.5 text-xs text-muted-foreground">Escrows waived: no initial escrow payment.</p>}
                    {rows.length > 0 && <ul>{rows.map(feeRow)}</ul>}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      <dl className="flex flex-wrap items-baseline justify-end gap-x-5 border-t bg-muted/30 px-2 py-1 text-xs">
        <div className="flex gap-1.5">
          <dt className="text-muted-foreground">Total A–H</dt>
          <dd className="tabular-nums">{formatCurrency(round(closingCosts + lenderCredit))}</dd>
        </div>
        {lenderCredit !== 0 && (
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">Lender credit</dt>
            <dd className="tabular-nums">−{formatCurrency(lenderCredit)}</dd>
          </div>
        )}
        <div className="flex gap-1.5 text-sm font-semibold">
          <dt>Total closing costs</dt>
          <dd className="text-money tabular-nums">{formatCurrency(closingCosts)}</dd>
        </div>
      </dl>
      {adding && <AddFeeDialog onClose={() => setAdding(false)} onSave={async (o) => onSaveFee(o)} />}
    </section>
  )
}

/** An amount typed in a table cell, saved when you leave the cell or press Enter. */
function MoneyCell({ label, value, faint, onCommit }: { label: string; value: number; faint?: boolean; onCommit: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null)
  const commit = () => {
    if (text !== null) {
      const next = round(parseNumber(text) ?? 0)
      if (next !== value) onCommit(next)
    }
    setText(null)
  }
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      value={text ?? (value ? formatCurrency(value) : '')}
      placeholder={faint ? '—' : '$0'}
      onFocus={(e) => {
        setText(value ? String(value) : '')
        e.currentTarget.select()
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      className="fee-cell w-full min-w-0 rounded border border-transparent bg-transparent px-1 text-right text-[0.8rem] tabular-nums hover:border-border focus:border-ring focus:outline-none"
    />
  )
}

function AddFeeDialog({ onClose, onSave }: { onClose: () => void; onSave: (o: FeeOverride) => Promise<unknown> }) {
  const [f, setF] = useState({ section: 'H' as FeeSection, name: '', amount: null as number | null, paidBy: 'B' as PaidBy, paidTo: '', apr: false })
  const [saving, setSaving] = useState(false)
  const submit = async () => {
    if (!f.name.trim()) return toast.error('The fee needs a name.')
    setSaving(true)
    try {
      await onSave({ key: `custom_${Date.now().toString(36)}`, section: f.section, name: f.name.trim(), atClosing: f.amount ?? 0, beforeClosing: null, paidBy: f.paidBy, apr: f.apr, paidTo: f.paidTo.trim() || null, custom: true })
      toast.success('Fee added')
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a fee</DialogTitle>
          <DialogDescription>Added to this estimate only. To add it to every file, use the fee list in Settings.</DialogDescription>
        </DialogHeader>
        <FormGrid className="lg:grid-cols-2">
          <Input label="Fee name" value={f.name} onChange={(name) => setF({ ...f, name })} required span={2} />
          <Select label="Section" value={f.section} options={SECTIONS.map((s) => ({ value: s, label: FEE_SECTION_LABEL[s] }))} onChange={(section) => setF({ ...f, section })} span={2} />
          <CurrencyInput label="Amount at closing" value={f.amount} onChange={(amount) => setF({ ...f, amount })} />
          <Select label="Paid by" value={f.paidBy} options={PAID_BY.map((p) => ({ value: p, label: PAID_BY_LABEL[p] }))} onChange={(paidBy) => setF({ ...f, paidBy })} />
          <Input label="Paid to" value={f.paidTo} onChange={(paidTo) => setF({ ...f, paidTo })} span={2} />
        </FormGrid>
        <ToggleChip label="Counts in the APR" pressed={f.apr} onChange={(apr) => setF({ ...f, apr })} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? 'Saving…' : 'Add fee'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
