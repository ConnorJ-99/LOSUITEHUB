import { useEffect, useState } from 'react'
import { ChevronDownIcon, EyeOffIcon, FileTextIcon, RefreshCwIcon, RotateCcwIcon, SparklesIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { CurrencyInput, DateInput, Input, NumberInput, PercentInput, Select, TextArea, ToggleChip, confirmAction } from '@/components/shared'
import { MORTGAGE_TYPE_OPTIONS, TERM_OPTIONS } from '@/components/profile/options'
import { ReviewFees } from '@/components/pricing/ReviewFees'
import { SendSavedPdf } from '@/components/messages/SendDocumentDialog'
import { useEstimateComp, useSaveEstimateComp } from '@/lib/api/estimateComp'
import { useFileRole } from '@/lib/api/fileRole'
import { lenderClause, useLenders } from '@/lib/api/lenders'
import { mortgageeClause } from '@/lib/loans/mortgagee'
import { useSaveRow } from '@/lib/api/urla'
import type { LoanProfile } from '@/lib/api/types'
import { pct, pointsAmount, prepaidInterestDays, round, type Factor, type FeeOverride } from '@/lib/calc'
import { NO_COMP, compAmount, netPoints, pointsAfterComp, rateCost, type EstimateComp } from '@/lib/calc/estimateComp'
import { formatIsoDate, nowIso } from '@/lib/dates'
import {
  MORTGAGE_TYPE_FOR_FAMILY,
  activeRules,
  changedSincePriced,
  computeEstimate,
  estimateChanges,
  estimateLender,
  estimateProgramName,
  factsFingerprint,
  feeChanges,
  refreshFromLoan,
  type Estimate,
  type EstimateDraft,
} from '@/lib/estimates/estimate'
import { formatCurrency, formatPercent } from '@/lib/format'
import { purposeLabel } from '@/lib/pipeline/stages'
import { useEstimatePdf } from './useEstimatePdf'
import { COMP_PAID_BY } from './CompFields'
import { DpaFields } from './DpaFields'
import { draftOf, type EstimateData } from './useEstimateData'

export type SaveState = 'saved' | 'saving' | 'unsaved' | 'waiting'

interface Props {
  loan: LoanProfile
  estimate: Estimate
  data: EstimateData
  /** This estimate is Selected for the file. */
  selected: boolean
  /** Writes it to the file; quiet = the automatic sync of the Selected estimate (no note, no toast). */
  onSelect: (e: Estimate, opts?: { quiet?: boolean }) => Promise<void>
  /** Open another estimate. */
  onOpen: (id: string) => void
  onSaveState: (s: SaveState) => void
}

const AUTOSAVE_MS = 900
/** With no borrower yet it only saves in the browser, so almost at once. */
const SCRATCH_SAVE_MS = 150

/** One open estimate on one screen: the totals, a pricing strip, the fees, the payment and cash to close. Saved as you type. */
export function EstimateEditor({ loan, estimate, data, selected, onSelect, onSaveState }: Props) {
  const [draft, setDraft] = useState<EstimateDraft>(() => draftOf(estimate))
  const [overrides, setOverrides] = useState<FeeOverride[]>(() => data.feesOf(estimate.id))
  const [state, setState] = useState<SaveState>('saved')
  const saveRow = useSaveRow(loan.id, loan.organizationId, 'liabilities')
  const lenders = useLenders()
  const [picked, setPicked] = useState<{ lenderId: string | null; programId: string | null; oldAuto: string } | null>(null)
  const pdf = useEstimatePdf(loan, data)
  const isPurchase = loan.purpose === 'purchase'
  // No borrower yet (the Estimates page): nothing here writes to a file.
  const scratch = !loan.id
  // The LO's comp (the file's LO and the Admin login only). The estimate keeps just the points the borrower sees.
  const role = useFileRole(loan.id)
  const canComp = role.role === 'lo' || role.role === 'admin'
  const comps = useEstimateComp(loan.id, canComp)
  const saveComp = useSaveEstimateComp(loan.id, loan.organizationId)
  const [compEdit, setCompEdit] = useState<EstimateComp | null>(null)
  const savedComp = comps.data?.get(estimate.id) ?? NO_COMP
  const comp = compEdit ?? savedComp
  const compDirty = comp.paidBy !== savedComp.paidBy || comp.pct !== savedComp.pct
  const showComp = canComp && !!comps.data
  // Until the comp is known, the cost for the rate isn't either, so it can't be typed over.
  const compPending = !scratch && (!role.ready || (canComp && comps.data === undefined))
  const changeComp = (next: EstimateComp) => {
    setDraft((d) => ({ ...d, pointsPct: pointsAfterComp(d.pointsPct, comp, next) }))
    setCompEdit(next)
  }

  const savedDraft = draftOf(estimate)
  const dirty = compDirty || Object.keys(estimateChanges(savedDraft, draft)).filter((k) => !['figures', 'pricedAt'].includes(k)).length > 0 || feeChanges(data.feesOf(estimate.id), overrides).upsert.length + feeChanges(data.feesOf(estimate.id), overrides).remove.length > 0

  // Autosave. The Selected estimate also writes itself to the file (Connor, 2026-11-23: automatic both ways).
  useEffect(() => {
    if (!dirty) return void setState('saved')
    setState('unsaved')
    const t = setTimeout(async () => {
      setState('saving')
      try {
        if (compDirty) await saveComp(estimate.id, comp)
        const ready = await data.save(estimate, draft, overrides)
        setDraft((d) => withSaved(d, ready))
        if (selected) await onSelect({ ...estimate, ...ready }, { quiet: true })
        else await data.refresh()
        setState('saved')
      } catch (e) {
        setState('unsaved')
        toast.error(`Could not save: ${(e as Error).message}`)
      }
    }, scratch ? SCRATCH_SAVE_MS : AUTOSAVE_MS)
    return () => clearTimeout(t)
  }, [draft, overrides, dirty, selected, comp.paidBy, comp.pct])
  useEffect(() => onSaveState(state), [state, onSaveState])

  const set =
    <K extends keyof EstimateDraft>(key: K) =>
    (value: EstimateDraft[K]) =>
      setDraft((d) => ({ ...d, [key]: value }))

  const currentFacts = data.factsFor(draft.propertyId)
  const facts = draft.loanSnapshot?.facts ?? currentFacts
  const r = computeEstimate(draft, overrides, data.templates, facts)
  const f = r.saved
  const changed = changedSincePriced(draft.loanSnapshot, currentFacts, draft)

  const refreshFromCurrent = () =>
    setDraft((d) => ({ ...d, ...refreshFromLoan(d, d.loanSnapshot!.facts, currentFacts), feeRules: activeRules(data.templates, estimate.program?.lenderId ?? null), feesGeneratedAt: nowIso() }))
  // The Selected estimate follows the file on its own: a change on the 1003 (price, loan amount, rate, taxes, insurance…) refreshes it.
  const changedKey = changed.join('|')
  useEffect(() => {
    if (selected && changedKey) refreshFromCurrent()
    // Once per new difference.
  }, [selected, changedKey])
  const keepAsIs = () => setDraft((d) => ({ ...d, loanSnapshot: d.loanSnapshot && { ...d.loanSnapshot, keptFingerprint: factsFingerprint(currentFacts) } }))
  const regenerate = () => {
    setDraft((d) => ({ ...d, feeRules: activeRules(data.templates, estimate.program?.lenderId ?? null), feesGeneratedAt: nowIso() }))
    toast.success(overrides.length ? `Fees rebuilt from the fee list. Your ${overrides.length} edit${overrides.length > 1 ? 's were' : ' was'} kept.` : 'Fees rebuilt from the fee list.')
  }
  const resetAll = async () => {
    if (!overrides.length) return
    if (await confirmAction(`Remove all ${overrides.length} fee edits on "${draft.name}"? The fees go back to the calculated amounts.`, { confirmLabel: 'Reset all' })) setOverrides([])
  }
  const saveFee = (o: FeeOverride) => setOverrides((list) => [...list.filter((x) => x.key !== o.key), o])
  const resetFee = (key: string) => setOverrides((list) => list.filter((x) => x.key !== key))

  // The 1003's "paid off at closing", from inside the estimate.
  const togglePayoff = async (id: string, on: boolean) => {
    const debt = data.application.liabilities.find((l) => l.id === id)
    if (!debt) return
    try {
      await saveRow.mutateAsync({ id, contactId: debt.contactId, toBePaidOff: on })
      setDraft((d) => {
        const base = d.loanSnapshot?.facts ?? currentFacts
        return { ...d, loanSnapshot: { ...d.loanSnapshot, keptFingerprint: null, facts: { ...base, debts: base.debts.map((x) => (x.id === id ? { ...x, toBePaidOff: on } : x)) } } }
      })
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  const savePdf = () => pdf.save({ ...estimate, ...draft }, draft, overrides)

  const [more, setMore] = useState(false)
  // What's set under More, so nothing is hidden without a sign of it.
  const extras = [draft.dpa && draft.dpa.amount > 0, draft.notes, draft.interestOnly, isPurchase && draft.propertyValue != null && draft.propertyValue !== draft.purchasePrice].filter(Boolean).length
  const pointsPart = (p: number) => `${p.toFixed(3)}% (${formatCurrency(pointsAmount(p, f.totalLoanAmount))})`
  // Lender and program: picked from the lender list (a new pick shows before the save comes back).
  const lenderList = (lenders.data ?? []).filter((l) => l.status !== 'inactive' || l.id === estimate.program?.lenderId)
  const lenderId = picked ? picked.lenderId : (estimate.program?.lenderId ?? lenderList.find((l) => l.name.toLowerCase() === (draft.lenderName ?? '').toLowerCase() || l.shortName?.toLowerCase() === (draft.lenderName ?? '').toLowerCase())?.id ?? null)
  const programId = picked ? picked.programId : (estimate.program?.programId ?? null)
  const chosenLender = lenderList.find((l) => l.id === lenderId) ?? null
  const lenderOptions = lenderList.map((l) => ({ value: l.id, label: l.name }))
  const programOptions = (chosenLender?.programs ?? []).filter((p) => p.active || p.id === programId).map((p) => ({ value: p.id, label: p.name }))
  // The name the estimate had from its program and lender before the first pick (so it can follow the new one).
  const autoName = picked?.oldAuto ?? `${estimateProgramName({ ...estimate, ...draft }) ?? ''} · ${estimateLender({ ...estimate, ...draft }) ?? ''}`
  const pickLender = (id: string | null) => {
    const l = lenderList.find((x) => x.id === id) ?? null
    setPicked({ lenderId: id, programId: null, oldAuto: autoName })
    // A new lender: its own charges apply, so the fee rules are picked again (your fee edits stay).
    setDraft((d) => ({ ...d, lenderName: l ? (l.shortName ?? l.name) : null, programName: null, programOptionId: null, feeRules: activeRules(data.templates, id), feesGeneratedAt: nowIso() }))
  }
  const pickProgram = async (id: string | null) => {
    const p = chosenLender?.programs.find((x) => x.id === id) ?? null
    setPicked({ lenderId, programId: id, oldAuto: autoName })
    if (!p) return setDraft((d) => ({ ...d, programName: null, programOptionId: null }))
    try {
      const optionId = await data.optionFor(p.id)
      const mortgageType = MORTGAGE_TYPE_FOR_FAMILY[p.family]
      const newLender = chosenLender ? (chosenLender.shortName ?? chosenLender.name) : draft.lenderName
      // A name made from the program and lender ("FHA · Pennymac · Option B") follows the new pick; a name you typed stays.
      const oldAuto = autoName
      const name = draft.name.startsWith(oldAuto) ? `${p.name} · ${newLender ?? ''}${draft.name.slice(oldAuto.length)}` : draft.name
      setDraft((d) => ({ ...d, name, programOptionId: optionId, programName: p.name, lenderName: newLender, ...(mortgageType && { mortgageType }), feeRules: activeRules(data.templates, lenderId), feesGeneratedAt: nowIso() }))
      setPicked({ lenderId, programId: id, oldAuto: `${p.name} · ${newLender ?? ''}` })
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const lender = picked ? (draft.lenderName ?? null) : estimateLender({ ...estimate, ...draft })
  // The lender's structured clause (else its old one-line clause); the loan # goes on the file's Settlement card.
  const mortgagee = chosenLender ? mortgageeClause(null, lenderClause(chosenLender), null).text : null

  return (
    <div className="dense flex min-h-0 flex-col gap-2 xl:flex-1">
      {!scratch && <SendSavedPdf loan={loan} docId={pdf.sendingId} onClose={pdf.closeSend} />}

      {!selected && changed.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1 text-xs text-amber-900">
          <p className="mr-auto">
            <span className="font-semibold">Loan changed since this estimate was priced{estimate.pricedAt ? ` (${formatIsoDate(estimate.pricedAt.slice(0, 10))})` : ''}:</span> {changed.join(' · ')}
          </p>
          <Button size="xs" variant="outline" onClick={keepAsIs}>
            Keep as is
          </Button>
          <Button size="xs" className="bg-money text-white hover:bg-money/90" onClick={refreshFromCurrent}>
            <RefreshCwIcon />
            Refresh with current loan
          </Button>
        </div>
      )}

      <div className="grid shrink-0 grid-cols-2 overflow-hidden rounded-lg border bg-card sm:grid-cols-4 lg:grid-cols-7">
        <Tile label="Total loan" value={formatCurrency(f.totalLoanAmount)} hint={f.financedFee ? `incl. ${formatCurrency(f.financedFee)} financed` : purposeLabel(loan.purpose)} />
        <Tile label="Rate" value={formatPercent(f.ratePct)} hint={`${draft.termMonths ? draft.termMonths / 12 : '—'} yr · ${draft.pointsPct ? `${formatPercent(draft.pointsPct)} pts` : '0 pts'}`} />
        <Tile label="Monthly payment" value={formatCurrency(f.pitia)} hint={f.mi ? 'PITI + MI' : 'PITI'} money />
        <Tile label="Closing costs" value={formatCurrency(f.closingCosts)} hint="A–H" money />
        <Tile label={r.cash.label} value={formatCurrency(Math.abs(f.cashToClose))} hint="after credits" money />
        <Tile label="Funds left" value={scratch ? '—' : formatCurrency(f.fundsLeft)} hint={scratch ? 'no borrower yet' : f.reservesMonths != null ? `${f.reservesMonths} mo reserves` : 'no assets yet'} money={!scratch && f.fundsLeft >= 0} warn={!scratch && f.fundsLeft < 0} />
        <Tile label="DTI" value={f.dtiFront != null ? `${formatPercent(f.dtiFront, 1)} / ${formatPercent(f.dtiBack, 1)}` : '—'} hint={f.dtiFront != null ? '' : 'no income yet'} />
      </div>

      {/* Pricing: one short strip, not half the page (Connor, 2026-12-01). */}
      <section aria-label="Program and pricing" className="shrink-0 rounded-xl border bg-card px-2 py-1.5">
        <div className="grid grid-cols-2 gap-x-2 gap-y-1 sm:grid-cols-4 lg:grid-cols-8 xl:grid-cols-12">
          <Select label="Lender" value={lenderId} options={lenderOptions} onChange={pickLender} onClear={() => pickLender(null)} placeholder={draft.lenderName ?? (lenders.isLoading ? 'Loading…' : 'Pick a lender')} />
          <Select
            label="Program"
            value={programId}
            options={programOptions}
            onChange={(id) => void pickProgram(id)}
            onClear={() => void pickProgram(null)}
            placeholder={lenderId ? (programOptions.length ? 'Pick a program' : 'No programs for this lender') : (draft.programName ?? 'Pick a lender first')}
            span={2}
          />
          <Select label="Loan type" value={draft.mortgageType} options={MORTGAGE_TYPE_OPTIONS} onChange={set('mortgageType')} onClear={() => set('mortgageType')(null)} />
          <Select label="Term" value={draft.termMonths ? String(draft.termMonths) : null} options={TERM_OPTIONS} onChange={(v) => set('termMonths')(Number(v))} />
          <PercentInput label="Rate" value={draft.noteRate} onChange={set('noteRate')} required />
          <PercentInput
            label={showComp ? 'Points (cost for the rate)' : 'Points'}
            value={showComp ? rateCost(draft.pointsPct, comp) : draft.pointsPct}
            onChange={(v) => set('pointsPct')(showComp ? netPoints(v ?? 0, comp) : (v ?? 0))}
            readOnly={compPending}
            error={comps.isError ? 'Could not load your comp. Reload the page.' : undefined}
          />
          {showComp && (
            <>
              <Select label="Comp paid by" value={comp.paidBy} options={COMP_PAID_BY} onChange={(paidBy) => changeComp({ ...comp, paidBy })} />
              <PercentInput label="My comp (private)" value={comp.pct || null} onChange={(v) => changeComp({ ...comp, pct: Math.min(Math.max(v ?? 0, 0), 10) })} />
            </>
          )}
          <CurrencyInput label="Lender credit" value={draft.lenderCredit} onChange={(v) => set('lenderCredit')(v ?? 0)} />
          {isPurchase && <CurrencyInput label="Seller credit" value={draft.sellerCredits} onChange={set('sellerCredits')} placeholder={formatCurrency(facts.sellerCredits)} />}
          {isPurchase && <CurrencyInput label="Purchase price" value={draft.purchasePrice} onChange={(v) => setDraft((d) => ({ ...d, purchasePrice: v, ...(d.propertyValue === d.purchasePrice && { propertyValue: v }) }))} required />}
          {isPurchase ? (
            <>
              <PercentInput
                label="Down payment %"
                value={draft.purchasePrice && draft.loanAmount != null ? round(pct(draft.purchasePrice - draft.loanAmount, draft.purchasePrice) ?? 0, 3) : null}
                onChange={(v) => draft.purchasePrice && set('loanAmount')(round(draft.purchasePrice * (1 - (v ?? 0) / 100), 0))}
              />
              <CurrencyInput label="Down payment $" value={f.downPayment} onChange={(v) => draft.purchasePrice && set('loanAmount')(round(draft.purchasePrice - (v ?? 0), 2))} />
            </>
          ) : (
            <>
              <CurrencyInput label="Loan amount" value={draft.loanAmount} onChange={set('loanAmount')} required />
              <CurrencyInput label="Value" value={draft.propertyValue} onChange={set('propertyValue')} />
            </>
          )}
          <Input label={isPurchase ? 'Base loan / LTV' : 'LTV'} value={`${isPurchase ? `${formatCurrency(f.baseLoanAmount)} · ` : ''}${formatPercent(f.ltvPct, 2)}`} readOnly span={isPurchase ? 2 : 1} />
          <DateInput label={draft.estimatedFundingDate ? `Closing (${prepaidInterestDays(draft.estimatedFundingDate)} days int.)` : 'Closing / funding'} value={draft.estimatedFundingDate} onChange={set('estimatedFundingDate')} />
          {isPurchase && <CurrencyInput label="Earnest money" value={draft.earnestMoney} onChange={set('earnestMoney')} placeholder={formatCurrency(facts.earnestMoney)} />}
          <NumberInput label="Lock" suffix="days" value={draft.lockDays} onChange={set('lockDays')} maxDecimals={0} />
          <div className="flex items-end">
            <Button size="xs" variant="outline" className="h-7 w-full" aria-expanded={more} onClick={() => setMore((m) => !m)}>
              {more ? 'Less' : 'More'}
              {!more && extras > 0 && <span className="text-muted-foreground">({extras})</span>}
              <ChevronDownIcon className={cn('transition-transform', more && 'rotate-180')} />
            </Button>
          </div>
        {showComp && (
          <p className="col-span-full flex items-end gap-1 text-[0.68rem] leading-tight text-muted-foreground xl:col-span-4">
            <EyeOffIcon className="size-3 shrink-0" />
            <span className="line-clamp-2" title="Only the file's loan officer and Admin see your comp">
              {comp.paidBy === 'borrower'
                ? `Cost for the rate ${pointsPart(rateCost(draft.pointsPct, comp))} + my comp ${pointsPart(comp.pct)} = points the borrower sees ${pointsPart(draft.pointsPct)}`
                : `The borrower sees only the cost for the rate, ${pointsPart(rateCost(draft.pointsPct, comp))}. The lender pays my comp, ${formatCurrency(compAmount(comp, f.totalLoanAmount))}.`}
            </span>
          </p>
        )}
        </div>
        {more && (
          <div className="mt-1.5 space-y-1.5 border-t pt-1.5">
            <div className="grid grid-cols-2 gap-x-2 gap-y-1 sm:grid-cols-4 lg:grid-cols-8 xl:grid-cols-12">
              <Input label="Estimate name" value={draft.name} onChange={set('name')} required span={2} />
              {!scratch && <Select label="Property" value={draft.propertyId} options={data.properties.map((p) => ({ value: p.id, label: p.addressLine }))} onChange={set('propertyId')} onClear={() => set('propertyId')(null)} placeholder="No property (TBD)" span={2} />}
              {isPurchase && <CurrencyInput label="Appraised value" value={draft.propertyValue} onChange={set('propertyValue')} placeholder="The price" />}
              <DateInput label="Quote date" value={draft.quoteDate} onChange={set('quoteDate')} />
              <Input label="Gifts (1003)" value={formatCurrency(round(facts.assets.filter((a) => a.type === 'gift_cash' || a.type === 'grant').reduce((s, a) => s + a.amount, 0)))} readOnly />
              <div className="flex items-end">
                <ToggleChip label="Interest only" pressed={draft.interestOnly} onChange={set('interestOnly')} />
              </div>
              <TextArea label="Notes" value={draft.notes ?? ''} onChange={(v) => set('notes')(v || null)} rows={1} span={4} />
            </div>
            {isPurchase && draft.dpa !== undefined && <DpaFields value={draft.dpa ?? null} onChange={(dpa) => setDraft((d) => ({ ...d, dpa }))} monthly={r.dpaMonthly} cltvPct={r.cltvPct} />}
            {mortgagee && (
              <p className="text-xs">
                <span className="font-semibold">Mortgagee clause ({lender}):</span> {mortgagee.replace(/\s*\n\s*/g, ', ')}
              </p>
            )}
          </div>
        )}
      </section>

      <div className="grid min-h-0 grid-cols-1 gap-2 lg:grid-cols-2 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_18rem_16rem] xl:grid-rows-[minmax(0,1fr)] 2xl:grid-cols-[minmax(0,1fr)_20rem_18rem]">
        <div className="flex min-h-0 flex-col lg:col-span-2 xl:col-span-1">
          <ReviewFees<EstimateDraft>
            title="Fees"
            description={`Built from ${[purposeLabel(loan.purpose), draft.mortgageType?.toUpperCase().replace('_RURAL', ''), facts.property?.county ? `${facts.property.county} County${facts.property.state ? `, ${facts.property.state}` : ''}` : null, isPurchase && draft.purchasePrice ? `price ${formatCurrency(draft.purchasePrice)}` : null, `base loan ${formatCurrency(f.baseLoanAmount)}`, lender, draft.estimatedFundingDate ? `funds ${formatIsoDate(draft.estimatedFundingDate)}` : null].filter(Boolean).join(' · ')}`}
            action={
              <>
                <Button size="xs" variant="ghost" onClick={resetAll} disabled={!overrides.length} title="Remove every fee edit">
                  <RotateCcwIcon />
                  Reset{overrides.length ? ` (${overrides.length})` : ''}
                </Button>
                <Button size="xs" variant="outline" onClick={regenerate} title="Build the fees again from the fee list (your edits stay)">
                  <SparklesIcon />
                  Regenerate
                </Button>
              </>
            }
            purpose={loan.purpose}
            draft={draft}
            setDraft={setDraft}
            sources={new Map(r.priced.lines.filter((l) => l.source).map((l) => [l.key, l.source!]))}
            onSaveFee={saveFee}
            onResetFee={resetFee}
            lines={r.priced.lines}
            totals={r.priced.totals}
            overrides={overrides}
            closingCosts={r.priced.closingCosts}
            lenderCredit={r.lenderCredit}
            totalLoanAmount={f.totalLoanAmount}
            noFeeList={data.noFeeList && !draft.feeRules?.length}
          />
        </div>

        <section aria-label="Monthly payment" className="min-h-0 overflow-y-auto rounded-xl border bg-card px-2.5 py-1">
          <h3 className="py-0.5 text-sm font-semibold">Monthly payment</h3>
          <dl className="divide-y text-[0.8rem]">
            <PayLine label="Principal & interest" value={f.principalAndInterest} />
            <PayLine label={`Taxes${facts.property?.county ? ` · ${facts.property.county} Co.` : ''}`} value={f.taxes} wide>
              <AmountOrPct label="Property taxes" value={draft.taxesValue} factor={draft.taxesFactor} monthly={f.taxes} base={draft.propertyValue ?? draft.purchasePrice} onChange={(value, factor) => setDraft((d) => ({ ...d, taxesValue: value, taxesFactor: factor }))} />
            </PayLine>
            <PayLine label="Insurance" value={f.hoi} wide>
              <AmountOrPct label="Insurance" value={draft.insuranceValue} factor={draft.insuranceFactor} monthly={f.hoi} base={draft.propertyValue ?? draft.purchasePrice} onChange={(value, factor) => setDraft((d) => ({ ...d, insuranceValue: value, insuranceFactor: factor }))} />
            </PayLine>
            <PayLine label="Mortgage ins." value={f.mi}>
              {draft.monthlyMi == null ? (
                <button type="button" className="w-full text-right text-xs text-primary hover:underline" title="Calculated. Click to type your own." onClick={() => set('monthlyMi')(f.mi)}>
                  Calculated
                </button>
              ) : (
                <div className="flex items-center gap-0.5">
                  <CurrencyInput label="Mortgage insurance per month" hideLabel value={draft.monthlyMi} onChange={(v) => set('monthlyMi')(v ?? 0)} />
                  <Button size="icon-xs" variant="ghost" title="Back to calculated" onClick={() => set('monthlyMi')(null)}>
                    <RotateCcwIcon />
                  </Button>
                </div>
              )}
            </PayLine>
            <PayLine label="HOA" value={f.hoa}>
              <CurrencyInput label="HOA per month" hideLabel value={draft.monthlyHoa} onChange={set('monthlyHoa')} placeholder="/ month" />
            </PayLine>
            {r.dpaMonthly > 0 && <PayLine label="DPA payment" value={r.dpaMonthly} />}
            <PayLine label={draft.otherPaymentLabel || 'Other'} value={round(f.otherMonthly - r.dpaMonthly)}>
              <CurrencyInput label="Other per month" hideLabel value={draft.otherPaymentMonthly} onChange={set('otherPaymentMonthly')} placeholder="/ month" />
            </PayLine>
          </dl>
          <PaymentBar parts={[f.principalAndInterest, f.taxes + f.hoi, f.mi, f.hoa + f.otherMonthly]} />
          <div className="mt-1 flex items-baseline justify-between border-t pt-1">
            <span className="text-sm font-semibold">Total</span>
            <span className="text-base font-semibold text-money tabular-nums">{formatCurrency(f.pitia)}</span>
          </div>
          <p className="mt-1 text-[0.7rem] text-muted-foreground">
            {estimate.pricedAt ? `Priced ${formatIsoDate(estimate.pricedAt.slice(0, 10))}. ` : ''}
            {scratch ? 'Not on a file yet: use Save to borrower to keep it.' : selected ? 'Selected for file: changes here update the file, and changes there update this.' : 'Draft: the file changes only when you select it.'}
          </p>
        </section>

        <section aria-label="Cash to close" className="flex min-h-0 flex-col rounded-xl border bg-card px-2.5 py-1">
          <div className="flex items-center justify-between gap-2 py-0.5">
            <h3 className="text-sm font-semibold">Cash to close</h3>
            <Button size="xs" onClick={savePdf} disabled={pdf.saving || !pdf.ready} title="The estimate PDF, with these numbers">
              <FileTextIcon />
              {pdf.saving ? 'Making…' : 'PDF'}
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <dl className="text-[0.8rem]">
              {isPurchase ? <Line label={`Down payment (${formatPercent(draft.purchasePrice ? pct(f.downPayment, draft.purchasePrice) : null, 2)})`} value={f.downPayment} /> : <Line label="Mortgage payoffs" value={r.cash.mortgagePayoffs} />}
              <Line label="Closing costs" value={r.cash.closingCosts} />
              {r.cash.debtsPaidAtClosing > 0 && <Line label="Debts paid at closing" value={r.cash.debtsPaidAtClosing} />}
              {!isPurchase && <Line label="New loan" value={-r.cash.loanProceeds} />}
              {r.cash.sellerCredits > 0 && <Line label="Seller credit" value={-r.cash.sellerCredits} />}
              {r.cash.lenderCredit > 0 && <Line label="Lender credit" value={-r.cash.lenderCredit} />}
              {r.cash.earnestMoney > 0 && <Line label="Earnest money" value={-r.cash.earnestMoney} />}
              {r.dpaAmount > 0 && <Line label={draft.dpa?.kind === 'gift' ? 'Gift / grant' : 'Down payment assistance'} value={-r.dpaAmount} />}
              {r.cash.otherCredits - r.dpaAmount > 0 && <Line label="Gift of equity / other credits" value={-round(r.cash.otherCredits - r.dpaAmount)} />}
            </dl>
            <div className="mt-1 flex items-baseline justify-between border-t pt-1">
              <span className="text-sm font-semibold">{r.cash.label}</span>
              <span className="text-base font-semibold text-money tabular-nums">{formatCurrency(Math.abs(r.cash.cashToClose))}</span>
            </div>
            {/* No borrower yet: no assets to compare with. */}
            {!scratch && <dl className="mt-1 text-[0.8rem]">
              <Line label="Available funds" value={f.availableFunds} title={facts.assets.filter((a) => a.type !== 'earnest_money').map((a) => `${a.type.replace(/_/g, ' ')} ${formatCurrency(a.amount)}`).join(' · ') || 'No assets on the 1003 yet'} />
              <div className="flex justify-between leading-6">
                <dt>Left after closing</dt>
                <dd className={cn('font-semibold tabular-nums', f.fundsLeft < 0 ? 'text-destructive' : 'text-nurture')}>
                  {formatCurrency(f.fundsLeft)}
                  {f.reservesMonths != null && ` · ${f.reservesMonths} mo`}
                </dd>
              </div>
              {r.cash.fromOwnFunds !== Math.max(r.cash.cashToClose, 0) && <Line label="Own funds, after gifts" value={r.cash.fromOwnFunds} />}
            </dl>}
            {data.application.liabilities.some((l) => l.unpaidBalance) && (
              <div className="mt-1 border-t pt-1">
                <p className="text-[0.7rem] text-muted-foreground" title="Paying off a debt changes it on the 1003, so every estimate on this file uses it.">
                  Debts to pay off (changes the 1003)
                </p>
                {data.application.liabilities
                  .filter((l) => l.unpaidBalance)
                  .map((l) => {
                    const on = facts.debts.find((d) => d.id === l.id)?.toBePaidOff ?? l.toBePaidOff
                    return (
                      <div key={l.id} className="flex items-center gap-1.5 py-0.5 text-xs">
                        <span className="min-w-0 flex-1 truncate" title={on ? `Paid at closing: ${formatCurrency(l.monthlyPayment)}/mo out of DTI` : `${formatCurrency(l.monthlyPayment)}/mo counts in DTI`}>
                          {l.creditorName ?? 'Debt'} · {formatCurrency(l.unpaidBalance)}
                        </span>
                        <ToggleChip className="h-6 px-2" label={on ? 'Paying off' : 'Pay off'} pressed={on} onChange={(v) => togglePayoff(l.id, v)} />
                      </div>
                    )
                  })}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

function Tile({ label, value, hint, money, warn }: { label: string; value: string; hint?: string; money?: boolean; warn?: boolean }) {
  return (
    <div className="border-r px-2.5 py-0.5 last:border-r-0">
      <p className="truncate text-[0.65rem] text-muted-foreground">
        <span className="font-semibold">{label}</span>
        {hint && ` · ${hint}`}
      </p>
      <p className={cn('text-[0.95rem] leading-tight font-semibold tabular-nums', money && 'text-money', warn && 'text-destructive')}>{value}</p>
    </div>
  )
}

/**
 * Taxes or insurance typed as $ a year or as a % of the value (Connor,
 * 2026-11-23). A percent follows the price or value when it changes; the
 * switch converts what's there so the payment doesn't jump.
 */
function AmountOrPct({ label, value, factor, monthly, base, onChange }: { label: string; value: number | null; factor: Factor; monthly: number; base: number | null; onChange: (value: number | null, factor: Factor) => void }) {
  const isPct = factor === 'pct_of_value'
  const toPct = () => onChange(base ? round(((monthly * 12) / base) * 100, 3) : null, 'pct_of_value')
  const toAnnual = () => onChange(round(monthly * 12), 'annual')
  return (
    <div className="flex items-center gap-1">
      <div className="flex shrink-0 rounded-md bg-muted p-0.5 text-xs" role="group" aria-label={`${label} as dollars or percent`}>
        <button type="button" aria-pressed={!isPct} onClick={() => isPct && toAnnual()} className={cn('rounded px-1.5 py-0.5', !isPct ? 'bg-card font-semibold shadow-sm' : 'text-muted-foreground')}>
          $
        </button>
        <button type="button" aria-pressed={isPct} disabled={!base} title={base ? undefined : 'Add the price or value first'} onClick={() => !isPct && toPct()} className={cn('rounded px-1.5 py-0.5 disabled:opacity-50', isPct ? 'bg-card font-semibold shadow-sm' : 'text-muted-foreground')}>
          %
        </button>
      </div>
      {isPct ? (
        <PercentInput label={`${label} as % of value per year`} hideLabel value={value} onChange={(v) => onChange(v, 'pct_of_value')} placeholder="% / yr" />
      ) : (
        <CurrencyInput label={`${label} per year`} hideLabel value={factor === 'annual' ? value : round(monthly * 12)} onChange={(v) => onChange(v, 'annual')} placeholder="per year" />
      )}
    </div>
  )
}

function PayLine({ label, value, wide, children }: { label: string; value: number; wide?: boolean; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-7.5 items-center gap-1.5">
      <dt className="min-w-0 flex-1 truncate" title={label}>
        {label}
      </dt>
      {children && <dd className={cn('shrink-0', wide ? 'w-32' : 'w-24')}>{children}</dd>}
      <dd className="w-[4.6rem] shrink-0 text-right font-semibold tabular-nums">{value ? formatCurrency(value) : '—'}</dd>
    </div>
  )
}

function Line({ label, value, title }: { label: string; value: number; title?: string }) {
  return (
    <div className="flex justify-between gap-2 leading-6" title={title}>
      <dt className="truncate">{label}</dt>
      <dd className={cn('font-semibold tabular-nums', value < 0 && 'text-nurture')}>{value < 0 ? `−${formatCurrency(-value)}` : formatCurrency(value)}</dd>
    </div>
  )
}

const BAR_COLORS = ['bg-primary', 'bg-money', 'bg-sky-300', 'bg-nurture']

function PaymentBar({ parts }: { parts: number[] }) {
  const total = parts.reduce((s, x) => s + x, 0)
  if (total <= 0) return null
  return (
    <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
      {parts.map((p, i) => (p > 0 ? <div key={i} className={BAR_COLORS[i]} style={{ width: `${(p / total) * 100}%` }} /> : null))}
    </div>
  )
}

/** After a save: keep what was typed meanwhile, take the saved results and the fee rules and facts frozen on the first save. */
function withSaved(d: EstimateDraft, ready: EstimateDraft): EstimateDraft {
  return { ...d, figures: ready.figures, pricedAt: ready.pricedAt, feeRules: d.feeRules ?? ready.feeRules, loanSnapshot: d.loanSnapshot ?? ready.loanSnapshot, feesGeneratedAt: d.feesGeneratedAt ?? ready.feesGeneratedAt }
}
