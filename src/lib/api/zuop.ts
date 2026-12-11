// Send one person to Zuop, the CRM, by hand (Connor, 2026-12-11: new leads go
// only manually). Through the zuop Edge Function as the signed-in person; it
// checks they can see the person and saves the Zuop link on them.
import { useMutation } from '@tanstack/react-query'
import { db } from './client'

type ZuopReply = { ok?: boolean; skipped?: string; linked?: boolean; created?: boolean; assigned?: boolean; problem?: string; status?: number; error?: string }

/** What to tell Connor about one send. */
export function zuopOutcome(r: ZuopReply): { ok: boolean; message: string } {
  if (r.skipped === 'already_linked') return { ok: true, message: 'Already in Zuop: they were sent before.' }
  if (r.linked) return { ok: true, message: 'Zuop already had them, so MPS-HQ linked that lead.' }
  if (r.created) return { ok: true, message: r.assigned ? 'Added to Zuop and assigned to their loan officer.' : 'Added to Zuop (not assigned: no matching loan officer in Zuop).' }
  if (r.problem === 'no_key') return { ok: false, message: 'Zuop is not set up: add ZUOP_API_KEY in Supabase Edge Function secrets.' }
  if (r.problem === 'no_contact_info') return { ok: false, message: 'Not sent: they need an email or a 10-digit phone.' }
  return { ok: false, message: r.error ?? `Zuop did not take it${r.status ? ` (answer ${r.status})` : ''}. Try again later.` }
}

export function useSendLeadToZuop() {
  return useMutation({
    mutationFn: async ({ contactId, loanId }: { contactId: string; loanId: string }) => {
      const { data, error } = await db().functions.invoke('zuop', { body: { task: 'push', contactId, loanId, kind: 'lead' } })
      let body = (data ?? {}) as ZuopReply
      if (error) {
        const ctx = (error as { context?: Response }).context
        body = ctx && typeof ctx.json === 'function' ? ((await ctx.json().catch(() => null)) ?? { error: error.message }) : { error: error.message }
      }
      return zuopOutcome(body)
    },
  })
}
