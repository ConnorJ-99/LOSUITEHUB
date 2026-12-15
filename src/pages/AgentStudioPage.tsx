import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ArrowRightIcon, CheckIcon, ImageIcon, PlayIcon, RotateCcwIcon, SendIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { confirmAction } from '@/components/shared'
import { BotBadge } from '@/components/agents/parts'
import { makerName, timeAgo } from '@/lib/agents/display'
import { BOTS, TASK_STATUS_LABEL, type BotId, type TaskStatus } from '@/lib/agents/sample'
import { agentStatus, assignTask, officeAgents, routeTask, setTaskStatus } from '@/lib/agents/studio'
import { resetStudio, updateStudio, useStudio } from '@/lib/agents/useStudio'
import { cn } from 'cn'

const STATUS_COLOR = { working: '#1BAA73', waiting: '#EDA633', idle: '#9CABB1' } as const
const STATUS_WORD = { working: 'Working', waiting: 'Waiting on you', idle: 'Idle' } as const
const TASK_ORDER: TaskStatus[] = ['in_progress', 'needs_approval', 'todo', 'done']

type OfficeWindow = Window & { AgentOffice?: { setAgents: (a: unknown[]) => void } }

/**
 * Agent Studio (Connor, 2026-12-15): the AI team in a 3D office, with each
 * bot's work beside it. Sample data until the bots are connected; nothing is
 * sent from here.
 */
