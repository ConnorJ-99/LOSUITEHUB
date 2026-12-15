import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ArrowRightIcon, CheckIcon, ExternalLinkIcon, ImageIcon, KeyRoundIcon, LoaderIcon, RefreshCwIcon, SendIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { AgentBadge, ConnectGrokDialog } from '@/components/agents/parts'
import { timeAgo } from '@/lib/agents/display'
import { agentColor, atDesks, MAX_DESKS, TASK_STATUS_LABEL, type GrokAgent, type TaskStatus } from '@/lib/agents/model'
import { agentStatus, finishTask, officeAgents, runningTasks, setTaskStatus, startTask, systemNote } from '@/lib/agents/studio'
import { useStudio } from '@/lib/agents/useStudio'
import { useGrok, useGrokAgents, useGrokConnection } from '@/lib/api/agents'
import { cn } from 'cn'

const STATUS_COLOR = { working: '#1BAA73', waiting: '#EDA633', idle: '#9CABB1' } as const
const STATUS_WORD = { working: 'Working', waiting: 'Waiting on you', idle: 'Idle' } as const
const TASK_ORDER: TaskStatus[] = ['in_progress', 'needs_approval', 'todo', 'done']
const CHECK_EVERY_MS = 8000
const NO_AGENTS: GrokAgent[] = []

type OfficeWindow = Window & { AgentOffice?: { setAgents: (a: unknown[]) => void } }

/**
 * Agent Studio (Connor, 2026-12-15): the signed-in loan officer's own Grok
 * agents in a 3D office, with their work beside it. Each person connects their
 * own Grok key; MPS-HQ never creates agents, so someone with none has an empty
 * office. Nothing is sent or posted from here.
 */
