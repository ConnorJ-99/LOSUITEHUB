// Agent Studio and Media rules (Connor, 2026-12-15). Pure functions, tested in
// studio.test.ts. The agents are the loan officer's own Grok agents; tasks,
// the team feed and Media are kept in the browser under their login.
// Nothing here sends anything: "Approved" only marks a piece approved.

import { atDesks, emptyStudio, kindFor, type AgentMessage, type AgentTask, type GrokAgent, type MediaAsset, type MediaItem, type StudioState } from './model'

export const studioKey = (userId: string) => `mpshq.agents.v3.${userId}`

const newId = (prefix: string, now: string) => prefix + '-' + Date.parse(now).toString(36) + Math.random().toString(36).slice(2, 6)

// ---------------------------------------------------------------- the office

/** What the 3D office (public/agent-office.html, window.AgentOffice.setAgents) takes. */
export interface OfficeAgent {
  id: string
  name: string
  status: 'working' | 'waiting' | 'idle'
  task: string
}

/** Working on a task (here or in Grok) → working; something waits in Media → waiting; else idle. */
export function agentStatus(state: StudioState, agent: GrokAgent): OfficeAgent {
  const doing = state.tasks.find((t) => t.agentId === agent.id && t.status === 'in_progress')
  const waiting = state.media.filter((m) => m.by === agent.id && m.status === 'waiting').length
  if (doing) return { id: agent.id, name: agent.name, status: 'working', task: doing.title }
  if (agent.status === 'ACTIVE') return { id: agent.id, name: agent.name, status: 'working', task: 'Working in Grok.' }
  if (waiting) return { id: agent.id, name: agent.name, status: 'waiting', task: `${waiting} waiting on your approval in Media.` }
  return { id: agent.id, name: agent.name, status: 'idle', task: 'Ready for a new task.' }
}

/** The first six of the loan officer's agents at their desks (none = empty office). */
export const officeAgents = (state: StudioState, agents: GrokAgent[]): OfficeAgent[] => atDesks(agents).map((a) => agentStatus(state, a))

// ---------------------------------------------------------------- tasks

/** The task Grok accepted: In progress until its run finishes. */
export function startTask(state: StudioState, agent: Pick<GrokAgent, 'id' | 'name'>, text: string, runId: string | null, now = new Date().toISOString()): StudioState {
  const title = text.trim()
  if (!title) return state
  const task: AgentTask = { id: newId('t', now), title, agentId: agent.id, agentName: agent.name, runId: runId ?? undefined, status: runId ? 'in_progress' : 'todo', createdAt: now }
  const asked: AgentMessage = { id: newId('m', now), by: 'me', byName: 'You', text: `${agent.name}: ${title}`, at: now }
  return { ...state, tasks: [task, ...state.tasks], messages: [asked, ...state.messages] }
}

/** A note from MPS-HQ in the feed (e.g. why a task couldn't be sent). */
export function systemNote(state: StudioState, text: string, now = new Date().toISOString()): StudioState {
  return { ...state, messages: [{ id: newId('m', now), by: 'system', byName: 'MPS-HQ', text, at: now }, ...state.messages] }
}

/** Tasks still running in Grok, to check on. */
export const runningTasks = (state: StudioState) => state.tasks.filter((t) => t.status === 'in_progress' && t.runId)

export interface FinishedRun {
  ok: boolean
  status: string
  text: string
}
export interface GrokFile {
  path: string
  type: 'image' | 'video'
  updatedAt: string | null
}

/** Files the agent made for this task: new since it was given, and not in Media yet. */
export function newFiles(state: StudioState, task: AgentTask, files: GrokFile[]): GrokFile[] {
  const known = new Set(state.media.flatMap((m) => (m.asset?.source === 'grok' && m.asset.agentId === task.agentId ? [m.asset.path] : [])))
  return files.filter((f) => !known.has(f.path) && (!f.updatedAt || f.updatedAt >= task.createdAt))
}

/**
 * The run finished: the agent's reply goes in the feed, and its reply and any
 * new pictures or videos go to Media, waiting on approval. A failed run puts
 * the task back to To do.
 */
export function finishTask(state: StudioState, taskId: string, run: FinishedRun, files: GrokFile[], now = new Date().toISOString()): StudioState {
  const task = state.tasks.find((t) => t.id === taskId)
  if (!task || task.status !== 'in_progress') return state
  if (!run.ok) {
    const why = run.status === 'CANCELLED' ? 'was cancelled' : run.status === 'EXPIRED' ? 'ran out of time' : 'ran into an error'
    return systemNote({ ...state, tasks: state.tasks.map((t) => (t.id === taskId ? { ...t, status: 'todo' } : t)) }, `${task.agentName}'s task "${task.title}" ${why} in Grok. It's back in To do.`, now)
  }
  const fresh = newFiles(state, task, files)
  const words = run.text.trim()
  const make = (asset: MediaAsset | undefined, i: number): MediaItem => ({
    id: newId('md', new Date(Date.parse(now) + i).toISOString()),
    by: task.agentId,
    byName: task.agentName,
    kind: kindFor(`${task.title} ${words}`),
    title: fresh.length > 1 ? `${task.title} (${i + 1} of ${fresh.length})` : task.title,
    body: words,
    asset,
    status: 'waiting',
    createdAt: now,
    taskId,
  })
  const media: MediaItem[] = fresh.length ? fresh.map((f, i) => make({ type: f.type, source: 'grok', agentId: task.agentId, path: f.path }, i)) : words ? [make(undefined, 0)] : []
  const said: AgentMessage = {
    id: newId('m', now),
    by: task.agentId,
    byName: task.agentName,
    text: (words ? words.slice(0, 600) + (words.length > 600 ? '…' : '') : 'Finished.') + (fresh.length ? `\n(${fresh.length} ${fresh.length === 1 ? 'file' : 'files'} in Media)` : ''),
    action: media.length > 0,
    at: now,
  }
  return {
    ...state,
    tasks: state.tasks.map((t) => (t.id === taskId ? { ...t, status: media.length ? 'needs_approval' : 'done' } : t)),
    messages: [said, ...state.messages],
    media: [...media, ...state.media],
  }
}

