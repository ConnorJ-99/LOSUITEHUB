import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { AlertTriangleIcon, ChevronDownIcon, PlusIcon, RefreshCwIcon, SearchIcon, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { EmptyState } from '@/components/shared'
import { ApplicationLinkButton } from '@/components/applications/ApplicationLinkButton'
import { useNewLead } from '@/components/leads/new-lead-context'
import { Amount, CardMenu, FileCard, Tag, type PipelineFile } from '@/components/pipeline/FileCard'
import { HoverPreview, PreviewProvider } from '@/components/pipeline/FilePreview'
import { TypeTag } from '@/components/pipeline/TypeTag'
import { useStageChanger } from '@/components/pipeline/useStageChanger'
import { PipelineTasks } from '@/components/queue/PipelineTasks'
import { useBoardFiles } from '@/lib/api/board'
import { usePipelineNotes } from '@/lib/api/pipelineNotes'
import { useProcessingFiles, useProcessorNames } from '@/lib/api/fileRole'
import { useOpenTasks, useToggleTask } from '@/lib/api/tasks'
import { useAuth } from '@/lib/auth/context'
import { hasMineDue, hasOverdue } from '@/lib/pipeline/hover'
import { todayIso } from '@/lib/dates'
import { formatCompactCurrency } from '@/lib/format'
import { matchesLoanNumber } from '@/lib/loans/numbers'
import { boardStats, cardType, matchesQuick, matchesSearch, sortCards } from '@/lib/pipeline/card'
import { LEAD_TYPES, type LeadTypeId } from '@/lib/pipeline/leadType'
import { applyOrder, BOARD_SORTS, isBoardSort, newestFirst, placeCard, prune, type BoardSortId, type PlacedOrder } from '@/lib/pipeline/order'
import { attentionReason, pruneHidden, splitHidden, type HiddenAttention } from '@/lib/pipeline/attentionHidden'
import type { PipelineStage } from '@/lib/pipeline/stages'
import {
  CHIPS,
  columnInfo,
  columnOf,
  dropOn,
  isActive,
  isChip,
  limitsLine,
  matchesChip,
  needsAttention,
  nextStep,
  shortDay,
  SORTS,
  sortFiles,
  stageAge,
  TABS,
  type Attention,
  type ChipId,
  type ColumnId,
  type SortId,
  type TabId,
  type ViewColumn,
} from '@/lib/pipeline/views'

type Extra = 'priority' | 'late' | 'closing_month' | 'expiring' | 'processing' | 'my_due' | 'overdue'
const EXTRAS: { id: Extra; label: string }[] = [
  { id: 'priority', label: 'Priority files' },
  { id: 'late', label: 'Past the stage deadline' },
  { id: 'closing_month', label: 'Closing this month' },
  { id: 'expiring', label: 'Pre-approval expires in 14 days' },
]

/** Cards shown in a column before "+ N more". */
const PER_COLUMN = 4
const ATTENTION_SHOWN = 3

/** The cards someone placed by hand, kept on this computer for that login. */
function useBoardOrder(userId: string): [PlacedOrder, (column: string, ids: string[]) => void, (columns: string[]) => void] {
  const key = `mpshq.pipe.order.${userId}`
  const [order, setOrder] = useState<PlacedOrder>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? '{}') as PlacedOrder
    } catch {
      return {}
    }
  })
  const save = (next: PlacedOrder) => {
    setOrder(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Not remembered; harmless.
    }
  }
  const place = (column: string, ids: string[]) => save({ ...order, [column]: ids })
  const reset = (columns: string[]) => save(Object.fromEntries(Object.entries(order).filter(([c]) => !columns.includes(c))))
  return [order, place, reset]
}

/** Remembered on this device for the browser tab, so coming back from a file lands on the same view. */
function useRemembered<T extends string>(key: string, start: T, ok: (v: string) => boolean): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = sessionStorage.getItem(key)
      return saved && ok(saved) ? (saved as T) : start
    } catch {
      return start
    }
  })
  const change = (v: T) => {
    setValue(v)
    try {
      sessionStorage.setItem(key, v)
    } catch {
      // Not remembered; harmless.
    }
  }
  return [value, change]
}

