// Agent Studio's data (Connor, 2026-12-15). The agents are each loan officer's
// own Grok Build cloud agents, read from Grok with their own key; MPS-HQ never
// creates agents. Someone with none (or no key connected) has an empty office.
// Tasks, the team feed and Media are kept in the browser under that login.

/** The office has six desks. */
export const MAX_DESKS = 6

/**
 * Desk colors in the 3D office (public/agent-office.html), in desk order:
 * teal, amber, purple, pink, orange, blue. An agent's color is its desk's.
 */
export const DESK_COLORS = ['#35C7A4', '#FFAF2C', '#9E82FF', '#F079AD', '#FF7056', '#4EA6FF'] as const

/** One of the loan officer's agents, as Grok lists it. */
export interface GrokAgent {
  id: string
  name: string
  /** ACTIVE, IDLE or ARCHIVED (Grok's words). */
  status: string
  latestRunId: string | null
  url: string | null
  updatedAt: string | null
}

export type TaskStatus = 'todo' | 'in_progress' | 'needs_approval' | 'done'

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  needs_approval: 'Needs my approval',
  done: 'Done',
}

export interface AgentTask {
  id: string
  title: string
  agentId: string
  /** The agent's name when the task was given. */
  agentName: string
  /** Grok's run for this task, while and after it runs. */
  runId?: string
  status: TaskStatus
  createdAt: string
}

export interface AgentMessage {
  id: string
  /** An agent's id, 'me' or 'system'. */
  by: string
  byName: string
  text: string
  /** true = needs the loan officer (something is waiting in Media). */
  action?: boolean
  at: string
}

/** social = a post; content = anything else; caption = the loan officer's own. */
export type MediaKind = 'social' | 'content' | 'caption'
/** waiting = needs approval; saved = the loan officer's own. */
export type MediaStatus = 'waiting' | 'approved' | 'rejected' | 'saved'

export const MEDIA_KIND_LABEL: Record<MediaKind, string> = { social: 'Social post', content: 'Content', caption: 'Caption' }

/**
 * A picture or video. From Grok: the agent's file, opened through MPS-HQ each
 * time (Grok's links last 15 minutes). An upload: a picture kept in this
 * browser. A link: any https address.
 */
export type MediaAsset =
  | { type: 'image' | 'video'; source: 'grok'; agentId: string; path: string }
  | { type: 'image'; source: 'upload'; url: string }
  | { type: 'image' | 'video'; source: 'link'; url: string }

export interface MediaItem {
  id: string
  /** An agent's id, or 'me'. */
  by: string
  byName: string
  kind: MediaKind
  title: string
  /** Where it would go, e.g. "Instagram · @mps.mortgage". */
  channel?: string
  body: string
  asset?: MediaAsset
  status: MediaStatus
  createdAt: string
  decidedAt?: string
  rejectReason?: string
  taskId?: string
}

export interface StudioState {
  version: 3
  tasks: AgentTask[]
  messages: AgentMessage[]
  media: MediaItem[]
}

export const emptyStudio = (): StudioState => ({ version: 3, tasks: [], messages: [], media: [] })

/** The agents at desks: the first six Grok lists. */
export const atDesks = (agents: GrokAgent[]) => agents.slice(0, MAX_DESKS)

/** An agent's desk color; grey for 'system' or an agent no longer listed. */
export function agentColor(agents: GrokAgent[], by: string): string {
  if (by === 'me') return '#1670BE'
  const i = atDesks(agents).findIndex((a) => a.id === by)
  return i >= 0 ? DESK_COLORS[i] : '#9CABB1'
}

const SOCIAL = /instagram|facebook|linkedin|tiktok|youtube|threads|\bx\b|twitter|reel|story/i
/** A piece for a social platform is a social post; anything else is content. */
export const kindFor = (text: string): MediaKind => (SOCIAL.test(text) ? 'social' : 'content')
