// What used to be whole sections of Today, each a click away in a drawer
// (Connor, 2026-12-01): tasks and deadlines, appointments, scheduled messages,
// portal requests, MyHome, the files you process, and partner replies.
import { Link } from 'react-router'
import { TodayAppointmentsCard } from '@/components/messages/AppointmentCards'
import { ScheduledCard } from '@/components/messages/ScheduledCard'
import { MyHomeActivityCard } from '@/components/myhome/MyHomeActivityCard'
import { PortalRequestsCard } from '@/components/portal/PortalRequestsCard'
import { ProcessingFilesCard } from '@/components/queue/ProcessingFilesCard'
import { TasksPanel } from '@/components/queue/TasksPanel'
import { SideDrawer } from '@/components/shared/SideDrawer'
import type { UnreadMessage } from '@/lib/api/messages'
import type { MyTask } from '@/lib/api/tasks'
import { relativeTime } from '@/lib/dates'
import { groupBySender } from '@/lib/messaging/freshGroups'
import type { TodayEntry } from '@/lib/queue/today'

export type PanelId = 'tasks' | 'appointments' | 'scheduled' | 'portal' | 'myhome' | 'processing' | 'partners'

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
