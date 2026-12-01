// What used to be whole sections of Today, each a click away in a drawer
// (Connor, 2026-12-01): tasks and deadlines, appointments, scheduled messages,
// portal requests, MyHome, the files you process, and partner replies.
import { Link } from 'react-router'
import { CalendarClockIcon, CheckIcon, ListTodoIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { TodayAppointmentsCard } from '@/components/messages/AppointmentCards'
import { ScheduledCard } from '@/components/messages/ScheduledCard'
import { MyHomeActivityCard } from '@/components/myhome/MyHomeActivityCard'
import { PortalRequestsCard } from '@/components/portal/PortalRequestsCard'
import { PriorityListCard } from '@/components/queue/PriorityList'
import { ProcessingFilesCard } from '@/components/queue/ProcessingFilesCard'
import { SideDrawer } from '@/components/shared/SideDrawer'
import type { UnreadMessage } from '@/lib/api/messages'
import { useToggleTask, type MyTask } from '@/lib/api/tasks'
import { formatIsoDate, relativeTime, todayIso } from '@/lib/dates'
import { groupBySender } from '@/lib/messaging/freshGroups'
import { priorityTone, toneBorder } from '@/lib/pipeline/priority'
import { groupToday, type TodayEntry } from '@/lib/queue/today'

export type PanelId = 'tasks' | 'appointments' | 'scheduled' | 'portal' | 'myhome' | 'processing' | 'partners'

function TaskRow({ entry }: { entry: Extract<TodayEntry, { type: 'task' }> }) {
  const toggle = useToggleTask(entry.loanId)
  return (
    <div className={cn('flex items-center gap-3 rounded-lg border bg-card px-3 py-2', toneBorder(priorityTone([entry.task.dueOn], null, todayIso())))}>
      <ListTodoIcon className="size-4 shrink-0 text-muted-foreground" />
      <Link to={`/loans/${entry.loanId}`} className="min-w-0 flex-1 hover:underline">
        <p className="truncate text-sm">{entry.task.title}</p>
        <p className="text-xs text-muted-foreground">
          {entry.borrowerName}
          {entry.task.dueOn ? ` · due ${formatIsoDate(entry.task.dueOn)}` : ' · no due date'}
        </p>
      </Link>
      <Button
        size="xs"
        variant="outline"
        disabled={toggle.isPending}
        onClick={() => toggle.mutate({ id: entry.task.id, done: true }, { onSuccess: () => toast.success('Task done'), onError: (e) => toast.error(e.message) })}
      >
        <CheckIcon />
        Done
      </Button>
    </div>
  )
}

function DateRow({ entry }: { entry: Extract<TodayEntry, { type: 'date' }> }) {
  return (
    <Link to={`/loans/${entry.loanId}`} className={cn('flex items-center gap-3 rounded-lg border bg-card px-3 py-2 hover:underline', toneBorder(priorityTone([entry.date], null, todayIso())))}>
      <CalendarClockIcon className="size-4 shrink-0 text-primary" />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">
          {entry.label}: {formatIsoDate(entry.date)}
        </p>
        <p className="text-xs text-muted-foreground">{entry.borrowerName}</p>
      </div>
    </Link>
  )
}

function TasksPanel({ tasks, entries }: { tasks: MyTask[]; entries: TodayEntry[] }) {
  const groups = groupToday(entries, todayIso())
  return (
    <>
      <PriorityListCard tasks={tasks} />
      {(
        [
          ['Overdue', groups.overdue],
          ['Today', groups.today],
          ['Coming up', groups.upcoming],
        ] as const
      ).map(([label, list]) =>
        list.length ? (
          <section key={label} className="space-y-2">
            <h3 className={cn('text-xs font-semibold', label === 'Overdue' ? 'text-destructive' : 'text-muted-foreground')}>
              {label} ({list.length})
            </h3>
            {list.map((e) => (e.type === 'task' ? <TaskRow key={`t-${e.task.id}`} entry={e} /> : e.type === 'date' ? <DateRow key={`d-${e.loanId}-${e.label}`} entry={e} /> : null))}
          </section>
        ) : null,
      )}
    </>
  )
}

/** The Inbox lists clients only, so title, insurance and realtor replies are here; each opens the file, where they're read. */
function PartnerReplies({ messages }: { messages: UnreadMessage[] }) {
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {groupBySender(messages).map(({ key, latest: m, count }) => (
        <li key={key}>
          <Link to={m.loanId ? `/loans/${m.loanId}` : '/partners'} className="flex justify-between gap-2 px-3 py-2 hover:bg-muted">
            <span className="truncate font-medium">
              {m.name || 'Partner'} {count > 1 && <span className="font-normal text-muted-foreground">({count})</span>}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{relativeTime(m.sentAt)}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

const TITLE: Record<PanelId, string> = { tasks: 'Tasks and deadlines', appointments: 'Appointments', scheduled: 'Scheduled messages', portal: 'Portal requests', myhome: 'MyHome', processing: "Files I'm processing", partners: 'Partner replies' }

export function TodayPanel({ panel, count, tasks, entries, partners, onClose }: { panel: PanelId; count: number; tasks: MyTask[]; entries: TodayEntry[]; partners: UnreadMessage[]; onClose: () => void }) {
  return (
    <SideDrawer title={TITLE[panel]} onClose={onClose} wide={panel === 'tasks'}>
      {panel !== 'tasks' && count === 0 && <p className="py-8 text-center text-muted-foreground">Nothing left here.</p>}
      {panel === 'tasks' && <TasksPanel tasks={tasks} entries={entries} />}
      {panel === 'appointments' && <TodayAppointmentsCard />}
      {panel === 'scheduled' && <ScheduledCard />}
      {panel === 'portal' && <PortalRequestsCard />}
      {panel === 'myhome' && <MyHomeActivityCard />}
      {panel === 'processing' && <ProcessingFilesCard />}
      {panel === 'partners' && count > 0 && <PartnerReplies messages={partners} />}
    </SideDrawer>
  )
}
