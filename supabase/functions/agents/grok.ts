// Agent Studio and Grok Build cloud agents (Connor, 2026-12-15): each loan
// officer connects their own Grok key, and MPS-HQ shows the agents they made
// in Grok, sends them tasks and picks up the pictures and videos they make.
// MPS-HQ never creates agents. Pure code, tested in grok.test.ts (Vitest),
// used by index.ts (Deno).
//
// API (docs.grok.com → Build → Cloud agents → API, v1): GET /v1/agents,
// POST /v1/agents/{id}/runs, GET /v1/agents/{id}/runs/{runId},
// GET /v1/agents/{id}/artifacts, GET /v1/agents/{id}/artifacts/download?path=.
// The address comes from the GROK_AGENTS_URL secret: the docs' examples show
// a host that isn't confirmed as Grok's, so no key is sent until Connor sets it.

export interface GrokAgent {
  id: string
  name: string
  /** ACTIVE, IDLE or ARCHIVED. */
  status: string
  latestRunId: string | null
  /** The agent's page in Grok. */
  url: string | null
  updatedAt: string | null
}

/** The agents from GET /v1/agents (archived ones left out), newest first. */
export function readAgents(json: unknown): GrokAgent[] {
  const items = (json as { items?: unknown })?.items
  if (!Array.isArray(items)) return []
  return items
    .map((i) => i as Record<string, unknown>)
    .filter((i) => typeof i.id === 'string' && i.status !== 'ARCHIVED')
    .map((i) => ({
      id: i.id as string,
      name: (typeof i.name === 'string' && i.name.trim()) || 'Agent',
      status: typeof i.status === 'string' ? i.status : 'IDLE',
      latestRunId: typeof i.latestRunId === 'string' ? i.latestRunId : null,
      url: typeof i.url === 'string' && /^https:\/\//.test(i.url) ? i.url : null,
      updatedAt: typeof i.updatedAt === 'string' ? i.updatedAt : null,
    }))
}

export const RUN_ACTIVE = ['CREATING', 'RUNNING', 'WAITING_FOR_BACKGROUND_WORK']
export const RUN_DONE = ['FINISHED', 'ERROR', 'CANCELLED', 'EXPIRED']

export interface RunState {
  status: string
  done: boolean
  ok: boolean
  /** The agent's final reply, when the run finished. */
  text: string
}

export function readRun(json: unknown): RunState {
  const r = ((json as { run?: unknown })?.run ?? json) as Record<string, unknown>
  const status = typeof r?.status === 'string' ? r.status : 'RUNNING'
  const result = r?.result
  const text = typeof result === 'string' ? result : typeof (result as { text?: unknown })?.text === 'string' ? (result as { text: string }).text : ''
  return { status, done: RUN_DONE.includes(status), ok: status === 'FINISHED', text: text.slice(0, 20000) }
}

export type MediaType = 'image' | 'video'
const IMAGE = /\.(png|jpe?g|gif|webp|avif)$/i
const VIDEO = /\.(mp4|webm|mov|m4v)$/i
export const mediaTypeFor = (path: string): MediaType | null => (IMAGE.test(path) ? 'image' : VIDEO.test(path) ? 'video' : null)

export interface GrokFile {
  path: string
  type: MediaType
  sizeBytes: number | null
  updatedAt: string | null
}

/** The pictures and videos in an agent's artifacts (other files left out). */
export function readFiles(json: unknown): GrokFile[] {
  const items = (json as { items?: unknown })?.items
  if (!Array.isArray(items)) return []
  return items
    .map((i) => i as Record<string, unknown>)
    .filter((i) => typeof i.path === 'string' && safePath(i.path))
    .flatMap((i) => {
      const type = mediaTypeFor(i.path as string)
      return type ? [{ path: i.path as string, type, sizeBytes: typeof i.sizeBytes === 'number' ? i.sizeBytes : null, updatedAt: typeof i.updatedAt === 'string' ? i.updatedAt : null }] : []
    })
}

/** Agent ids are like bc-<uuid>; nothing else goes into a Grok address. */
export const safeAgentId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(v)
export const safeRunId = safeAgentId
/** Only files under artifacts/, no climbing out. */
export const safePath = (v: unknown): v is string => typeof v === 'string' && v.startsWith('artifacts/') && !v.includes('..') && v.length < 500

/** A pasted key: trimmed, no spaces or quotes. */
export function checkKey(v: unknown): { key: string; last4: string } | { error: string } {
  const key = typeof v === 'string' ? v.trim().replace(/^["']|["']$/g, '') : ''
  if (!key) return { error: 'Paste your Grok API key.' }
  if (/\s/.test(key) || key.length < 10 || key.length > 400) return { error: "That doesn't look like a Grok API key. Copy it again from Grok → Dashboard → API Keys." }
  return { key, last4: key.slice(-4) }
}

/** The task text sent to an agent. */
export function checkTask(v: unknown): { text: string } | { error: string } {
  const text = typeof v === 'string' ? v.trim() : ''
  if (!text) return { error: 'Type a task first.' }
  if (text.length > 4000) return { error: 'That task is too long. Keep it under 4,000 characters.' }
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(text)) return { error: 'That looks like a Social Security number. Take it out and try again.' }
  return { text }
}

/** Plain-English message for a Grok error. */
export function grokError(status: number, body: unknown): { status: number; code: string; error: string } {
  const e = (body as { error?: unknown })?.error
  const code = typeof e === 'object' && e ? String((e as { code?: unknown }).code ?? '') : ''
  if (status === 401 || (status === 403 && code !== 'feature_unavailable'))
    return { status: 400, code: 'bad_key', error: 'Grok refused this API key. Make a new one in Grok → Dashboard → API Keys and connect it again.' }
  if (code === 'feature_unavailable') return { status: 400, code, error: 'Cloud agents are not available on this Grok account.' }
  if (code === 'agent_busy') return { status: 409, code, error: 'That agent is still working on something. Try again when it finishes.' }
  if (code === 'agent_archived') return { status: 409, code, error: 'That agent is archived in Grok. Unarchive it there first.' }
  if (status === 404) return { status: 404, code: 'not_found', error: 'Grok could not find that agent. It may have been deleted.' }
  if (status === 429) return { status: 429, code: 'busy', error: 'Too many requests to Grok right now. Wait a minute and try again.' }
  return { status: 502, code: 'failed', error: 'Grok could not answer just now. Try again in a moment.' }
}
