import { useCallback, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ArchiveIcon, ArrowLeftRightIcon, CheckIcon, ChevronDownIcon, CopyIcon, ListIcon, ListChecksIcon, MoreHorizontalIcon, PencilIcon, PlusIcon, Share2Icon, SlidersHorizontalIcon, SparklesIcon, UserPlusIcon, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Card, EmptyState, Input } from '@/components/shared'
import { keys } from '@/lib/api/client'
import { saveEstimatesToLoan } from '@/lib/api/estimateCopy'
import { loanFeesKey } from '@/lib/api/estimates'
import { fetchEstimateComp, useSaveEstimateComp } from '@/lib/api/estimateComp'
import type { LoanProfile, PipelineLoan } from '@/lib/api/types'
import { nowIso } from '@/lib/dates'
import { ESTIMATE_DEFAULTS, estimateName, estimateStatus, type Estimate } from '@/lib/estimates/estimate'
import { isSavedComparison, MAX_COMPARED, notReady, optionLabel, purposeFits } from '@/lib/estimates/saved'
import { formatCurrency, formatPercent } from '@/lib/format'
import { fullName } from '@/lib/pipeline/helpers'
import { purposeLabel } from '@/lib/pipeline/stages'
import { scenarioFrom } from '@/lib/pricing/scenario'
import { BuildEstimates } from './BuildEstimates'
import { MatchLenders } from './MatchLenders'
import { downPayment } from '@/lib/products/scenarioForm'
import type { Scenario } from '@/lib/products/types'
import { ChangeForAllDialog } from './ChangeForAllDialog'
import { CompareEstimates } from './CompareEstimates'
import { EstimateEditor, type SaveState } from './EstimateEditor'
import { PickBorrowerDialog } from './PickBorrowerDialog'
import { SavedEstimates, StatusBadge } from './SavedEstimates'
import { SelectDialog } from './SelectDialog'
import { ShareEstimatesDialog } from './ShareEstimatesDialog'
import { FEATURES } from '@/lib/features'
import { SharedEstimatesCard } from './SharedEstimatesCard'
import { draftOf, useEstimateData, type EstimateData } from './useEstimateData'
import { useSelectEstimate } from './useSelectEstimate'
import { useEstimatePdf } from './useEstimatePdf'
import { SendSavedPdf } from '@/components/messages/SendDocumentDialog'

type View = 'estimate' | 'list' | 'build' | 'match'

/** A borrower's estimates on the Estimates page. */
export function FileEstimates({ loan, mode }: { loan: LoanProfile; mode: 'estimate' | 'compare' }) {
  const data = useEstimateData(loan)
  if (data.loading) return <p className="py-12 text-center text-sm text-muted-foreground">Loading…</p>
  if (data.error) return <p className="py-12 text-center text-sm text-destructive">{data.error.message.includes('program_option_id') || data.error.message.includes('archived_at') ? 'Run the estimates script (20261217000000_estimates.sql) in Supabase to use Estimates.' : data.error.message}</p>
  return <EstimateWorkspace loan={loan} data={data} mode={mode} />
}

/**
 * The Estimate and Comparison modes: every estimate here, one open at a time
 * or up to 3 side by side. On a borrower's file it also has the one Selected
 * for the file; with no borrower yet (the loan's id is blank) it holds the
 * unsaved ones, and `onSaved` takes them off once they're on a file.
 */