export function AgentStudioPage() {
  const state = useStudio()
  const [selected, setSelected] = useState<BotId | 'all'>('all')
  const [ask, setAsk] = useState('')
  const frame = useRef<HTMLIFrameElement>(null)
  const agents = useMemo(() => officeAgents(state), [state])

  // Tell the office who is doing what, on load and after every change.
  const pushAgents = useCallback(() => {
    try {
      ;(frame.current?.contentWindow as OfficeWindow | null)?.AgentOffice?.setAgents(agents)
    } catch {
      // the office is still loading; onLoad sends them
    }
  }, [agents])
  useEffect(pushAgents, [pushAgents])

  const waiting = state.media.filter((m) => m.status === 'waiting').length
  const working = agents.filter((a) => a.status === 'working').length
  const tasks = state.tasks
    .filter((t) => selected === 'all' || t.owner === selected)
    .filter((t) => t.status !== 'done')
    .sort((a, b) => TASK_ORDER.indexOf(a.status) - TASK_ORDER.indexOf(b.status) || b.createdAt.localeCompare(a.createdAt))
  const messages = state.messages.filter((m) => selected === 'all' || m.botId === selected).slice(0, 30)
  const goesTo = ask.trim() ? (selected === 'all' ? routeTask(ask) : selected) : null

  const submit = () => {
    if (!ask.trim()) return
    updateStudio((s) => assignTask(s, ask, goesTo ?? undefined))
    setAsk('')
  }

  return (
    <div className="flex flex-col gap-3 lg:h-[calc(100svh-2rem)]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-[22px] leading-tight">Agent Studio</h1>
        <span className="text-sm text-muted-foreground tabular-nums">
          {working} working · {waiting} waiting on you
        </span>
        <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">Sample data · bots not connected yet</span>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link to="/media">
              <ImageIcon />
              Media{waiting ? ` (${waiting})` : ''}
            </Link>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              if (await confirmAction('Put the sample tasks, messages and media back? Your approvals and added media on this computer are cleared.', { confirmLabel: 'Reset', destructive: true })) resetStudio()
            }}
          >
            <RotateCcwIcon />
            Reset
          </Button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_400px]">
        {/* The visual field: the 3D office (public/agent-office.html). */}
        <div className="relative min-h-[420px] overflow-hidden rounded-xl border bg-[#aaca9f] shadow-soft">
          <iframe ref={frame} src="/agent-office.html" title="Agent office, 3D view of the AI team" className="absolute inset-0 size-full border-0" onLoad={pushAgents} />
        </div>

        <div className="flex min-h-0 flex-col gap-3">
          {/* Team */}
          <div className="rounded-xl border bg-card p-2 shadow-soft">
            <div className="grid grid-cols-2 gap-1.5">
              {BOTS.map((b) => {
                const a = agentStatus(state, b.id)
                const on = selected === b.id
                return (
                  <button
                    key={b.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setSelected(on ? 'all' : b.id)}
                    className={cn('flex min-w-0 items-start gap-2 rounded-lg border p-2 text-left transition-colors', on ? 'border-primary bg-primary/5' : 'border-transparent hover:bg-muted')}
                  >
                    <BotBadge id={b.id} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-sm font-semibold">
                        {b.name}
                        <span className="size-2 rounded-full" style={{ background: STATUS_COLOR[a.status] }} title={STATUS_WORD[a.status]} />
                      </span>
                      <span className="block text-[11px] text-muted-foreground">{b.role}</span>
                      <span className="mt-0.5 line-clamp-2 block text-xs text-foreground/80">{a.task}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Tasks */}
          <div className="flex max-h-[38%] min-h-0 flex-col rounded-xl border bg-card shadow-soft">
            <div className="flex items-center justify-between border-b px-3 py-2">
              <p className="eyebrow">{selected === 'all' ? 'Open tasks' : `${makerName(selected)}'s open tasks`}</p>
              {selected !== 'all' && (
                <button type="button" className="text-xs font-medium text-primary" onClick={() => setSelected('all')}>
                  Show everyone
                </button>
              )}
            </div>
            <ul className="min-h-0 flex-1 divide-y overflow-y-auto">
              {tasks.length === 0 && <li className="px-3 py-4 text-center text-sm text-muted-foreground">Nothing open.</li>}
              {tasks.map((t) => (
                <li key={t.id} className="flex items-center gap-2 px-3 py-1.5">
                  <BotBadge id={t.owner} size={20} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{t.title}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {TASK_STATUS_LABEL[t.status]}
                      {t.clientName ? ` · ${t.clientName}` : ''}
                    </p>
                  </div>
                  {t.status === 'needs_approval' ? (
                    <Button variant="outline" size="xs" asChild>
                      <Link to="/media">
                        Review <ArrowRightIcon />
                      </Link>
                    </Button>
                  ) : t.status === 'todo' ? (
                    <Button variant="ghost" size="xs" onClick={() => updateStudio((s) => setTaskStatus(s, t.id, 'in_progress'))} title="Start">
                      <PlayIcon /> Start
                    </Button>
                  ) : (
                    <Button variant="ghost" size="xs" onClick={() => updateStudio((s) => setTaskStatus(s, t.id, 'done'))} title="Mark done">
                      <CheckIcon /> Done
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>

          {/* Team feed and the box to give the team work */}
          <div className="flex min-h-[220px] flex-1 flex-col rounded-xl border bg-card shadow-soft">
            <p className="eyebrow border-b px-3 py-2">{selected === 'all' ? 'Team feed' : `${makerName(selected)}'s messages`}</p>
            <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2">
              {messages.map((m) => (
                <li key={m.id} className="flex gap-2">
                  <BotBadge id={m.botId} size={22} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] text-muted-foreground">
                      <span className="font-semibold text-foreground">{makerName(m.botId)}</span> · {timeAgo(m.at)}
                      {m.kind === 'action' && <span className="ml-1.5 rounded bg-amber-100 px-1 py-px text-[10px] font-semibold text-amber-800">Action</span>}
                    </p>
                    <p className="text-sm leading-snug">{m.text}</p>
                    {m.mediaId && (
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
                submit()
              }}
            >
              <input
                value={ask}
                onChange={(e) => setAsk(e.target.value)}
                placeholder={selected === 'all' ? 'Give the team a task…' : `Give ${makerName(selected)} a task…`}
                className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                aria-label="New task"
              />
              {goesTo && <span className="hidden text-[11px] whitespace-nowrap text-muted-foreground sm:inline">→ {makerName(goesTo)}</span>}
              <Button type="submit" size="sm" disabled={!ask.trim()}>
                <SendIcon />
                Assign
              </Button>
            </form>
          </div>
        </div>
      </div>
    </div>
  )
}
