// Today (redesigned, Connor 2026-12-01): a command center that fits the screen.
// A compact header, four metrics, the Action Center (new leads and drafted
// messages) beside closings, pipeline and shortcuts. Everything else that used
// to be a section opens in a drawer from the header. Rules in
// src/lib/today/actionCenter.ts; nothing sends without a click.
import { useState } from 'react'
import { Link } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { InboxIcon, PlusIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { EmptyState, PageHeader } from '@/components/shared'
import { useNewLead } from '@/components/leads/new-lead-context'
import { ActionCenter } from '@/components/today/ActionCenter'
import { ItemDrawer, LeadDrawer } from '@/components/today/ReviewDrawers'
import { ClosingsBox, PipelineBox, QuickActionsBox } from '@/components/today/SideCards'
import { TodayPanel, type PanelId } from '@/components/today/TodayPanels'
import { useAnalysesNeedingReview } from '@/lib/api/analyses'
import { useMyAppointments } from '@/lib/api/appointments'
import { useReminderDrafts } from '@/lib/api/drafts'
import { useProcessingFiles } from '@/lib/api/fileRole'
import { useLeadFollowupMeta } from '@/lib/api/leadFollowups'
import { usePipeline } from '@/lib/api/loans'
import { useScheduledSends, useUnreadMessages } from '@/lib/api/messages'
import { useMyHomeActivity } from '@/lib/api/myhome'
import { useLastContacts } from '@/lib/api/nextAction'
import { useOpenPortalRequests, usePortalUploads } from '@/lib/api/portal'
import { useTodayData, type TodayData } from '@/lib/api/queue'
import { useMyOpenTasks } from '@/lib/api/tasks'
import { useMarkHandled, useOpenWebForms, type OpenWebForm } from '@/lib/api/webForms'
import { useAuth, type CurrentUser } from '@/lib/auth/context'
import { todayIso } from '@/lib/dates'
import { FEATURES } from '@/lib/features'
import { formatCompactCurrency } from '@/lib/format'
import { lastContactLabel } from '@/lib/leads/nextAction'
import { priorityList, type PriorityItem } from '@/lib/queue/priorityList'
import { buildToday } from '@/lib/queue/today'
import { contactStatus, inWorkspace, itemRow, leadRow, tabCounts, teamMembers, uncontactedLeads, unreadInWorkspace, upcomingClosings, waitingItems, type ActionRow, type ActionTab, type Viewer, type Workspace } from '@/lib/today/actionCenter'
import type { MyTask } from '@/lib/api/tasks'
import { ApplicationLinkButton } from '@/components/applications/ApplicationLinkButton'

type Drawer = { type: 'lead'; form: OpenWebForm } | { type: 'item'; item: TodayData['actions'][number] } | { type: 'panel'; panel: PanelId }

const wsKey = (id: string) => `mpshq.todayWorkspace.${id}`

function readWorkspace(user: CurrentUser): Workspace {
  try {
    const saved = localStorage.getItem(wsKey(user.id))
    if (saved) return saved
  } catch {
    // Private window: the default.
  }
  // The Admin login has no files of its own; it looks after everyone's.
  return user.role === 'admin' ? 'all' : 'mine'
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function Metric({ label, value, note, tone, to, onClick }: { label: string; value: number; note: string; tone: 'red' | 'blue' | 'green'; to?: string; onClick?: () => void }) {
  const look = cn('flex min-w-0 items-center gap-3 rounded-xl border border-l-4 bg-card px-3 py-2 text-left hover:bg-muted/40', value > 0 ? { red: 'border-l-urgent', blue: 'border-l-primary', green: 'border-l-emerald-600' }[tone] : 'border-l-border')
  const body = (
    <>
      <span className={cn('text-2xl leading-none font-bold tabular-nums', value > 0 ? { red: 'text-urgent', blue: 'text-primary', green: 'text-emerald-700' }[tone] : 'text-muted-foreground')}>{value}</span>
      <span className="min-w-0 leading-tight">
        <span className="block text-sm font-semibold">{label}</span>
        <span className="block truncate text-xs text-muted-foreground">{note}</span>
      </span>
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

export function TodayPage() {
  const { state } = useAuth()
  if (state.status === 'preview')
    return (
      <>
        <PageHeader title="Today" />
        <EmptyState icon={InboxIcon} title="Preview mode" description="Connect Supabase to see your day." />
      </>
    )
  return state.status === 'signedIn' ? <Dashboard key={state.user.id} user={state.user} /> : null
}

function Dashboard({ user }: { user: CurrentUser }) {
  const { openNewLead } = useNewLead()
  const queryClient = useQueryClient()
  const pipeline = usePipeline()
  const data = useTodayData()
  const forms = useOpenWebForms()
  const meta = useLeadFollowupMeta()
  const contacts = useLastContacts()
  const unread = useUnreadMessages()
  const tasks = useMyOpenTasks()
  const processing = useProcessingFiles()
  const appointments = useMyAppointments(7)
  const scheduled = useScheduledSends()
  const requests = useOpenPortalRequests()
  const uploads = usePortalUploads()
  const analyses = useAnalysesNeedingReview()
  const myhome = useMyHomeActivity()
  const markHandled = useMarkHandled()
  useReminderDrafts(true)

  const [saved, setSaved] = useState(() => readWorkspace(user))
  const [tab, setTab] = useState<ActionTab>('all')
  const [drawer, setDrawer] = useState<Drawer | null>(null)

  const today = todayIso()
  const loans = pipeline.data ?? []
  const team = teamMembers(loans, user.id)
  // Someone saved earlier who has no files you can see any more: back to the default.
  const ws: Workspace = saved === 'mine' || saved === 'all' || !pipeline.isSuccess || team.some((m) => m.id === saved) ? saved : user.role === 'admin' ? 'all' : 'mine'
  const pick = (next: Workspace) => {
    setSaved(next)
    try {
      localStorage.setItem(wsKey(user.id), next)
    } catch {
      // Private window: it just isn't remembered.
    }
  }
  const viewer: Viewer = { id: user.id, isAdmin: user.role === 'admin', processing: new Set((processing.data ?? []).map((f) => f.loanId)) }
  const byId = new Map(loans.map((l) => [l.id, l]))
  const loanOf = (id: string | null) => (id ? (byId.get(id) ?? null) : null)
  // Undefined = not a lead file (or the script hasn't run), so nothing is claimed about it.
  const contactOf = (id: string | null) => (id ? contacts.data?.get(id) : undefined)

  const items = waitingItems(data.data?.actions ?? [], ws, viewer, (id) => meta.data?.get(id)?.snoozedUntil, today)
  // Website leads go to the CRM (LOS cleanup, 2026-12-10): none are listed here.
  const leads = (FEATURES.webLeads ? (forms.data ?? []) : []).filter((f) => inWorkspace(ws, { loanId: f.loanId, loId: loanOf(f.loanId)?.assignedLo?.id ?? null }, viewer))
  const rows: ActionRow[] = [...leads.map((f) => leadRow(f, loanOf(f.loanId), contactOf(f.loanId), today)), ...items.map((i) => itemRow(i, loanOf(i.loanId), meta.data?.get(i.id)?.priority === 'high', contactOf(i.loanId), today))]
  const counts = tabCounts(rows)
  const uncontacted = uncontactedLeads(rows)
  const wsLoans = loans.filter((l) => inWorkspace(ws, { loanId: l.id, loId: l.assignedLo?.id ?? null }, viewer))
  const closings = upcomingClosings(wsLoans, today)
  const unreadHere = unreadInWorkspace(unread.data ?? [], loans, ws, viewer)
  const partnerReplies = unreadHere.filter((m) => m.partnerId && !m.contactId)
  const overdue = rows.filter((r) => r.type !== 'lead' && r.due === 'overdue').length

  const myTasks = tasks.data ?? []
  const entries = buildToday(
    [],
    // Priority items are in their own list, so they aren't listed twice.
    myTasks.flatMap((t) => (!t.action && t.loanId ? [{ id: t.id, loanId: t.loanId, borrowerName: t.borrowerName ?? 'No borrower', title: t.title, dueOn: t.dueOn }] : [])),
    (data.data?.loans ?? []).filter((l) => inWorkspace(ws, { loanId: l.loanId, loId: loanOf(l.loanId)?.assignedLo?.id ?? null }, viewer)),
    today,
  )
  const priority = priorityList(myTasks.filter((t): t is MyTask & PriorityItem => t.action !== null), today).showing
  const openTasks = priority.length + entries.filter((e) => e.type === 'task').length
  const lateTasks = priority.filter((t) => t.dueOn && t.dueOn < today).length + entries.filter((e) => e.date < today && e.type === 'task').length
  const panelCount: Record<PanelId, number> = {
    tasks: openTasks,
    appointments: appointments.data?.length ?? 0,
    scheduled: scheduled.data?.length ?? 0,
    portal: (requests.data?.length ?? 0) + (uploads.data?.length ?? 0) + (FEATURES.uploadReview ? (analyses.data?.length ?? 0) : 0),
    myhome: myhome.data?.length ?? 0,
    processing: (processing.data ?? []).filter((f) => f.stage !== 'closed' && f.stage !== 'lost').length,
    partners: partnerReplies.length,
  }
  const chips: { panel: PanelId; label: string; urgent?: boolean }[] = [
    { panel: 'tasks', label: 'Tasks', urgent: lateTasks > 0 },
    ...(FEATURES.inbox ? [{ panel: 'partners' as const, label: 'Partner replies' }] : []),
    { panel: 'appointments', label: 'Appointments' },
    ...(FEATURES.ghl ? [{ panel: 'scheduled' as const, label: 'Scheduled' }] : []),
    { panel: 'portal', label: 'Portal requests', urgent: true },
    { panel: 'myhome', label: 'MyHome' },
    { panel: 'processing', label: 'Processing' },
  ]

  const review = (r: ActionRow) => {
    if (r.type === 'lead') return setDrawer({ type: 'lead', form: r.form })
    const item = items.find((i) => i.id === r.itemId)
    if (item) setDrawer({ type: 'item', item })
  }
  const close = () => setDrawer(null)
  const decided = () => {
    close()
    // A sent message changes when they were last contacted.
    queryClient.invalidateQueries({ queryKey: ['pipeline'] })
  }
  const done = (form: OpenWebForm) =>
    markHandled.mutate(
      { id: form.id, handled: true },
      {
        onSuccess: () => {
          setDrawer((d) => (d?.type === 'lead' && d.form.id === form.id ? null : d))
          toast.success(`${form.name}: done`, { action: { label: 'Undo', onClick: () => markHandled.mutate({ id: form.id, handled: false }) } })
        },
        onError: (e) => toast.error(e.message),
      },
    )

  const hour = new Date().getHours()
  const first = user.fullName.split(' ')[0]
  const summary = [uncontacted && `${plural(uncontacted, 'lead')} to contact`, counts.drafts && `${plural(counts.drafts, 'message')} to approve`, overdue && `${overdue} overdue`].filter(Boolean).join(' · ') || 'Nothing waiting for you'
  const problem = data.error ?? forms.error ?? pipeline.error ?? tasks.error
  const member = team.find((m) => m.id === ws)

  return (
    <div className="flex flex-col gap-4 lg:h-[calc(100svh-2rem)] lg:min-h-[600px]">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-navy px-4 py-2.5 text-navy-foreground">
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="truncate text-lg leading-tight font-semibold">
            Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}
            {first ? `, ${first}` : ''}
          </h1>
          <p className="text-xs text-white/75">
            {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })} · {data.isLoading || forms.isLoading ? 'Loading…' : summary}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {chips
            .filter((c) => c.panel === 'tasks' || panelCount[c.panel] > 0)
            .map((c) => (
              <button key={c.panel} type="button" onClick={() => setDrawer({ type: 'panel', panel: c.panel })} className="flex h-7 items-center gap-1.5 rounded-md border border-white/20 px-2 text-xs font-medium hover:bg-white/10">
                {c.label}
                <span className={cn('min-w-4 rounded px-1 text-center tabular-nums', c.urgent && panelCount[c.panel] > 0 ? 'bg-urgent text-white' : 'bg-white/15')}>{panelCount[c.panel]}</span>
              </button>
            ))}
        </div>
        <div className="flex items-center gap-2">
          <select aria-label="Workspace" value={ws} onChange={(e) => pick(e.target.value)} className="h-8 max-w-44 rounded-md border border-white/20 bg-navy px-2 text-sm text-white">
            <option value="mine">My Workspace</option>
            <option value="all">All Team Members</option>
            {team.length > 0 && (
              <optgroup label="Team member">
                {team.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <ApplicationLinkButton />
          <Button onClick={() => openNewLead()}>
            <PlusIcon />
            New Lead
          </Button>
        </div>
      </header>

      <div className={cn('grid shrink-0 grid-cols-2 gap-3', FEATURES.webLeads && FEATURES.inbox ? 'lg:grid-cols-4' : FEATURES.webLeads || FEATURES.inbox ? 'lg:grid-cols-3' : 'lg:grid-cols-2')}>
        {FEATURES.webLeads && <Metric label="New Leads" value={uncontacted} note={uncontacted === counts.leads ? 'Not contacted yet' : `Not contacted, of ${counts.leads} waiting`} tone="red" onClick={() => setTab('leads')} />}
        <Metric label="Drafted Messages" value={counts.drafts} note="Waiting for approval" tone="blue" onClick={() => setTab('drafts')} />
        {FEATURES.inbox && <Metric label="Unread Messages" value={unreadHere.length} note={partnerReplies.length ? `${partnerReplies.length} from partners` : 'Open the Inbox'} tone="blue" to="/inbox" />}
        <Metric label="Upcoming Closings" value={closings.upcoming.length} note={`Next 30 days · ${formatCompactCurrency(closings.volume)}`} tone="green" to="/pipeline/closings" />
      </div>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,3fr)] lg:grid-rows-[minmax(0,1fr)]">
        <ActionCenter
          key={ws}
          rows={rows}
          tab={tab}
          onTab={setTab}
          loading={data.isLoading || forms.isLoading || pipeline.isLoading}
          error={problem ? problem.message : null}
          team={member ? [member] : [{ id: user.id, name: user.fullName }, ...team]}
          onReview={review}
        />
        <div className="flex min-h-0 flex-col gap-3 lg:overflow-y-auto">
          <ClosingsBox loans={wsLoans} today={today} />
          <PipelineBox loans={wsLoans} />
          <QuickActionsBox onNewLead={() => openNewLead()} onTasks={() => setDrawer({ type: 'panel', panel: 'tasks' })} />
        </div>
      </div>

      {drawer?.type === 'lead' && (
        <LeadDrawer
          form={drawer.form}
          loan={loanOf(drawer.form.loanId)}
          contactLabel={contactOf(drawer.form.loanId) === undefined ? 'Not tracked on this file' : `${contactStatus(drawer.form.receivedAt, contactOf(drawer.form.loanId)) === 'contacted' ? 'Contacted' : 'Not contacted since'} · ${lastContactLabel(contactOf(drawer.form.loanId) ?? null, new Date())}`}
          busy={markHandled.isPending}
          onDone={() => done(drawer.form)}
          onClose={close}
        />
      )}
      {drawer?.type === 'item' && <ItemDrawer key={drawer.item.id} item={drawer.item} file={drawer.item} loan={loanOf(drawer.item.loanId)} onClose={decided} />}
      {drawer?.type === 'panel' && <TodayPanel panel={drawer.panel} count={panelCount[drawer.panel]} tasks={myTasks} entries={entries} partners={partnerReplies} onClose={close} />}
    </div>
  )
}