export function EstimateWorkspace({ loan, data, mode, onSaved }: { loan: LoanProfile; data: EstimateData; mode: 'estimate' | 'compare'; onSaved?: (ids: string[]) => void }) {
  const scratch = !loan.id
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const saveComp = useSaveEstimateComp(loan.id, loan.organizationId)
  const selectEstimate = useSelectEstimate(loan, data)
  const pdf = useEstimatePdf(loan, data)
  const [params, setParams] = useSearchParams()
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [selecting, setSelecting] = useState<Estimate | null>(null)
  const [renaming, setRenaming] = useState<Estimate | null>(null)
  const [changingAll, setChangingAll] = useState(false)
  const [savingTo, setSavingTo] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const onSaveState = useCallback((s: SaveState) => setSaveState(s), [])
  const readOnly = loan.stage === 'closed'
  const isPurchase = loan.purpose === 'purchase'

  const setParam = (changes: Record<string, string | null>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v)
        else next.delete(k)
        return next
      },
      { replace: true },
    )

  const selectedId = loan.details.pricingScenarioId
  const all = data.list
  const active = all.filter((e) => !e.archivedAt)
  const selectedEstimate = all.find((e) => e.id === selectedId) ?? null
  const wanted = params.get('estimate') ?? params.get('scenario')
  const requested = params.get('view') as View | null
  const open = all.find((e) => e.id === wanted) ?? selectedEstimate ?? active.at(-1) ?? null
  const view: View = requested ?? (readOnly ? 'list' : open ? 'estimate' : 'list')
  const comparing = mode === 'compare' && view !== 'build' && view !== 'match'
  const openEstimate = (id: string) => setParam({ mode: null, options: null, estimate: id, view: null })
  // Comparison: the options asked for, else the file's selected estimate and the newest ones.
  const asked = (params.get('options') ?? '').split(',').filter(Boolean)
  const byId = asked.map((id) => active.find((e) => e.id === id)).filter((e): e is Estimate => !!e)
  const picks = (byId.length ? byId : [...active].sort((a, b) => Number(b.id === selectedId) - Number(a.id === selectedId) || b.createdAt.localeCompare(a.createdAt))).slice(0, MAX_COMPARED)
  const setPicks = (ids: string[]) => setParam({ mode: 'compare', view: null, options: ids.slice(0, MAX_COMPARED).join(',') || null })
  const show = (v: View | null) => setParam({ view: v })

  const run = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work()
      await data.refresh()
      toast.success(done)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const newBlank = () =>
    run(async () => {
      const subject = data.properties.find((p) => p.id === loan.details.subjectPropertyId) ?? null
      const base = scenarioFrom(loan, subject, estimateName('New estimate', all.map((e) => e.name)), data.properties)
      const created = await data.create({ ...base, ...ESTIMATE_DEFAULTS, ...(scratch && { dpa: null }) })
      openEstimate(created.id)
    }, 'Started a new estimate')
  /** A copy isn't part of a saved comparison until it's saved in one. */
  const copyOf = async (e: Estimate) => {
    const created = await data.create({ ...draftOf(e), name: estimateName(`${e.name} copy`, all.map((x) => x.name)), archivedAt: null, fromLoanId: null, loanSnapshot: e.loanSnapshot && { ...e.loanSnapshot, comparisonId: undefined } }, data.feesOf(e.id))
    // Your comp goes with the copy (nothing comes back for anyone but the LO and Admin).
    const comp = scratch ? undefined : (await fetchEstimateComp(loan.id))?.get(e.id)
    if (comp) await saveComp(created.id, comp)
    return created
  }
  const duplicate = (e: Estimate) => run(async () => openEstimate((await copyOf(e)).id), `Duplicated "${e.name}"`)
  /** Another option in the comparison, starting as a copy of the last one. */
  const addOption = () =>
    run(async () => {
      const from = picks.at(-1)
      if (!from) return
      setPicks([...picks.map((e) => e.id), (await copyOf(from)).id])
    }, 'Added an option. Change its rate here, or open it to change the program.')
  /** The options on show, kept on the file as one comparison. */
  const saveComparison = () =>
    run(async () => {
      const comparisonId = crypto.randomUUID()
      for (const e of picks) await data.update(e.id, { loanSnapshot: { ...(e.loanSnapshot ?? { facts: data.factsFor(e.propertyId) }), comparisonId } })
    }, "Saved the comparison on this borrower's file")
  const archive = (e: Estimate) => {
    if (e.id === selectedId) return toast.error('This one is Selected for the file. Select another estimate first, then archive it.')
    run(() => data.update(e.id, { archivedAt: nowIso() }), `Archived "${e.name}". Show archived to restore it.`)
    setChecked((c) => new Set([...c].filter((x) => x !== e.id)))
  }
  const restore = (e: Estimate) => run(() => data.update(e.id, { archivedAt: null }), `Restored "${e.name}"`)
  const check = (id: string, on: boolean) => setChecked((c) => (on ? new Set([...c, id]) : new Set([...c].filter((x) => x !== id))))
  const checkedList = active.filter((e) => checked.has(e.id))

  // "Save to borrower": the options being compared, the open estimate, or the checked ones in the list.
  const toSave = comparing ? picks : view === 'estimate' && open ? [open] : view === 'list' ? checkedList : []
  const startSaving = () => {
    const problem = toSave.map(notReady).find(Boolean)
    if (problem) return toast.error(problem)
    setSavingTo(true)
  }
  const saveTo = async (target: PipelineLoan) => {
    const { saved, error } = await saveEstimatesToLoan(target.id, toSave, data, { fromFile: !scratch, comparison: comparing })
    const name = fullName(target.borrower)
    await Promise.all([keys.pricingScenarios(target.id), loanFeesKey(target.id), keys.programOptions(target.id)].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
    if (error) toast.error(`${saved.length ? `Saved ${saved.length} of ${toSave.length} to ${name}'s file. ` : ''}Couldn't save${saved.length ? ' the rest' : ''}: ${error.message}`)
    else toast.success(`Saved to ${name}'s file`, { action: { label: 'Open file', onClick: () => navigate(`/loans/${target.id}`) } })
    if (!saved.length) return
    setSavingTo(false)
    const ids = saved.map((s) => s.id)
    navigate(ids.length > 1 ? `/estimates?mode=compare&loan=${target.id}&options=${ids.join(',')}` : `/estimates?loan=${target.id}&estimate=${ids[0]}`)
    onSaved?.(saved.map((s) => s.from))
  }

  const menu = (e: Estimate) => (
    <DropdownMenuContent align="start">
      <DropdownMenuItem onSelect={() => openEstimate(e.id)}>Open</DropdownMenuItem>
      {!readOnly && (
        <>
          <DropdownMenuItem onSelect={() => duplicate(e)}>
            <CopyIcon />
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setRenaming(e)}>
            <PencilIcon />
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => archive(e)} disabled={e.id === selectedId}>
            <ArchiveIcon />
            Archive
          </DropdownMenuItem>
          {!scratch && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setSelecting(e)} disabled={e.id === selectedId}>
                <CheckIcon />
                {e.id === selectedId ? 'Selected for this file' : 'Select for this file'}
              </DropdownMenuItem>
            </>
          )}
        </>
      )}
    </DropdownMenuContent>
  )

  const header = (
    <div className="ml-auto flex flex-wrap items-center gap-1.5">
      {!comparing && view === 'estimate' && open && !readOnly && <SaveIndicator state={saveState} scratch={scratch} />}
      {!scratch && !readOnly && (
        <Button size="xs" variant="outline" onClick={() => show('match')} title="Check every program in your lender catalog against this file">
          <ListChecksIcon />
          Match lenders
        </Button>
      )}
      {!readOnly && (
        <Button size="xs" className="bg-money text-white hover:bg-money/90" onClick={() => show('build')}>
          <SparklesIcon />
          Build estimates
        </Button>
      )}
      {!comparing && (
        <Button size="xs" variant="outline" onClick={() => setPicks(checkedList.map((e) => e.id))} disabled={active.length < 1} title={`Compare up to ${MAX_COMPARED} side by side`}>
          <ArrowLeftRightIcon />
          {checkedList.length > 1 ? `Compare checked (${Math.min(checkedList.length, MAX_COMPARED)})` : <span className="hidden 2xl:inline">Compare</span>}
        </Button>
      )}
      {!readOnly && (
        <Button size="xs" variant="outline" onClick={() => setChangingAll(true)} disabled={active.length < 1} title="Change one field on several estimates">
          <SlidersHorizontalIcon />
          <span className="hidden 2xl:inline">Change for all</span>
        </Button>
      )}
      {FEATURES.estimateShares && !readOnly && (
        <Button size="xs" variant="outline" onClick={() => setSharing(true)} disabled={active.length < 1}>
          <Share2Icon />
          {checkedList.length ? `Share selected (${checkedList.length})` : 'Share…'}
        </Button>
      )}
      {!scratch && !comparing && view === 'estimate' && open && !readOnly && (
        <>
          {open.id === selectedId ? (
            <span className="inline-flex h-6 items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 text-xs font-medium text-emerald-700">
              <CheckIcon className="size-3.5" />
              Selected for file
            </span>
          ) : (
            <Button size="xs" className="bg-nurture text-white hover:bg-nurture/90" onClick={() => setSelecting(open)}>
              Select for this file
            </Button>
          )}
        </>
      )}
      {!scratch && comparing && !readOnly && picks.length > 1 && (
        <Button size="xs" className="bg-nurture text-white hover:bg-nurture/90" disabled={isSavedComparison(picks, all)} onClick={() => void saveComparison()} title="Keep these together in the file's saved estimates">
          <CheckIcon />
          {isSavedComparison(picks, all) ? 'Comparison saved' : 'Save comparison'}
        </Button>
      )}
      {/* Waits for the autosave, so what's copied is what's on screen. */}
      <Button size="xs" variant={scratch ? 'default' : 'outline'} onClick={startSaving} disabled={!toSave.length || (!comparing && view === 'estimate' && !readOnly && saveState !== 'saved')} title={scratch ? "Put this on a borrower's file" : "Put a copy on another borrower's file"}>
        <UserPlusIcon />
        {scratch ? 'Save to borrower' : 'Save to another borrower'}
      </Button>
    </div>
  )

  // One estimate selector: the open estimate, a list of all of them, and New.
  const shownEstimate = view === 'estimate' ? open : null
  const chips = (
    <div className="flex min-w-0 items-center gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="flex min-w-0 items-center gap-1.5 rounded-lg border bg-card px-2 py-1 text-left shadow-soft hover:bg-muted/50" aria-label="Pick an estimate">
            {shownEstimate ? (
              <>
                <span className="truncate text-xs font-semibold">{shownEstimate.name}</span>
                <StatusBadge status={estimateStatus(shownEstimate, selectedId)} />
                <span className="hidden text-[0.7rem] text-muted-foreground tabular-nums 2xl:inline">
                  {formatPercent(data.figuresOf(shownEstimate).ratePct)} · {formatCurrency(data.figuresOf(shownEstimate).pitia)}
                </span>
              </>
            ) : (
              <span className="text-xs font-semibold">{view === 'list' ? 'Saved estimates' : 'Pick an estimate'}</span>
            )}
            <span className="text-[0.7rem] text-muted-foreground tabular-nums">({active.length})</span>
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-96">
          {active.map((e) => {
            const f = data.figuresOf(e)
            return (
              <DropdownMenuItem key={e.id} onSelect={() => openEstimate(e.id)} className={cn(shownEstimate?.id === e.id && 'bg-muted')}>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate font-medium">{e.name}</span>
                    <StatusBadge status={estimateStatus(e, selectedId)} />
                  </span>
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {formatPercent(f.ratePct)} · {formatCurrency(f.pitia)}/mo · {formatCurrency(Math.abs(f.cashToClose))} to close
                  </span>
                </span>
              </DropdownMenuItem>
            )
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => show(view === 'list' ? null : 'list')}>
            <ListIcon />
            {view === 'list' ? 'Back to the estimate' : `Saved estimates (${all.length})${all.some((e) => e.archivedAt) ? ' · Show archived' : ''}`}
          </DropdownMenuItem>
          {!readOnly && (
            <>
              <DropdownMenuItem onSelect={() => show('build')}>
                <SparklesIcon />
                Build estimates (several programs)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={newBlank}>
                <PlusIcon />
                {scratch ? 'One blank estimate' : 'One estimate from the loan'}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {shownEstimate && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`${shownEstimate.name} menu`} title="Open, duplicate, rename, archive, select">
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          {menu(shownEstimate)}
        </DropdownMenu>
      )}
    </div>
  )

  // Comparison: which options are on show.
  const others = active.filter((e) => !picks.includes(e))
  const optionPicker = (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      {picks.map((e) => (
        <span key={e.id} className="inline-flex max-w-56 items-center gap-1 rounded-lg border bg-card py-0.5 pr-0.5 pl-2 text-xs font-medium">
          <span className="truncate" title={optionLabel(e)}>
            {e.name}
          </span>
          {picks.length > 1 && (
            <Button size="icon-xs" variant="ghost" aria-label={`Take ${e.name} out of the comparison`} onClick={() => setPicks(picks.filter((x) => x !== e).map((x) => x.id))}>
              <XIcon />
            </Button>
          )}
        </span>
      ))}
      {picks.length < MAX_COMPARED && (!readOnly || others.length > 0) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="xs" variant="outline">
              <PlusIcon />
              Add option
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-80">
            {others.map((e) => (
              <DropdownMenuItem key={e.id} onSelect={() => setPicks([...picks, e].map((x) => x.id))}>
                <span className="min-w-0 flex-1 truncate">{e.name}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{formatPercent(data.figuresOf(e).ratePct)}</span>
              </DropdownMenuItem>
            ))}
            {!readOnly && (
              <>
                {others.length > 0 && <DropdownMenuSeparator />}
                {picks.length > 0 && (
                  <DropdownMenuItem onSelect={() => void addOption()}>
                    <CopyIcon />
                    Copy of &quot;{picks.at(-1)!.name}&quot;
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => show('build')}>
                  <SparklesIcon />
                  Build from your programs
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )

  let body: React.ReactNode
  if (view === 'match') body = <MatchLenders loan={loan} data={data} onClose={() => show(null)} onCreate={(ids, s) => setParam({ view: 'build', programs: ids.join(','), ...matchedDeal(s) })} />
  else if (view === 'build') body = <BuildEstimates loan={loan} data={data} onClose={() => setParam({ view: null, programs: null, price: null, down: null, property: null })} onCreated={(ids) => (setChecked(new Set(ids)), setParam({ ...(mode === 'compare' ? { view: null, options: [...(asked.length ? picks.map((e) => e.id) : []), ...ids].slice(-MAX_COMPARED).join(',') } : { view: 'list', estimate: ids[0] ?? null }), programs: null, price: null, down: null, property: null }))} />
  else if (comparing && picks.length)
    body = (
      <CompareEstimates
        loan={loan}
        data={data}
        estimates={picks}
        selectedId={selectedId}
        readOnly={readOnly}
        onOpen={openEstimate}
        onDuplicate={duplicate}
        onSelect={setSelecting}
        onChangeForAll={() => setChangingAll(true)}
      />
    )
  else if (view === 'list' || !open)
    body = all.length ? (
      <SavedEstimates estimates={all} selectedId={selectedId} figuresOf={data.figuresOf} checked={checked} onCheck={check} onOpen={openEstimate} onSelect={setSelecting} onRestore={restore} isPurchase={isPurchase} readOnly={readOnly} scratch={scratch} onPdf={(e) => void pdf.save(e)} />
    ) : (
      <Card>
        <EmptyState
          title="No estimates yet"
          description="Pick several programs and get a full estimate for each one at once: payment, Smart Fees, cash to close and DTI. Then tweak each one and select one for the file."
          action={
            !readOnly && (
              <div className="flex gap-2">
                <Button className="bg-money text-white hover:bg-money/90" onClick={() => show('build')}>
                  <SparklesIcon />
                  Build estimates
                </Button>
                <Button variant="outline" onClick={newBlank}>
                  {scratch ? 'One blank estimate' : 'One from the loan'}
                </Button>
              </div>
            )
          }
        />
      </Card>
    )
  else
    body = (
      <EstimateEditor
        key={open.id}
        loan={loan}
        estimate={open}
        data={data}
        selected={open.id === selectedId}
        onSelect={(e, opts) =>
          selectEstimate(e, opts).then(
            () => void (opts?.quiet || toast.success('The file is updated')),
            (err: Error) => void toast.error(err.message),
          )
        }
        onOpen={openEstimate}
        onSaveState={onSaveState}
      />
    )

  return (
    // One screen on a computer: the open estimate fits it, and every other view scrolls inside.
    <div className="flex min-h-0 flex-col gap-2 xl:flex-1">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1">
        {view !== 'build' && view !== 'match' && (comparing ? optionPicker : chips)}
        {header}
      </div>
      {view === 'estimate' && open && !comparing ? (
        body
      ) : (
        <div className="min-h-0 space-y-3 xl:flex-1 xl:overflow-y-auto">
          {body}
          {FEATURES.estimateShares && view !== 'build' && view !== 'match' && <SharedEstimatesCard loanId={loan.id} readOnly={readOnly} />}
        </div>
      )}
      {FEATURES.estimateShares && view === 'estimate' && open && <SharedEstimatesCard loanId={loan.id} readOnly={readOnly} folded />}
      {!scratch && <SendSavedPdf loan={loan} docId={pdf.sendingId} onClose={pdf.closeSend} />}
      {selecting && <SelectDialog estimate={selecting} current={selectedEstimate} isPurchase={isPurchase} onSelect={selectEstimate} onClose={() => setSelecting(null)} />}
      {renaming && <RenameDialog estimate={renaming} onSave={(name) => run(() => data.update(renaming.id, { name }), 'Renamed')} onClose={() => setRenaming(null)} />}
      {savingTo && (
        <PickBorrowerDialog
          title="Save to borrower"
          description={`Saves ${toSave.length > 1 ? `these ${toSave.length} options` : `"${toSave[0]?.name ?? ''}"`} on the file you pick, priced with that borrower's income, debts and assets. Nothing else on the file changes.`}
          exceptId={loan.id || null}
          blocked={(l) => (purposeFits(loan.purpose, l.purpose) ? null : `This is a ${purposeLabel(l.purpose)} file; the estimate is a ${purposeLabel(loan.purpose)}`)}
          onPick={saveTo}
          onClose={() => setSavingTo(false)}
        />
      )}
      {sharing && <ShareEstimatesDialog loan={loan} data={data} pdf={pdf} estimates={active} initial={checkedList.length ? checkedList.map((e) => e.id) : [open?.id ?? active[0]?.id].filter((x): x is string => !!x)} onClose={() => setSharing(false)} />}
      {changingAll && (
        <ChangeForAllDialog
          data={data}
          estimates={active}
          initial={checkedList.length ? checkedList.map((e) => e.id) : active.map((e) => e.id)}
          selectedId={selectedId}
          onSelectAgain={selectEstimate}
          onClose={() => setChangingAll(false)}
        />
      )}
    </div>
  )
}

/** A purchase's price and down payment from Match lenders' parameters, for Build estimates (?price=&down=). */
function matchedDeal(s: Scenario): Record<string, string | null> {
  const down = downPayment(s)
  return down && s.purchasePrice ? { price: String(s.purchasePrice), down: String(down.pct) } : { price: null, down: null }
}

function SaveIndicator({ state, scratch }: { state: SaveState; scratch: boolean }) {
  const text = { saved: scratch ? 'Not on a file yet' : 'Saved', saving: 'Saving…', unsaved: 'Saving soon…', waiting: 'Waiting: update the file?' }[state]
  return (
    <span className="mr-1 flex items-center gap-1.5 text-sm text-muted-foreground">
      <span className={cn('size-2 rounded-full', state === 'saved' && !scratch ? 'bg-nurture' : state === 'waiting' ? 'bg-primary' : 'bg-money')} />
      {text}
    </span>
  )
}

function RenameDialog({ estimate, onSave, onClose }: { estimate: Estimate; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(estimate.name)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename estimate</DialogTitle>
        </DialogHeader>
        <Input label="Name" value={name} onChange={setName} required />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!name.trim()} onClick={() => void onSave(name.trim()).then(onClose)}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
