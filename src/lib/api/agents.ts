import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FunctionsHttpError } from '@supabase/supabase-js'
import type { GrokAgent } from '@/lib/agents/model'
import type { FinishedRun, GrokFile } from '@/lib/agents/studio'
import { useAuth } from '@/lib/auth/context'
import { db } from './client'

// Agent Studio ↔ the "agents" Edge Function (Connor, 2026-12-15). Each loan
// officer's Grok key stays in Supabase (grok_connections); the browser never
// sees it, only "connected, ends in 1234".

/** Calls the agents function. Throws with a plain-English reason. */
async function call<T>(body: Record<string, unknown>): Promise<T> {
  let result: { data: unknown; error: unknown }
  try {
    result = await db().functions.invoke('agents', { body })
  } catch {
    throw new Error('MPS-HQ could not reach the agents function. It may not be deployed yet.')
  }
  if (result.error) {
    if (result.error instanceof FunctionsHttpError) {
      const detail = await result.error.context.json().catch(() => null)
      throw Object.assign(new Error(detail?.error ?? 'Grok could not answer just now. Try again in a moment.'), { code: detail?.code as string | undefined })
    }
    throw new Error('MPS-HQ could not reach the agents function. It may not be deployed yet.')
  }
  return result.data as T
}

function useOrg() {
  const { state } = useAuth()
  return state.status === 'signedIn' || state.status === 'preview' ? state.user.organizationId : null
}

export interface GrokConnection {
  /** The owner has set GROK_AGENTS_URL. */
  configured: boolean
  connected: boolean
  last4: string | null
}

/** Whether this login has a Grok key saved. */
export function useGrokConnection() {
  const organizationId = useOrg()
  return useQuery({
    queryKey: ['grok', 'connection', organizationId],
    enabled: !!organizationId,
    retry: false,
    staleTime: 5 * 60 * 1000,
    queryFn: () => call<GrokConnection>({ action: 'status', organizationId }),
  })
}

/** This login's agents in Grok (only once a key is connected). */
export function useGrokAgents(connected: boolean) {
  const organizationId = useOrg()
  return useQuery({
    queryKey: ['grok', 'agents', organizationId],
    enabled: !!organizationId && connected,
    retry: false,
    staleTime: 30 * 1000,
    refetchInterval: 60 * 1000,
    queryFn: async () => (await call<{ agents: GrokAgent[] }>({ action: 'list', organizationId })).agents,
  })
}

/** Connect, disconnect, send a task, check a run, list and open files. */
export function useGrok() {
  const organizationId = useOrg()
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: ['grok'] })
  return {
    organizationId,
    connect: async (key: string) => {
      const r = await call<{ last4: string }>({ action: 'connect', organizationId, key })
      await refresh()
      return r
    },
    disconnect: async () => {
      await call({ action: 'disconnect', organizationId })
      await refresh()
    },
    send: async (agentId: string, task: string) => (await call<{ runId: string | null }>({ action: 'send', organizationId, agentId, task })).runId,
    run: (agentId: string, runId: string) => call<FinishedRun & { done: boolean }>({ action: 'run', organizationId, agentId, runId }),
    files: async (agentId: string) => (await call<{ files: GrokFile[] }>({ action: 'files', organizationId, agentId })).files,
  }
}

/** A fresh link to one of an agent's files (Grok's links last 15 minutes, so it's renewed every 10). */
export function useGrokFileUrl(agentId: string, path: string, enabled = true) {
  const organizationId = useOrg()
  return useQuery({
    queryKey: ['grok', 'file', organizationId, agentId, path],
    enabled: enabled && !!organizationId,
    retry: false,
    staleTime: 10 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
    queryFn: async () => (await call<{ url: string }>({ action: 'file_url', organizationId, agentId, path })).url,
  })
}
