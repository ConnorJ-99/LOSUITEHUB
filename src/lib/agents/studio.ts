// Agent Studio and Media rules (Connor, 2026-12-15). Pure functions, tested in
// studio.test.ts. Nothing here sends anything: "Approved" only marks a piece
// approved. The bots are sample data until they're connected; Connor's clicks
// are kept in this browser (localStorage), not the database.

import { BOTS, OFFICE_SEATS, botById, buildSample, type AgentMessage, type AgentTask, type BotId, type MediaItem, type MediaKind, type StudioState } from './sample'

export const STUDIO_STORAGE_KEY = 'mpshq.agents.v1'

/** What the 3D office (public/agent-office.html, window.AgentOffice.setAgents) takes. */
export interface OfficeAgent {
  id: string
  name: string
  status: 'working' | 'waiting' | 'idle'
  task: string
}

/** Working on something → working; only waiting on Connor → waiting; nothing open → idle. */
export function agentStatus(state: StudioState, botId: BotId): OfficeAgent {
  const bot = botById(botId)!
  const mine = state.tasks.filter((t) => t.owner === botId)
  const doing = mine.find((t) => t.status === 'in_progress')
  const waiting = mine.filter((t) => t.status === 'needs_approval').length
  if (doing) return { id: botId, name: bot.name, status: 'working', task: doing.title + (doing.clientName ? ` (${doing.clientName})` : '') }
  if (waiting) return { id: botId, name: bot.name, status: 'waiting', task: `${waiting} waiting on your approval in Media.` }
  return { id: botId, name: bot.name, status: 'idle', task: 'Ready for a new assignment.' }
}

/** The four bots in their office seats, so each robot keeps its color. */
export const officeAgents = (state: StudioState): OfficeAgent[] => OFFICE_SEATS.map((id) => agentStatus(state, id))