export function setTaskStatus(state: StudioState, taskId: string, status: AgentTask['status']): StudioState {
  return { ...state, tasks: state.tasks.map((t) => (t.id === taskId ? { ...t, status } : t)) }
}

// ---------------------------------------------------------------- media

export type MediaFilter = 'waiting' | 'approved' | 'rejected' | 'saved' | 'all'
export const MEDIA_FILTERS: { id: MediaFilter; label: string }[] = [
  { id: 'waiting', label: 'Waiting on me' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Sent back' },
  { id: 'saved', label: 'My saved' },
  { id: 'all', label: 'All' },
]
export type TypeFilter = 'all' | 'image' | 'video' | 'text'

/** Newest first, by status, maker ('all', 'me' or an agent id), type and words. */
export function filterMedia(items: MediaItem[], status: MediaFilter, maker: string, search: string, type: TypeFilter = 'all'): MediaItem[] {
  const q = search.trim().toLowerCase()
  return items
    .filter((m) => status === 'all' || m.status === status)
    .filter((m) => maker === 'all' || m.by === maker)
    .filter((m) => type === 'all' || (type === 'text' ? !m.asset : m.asset?.type === type))
    .filter((m) => !q || `${m.title} ${m.body} ${m.channel ?? ''}`.toLowerCase().includes(q))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export const mediaCount = (items: MediaItem[], status: MediaFilter) => (status === 'all' ? items.length : items.filter((m) => m.status === status).length)

/** Approve (optionally with edited words): marks it ready; the task is Done once nothing from it waits. Sends nothing. */
export function approveMedia(state: StudioState, id: string, edits?: Partial<Pick<MediaItem, 'title' | 'body' | 'channel'>>, now = new Date().toISOString()): StudioState {
  const item = state.media.find((m) => m.id === id)
  if (!item) return state
  const media = state.media.map((m) => (m.id === id ? { ...m, ...edits, status: 'approved' as const, decidedAt: now, rejectReason: undefined } : m))
  const stillWaiting = item.taskId && media.some((m) => m.taskId === item.taskId && m.status === 'waiting')
  return { ...state, media, tasks: item.taskId && !stillWaiting ? setTaskStatus(state, item.taskId, 'done').tasks : state.tasks }
}

/** Send back with an optional reason: its task goes back to To do. */
export function rejectMedia(state: StudioState, id: string, reason: string, now = new Date().toISOString()): StudioState {
  const item = state.media.find((m) => m.id === id)
  if (!item) return state
  const media = state.media.map((m) => (m.id === id ? { ...m, status: 'rejected' as const, decidedAt: now, rejectReason: reason.trim() || undefined } : m))
  return { ...state, media, tasks: item.taskId ? setTaskStatus(state, item.taskId, 'todo').tasks : state.tasks }
}

/** Change the words without deciding. */
export function editMedia(state: StudioState, id: string, edits: Partial<Pick<MediaItem, 'title' | 'body' | 'channel'>>): StudioState {
  return { ...state, media: state.media.map((m) => (m.id === id ? { ...m, ...edits } : m)) }
}

export function addMedia(state: StudioState, item: { title: string; body: string; channel?: string; asset?: MediaAsset }, now = new Date().toISOString()): StudioState {
  const media: MediaItem = { id: newId('md', now), by: 'me', byName: 'You', kind: 'caption', title: item.title.trim(), body: item.body.trim(), channel: item.channel?.trim() || undefined, asset: item.asset, status: 'saved', createdAt: now }
  return { ...state, media: [media, ...state.media] }
}

export function removeMedia(state: StudioState, id: string): StudioState {
  return { ...state, media: state.media.filter((m) => m.id !== id) }
}

/** A pasted picture or video link: https only; videos by their file ending. */
export function linkAsset(url: string): MediaAsset | null {
  const u = url.trim()
  if (!/^https:\/\/[^\s]+$/i.test(u)) return null
  return { type: /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(u) ? 'video' : 'image', source: 'link', url: u }
}

// ---------------------------------------------------------------- saving

/** This login's saved state, or an empty one. */
export function loadStudio(userId: string, storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): StudioState {
  try {
    const raw = storage?.getItem(studioKey(userId))
    if (raw) {
      const p = JSON.parse(raw) as StudioState
      if (p?.version === 3 && [p.tasks, p.messages, p.media].every(Array.isArray)) return p
    }
  } catch {
    // fall through to empty
  }
  return emptyStudio()
}

/** False when the browser's storage is full (usually a big picture). */
export function saveStudio(userId: string, state: StudioState, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): boolean {
  try {
    storage?.setItem(studioKey(userId), JSON.stringify(state))
    return true
  } catch {
    return false
  }
}