const control = 'inline-flex h-9 items-center gap-1 rounded-lg border bg-white px-2.5 text-[13px] shadow-card transition-colors hover:border-primary/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none'
const controlTone = (on: boolean) => (on ? 'border-primary font-semibold text-accent-foreground' : 'border-border text-foreground/80')

/**
 * The pipeline, the home screen (Connor's design, 2026-12-14): one page, Board
 * or List. Totals, what needs attention today, then Origination, Loan
 * fulfillment and Closing & post-closing with one card everywhere. Which column,
 * status, next action and deadline a file has is in src/lib/pipeline/views.ts.
 */
export function PipelineHomePage() {
  const board = useBoardFiles()
  const processors = useProcessorNames()
  const processing = useProcessingFiles()
  const tasks = useOpenTasks()
  const { state } = useAuth()
  const { openNewLead } = useNewLead()
  const { requestChange, dialog } = useStageChanger()
  const [params, setParams] = useSearchParams()
  const [now] = useState(() => new Date())
  const today = todayIso()

  const [view, setView] = useRemembered<'board' | 'list'>('mpshq.pipe.view', 'board', (v) => v === 'board' || v === 'list')
  const [tab, setTab] = useRemembered<TabId>('mpshq.pipe.tab', 'origination', (v) => TABS.some((t) => t.id === v))
  const [chip, setChip] = useRemembered<ChipId>('mpshq.pipe.chip', 'all', isChip)
  const [sort, setSort] = useRemembered<SortId>('mpshq.pipe.sort', 'days', (v) => SORTS.some((s) => s.id === v))
  const [search, setSearch] = useState('')
  const [lo, setLo] = useState('')
  const [program, setProgram] = useState<LeadTypeId | ''>('')
  const [extras, setExtras] = useState<Set<Extra>>(new Set())

  // An old board's address (/pipeline/purchase) lands here with its type picked.
  const asked = params.get('type')
  useEffect(() => {
    if (!isChip(asked)) return
    setChip(asked)
    setParams({}, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked])

  const files = useMemo<PipelineFile[]>(
    () => (board.files ?? []).map((f) => ({ ...f, openConditions: Math.max(0, f.loan.conditions.total - f.loan.conditions.cleared), processor: processors.data?.get(f.id) || null })),
    [board.files, processors.data],
  )
  const active = useMemo(() => files.filter(isActive), [files])
  const processingIds = useMemo(() => new Set((processing.data ?? []).map((p) => p.loanId)), [processing.data])
  // Notes for the files on the board (not closed over 30 days, nurture or lost).
  const notes = usePipelineNotes(useMemo(() => files.filter((f) => columnOf(f, now) !== null).map((f) => f.id), [files, now]))
  const userId = state.status === 'signedIn' ? state.user.id : ''
  const [boardSort, setBoardSort] = useRemembered<BoardSortId>('mpshq.pipe.boardSort', 'mine', isBoardSort)
  const [placed, setPlaced, resetPlaced] = useBoardOrder(userId)
  const qc = useQueryClient()
  const fetching = useIsFetching() > 0

  if (board.loading) return <p className="py-12 text-center text-sm text-muted-foreground">Loading the pipeline…</p>
  if (board.error) return <EmptyState title="The pipeline could not load" description={board.error.message} />

  const order = prune(placed, new Set(files.filter((f) => columnOf(f, now) !== null).map((f) => f.id)))

  const passes = (f: PipelineFile) =>
    (matchesSearch(search, [f.name, f.address]) || matchesLoanNumber(search, f.loanNumbers)) &&
    (!lo || f.loan.assignedLo?.id === lo) &&
    (!program || cardType(f) === program) &&
    (!extras.has('priority') || f.priority) &&
    (!extras.has('late') || stageAge(f, now).over) &&
    (!extras.has('closing_month') || matchesQuick(f, 'closing_month', now, today)) &&
    (!extras.has('expiring') || matchesQuick(f, 'expiring', now, today)) &&
    (!extras.has('processing') || processingIds.has(f.id)) &&
    (!extras.has('my_due') || hasMineDue(tasks.data?.get(f.id), userId, today)) &&
    (!extras.has('overdue') || hasOverdue(tasks.data?.get(f.id), today))
  const filtered = files.filter((f) => passes(f) && columnOf(f, now) !== null)
  const shown = filtered.filter((f) => matchesChip(f, chip))
  const shownActive = shown.filter(isActive)
  const totals = boardStats(active, now, today)
  const los = [...new Map(active.flatMap((f) => (f.loan.assignedLo ? [[f.loan.assignedLo.id, f.loan.assignedLo.name] as const] : []))).entries()].sort((a, b) => a[1].localeCompare(b[1]))
  const attention = needsAttention(active, [...(tasks.data?.values() ?? [])].flat(), today, now)
  const count = (s: PipelineStage) => files.filter((f) => f.stage === s).length
  const current = TABS.find((t) => t.id === tab)!
  const placedHere = current.columns.some((c) => order[c.id]?.length)

  const move = (f: PipelineFile, stage: PipelineStage) => void requestChange({ id: f.id, stage: f.stage, borrowerName: f.name, closingDate: f.closingDate }, stage)
  const drop = (f: PipelineFile, to: ColumnId) => {
    const r = dropOn(f, to, now)
    if (!r) return
    if ('why' in r) toast.info(r.why)
    else move(f, r.stage)
  }
  const toggleExtra = (id: Extra) =>
    setExtras((s) => {
      const next = new Set(s)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const extraChoices = [...EXTRAS, ...(processingIds.size ? [{ id: 'processing' as const, label: `Files I'm processing (${processingIds.size})` }] : [])]

  const loMenu = (
    <PickMenu label={los.find(([id]) => id === lo)?.[1] ?? 'Loan officer'} value={lo} all="All loan officers" onChange={setLo} options={los.map(([id, name]) => ({ id, label: name }))} />
  )

  return (
    <div className="mx-auto flex max-w-[1600px] flex-col gap-4 pb-4 text-foreground md:px-3 md:pt-1">
      {/* Title, Board or List, New file */}
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div>
          <h1 className="page-title">Pipeline</h1>
          <p className="page-subtitle">{view === 'board' ? 'Manage and track your loan files' : 'Every file in one table, for pipeline reviews, production meetings and assigning work'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={cn(control, controlTone(false))}>
                More <ChevronDownIcon className="size-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {(
                [
                  ['/pipeline/closings', 'Closing calendar'],
                  ['/estimates', 'Estimates'],
                  ['/closed-loans', `Closed loans (${count('closed')})`],
                  ['/pipeline/nurture', `Nurture (${count('nurture')})`],
                  ['/pipeline/lost', `Lost (${count('lost')})`],
                  ['/pipeline/all', 'All loans'],
                ] as const
              ).map(([to, label]) => (
                <DropdownMenuItem key={to} asChild>
                  <Link to={to}>{label}</Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <ApplicationLinkButton />
          <div role="group" aria-label="View" className="flex rounded-lg border border-border/70 bg-muted p-[3px]">
            {(['board', 'list'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cn('rounded-md px-3.5 py-[5px] text-[13px] transition-colors', view === v ? 'bg-white font-semibold text-foreground shadow-card' : 'font-medium text-muted-foreground hover:text-foreground')}>
                {v === 'board' ? 'Board' : 'List'}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => openNewLead()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-[13px] font-semibold text-white shadow-card transition-colors hover:bg-accent-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            <PlusIcon className="size-4" />
            New file
          </button>
        </div>
      </div>

      {view === 'board' && (
        <>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Figure label="Active files" value={String(totals.count)} lead />
            <Figure label="Pipeline volume" value={formatCompactCurrency(totals.volume)} />
            <Figure label="Closing this month" value={String(totals.closingThisMonth)} on={extras.has('closing_month')} onClick={() => toggleExtra('closing_month')} />
            <Figure label="Priority files" value={String(active.filter((f) => f.priority).length)} on={extras.has('priority')} onClick={() => toggleExtra('priority')} />
          </div>
          <AttentionCard items={attention} userId={userId} />
          <div role="tablist" aria-label="Pipeline" className="seg">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} onClick={() => setTab(t.id)} className={cn('seg-item px-4 py-1.5', t.id === tab && 'seg-on [&_span]:text-white/70')}>
                {t.label} <span className="font-normal text-muted-foreground/80">{shownActive.filter((f) => t.columns.some((c) => c.id === columnOf(f, now))).length}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-1.5">
        {CHIPS.map((c) => {
          const n = filtered.filter((f) => isActive(f) && matchesChip(f, c.id)).length
          if (c.id === 'heloc' && !n && chip !== 'heloc') return null
          return (
            <button key={c.id} type="button" aria-pressed={chip === c.id} onClick={() => setChip(c.id)} className={cn('rounded-full border px-3 py-1 text-[13px] transition-colors', chip === c.id ? 'border-navy bg-navy font-semibold text-white' : 'border-border bg-white text-foreground/80 hover:border-primary/40 hover:text-foreground')}>
              {c.label} {n}
            </button>
          )
        })}
        <TaskChip label="My tasks due" title="Files with a task assigned to you, due today or earlier" n={filtered.filter((f) => isActive(f) && hasMineDue(tasks.data?.get(f.id), userId, today)).length} on={extras.has('my_due')} onClick={() => toggleExtra('my_due')} />
        <TaskChip label="Overdue" title="Files with a task past its due date" n={filtered.filter((f) => isActive(f) && hasOverdue(tasks.data?.get(f.id), today)).length} on={extras.has('overdue')} onClick={() => toggleExtra('overdue')} red />
        <span className="flex-1" />
        <label className="flex h-9 w-full items-center gap-2 rounded-lg border border-border bg-white px-3 shadow-card transition-colors focus-within:border-primary focus-within:ring-3 focus-within:ring-ring/40 sm:w-56">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input aria-label="Search files" title="Name, address, lender loan #, Arive # or GF #" placeholder="Search files…" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full min-w-0 bg-transparent text-[13px] outline-none" />
        </label>
        {loMenu}
        <PickMenu
          label={LEAD_TYPES.find((t) => t.id === program)?.label ?? 'Program'}
          value={program}
          all="All programs"
          onChange={(v) => setProgram(v as LeadTypeId | '')}
          options={LEAD_TYPES.flatMap((t) => {
            const n = active.filter((f) => cardType(f) === t.id).length
            return n || t.id === program ? [{ id: t.id, label: `${t.label} (${n})` }] : []
          })}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={cn(control, controlTone(extras.size > 0))}>
              Filters{extras.size > 0 && ` (${extras.size})`}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {extraChoices.map((x) => (
              <DropdownMenuCheckboxItem key={x.id} checked={extras.has(x.id)} onCheckedChange={() => toggleExtra(x.id)} onSelect={(e) => e.preventDefault()}>
                {x.label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {view === 'list' && <PickMenu label={`Sort: ${SORTS.find((s) => s.id === sort)!.label}`} value={sort} onChange={(v) => setSort(v as SortId)} options={SORTS} plain />}
        {view === 'board' && <PickMenu label={`Sort: ${BOARD_SORTS.find((s) => s.id === boardSort)!.label}`} value={boardSort} onChange={(v) => setBoardSort(v as BoardSortId)} options={BOARD_SORTS} plain />}
        <button type="button" onClick={() => void qc.refetchQueries({ type: 'active' })} disabled={fetching} aria-label="Refresh" title="Load the latest files, tasks and notes" className={cn(control, controlTone(false), 'px-2.5')}>
          <RefreshCwIcon className={cn('size-4', fetching && 'animate-spin')} />
        </button>
      </div>

      {view === 'board' ? (
        <>
          <p className="-my-1.5 text-[13px] text-muted-foreground">
            {current.hint} Rest the mouse on a file to see its open tasks and latest notes.{' '}
            {boardSort === 'mine' ? 'Drag a card up or down its column to put it where you want.' : 'Newest files added to the pipeline are on top.'}
            {boardSort === 'mine' && placedHere && (
              <>
                {' '}
                <button type="button" onClick={() => resetPlaced(current.columns.map((c) => c.id))} className="font-medium text-primary hover:underline">
                  Reset order
                </button>
              </>
            )}
          </p>
          <PreviewProvider value={state.status === 'signedIn' && state.user.organizationId ? { tasks: tasks.data, notes: notes.data, today, now, organizationId: state.user.organizationId } : null}>
            <Columns key={tab} columns={current.columns} files={shown} now={now} full={tab !== 'origination'} showLo={los.length > 1} showAll={!!search.trim()} sortBy={boardSort} order={order} onPlace={setPlaced} onDrop={drop} onMove={move} />
          </PreviewProvider>
          <p className="text-[12px] text-muted-foreground/80">Days in stage turn red only when a stage deadline is passed ({limitsLine()}).</p>
        </>
      ) : (
        <FileTable files={sortFiles(shownActive, sort, now)} total={active.length} now={now} onMove={move} />
      )}
      {dialog}
    </div>
  )
}

function TaskChip({ label, title, n, on, onClick, red = false }: { label: string; title: string; n: number; on: boolean; onClick: () => void; red?: boolean }) {
  if (!n && !on) return null
  return (
    <button type="button" aria-pressed={on} onClick={onClick} title={title} className={cn('rounded-full border px-3 py-1 text-[13px] transition-colors', on ? 'border-navy bg-navy font-semibold text-white' : cn('border-border bg-white hover:border-primary/40', red && 'text-urgent'))}>
      {label} {n}
    </button>
  )
}

function Figure({ label, value, on, onClick, lead }: { label: string; value: string; on?: boolean; onClick?: () => void; lead?: boolean }) {
  const inside = (
    <>
      <span className="truncate text-[12px] font-medium text-muted-foreground">{label}</span>
      <span className="text-[17px] leading-none font-bold tracking-[-0.02em] tabular-nums">{value}</span>
    </>
  )
  const style = cn('flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left shadow-card transition-colors', lead ? 'bg-gradient-to-br from-[#E4EAFF] via-[#F3F6FF] to-white' : 'bg-white', on ? 'border-primary ring-1 ring-primary' : 'border-border')
  if (!onClick) return <div className={style}>{inside}</div>
  return (
    <button type="button" aria-pressed={on} onClick={onClick} title={on ? 'Show every file' : 'Show only these'} className={cn(style, 'hover:border-primary/40')}>
      {inside}
    </button>
  )
}

function PickMenu({ label, value, all, options, onChange, plain = false }: { label: string; value: string; all?: string; options: readonly { id: string; label: string }[]; onChange: (v: string) => void; plain?: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn(control, controlTone(!plain && !!value))}>
          {label} <ChevronDownIcon className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {all && <DropdownMenuRadioItem value="">{all}</DropdownMenuRadioItem>}
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.id} value={o.id}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const WHEN = { red: 'text-urgent', amber: 'text-[#8A5300]', grey: 'text-muted-foreground' }

/** Closed "Needs attention" lines, kept on this computer for that login (src/lib/pipeline/attentionHidden.ts). */
function useHiddenAttention(userId: string, items: Attention[]): [HiddenAttention, (a: Attention) => void, () => void] {
  const key = `mpshq.pipe.attnHidden.${userId}`
  const [hidden, setHidden] = useState<HiddenAttention>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? '{}') as HiddenAttention
    } catch {
      return {}
    }
  })
  const save = (next: HiddenAttention) => {
    setHidden(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Not remembered; harmless.
    }
  }
  const close = (a: Attention) => save({ ...pruneHidden(hidden, items), [a.key]: attentionReason(a) })
  const showAll = () => save({})
  return [hidden, close, showAll]
}

function AttentionCard({ items, userId }: { items: Attention[]; userId: string }) {
  const [all, setAll] = useState(false)
  const [hidden, close, showHidden] = useHiddenAttention(userId, items)
  const { shown, hiddenCount } = splitHidden(items, hidden)
  const rows = all ? shown : shown.slice(0, ATTENTION_SHOWN)
  return (
    <section aria-labelledby="attention" className="rounded-xl border border-border bg-white px-3 py-1 shadow-card">
      {/* One thin line: the title, the empty message, then + more, Show again and View all tasks. */}
      <div className="flex min-h-7 flex-wrap items-center gap-x-4 gap-y-0.5 text-[13px]">
        <h2 id="attention" className="font-semibold">
          Needs attention today{shown.length > 0 && <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{shown.length}</span>}
        </h2>
        {shown.length === 0 && <p className="min-w-0 truncate text-muted-foreground">{items.length ? 'Nothing left: every line is closed.' : 'Nothing due, and no file is past its stage deadline.'}</p>}
        <span className="flex-1" />
        {shown.length > ATTENTION_SHOWN && (
          <button type="button" onClick={() => setAll((x) => !x)} className="text-muted-foreground hover:text-foreground">
            {all ? 'Show fewer' : `+ ${shown.length - ATTENTION_SHOWN} more`}
          </button>
        )}
        {hiddenCount > 0 && (
          <button type="button" onClick={showHidden} aria-label={`${hiddenCount} closed: show again`} className="text-muted-foreground hover:text-foreground" title="Closed lines come back on their own when the file moves stage or the reason changes">
            {hiddenCount} closed · Show again
          </button>
        )}
        <PipelineTasks link />
      </div>
      {rows.length > 0 && (
        <ul className={cn(all && 'max-h-[300px] overflow-y-auto')}>
          {rows.map((a) => (
            <AttentionRow key={a.key} item={a} onClose={() => close(a)} />
          ))}
        </ul>
      )}
    </section>
  )
}

function AttentionRow({ item: a, onClose }: { item: Attention; onClose: () => void }) {
  const toggle = useToggleTask(a.loanId)
  const done = () =>
    toggle.mutate(
      { id: a.taskId!, done: true },
      {
        onSuccess: () => toast.success(`Done: ${a.what}`, { action: { label: 'Undo', onClick: () => toggle.mutate({ id: a.taskId!, done: false }) } }),
        onError: (e) => toast.error(e.message),
      },
    )
  return (
    <li className="flex items-center gap-3 border-t border-border/70 py-1 text-[13px]">
      {a.taskId ? (
        <button type="button" disabled={toggle.isPending} onClick={done} aria-label={`Mark done: ${a.what}`} title="Mark this task done" className="size-[18px] shrink-0 rounded-full border border-muted-foreground/60 hover:border-primary hover:bg-accent" />
      ) : (
        <AlertTriangleIcon className={cn('size-[18px] shrink-0 p-px', WHEN[a.tone])} aria-label="From the file's dates" />
      )}
      <Link to={`/loans/${a.loanId}`} className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 md:grid-cols-[190px_minmax(0,1fr)_auto_110px]">
        <span className="truncate font-semibold hover:underline">{a.name}</span>
        <span className="truncate text-foreground/80 max-md:order-last max-md:col-span-2 max-md:text-[13px]">{a.what}</span>
        <span className="rounded-full bg-muted px-2 py-px text-[11.5px] text-muted-foreground max-md:hidden">{a.stage}</span>
        <span className={cn('text-right text-[13px] font-semibold', WHEN[a.tone])}>{a.when}</span>
      </Link>
      <button type="button" onClick={onClose} aria-label={`Close: ${a.name}, ${a.what}`} title="Close this line. It comes back if the file moves stage or the reason changes." className="-mr-1 shrink-0 rounded-md p-0.5 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <XIcon className="size-4" />
      </button>
    </li>
  )
}

interface ColumnProps {
  files: PipelineFile[]
  now: Date
  full: boolean
  showLo: boolean
  /** Searching: every match shows, none behind "+ N more". */
  showAll: boolean
  onMove: (f: PipelineFile, stage: PipelineStage) => void
}

interface ColumnsProps extends ColumnProps {
  columns: ViewColumn[]
  sortBy: BoardSortId
  order: PlacedOrder
  onPlace: (column: string, ids: string[]) => void
  onDrop: (f: PipelineFile, to: ColumnId) => void
}

function Columns({ columns, files, sortBy, order, onPlace, onDrop, ...rest }: ColumnsProps) {
  const [activeId, setActiveId] = useState<string | null>(null)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Phones: press and hold to drag, so a swipe still scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] } }),
  )
  const dragged = activeId ? files.find((f) => f.id === activeId) : undefined
  // Each column's cards as shown: My order (placed cards on top) or newest first.
  const byColumn = new Map(
    columns.map((c) => {
      const here = files.filter((f) => columnOf(f, rest.now) === c.id)
      return [c.id, sortBy === 'newest' ? newestFirst(here) : applyOrder(sortCards(here), order[c.id])] as const
    }),
  )
  const end = ({ active, over }: DragEndEvent) => {
    setActiveId(null)
    const f = files.find((x) => x.id === active.id)
    if (!f || !over) return
    const from = columnOf(f, rest.now)
    const overId = String(over.id)
    // Over another card: that card's column; over a column's empty space: that column.
    const target = overId.startsWith('card:') ? files.find((x) => x.id === overId.slice(5)) : undefined
    const to = (target ? columnOf(target, rest.now) : overId) as ColumnId
    if (to !== from) return onDrop(f, to)
    const shown = (byColumn.get(to) ?? []).map((x) => x.id)
    if (sortBy !== 'mine') {
      if (target && target.id !== f.id) toast.info('Switch Sort to My order to put cards where you want.')
      return
    }
    // Dropped between cards or on itself: nothing changes.
    if (!target || target.id === f.id) return
    const at = shown.indexOf(target.id)
    onPlace(to, placeCard(shown, order[to], f.id, at))
  }
  return (
    <DndContext sensors={sensors} onDragStart={({ active }) => setActiveId(String(active.id))} onDragCancel={() => setActiveId(null)} onDragEnd={end}>
      <div className={cn('grid items-start gap-4 md:grid-cols-2', columns.length === 4 ? 'xl:grid-cols-4' : columns.length === 3 && 'xl:grid-cols-3')}>
        {columns.map((c) => (
          <Column key={c.id} column={c} files={byColumn.get(c.id) ?? []} {...rest} />
        ))}
      </div>
      <DragOverlay>{dragged ? <FileCard file={dragged} now={rest.now} full={rest.full} showLo={rest.showLo} className="shadow-lg" /> : null}</DragOverlay>
    </DndContext>
  )
}

function Column({ column, files, now, full, showLo, showAll, onMove }: ColumnProps & { column: ViewColumn }) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id })
  const [open, setOpen] = useState(false)
  const rows = open || showAll ? files : files.slice(0, PER_COLUMN)
  return (
    <section ref={setNodeRef} aria-label={column.label} className={cn('flex min-w-0 flex-col gap-2 rounded-xl border border-border/70 bg-[#EAEFF6] p-2.5', isOver && 'ring-2 ring-primary/50')}>
      <div className="flex items-center justify-between px-1">
        <h2 className="text-[12.5px] font-semibold tracking-tight">{column.label}</h2>
        <span className="rounded-full bg-white px-2 py-px text-[11.5px] font-medium text-muted-foreground tabular-nums ring-1 ring-border/70">{files.length}</span>
      </div>
      {files.length === 0 && <p className="rounded-[10px] border border-dashed border-input bg-white/50 py-4 text-center text-[13px] text-muted-foreground/80">No files</p>}
      {rows.map((f) => (
        <DraggableCard key={f.id} file={f} now={now} full={full} showLo={showLo} onMove={(s) => onMove(f, s)} />
      ))}
      {!showAll && files.length > PER_COLUMN && (
        <button type="button" onClick={() => setOpen((x) => !x)} className="px-1 py-0.5 text-left text-[13px] text-muted-foreground hover:text-foreground">
          {open ? 'Show fewer' : `+ ${files.length - PER_COLUMN} more`}
        </button>
      )}
    </section>
  )
}

