// "Tasks" on the Pipeline (Connor, 2026-12-13; was on Today): your priority
// list, open tasks and loan deadlines, with anything waiting for your decision
// (an LO Assistant's stage request or new lead, a contract to check) on top.
import { useState } from 'react'
import { ListTodoIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { SideDrawer } from '@/components/shared/SideDrawer'
import { ActionEntry } from '@/components/queue/ActionEntry'
import { TasksPanel } from '@/components/queue/TasksPanel'
import { useProcessingFiles } from '@/lib/api/fileRole'
import { useLeadFollowupMeta } from '@/lib/api/leadFollowups'
import { usePipeline } from '@/lib/api/loans'
import { useTodayData } from '@/lib/api/queue'
import { useMyOpenTasks, type MyTask } from '@/lib/api/tasks'
import { useAuth, type CurrentUser } from '@/lib/auth/context'
import { todayIso } from '@/lib/dates'
import { priorityList, type PriorityItem } from '@/lib/queue/priorityList'
import { buildToday } from '@/lib/queue/today'
import { inWorkspace, waitingItems, type Viewer, type Workspace } from '@/lib/today/actionCenter'

export function PipelineTasks({ link = false }: { /** As "View all tasks" in the Needs attention card. */ link?: boolean }) {
  const { state } = useAuth()
  return state.status === 'signedIn' ? <TasksButton user={state.user} link={link} /> : null
}

function TasksButton({ user, link }: { user: CurrentUser; link: boolean }) {
  const [open, setOpen] = useState(false)
  const pipeline = usePipeline()
  const data = useTodayData()
  const meta = useLeadFollowupMeta()
  const tasks = useMyOpenTasks()
  const processing = useProcessingFiles()
  const today = todayIso()
  // The Admin login has no files of its own; it looks after everyone's.
  const ws: Workspace = user.role === 'admin' ? 'all' : 'mine'
  const viewer: Viewer = { id: user.id, isAdmin: user.role === 'admin', processing: new Set((processing.data ?? []).map((f) => f.loanId)) }
  const loOf = new Map((pipeline.data ?? []).map((l) => [l.id, l.assignedLo?.id ?? null]))

  const waiting = waitingItems(data.data?.actions ?? [], ws, viewer, (id) => meta.data?.get(id)?.snoozedUntil, today)
  const mine = tasks.data ?? []
  const entries = buildToday(
    [],
    // Priority items are in their own list, so they aren't listed twice.
    mine.flatMap((t) => (!t.action && t.loanId ? [{ id: t.id, loanId: t.loanId, borrowerName: t.borrowerName ?? 'No borrower', title: t.title, dueOn: t.dueOn }] : [])),
    (data.data?.loans ?? []).filter((l) => inWorkspace(ws, { loanId: l.loanId, loId: loOf.get(l.loanId) ?? null }, viewer)),
    today,
  )
  const priority = priorityList(mine.filter((t): t is MyTask & PriorityItem => t.action !== null), today).showing
  const count = waiting.length + priority.length + entries.filter((e) => e.type === 'task').length
  const late = priority.some((t) => t.dueOn && t.dueOn < today) || entries.some((e) => e.type === 'task' && e.date < today)
  const error = tasks.error ?? data.error

  return (
    <>
      {link ? (
        <button type="button" onClick={() => setOpen(true)} title={late ? 'Some tasks are overdue' : 'Your tasks and loan deadlines'} className="shrink-0 text-[13px] font-medium text-primary hover:text-accent-foreground hover:underline">
          View all tasks{count > 0 && ' (' + count + ')'}
        </button>
      ) : (
        <Button variant="outline" onClick={() => setOpen(true)} title={late ? 'Some tasks are overdue' : 'Your tasks and loan deadlines'}>
          <ListTodoIcon />
          Tasks
          {count > 0 && <span className={cn('rounded-full px-1.5 text-xs font-semibold tabular-nums', late ? 'bg-destructive/10 text-destructive' : 'bg-muted text-foreground')}>{count}</span>}
        </Button>
      )}
      {open && (
        <SideDrawer title="Tasks and deadlines" onClose={() => setOpen(false)} wide>
          {error && <p className="text-sm text-destructive">{error.message}</p>}
          {waiting.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-muted-foreground">Waiting for your decision ({waiting.length})</h3>
              {waiting.map((item) => (
                <ActionEntry key={item.id} item={item} file={item} showFile />
              ))}
            </section>
          )}
          <TasksPanel tasks={mine} entries={entries} />
        </SideDrawer>
      )}
    </>
  )
}