export type MediaFilter = 'waiting' | 'approved' | 'rejected' | 'saved' | 'all'
export const MEDIA_FILTERS: { id: MediaFilter; label: string }[] = [
  { id: 'waiting', label: 'Waiting on me' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Sent back' },
  { id: 'saved', label: 'My saved' },
  { id: 'all', label: 'All' },
]

/** Newest first, by status, maker and words. */
export function filterMedia(items: MediaItem[], status: MediaFilter, maker: BotId | 'me' | 'all', search: string): MediaItem[] {
  const q = search.trim().toLowerCase()
  return items
    .filter((m) => status === 'all' || m.status === status)
    .filter((m) => maker === 'all' || m.botId === maker)
    .filter((m) => !q || `${m.title} ${m.body} ${m.channel ?? ''}`.toLowerCase().includes(q))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export const mediaCount = (items: MediaItem[], status: MediaFilter) => (status === 'all' ? items.length : items.filter((m) => m.status === status).length)

const setTask = (tasks: AgentTask[], id: string | undefined, status: AgentTask['status']) => (id ? tasks.map((t) => (t.id === id ? { ...t, status } : t)) : tasks)

/** Approve (optionally with edited words): marks it ready and moves its task to Done. Sends nothing. */
export function approveMedia(state: StudioState, id: string, edits?: Partial<Pick<MediaItem, 'title' | 'body'>>, now = new Date().toISOString()): StudioState {
  const item = state.media.find((m) => m.id === id)
  if (!item) return state
  return {
    ...state,
    media: state.media.map((m) => (m.id === id ? { ...m, ...edits, status: 'approved', decidedAt: now, rejectReason: undefined } : m)),
    tasks: setTask(state.tasks, item.taskId, 'done'),
  }
}

/** Send back with an optional reason: its task goes back to To do for the bot. */
export function rejectMedia(state: StudioState, id: string, reason: string, now = new Date().toISOString()): StudioState {
  const item = state.media.find((m) => m.id === id)
  if (!item) return state
  return {
    ...state,
    media: state.media.map((m) => (m.id === id ? { ...m, status: 'rejected', decidedAt: now, rejectReason: reason.trim() || undefined } : m)),
    tasks: setTask(state.tasks, item.taskId, 'todo'),
  }
}

/** Change the words or picture without deciding. */
export function editMedia(state: StudioState, id: string, edits: Partial<Pick<MediaItem, 'title' | 'body' | 'channel' | 'imageUrl'>>): StudioState {
  return { ...state, media: state.media.map((m) => (m.id === id ? { ...m, ...edits } : m)) }
}

export function addMedia(state: StudioState, item: { title: string; body: string; channel?: string; imageUrl?: string; kind?: MediaKind }, now = new Date().toISOString()): StudioState {
  const id = 'md-' + Date.parse(now).toString(36) + Math.random().toString(36).slice(2, 6)
  const media: MediaItem = { id, botId: 'me', kind: item.kind ?? 'caption', title: item.title.trim(), body: item.body.trim(), channel: item.channel?.trim() || undefined, imageUrl: item.imageUrl, status: 'saved', createdAt: now }
  return { ...state, media: [media, ...state.media] }
}

export function removeMedia(state: StudioState, id: string): StudioState {
  return { ...state, media: state.media.filter((m) => m.id !== id), tasks: state.tasks.map((t) => (t.mediaId === id ? { ...t, mediaId: undefined } : t)) }
}

export function setTaskStatus(state: StudioState, taskId: string, status: AgentTask['status']): StudioState {
  return { ...state, tasks: setTask(state.tasks, taskId, status) }
}

/**
 * Who gets a task Connor types (a stand-in until the bots are connected, the
 * same keyword rule as Bot Studio): leads or buyers → James, posts or content →
 * Emily, brand, flyers or compliance → Quincy, anything else → Captain.
 */
export function routeTask(text: string): BotId {
  const t = text.toLowerCase()
  if (/\b(lead|leads|buyer|buyers|borrower|client|follow[- ]?up|call)\b/.test(t)) return 'james'
  if (/\b(post|posts|content|caption|instagram|facebook|tiktok|video|reel|newsletter|blog)\b/.test(t)) return 'emily'
  if (/\b(brand|flyer|flyers|logo|compliance|nmls|design)\b/.test(t)) return 'quincy'
  return 'captain'
}

/** Adds the task (To do) and the bot's reply in the team feed. */
export function assignTask(state: StudioState, text: string, owner: BotId = routeTask(text), now = new Date().toISOString()): StudioState {
  const title = text.trim()
  if (!title) return state
  const stamp = Date.parse(now).toString(36)
  const bot = botById(owner)!
  const task: AgentTask = { id: 't-' + stamp, title, owner, status: 'todo', createdAt: now }
  const asked: AgentMessage = { id: 'm-' + stamp + 'a', botId: 'me', text: title, kind: 'update', at: now }
  const reply: AgentMessage = { id: 'm-' + stamp + 'b', botId: owner, text: `Got it. It's on my list${owner === 'captain' ? '' : ` (${bot.role.toLowerCase()})`}.`, kind: 'update', at: new Date(Date.parse(now) + 1000).toISOString() }
  return { ...state, tasks: [task, ...state.tasks], messages: [reply, asked, ...state.messages] }
}

/** Saved state, or the sample when nothing (or something unreadable) is saved. */
export function loadStudio(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): StudioState {
  try {
    const raw = storage?.getItem(STUDIO_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as StudioState
      if (parsed?.version === 1 && Array.isArray(parsed.tasks) && Array.isArray(parsed.messages) && Array.isArray(parsed.media)) return parsed
    }
  } catch {
    // fall through to the sample
  }
  return buildSample()
}

/** False when the browser's storage is full (usually a big picture). */
export function saveStudio(state: StudioState, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): boolean {
  try {
    storage?.setItem(STUDIO_STORAGE_KEY, JSON.stringify(state))
    return true
  } catch {
    return false
  }
}

export { BOTS }