function DraggableCard(props: { file: PipelineFile; now: Date; full: boolean; showLo: boolean; onMove: (stage: PipelineStage) => void }) {
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: props.file.id })
  // Also a drop target, so a card can be dropped above or below another.
  const drop = useDroppable({ id: `card:${props.file.id}` })
  const ref = (el: HTMLElement | null) => {
    setNodeRef(el)
    drop.setNodeRef(el)
  }
  return (
    <div ref={ref} {...listeners} className={cn('touch-manipulation rounded-[10px]', drop.isOver && !isDragging && 'ring-2 ring-primary')}>
      <HoverPreview file={props.file} disabled={isDragging}>
        <FileCard {...props} dragging={isDragging} />
      </HoverPreview>
    </div>
  )
}

function FileTable({ files, total, now, onMove }: { files: PipelineFile[]; total: number; now: Date; onMove: (f: PipelineFile, stage: PipelineStage) => void }) {
  const head = 'border-b border-border bg-muted/60 px-4 py-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase'
  const cell = 'px-4 py-2.5'
  return (
    <>
      <div className="overflow-x-auto rounded-xl border border-border bg-white shadow-card">
        <table className="w-full min-w-[940px] table-fixed text-left text-[14px]">
          <thead>
            <tr>
              <th scope="col" className={cn(head, 'w-[22%]')}>Borrower</th>
              <th scope="col" className={cn(head, 'w-[13%]')}>Stage</th>
              <th scope="col" className={cn(head, 'w-[13%] text-right')}>Amount</th>
              <th scope="col" className={cn(head, 'w-[26%]')}>Next action</th>
              <th scope="col" className={cn(head, 'w-[11%] text-right')}>Days in stage</th>
              <th scope="col" className={cn(head, 'w-[15%]')}>LO</th>
            </tr>
          </thead>
          <tbody>
            {files.map((f) => {
              const age = stageAge(f, now)
              const column = columnInfo(columnOf(f, now)!)
              const origination = TABS[0].columns.some((c) => c.id === column.id)
              return (
                <tr key={f.id} className="border-t border-border/70 transition-colors first:border-t-0 hover:bg-accent/40">
                  <th scope="row" className={cn(cell, 'font-normal')}>
                    <Link to={`/loans/${f.id}`} className="block truncate font-semibold hover:underline">
                      {f.name}
                    </Link>
                    <span className="flex min-w-0 items-center gap-1 text-[12px] text-muted-foreground">
                      <TypeTag file={f} />
                      {f.priority && <span className="truncate">· Priority</span>}
                    </span>
                  </th>
                  <td className={cell}>
                    <Tag tone={f.onHoldAt ? 'amber' : origination ? 'grey' : 'blue'}>{f.onHoldAt ? `${column.label} · on hold` : column.label}</Tag>
                  </td>
                  <td className={cn(cell, 'text-right font-semibold tabular-nums')}>
                    <Amount file={f} />
                  </td>
                  <td className={cn(cell, 'truncate')} title={nextStep(f)}>
                    {nextStep(f)}
                    {f.closingDate && !origination && <span className="block text-[12px] text-muted-foreground">Closing {shortDay(f.closingDate)}</span>}
                  </td>
                  <td className={cn(cell, 'text-right tabular-nums', age.over ? 'font-semibold text-urgent' : 'text-muted-foreground')} title={age.limit ? `The stage's deadline is ${age.limit} days` : undefined}>
                    {age.days}
                  </td>
                  <td className={cell}>
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate">{f.loan.assignedLo?.name.split(/\s+/)[0] ?? 'Unassigned'}</span>
                      <CardMenu file={f} now={now} onMove={(s) => onMove(f, s)} inline />
                    </span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {files.length === 0 && <p className="py-8 text-center text-[13px] text-muted-foreground/80">No files match</p>}
      </div>
      <p className="text-[13px] text-muted-foreground">
        Showing {files.length} of {total} files
      </p>
    </>
  )
}
