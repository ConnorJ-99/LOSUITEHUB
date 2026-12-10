// The dashboard's right column (Connor, 2026-12-01): the next closings, the
// pipeline in a line each, and icon shortcuts.
import type * as React from 'react'
import { Link } from 'react-router'
import { CalculatorIcon, HouseIcon, KanbanIcon, ListPlusIcon, MessagesSquareIcon, UserPlusIcon, type LucideIcon } from 'lucide-react'
import { cn } from 'cn'
import { useReviewCounts } from '@/lib/api/reviews'
import type { PipelineLoan } from '@/lib/api/types'
import { formatIsoDate } from '@/lib/dates'
import { formatCompactCurrency } from '@/lib/format'
import { missingClosingDate } from '@/lib/pipeline/closings'
import { fullName } from '@/lib/pipeline/helpers'
import { pipelineTiles } from '@/lib/pipeline/leadsHome'
import { cardAmount, pipelineInfo, stageLabelFor } from '@/lib/pipeline/pipelines'
import { stageLabel } from '@/lib/pipeline/stages'
import { upcomingClosings } from '@/lib/today/actionCenter'
import { FEATURES } from '@/lib/features'

function Box({ title, link, children }: { title: string; link?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="rounded-xl border bg-card px-3 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {link}
      </div>
      {children}
    </section>
  )
}

const linkClass = 'text-xs font-medium text-primary hover:underline'

export function ClosingsBox({ loans, today }: { loans: PipelineLoan[]; today: string }) {
  const { upcoming, volume, datePassed } = upcomingClosings(loans, today)
  const noDate = missingClosingDate(loans).length
  const reviews = useReviewCounts().data
  return (
    <Box title="Upcoming closings" link={<Link to="/pipeline/closings" className={linkClass}>View Calendar</Link>}>
      <p className="text-xs text-muted-foreground">
        <span className="font-semibold text-foreground tabular-nums">{upcoming.length}</span> in the next 30 days · <span className="font-semibold text-money tabular-nums">{formatCompactCurrency(volume)}</span>
      </p>
      {upcoming.length > 0 && (
        <ul className="mt-1 divide-y">
          {upcoming.slice(0, 3).map((c) => (
            <li key={c.id}>
              <Link to={`/loans/${c.id}`} className="-mx-1 flex items-center gap-2 rounded px-1 py-1 hover:bg-muted">
                <span className="w-12 shrink-0 text-xs font-semibold text-primary tabular-nums">{formatIsoDate(c.closingDate).replace(/, \d{4}$/, '')}</span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-sm font-medium">{c.borrower ? fullName(c.borrower) : 'No borrower'}</span>
                  <span className="block truncate text-xs text-muted-foreground">{stageLabelFor(c.stage, c.purpose, stageLabel(c.stage))}</span>
                </span>
                <span className="shrink-0 text-xs font-medium text-money tabular-nums">{cardAmount(c) !== null ? formatCompactCurrency(cardAmount(c)) : '—'}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(datePassed.length > 0 || noDate > 0) && (
        <p className="mt-1 text-xs">
          {datePassed.length > 0 && (
            <Link to="/pipeline/closings" className="font-medium text-urgent hover:underline">
              {datePassed.length} {datePassed.length === 1 ? 'date' : 'dates'} passed
            </Link>
          )}
          {datePassed.length > 0 && noDate > 0 && ' · '}
          {noDate > 0 && (
            <Link to="/pipeline/closings" className="text-muted-foreground hover:underline">
              {noDate} {noDate === 1 ? 'needs' : 'need'} a date
            </Link>
          )}
        </p>
      )}
      {FEATURES.reviewRequests && reviews && (
        <p className="mt-1 text-xs text-muted-foreground" title="Every file you can see">
          Reviews this month: {reviews.requested} requested, {reviews.received} received
        </p>
      )}
    </Box>
  )
}

const ALWAYS = new Set(['purchase', 'refinance', 'nurture', 'closed', 'lost'])

export function PipelineBox({ loans }: { loans: PipelineLoan[] }) {
  // HELOC only when there are files in it.
  const tiles = pipelineTiles(loans).filter((t) => ALWAYS.has(t.id) || t.count > 0)
  return (
    <Box title="Pipeline snapshot" link={<Link to="/pipeline" className={linkClass}>Open</Link>}>
      <ul className="mt-0.5">
        {tiles.map((t) => (
          <li key={t.id}>
            <Link to={`/pipeline/${t.id}`} className="-mx-1 flex items-baseline gap-2 rounded px-1 py-0.5 text-sm hover:bg-muted">
              <span className="mr-auto">{pipelineInfo(t.id).label}</span>
              {t.total > 0 && <span className="text-xs text-money tabular-nums">{formatCompactCurrency(t.total)}</span>}
              <span className="w-8 text-right font-semibold tabular-nums">{t.count}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Box>
  )
}

function Shortcut({ icon: Icon, label, to, onClick, className }: { icon: LucideIcon; label: string; to?: string; onClick?: () => void; className?: string }) {
  const look = cn('flex flex-col items-center gap-0.5 rounded-lg border px-1 py-1.5 text-center text-[0.7rem] leading-tight font-medium hover:border-primary hover:text-primary', className)
  const body = (
    <>
      <Icon className="size-4 text-primary" />
      {label}
    </>
  )
  return to ? (
    <Link to={to} className={look}>
      {body}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={look}>
      {body}
    </button>
  )
}

export function QuickActionsBox({ onNewLead, onTasks }: { onNewLead: () => void; onTasks: () => void }) {
  return (
    <Box title="Quick actions">
      <div className="mt-1 grid grid-cols-5 gap-1.5 lg:grid-cols-3 2xl:grid-cols-5">
        <Shortcut icon={CalculatorIcon} label="Price a loan" to="/product-search" />
        <Shortcut icon={UserPlusIcon} label="New lead" onClick={onNewLead} />
        <Shortcut icon={KanbanIcon} label="Pipeline" to="/pipeline" />
        <Shortcut icon={ListPlusIcon} label="Create task" onClick={onTasks} />
        {FEATURES.inbox && <Shortcut icon={MessagesSquareIcon} label="Inbox" to="/inbox" />}
        {/* On a computer it's under Pages. */}
        {FEATURES.pages && <Shortcut icon={HouseIcon} label="Open house" to="/pages/open-house/new" className="md:hidden" />}
      </div>
    </Box>
  )
}
