import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CheckIcon, CircleIcon, PencilIcon, TrophyIcon, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Card, confirmAction, DateInput } from '@/components/shared'
import { offerMilestoneUpdate } from '@/components/messaging/fileTextRequests'
import { db, keys, unwrap } from '@/lib/api/client'
import { useMarkStep, useSetStepDate } from '@/lib/api/loanfile'
import { useStageHistory } from '@/lib/api/loans'
import { usePreapprovalLetters } from '@/lib/api/preapproval'
import type { LoanProfile } from '@/lib/api/types'
import { formatIsoDate, todayIso } from '@/lib/dates'
import { achievements, dateProblem, daysBetween, deadlines, highlights, isLoanDate, movesTo, type Achievement, type Deadline } from '@/lib/loanfile/loanDates'
import type { Milestone, Workflow } from '@/lib/loanfile/workflow'
import { milestoneForStep } from '@/lib/messaging/updates'
import { stageLabel } from '@/lib/pipeline/stages'
import { FEATURES } from '@/lib/features'

type File = { milestones: { milestone: Milestone; reachedOn: string }[] }

/** The file's achievements and deadlines, worked out from where each date already lives. */
function useLoanDates(loan: LoanProfile, workflow: Workflow, file: File) {
  const history = useStageHistory(loan.id)
  const letters = usePreapprovalLetters(loan.id, loan.purpose === 'purchase')
  const closed = loan.stage === 'closed'
  const funding = useQuery({
    queryKey: [...keys.loan(loan.id), 'fundingDate'],
    enabled: closed,
    queryFn: async () => unwrap<{ funding_date: string | null } | null>(await db().from('loans').select('funding_date').eq('id', loan.id).maybeSingle())?.funding_date ?? null,
  })
  const today = todayIso()
  const d = loan.details
  const list = achievements({
    stage: loan.stage,
    steps: workflow.steps,
    milestones: file.milestones,
    history: (history.data ?? []).map((h) => ({ toStage: h.toStage, on: todayIso(new Date(h.changedAt)) })),
    firstLetterOn: (letters.data ?? []).map((l) => l.issuedOn).sort()[0] ?? null,
    closingDate: d.closingDate,
    fundingDate: funding.data ?? null,
  })
  return {
    list,
    today,
    h: highlights(list, d.closingDate, today),
    due: deadlines({ optionEndDate: d.optionEndDate, surveyDeadline: d.surveyDeadline, financingDeadline: d.financingDeadline, closingDate: d.closingDate, closed, list, today }),
  }
}

const TONE: Record<Deadline['state'], string> = {
  met: 'bg-emerald-50 text-emerald-800',
  overdue: 'bg-red-50 text-red-800',
  soon: 'bg-amber-50 text-amber-900',
  ahead: 'bg-muted text-foreground',
  passed: 'bg-muted text-muted-foreground',
}

/** Top of the Overview: the newest win, the wins so far and the next date. */
export function AchievementStrip({ loan, workflow, file, onOpen }: { loan: LoanProfile; workflow: Workflow; file: File; onOpen: () => void }) {
  const { h, due, today } = useLoanDates(loan, workflow, file)
  // Overdue first, then the soonest one still to come.
  const next = due.find((x) => x.state === 'overdue') ?? due.find((x) => x.state === 'soon' || x.state === 'ahead') ?? null
  if (!h.latest && !h.wins.length && !next) return null
  const fresh = !!h.latest?.big && daysBetween(h.latest.on!, today) <= 3
  return (
    <section aria-label="Achievements" className={cn('rounded-xl border p-4', fresh ? 'border-emerald-200 bg-emerald-50' : 'bg-card shadow-soft')}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {h.latest && (
          <div className="flex min-w-0 items-center gap-3">
            <span className={cn('grid size-9 shrink-0 place-items-center rounded-full', fresh ? 'bg-emerald-600 text-white' : 'bg-emerald-100 text-emerald-800')}>
              <TrophyIcon className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="font-semibold">{h.latest.label}</p>
              <p className="text-xs text-muted-foreground">
                {formatIsoDate(h.latest.on)} · {h.latestNote}
              </p>
            </div>
          </div>
        )}
        {next && (
          <span className={cn('rounded-md px-2 py-1 text-xs font-medium', TONE[next.state])}>
            {next.label}: {formatIsoDate(next.on)} · {next.note}
          </span>
        )}
        <Button size="sm" variant="outline" className="ml-auto" onClick={onOpen}>
          Update dates
        </Button>
      </div>
      {h.wins.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {h.wins.map((a) => (
            <li key={a.step.key} className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-900">
              <CheckIcon className="size-3" />
              {a.label}
              {a.on && <span className="font-normal">{formatIsoDate(a.on)}</span>}
            </li>
          ))}
        </ul>
      )}
      {h.facts.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{h.facts.join(' · ')}</p>}
    </section>
  )
}

