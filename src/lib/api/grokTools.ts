import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { readGrokToolsStatus, type GrokPermission } from '@/lib/agents/grokTools'
import { db, unwrap } from './client'

const statusKey = (organizationId: string) => ['grokTools', organizationId] as const

/** A plain message when the Grok tools script hasn't been run yet. */
const friendly = (e: Error) => (/grok_tools_|schema cache|does not exist/i.test(e.message) ? new Error('Run the Grok tools database script in Supabase first.') : e)

/** This login's Grok tools key and switches (Settings → Grok). */
export function useGrokToolsStatus(organizationId: string) {
  return useQuery({
    queryKey: statusKey(organizationId),
    retry: false,
    queryFn: async () => {
      const r = await db().rpc('grok_tools_status', { p_organization_id: organizationId })
      if (r.error) throw friendly(new Error(r.error.message))
      return readGrokToolsStatus(r.data)
    },
  })
}

function useRefresh(organizationId: string) {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: statusKey(organizationId) })
}

/** Makes a new key (an old one stops working) and returns it; it is shown once. */
export function useNewGrokToolsKey(organizationId: string) {
  const refresh = useRefresh(organizationId)
  return useMutation({
    mutationFn: async () => {
      const r = await db().rpc('grok_tools_new_key', { p_organization_id: organizationId })
      if (r.error) throw friendly(new Error(r.error.message))
      return r.data as string
    },
    onSuccess: refresh,
  })
}

/** Turn off: the key stops working at once. */
export function useTurnOffGrokTools(organizationId: string) {
  const refresh = useRefresh(organizationId)
  return useMutation({
    mutationFn: async () => {
      unwrap(await db().rpc('grok_tools_turn_off', { p_organization_id: organizationId }))
    },
    onSuccess: refresh,
  })
}

export function useSetGrokPermission(organizationId: string) {
  const refresh = useRefresh(organizationId)
  return useMutation({
    mutationFn: async ({ permission, on }: { permission: GrokPermission; on: boolean }) => {
      unwrap(await db().rpc('grok_tools_set_permission', { p_organization_id: organizationId, p_permission: permission, p_on: on }))
    },
    onSettled: refresh,
  })
}
