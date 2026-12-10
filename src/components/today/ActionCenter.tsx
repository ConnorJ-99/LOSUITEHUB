import type * as React from 'react'
import { FEATURES } from '@/lib/features'
import { useState } from 'react'
import { CheckCircle2Icon, ClipboardCheckIcon, FilterIcon, GlobeIcon, MailIcon, MessageSquareIcon, PhoneIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { formatIsoDate, relativeTime } from '@/lib/dates'
import { phoneDigits } from '@/lib/pipeline/helpers'
import { inTab, matchesFilters, NO_FILTERS, sortRows, tabCounts, type ActionFilters, type ActionRow, type ActionTab } from '@/lib/today/actionCenter'

const TABS: { id: ActionTab; label: string }[] = [
  { id: 'all', label: 'All' },
  // Website leads go to the CRM (LOS cleanup, 2026-12-10).
  ...(FEATURES.webLeads ? [{ id: 'leads' as const, label: 'New Leads' }] : []),
  { id: 'drafts', label: 'Drafted Messages' },
]
/** Rows drawn at once; the list scrolls inside the card. */
const PAGE = 50

const COLS = '@2xl:grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_8.5rem]'

const ago = (iso: string | null | undefined) => (iso ? relativeTime(iso) : iso === null ? 'Never' : '—')

function Tag({ tone, children }: { tone: 'red' | 'blue' | 'grey' | 'green'; children: React.ReactNode }) {
  return <span className={cn('inline-block rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap', { red: 'bg-urgent/10 text-urgent', blue: 'bg-primary/10 text-primary', grey: 'bg-muted text-muted-foreground', green: 'bg-emerald-50 text-emerald-800' }[tone])}>{children}</span>
}

function Row({ row, onReview }: { row: ActionRow; onReview: () => void }) {
  const phone = row.type === 'lead' && row.phone ? phoneDigits(row.phone) : null
  const Icon = row.type === 'lead' ? GlobeIcon : row.type === 'approval' ? ClipboardCheckIcon : row.channel === 'text' ? MessageSquareIcon : MailIcon
  const second = row.type === 'lead' ? (row.amount ?? '—') : (row.stage ?? '—')
  const status =
    row.type === 'lead' ? (
      row.contact === 'uncontacted' ? <Tag tone="red">Not contacted</Tag> : row.contact === 'contacted' ? <Tag tone="green">Contacted</Tag> : <Tag tone="grey">{row.form.kind === 'partner' ? 'Partner' : 'On a file'}</Tag>
    ) : (
      <>
        {row.type === 'draft' ? <Tag tone="blue">{row.channel === 'text' ? 'SMS' : 'Email'}</Tag> : <Tag tone="grey">Approve</Tag>}{' '}
        {row.due === 'overdue' ? <Tag tone="red">Overdue</Tag> : row.high ? <Tag tone="red">High</Tag> : row.due === 'upcoming' && row.dueOn ? <span className="text-xs text-muted-foreground">{formatIsoDate(row.dueOn).replace(/, \d{4}$/, '')}</span> : null}
      </>
    )
  const when = row.type === 'lead' ? relativeTime(row.form.receivedAt) : ago(row.lastContactAt)
  return (
    <li className={cn('relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-l-2 px-3 py-1.5 hover:bg-muted/50', COLS, row.urgent ? 'border-l-urgent' : 'border-l-transparent')}>
      <div className="flex min-w-0 items-center gap-2.5">
        <Icon className="size-4 shrink-0 text-primary" />
        <div className="min-w-0">
          <button type="button" onClick={onReview} className="block max-w-full truncate text-left text-sm font-medium after:absolute after:inset-0">
            {row.name}
          </button>
          <p className="truncate text-xs text-muted-foreground">{row.detail}</p>
        </div>
      </div>
      <span className="hidden truncate text-sm tabular-nums @2xl:block">{second}</span>
      <span className="hidden truncate @2xl:block">{status}</span>
      <span className="hidden truncate text-xs text-muted-foreground @2xl:block">{when}</span>
      <div className="relative row-span-2 flex justify-end gap-1.5 @2xl:row-span-1">
        {phone && (
          <Button size="sm" variant="outline" asChild>
            <a href={`tel:${phone}`} aria-label={`Call ${row.name}`}>
              <PhoneIcon />
              <span className="max-@2xl:sr-only">Call</span>
            </a>
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={onReview} aria-label={`Review ${row.name}`}>
          Review
        </Button>
      </div>
      <p className="col-start-1 truncate pl-6.5 text-xs text-muted-foreground @2xl:hidden">
        {status} {second !== '—' && `· ${second} `}· {when}
      </p>
    </li>
  )
}

const selectClass = 'h-7 rounded-md border bg-card px-1.5 text-xs focus:border-ring focus:outline-none'

function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)} className={cn(selectClass, value !== 'any' && 'border-primary text-primary')}>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  )
}