export function AgentStudioPage() {
  const { state, update } = useStudio()
  const connection = useGrokConnection()
  const connected = !!connection.data?.connected
  const agentsQuery = useGrokAgents(connected)
  const agents = agentsQuery.data ?? NO_AGENTS
  const grok = useGrok()
  const [selected, setSelected] = useState('all')
  const [assignTo, setAssignTo] = useState('')
  const [ask, setAsk] = useState('')
  const [sending, setSending] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const desks = useMemo(() => officeAgents(state, agents), [state, agents])

  // Tell the office who is at which desk, on load and after every change.
  const pushAgents = useCallback(() => {
    try {
      ;(frame.current?.contentWindow as OfficeWindow | null)?.AgentOffice?.setAgents(desks)
    } catch {
      // the office is still loading; onLoad sends them
    }
  }, [desks])
  useEffect(pushAgents, [pushAgents])

  // Check on tasks still running in Grok; when one finishes, bring in its reply and files.
  const running = runningTasks(state)
  const latest = useRef({ running, grok, update })
  useEffect(() => {
    latest.current = { running, grok, update }
  })
  const checking = useRef(false)
  const anyRunning = running.length > 0
  useEffect(() => {
    if (!anyRunning || !connected) return
    const timer = window.setInterval(async () => {
      if (checking.current) return
      checking.current = true
      const { running, grok, update } = latest.current
      try {
        for (const t of running) {
          const run = await grok.run(t.agentId, t.runId!).catch(() => null)
          if (!run?.done) continue
          const files = run.ok ? await grok.files(t.agentId).catch(() => []) : []
          update((s) => finishTask(s, t.id, run, files))
          if (run.ok) toast.success(`${t.agentName} finished "${t.title}".`)
        }
      } finally {
        checking.current = false
      }
    }, CHECK_EVERY_MS)
    return () => window.clearInterval(timer)
  }, [anyRunning, connected])

  const byId = (id: string) => agents.find((a) => a.id === id)
  const selectedAgent = selected === 'all' ? undefined : byId(selected)
  const target = byId(assignTo) ?? selectedAgent ?? agents[0]
  const waiting = state.media.filter((m) => m.status === 'waiting').length
  const working = desks.filter((a) => a.status === 'working').length
  const tasks = state.tasks
    .filter((t) => !selectedAgent || t.agentId === selectedAgent.id)
    .filter((t) => t.status !== 'done')
    .sort((a, b) => TASK_ORDER.indexOf(a.status) - TASK_ORDER.indexOf(b.status) || b.createdAt.localeCompare(a.createdAt))
  const messages = state.messages.filter((m) => !selectedAgent || m.by === selectedAgent.id).slice(0, 40)

  const submit = async () => {
    const text = ask.trim()
    if (!text || !target || sending) return
    setSending(true)
    try {
      const runId = await grok.send(target.id, text)
      update((s) => startTask(s, target, text, runId))
      setAsk('')
    } catch (e) {
      toast.error((e as Error).message)
      update((s) => systemNote(s, `Couldn't give ${target.name} "${text}": ${(e as Error).message}`))
    } finally {
      setSending(false)
    }
  }

  const loading = connection.isLoading || (connected && agentsQuery.isLoading)
  const empty = !loading && agents.length === 0
  const notReachable = connection.isError

  return (
    <div className="flex flex-col gap-3 lg:h-[calc(100svh-2rem)]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-[22px] leading-tight">Agent Studio</h1>
        {agents.length > 0 && (
          <span className="text-sm text-muted-foreground tabular-nums">
            {agents.length} {agents.length === 1 ? 'agent' : 'agents'} · {working} working · {waiting} waiting on you
          </span>
        )}
        {connected ? (
          <button type="button" onClick={() => setConnecting(true)} className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
            Grok connected · key …{connection.data?.last4}
          </button>
        ) : (
          !loading && <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">Grok not connected</span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {connected && (
            <Button variant="ghost" size="sm" onClick={() => void agentsQuery.refetch()} disabled={agentsQuery.isFetching} title="Reload my agents from Grok">
              <RefreshCwIcon className={cn(agentsQuery.isFetching && 'animate-spin')} />
              Refresh
            </Button>
          )}
          <Button variant="outline" size="sm" asChild>
            <Link to="/media">
              <ImageIcon />
              Media{waiting ? ` (${waiting})` : ''}
            </Link>
          </Button>
          <Button size="sm" variant={connected ? 'outline' : 'default'} onClick={() => setConnecting(true)}>
            <KeyRoundIcon />
            {connected ? 'Grok key' : 'Connect Grok'}
          </Button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_400px]">
        {/* The visual field: the 3D office (public/agent-office.html). */}
        <div className="relative min-h-[420px] overflow-hidden rounded-xl border bg-[#aaca9f] shadow-soft">
          <iframe ref={frame} src="/agent-office.html" title="Agent office, 3D view of your AI agents" className="absolute inset-0 size-full border-0" onLoad={pushAgents} />
          {(empty || notReachable) && (
            <div className="absolute inset-x-0 bottom-6 flex justify-center px-4">
              <div className="max-w-md rounded-xl border bg-card/95 p-4 text-center shadow-lg backdrop-blur">
                {notReachable ? (
                  <>
                    <p className="font-semibold">Agent Studio can't reach Grok yet</p>
                    <p className="mt-1 text-sm text-muted-foreground">{(connection.error as Error).message}</p>
                  </>
                ) : !connected ? (
                  <>
                    <p className="font-semibold">Your office is empty</p>
                    <p className="mt-1 text-sm text-muted-foreground">Connect your Grok account and the agents you made there take their desks here. Only you see yours.</p>
                    <Button size="sm" className="mt-3" onClick={() => setConnecting(true)}>
                      <KeyRoundIcon />
                      Connect Grok
                    </Button>
                  </>
                ) : (
                  <>
                    <p className="font-semibold">No agents in your Grok account yet</p>
                    <p className="mt-1 text-sm text-muted-foreground">Make your agents in Grok, then press Refresh. They show up here, up to {MAX_DESKS} at desks.</p>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex min-h-0 flex-col gap-3">
          {/* Team */}
          <div className="rounded-xl border bg-card p-2 shadow-soft">
            {loading ? (
              <p className="flex items-center justify-center gap-2 px-2 py-3 text-sm text-muted-foreground">
                <LoaderIcon className="size-4 animate-spin" /> Loading your agents…
              </p>
            ) : agents.length === 0 ? (
              <p className="px-2 py-3 text-center text-sm text-muted-foreground">No agents.</p>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {atDesks(agents).map((a) => {
                  const s = agentStatus(state, a)
                  const on = selected === a.id
                  return (
                    <div key={a.id} className={cn('group relative rounded-lg border transition-colors', on ? 'border-primary bg-primary/5' : 'border-transparent hover:bg-muted')}>
                      <button type="button" aria-pressed={on} onClick={() => setSelected(on ? 'all' : a.id)} className="flex w-full min-w-0 items-start gap-2 p-2 text-left">
                        <AgentBadge name={a.name} color={agentColor(agents, a.id)} />
                        <span className="min-w-0 flex-1 pr-5">
                          <span className="flex items-center gap-1.5 text-sm font-semibold">
                            <span className="truncate">{a.name}</span>
                            <span className="size-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[s.status] }} title={STATUS_WORD[s.status]} />
                          </span>
                          <span className="mt-0.5 line-clamp-2 block text-xs text-foreground/80">{s.task}</span>
                        </span>
                      </button>
                      {a.url && (
                        <a href={a.url} target="_blank" rel="noreferrer" aria-label={`Open ${a.name} in Grok`} title={`Open ${a.name} in Grok`} className="absolute top-1.5 right-1.5 rounded p-1 text-muted-foreground opacity-60 group-hover:opacity-100 hover:bg-background hover:text-foreground">
                          <ExternalLinkIcon className="size-3.5" />
                        </a>
                      )}
                    </div>
                  )
                })}
                {agents.length > MAX_DESKS && <p className="col-span-2 px-1 text-[11px] text-muted-foreground">{agents.length - MAX_DESKS} more in Grok (the office has {MAX_DESKS} desks).</p>}
              </div>
            )}
          </div>

          {/* Tasks */}
          <div className="flex max-h-[38%] min-h-0 flex-col rounded-xl border bg-card shadow-soft">
            <div className="flex items-center justify-between border-b px-3 py-2">
              <p className="eyebrow">{selectedAgent ? `${selectedAgent.name}'s open tasks` : 'Open tasks'}</p>
              {selectedAgent && (
                <button type="button" className="text-xs font-medium text-primary" onClick={() => setSelected('all')}>
                  Show everyone
                </button>
              )}
            </div>
            <ul className="min-h-0 flex-1 divide-y overflow-y-auto">
              {tasks.length === 0 && <li className="px-3 py-4 text-center text-sm text-muted-foreground">Nothing open.</li>}
              {tasks.map((t) => (
                <li key={t.id} className="flex items-center gap-2 px-3 py-1.5">
                  <AgentBadge name={t.agentName} color={agentColor(agents, t.agentId)} size={20} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{t.title}</p>
                    <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      {t.status === 'in_progress' && <LoaderIcon className="size-3 animate-spin" />}
                      {t.agentName} · {TASK_STATUS_LABEL[t.status]}
                    </p>
                  </div>
                  {t.status === 'needs_approval' ? (
                    <Button variant="outline" size="xs" asChild>
                      <Link to="/media">
                        Review <ArrowRightIcon />
                      </Link>
                    </Button>
                  ) : (
                    <Button variant="ghost" size="xs" onClick={() => update((s) => setTaskStatus(s, t.id, 'done'))} title="Mark done">
                      <CheckIcon /> Done
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>

          {/* Team feed and the box to give an agent work */}
          <div className="flex min-h-[220px] flex-1 flex-col rounded-xl border bg-card shadow-soft">
            <p className="eyebrow border-b px-3 py-2">{selectedAgent ? `${selectedAgent.name}'s messages` : 'Team feed'}</p>
            <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2">
              {messages.length === 0 && <li className="py-4 text-center text-sm text-muted-foreground">{agents.length ? 'Give an agent a task below.' : 'Nothing yet.'}</li>}
              {messages.map((m) => (
                <li key={m.id} className="flex gap-2">
                  <AgentBadge name={m.byName} color={m.by === 'system' ? '#9CABB1' : agentColor(agents, m.by)} size={22} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] text-muted-foreground">
                      <span className="font-semibold text-foreground">{m.byName}</span> · {timeAgo(m.at)}
                      {m.action && <span className="ml-1.5 rounded bg-amber-100 px-1 py-px text-[10px] font-semibold text-amber-800">Action</span>}
                    </p>
                    <p className={cn('text-sm leading-snug whitespace-pre-line', m.by === 'system' && 'text-muted-foreground italic')}>{m.text}</p>
                    {m.action && (
                      <Link to="/media" className="text-xs font-medium text-primary">
                        Open in Media →
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <form
              className="flex items-center gap-2 border-t p-2"
              onSubmit={(e) => {
                e.preventDefault()
                void submit()
              }}
            >
              <select aria-label="Agent for this task" value={target?.id ?? ''} onChange={(e) => setAssignTo(e.target.value)} disabled={!agents.length} className="h-8 max-w-28 rounded-md border bg-background px-1.5 text-sm">
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <input
                value={ask}
                onChange={(e) => setAsk(e.target.value)}
                placeholder={target ? `Give ${target.name} a task…` : 'Connect Grok to give tasks'}
                disabled={!agents.length || sending}
                className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                aria-label="New task"
              />
              <Button type="submit" size="sm" disabled={!ask.trim() || !target || sending}>
                {sending ? <LoaderIcon className="animate-spin" /> : <SendIcon />}
                Assign
              </Button>
            </form>
          </div>
        </div>
      </div>

      {connecting && <ConnectGrokDialog connection={connection.data} onClose={() => setConnecting(false)} />}
    </div>
  )
}