/** Every achievement with its date (add, fix or clear), and the deadlines. */
export function LoanDatesCard({ loan, workflow, file, onMarkClosed }: { loan: LoanProfile; workflow: Workflow; file: File; onMarkClosed?: () => void }) {
  const { list, due, h, today } = useLoanDates(loan, workflow, file)
  return (
    <>
      {due.length > 0 && (
        <Card title="Deadlines">
          <ul className="divide-y">
            {due.map((x) => (
              <li key={x.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <span className="min-w-40 flex-1">{x.label}</span>
                <span className="text-muted-foreground tabular-nums">{formatIsoDate(x.on)}</span>
                <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', TONE[x.state])}>{x.note}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title="Achievements" description={[`${h.reached} of ${h.total} reached`, ...h.facts].join(' · ')}>
        <div className="mb-3 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Achievements reached" aria-valuenow={h.reached} aria-valuemin={0} aria-valuemax={h.total}>
          <div className="h-full bg-emerald-600" style={{ width: `${h.total ? (h.reached / h.total) * 100 : 0}%` }} />
        </div>
        <ul className="divide-y">
          {list.map((a) => (
            <AchievementRow key={a.step.key} a={a} loan={loan} file={file} today={today} onMarkClosed={onMarkClosed} />
          ))}
        </ul>
      </Card>
    </>
  )
}

function AchievementRow({ a, loan, file, today, onMarkClosed }: { a: Achievement; loan: LoanProfile; file: File; today: string; onMarkClosed?: () => void }) {
  const setDate = useSetStepDate(loan.id, loan.organizationId)
  const mark = useMarkStep(loan.id, loan.organizationId)
  const [editing, setEditing] = useState(false)
  const [on, setOn] = useState<string | null>(null)
  const closedOnly = isLoanDate(a.step)
  const problem = editing ? dateProblem(on, today) : null
  const busy = setDate.isPending || mark.isPending

  const save = async () => {
    if (problem || !on) return
    const recorded = file.milestones.some((m) => m.milestone === a.step.milestone)
    const to = recorded ? null : movesTo(a.step.milestone, loan.stage)
    if (to && !(await confirmAction(`Record "${a.label}" on ${formatIsoDate(on)}? This also moves the file from ${stageLabel(loan.stage)} to ${stageLabel(to)}.`, { confirmLabel: 'Record and move' }))) return
    setDate.mutate(
      { step: a.step, on },
      {
        onSuccess: () => {
          setEditing(false)
          if (a.reached) return toast.success(`${a.label}: date saved`)
          // Just happened: offer the update texts. Filling in an older date only offers a button.
          const m = milestoneForStep(a.step.name)
          const now = !!m && daysBetween(on, today) <= 1
          if (now) void offerMilestoneUpdate(loan.id, m)
          toast.success(`${a.label}!`, now || !FEATURES.messageDrafts ? undefined : { action: { label: 'Send an update', onClick: () => void offerMilestoneUpdate(loan.id, m ?? 'other') } })
        },
        onError: (e) => toast.error(e.message),
      },
    )
  }
  const clear = async () => {
    if (!(await confirmAction(`Clear the recorded date for "${a.label}"? The file's status doesn't change.`, { confirmLabel: 'Clear', destructive: true }))) return
    mark.mutate(
      { step: a.step, status: null },
      {
        onSuccess: () => {
          setEditing(false)
          toast.success(`${a.label}: date cleared`)
        },
        onError: (e) => toast.error(e.message),
      },
    )
  }
  const note = a.warning ?? (a.source === 'stage' ? 'From the day the status changed. Edit it if it happened another day.' : a.source === 'letter' ? 'From the first pre-approval letter.' : a.source === 'loan' ? "From the closed loan's dates." : null)

  return (
    <li className="py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={cn('grid size-6 shrink-0 place-items-center rounded-full', a.reached ? (a.big ? 'bg-emerald-600 text-white' : 'bg-emerald-100 text-emerald-800') : 'text-muted-foreground')}>
          {a.reached ? a.big ? <TrophyIcon className="size-3.5" /> : <CheckIcon className="size-3.5" /> : <CircleIcon className="size-4" />}
        </span>
        <span className={cn('min-w-32 flex-1', a.reached ? a.big && 'font-semibold' : 'text-muted-foreground')}>{a.label}</span>
        <span className="text-muted-foreground tabular-nums">{a.on ? formatIsoDate(a.on) : a.skipped ? 'Not needed' : a.reached ? 'No date' : ''}</span>
        {closedOnly && !a.reached && a.step.key === 'closing' && onMarkClosed && (
          <Button size="xs" variant="outline" onClick={onMarkClosed}>
            Mark as Closed…
          </Button>
        )}
        {!closedOnly && !a.skipped && !editing && (
          <Button
            size="xs"
            variant={a.reached ? 'ghost' : 'outline'}
            aria-label={`${a.reached ? 'Edit date' : 'Add date'}: ${a.label}`}
            onClick={() => {
              setOn(a.on ?? (a.step.key === 'contract' ? loan.details.contractDate : null) ?? today)
              setEditing(true)
            }}
          >
            {a.reached && <PencilIcon />}
            {a.reached ? 'Edit' : 'Add date'}
          </Button>
        )}
      </div>
      {note && !editing && <p className={cn('ml-9 text-xs', a.warning ? 'text-amber-800' : 'text-muted-foreground')}>{note}</p>}
      {editing && (
        <div className="mt-2 ml-9 flex flex-wrap items-end gap-2">
          <DateInput label={`${a.label} on`} value={on} onChange={setOn} error={problem ?? undefined} className="w-44" />
          <Button size="sm" disabled={busy || !!problem} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </Button>
          {a.source === 'recorded' && (
            <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => void clear()}>
              <XIcon />
              Clear
            </Button>
          )}
        </div>
      )}
    </li>
  )
}