/** Incoming leads and drafted messages in one compact list. Review opens the drawer; nothing sends from here. */
export function ActionCenter({ rows, tab, onTab, loading, error, team, onReview }: { rows: ActionRow[]; tab: ActionTab; onTab: (t: ActionTab) => void; loading: boolean; error: string | null; team: { id: string; name: string }[]; onReview: (r: ActionRow) => void }) {
  const [filters, setFilters] = useState<ActionFilters>(NO_FILTERS)
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const counts = tabCounts(rows)
  const here = sortRows(rows.filter((r) => inTab(r, tab)))
  const list = here.filter((r) => matchesFilters(r, filters))
  const filtering = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS)
  const set = (patch: Partial<ActionFilters>) => {
    setFilters((f) => ({ ...f, ...patch }))
    setShown(PAGE)
  }
  const head = tab === 'leads' ? ['Lead', 'Amount', 'Contact', 'Received'] : tab === 'drafts' ? ['Borrower', 'Stage', 'Type', 'Last contact'] : ['Name', 'Amount / stage', 'Status', 'Received / last contact']
  return (
    <section aria-label="Action Center" className="@container flex min-h-0 flex-col overflow-hidden rounded-xl border bg-card max-lg:max-h-[75svh]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 pt-2">
        <h2 className="text-base font-semibold">Action Center</h2>
        <div role="tablist" aria-label="Action Center" className="-mb-px flex gap-3 overflow-x-auto">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => {
                onTab(t.id)
                setShown(PAGE)
              }}
              className={cn('border-b-2 px-0.5 py-2 text-sm whitespace-nowrap', tab === t.id ? 'border-primary font-semibold text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}
            >
              {t.label} <span className="tabular-nums">({counts[t.id]})</span>
            </button>
          ))}
        </div>
        <Button size="sm" variant={filtering ? 'secondary' : 'ghost'} className="mb-1 ml-auto" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <FilterIcon />
          {filtering ? `Filtered (${list.length})` : 'Filter'}
        </Button>
      </div>
      {open && (
        <div className="flex flex-wrap items-center gap-1.5 border-b bg-muted/30 px-3 py-1.5">
          <Pick label="Priority" value={filters.priority} onChange={(priority) => set({ priority })} options={[['any', 'Any priority'], ['urgent', 'Urgent only']]} />
          <Pick label="Communication type" value={filters.channel} onChange={(channel) => set({ channel })} options={[['any', 'SMS and email'], ['text', 'SMS'], ['email', 'Email']]} />
          <Pick label="Due" value={filters.due} onChange={(due) => set({ due })} options={[['any', 'Any due date'], ['overdue', 'Overdue'], ['today', 'Today'], ['upcoming', 'Upcoming']]} />
          <Pick label="Loan officer" value={filters.lo} onChange={(lo) => set({ lo })} options={[['any', 'Any loan officer'], ...team.map((m): [string, string] => [m.id, m.name]), ['none', 'Not assigned']]} />
          {filtering && (
            <Button size="xs" variant="ghost" onClick={() => set(NO_FILTERS)}>
              Clear
            </Button>
          )}
        </div>
      )}
      <div className={cn('hidden gap-x-3 border-b border-l-2 border-l-transparent bg-muted/30 px-3 py-1 text-[0.7rem] font-medium text-muted-foreground @2xl:grid', COLS)}>
        {head.map((h) => (
          <span key={h} className="truncate">
            {h}
          </span>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" tabIndex={0} role="region" aria-label="Actions">
        {error && <p className="px-3 py-2 text-sm text-destructive">{error}</p>}
        {loading ? (
          <p className="p-4 text-sm text-muted-foreground">Loading…</p>
        ) : list.length === 0 ? (
          !error && (
            <div className="flex h-full flex-col items-center justify-center gap-1 p-8 text-center">
              <CheckCircle2Icon className="size-8 text-emerald-600" />
              <p className="font-semibold">{filtering && here.length ? 'Nothing matches these filters' : "You're all caught up"}</p>
              <p className="text-sm text-muted-foreground">{filtering && here.length ? 'Clear the filters to see the rest.' : 'New leads and drafted messages show up here.'}</p>
            </div>
          )
        ) : (
          <>
            <ul className="divide-y">
              {list.slice(0, shown).map((r) => (
                <Row key={r.key} row={r} onReview={() => onReview(r)} />
              ))}
            </ul>
            {list.length > shown && (
              <div className="p-2 text-center">
                <Button size="sm" variant="ghost" onClick={() => setShown((n) => n + PAGE)}>
                  Show {Math.min(PAGE, list.length - shown)} more of {list.length}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
