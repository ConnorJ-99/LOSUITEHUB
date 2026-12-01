import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { SupabaseClient } from '@supabase/supabase-js'
import { signMessages, type LinkState, type SignerInput, type SignStatus, type SignView } from '../../../supabase/functions/sign/rules'
import { db, keys, unwrap } from './client'
import { openDocument } from './documents'

// Signing documents (Connor, 2026-11-30, Stage 3). Everything is written by
// the `sign` Edge Function; the app only reads. Nothing is sent from here.

export interface SignReply {
  status: number
  body: {
    error?: string
    state?: LinkState | 'ask_email' | 'signed_out'
    session?: string
    from?: SignView['from']
    id?: string
    links?: { signerId: string; token: string }[]
    token?: string
    url?: string
    ok?: boolean
  } & Partial<Omit<SignView, 'state' | 'from'>>
}

/** Calls the sign function, as the team (signed in) or a signer (their link). */
export async function callSign(body: Record<string, unknown>, client: SupabaseClient = db()): Promise<SignReply> {
  const { data, error } = await client.functions.invoke('sign', { body })
  if (!error) return { status: 200, body: (data ?? {}) as SignReply['body'] }
  const ctx = (error as { context?: Response }).context
  if (ctx && typeof ctx.json === 'function') return { status: ctx.status, body: ((await ctx.json().catch(() => null)) ?? {}) as SignReply['body'] }
  return { status: 0, body: { error: 'Could not connect. Check your connection and try again.' } }
}

async function ask(body: Record<string, unknown>): Promise<SignReply['body']> {
  const r = await callSign(body)
  if (r.status !== 200) throw new Error(r.status === 404 && !r.body.error ? 'Signing is not set up in Supabase yet.' : (r.body.error ?? 'That did not work. Try again.'))
  return r.body
}

export interface SignRequest {
  id: string
  title: string
  status: SignStatus
  conditionId: string | null
  /** Also in the signer's MyHome. */
  showInMyhome: boolean
  createdAt: string
  closedAt: string | null
  signers: { id: string; contactId: string | null; name: string; email: string; expiresAt: string; viewedAt: string | null; signedAt: string | null; signedVia: string | null; declinedAt: string | null; declineReason: string | null }[]
}

const listKey = (loanId: string) => ['signRequests', loanId] as const

/** The file's documents out for signature, newest first. Null = the signing script hasn't run. */
export function useSignRequests(loanId: string) {
  return useQuery({
    queryKey: listKey(loanId),
    retry: false,
    refetchInterval: 60_000,
    queryFn: async (): Promise<SignRequest[] | null> => {
      const r = await db()
        .from('sign_requests')
        .select('id, title, status, condition_id, show_in_myhome, created_at, closed_at, signers:sign_signers!sign_signers_request_id_fkey ( id, contact_id, name, email, position, expires_at, first_viewed_at, signed_at, signed_via, declined_at, decline_reason )')
        .eq('loan_id', loanId)
        .order('created_at', { ascending: false })
      if (r.error) {
        if (r.error.code === '42P01' || r.error.code === 'PGRST205') return null
        throw new Error(r.error.message)
      }
      type Row = { id: string; title: string; status: SignStatus; condition_id: string | null; show_in_myhome: boolean; created_at: string; closed_at: string | null; signers: { id: string; contact_id: string | null; name: string; email: string; position: number; expires_at: string; first_viewed_at: string | null; signed_at: string | null; signed_via: string | null; declined_at: string | null; decline_reason: string | null }[] }
      return (r.data as unknown as Row[]).map((q) => ({
        id: q.id,
        title: q.title,
        status: q.status,
        conditionId: q.condition_id,
        showInMyhome: q.show_in_myhome,
        createdAt: q.created_at,
        closedAt: q.closed_at,
        signers: [...q.signers].sort((a, b) => a.position - b.position).map((s) => ({ id: s.id, contactId: s.contact_id, name: s.name, email: s.email, expiresAt: s.expires_at, viewedAt: s.first_viewed_at, signedAt: s.signed_at, signedVia: s.signed_via, declinedAt: s.declined_at, declineReason: s.decline_reason })),
      }))
    },
  })
}

function useRefresh(loanId: string) {
  const queryClient = useQueryClient()
  return () => {
    for (const k of [listKey(loanId), keys.conditions(loanId), keys.documents(loanId), keys.documentRequests(loanId)]) queryClient.invalidateQueries({ queryKey: k })
  }
}

export interface SendToSign {
  documentId: string
  conditionId: string | null
  title: string
  kind: 'upload' | 'letter'
  signers: SignerInput[]
  showInMyhome: boolean
}

/** Freezes the document and makes each person's link (shown once; only its hash is kept). */
export function useSendToSign(loanId: string) {
  const refresh = useRefresh(loanId)
  return useMutation({
    mutationFn: async (v: SendToSign) => {
      const r = await ask({ action: 'send', ...v })
      return { id: r.id!, links: r.links! }
    },
    onSettled: refresh,
  })
}

export function useSignAction(loanId: string) {
  const refresh = useRefresh(loanId)
  return useMutation({
    mutationFn: (v: { action: 'void' | 'finish'; requestId: string } | { action: 'show'; requestId: string; on: boolean } | { action: 'new_link'; signerId: string; name: string; email: string }) => ask(v),
    onSettled: refresh,
  })
}

/** Opens the signed PDF, or the document as it was sent. */
export async function openSignFile(requestId: string) {
  const tab = window.open('', '_blank')
  try {
    const { url } = await ask({ action: 'file', requestId })
    if (tab) tab.location.href = url!
    else window.location.href = url!
  } catch (e) {
    tab?.close()
    throw e
  }
}

export const openSource = (storagePath: string) => openDocument({ storagePath })

export interface SignDraft {
  organizationId: string
  loanId: string
  contactId: string
  firstName: string
  name: string
  to: string
  channel: 'text' | 'email'
  loName: string
  title: string
  url: string
}

/** Saves a text or email with someone's link to the Action Queue. He presses Send there. */
export function useDraftSignLink(loanId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: SignDraft) => {
      const m = signMessages(v)
      unwrap(
        await db()
          .from('action_items')
          .insert({
            organization_id: v.organizationId,
            loan_id: v.loanId,
            kind: 'draft_message',
            title: `Please sign: ${v.name}`,
            payload: { channel: v.channel, to: v.to, subject: v.channel === 'email' ? m.subject : null, body: v.channel === 'text' ? m.text : m.email, contactId: v.contactId },
            sources: [],
            confidence: null,
            due_on: null,
            ai_run_id: null,
          })
          .select('id'),
      )
    },
    onSettled: () => {
      for (const k of [keys.queue(loanId), keys.today]) queryClient.invalidateQueries({ queryKey: k })
    },
  })
}

// ---------------------------------------------------------------------------
// The signer's 24 hours on this device
// ---------------------------------------------------------------------------

const KEY = (token: string) => `mps-sign-session:${token.slice(0, 16)}`

export function savedSignSession(token: string): string | null {
  try {
    return localStorage.getItem(KEY(token))
  } catch {
    return null
  }
}

export function saveSignSession(token: string, session: string | null) {
  try {
    if (session) localStorage.setItem(KEY(token), session)
    else localStorage.removeItem(KEY(token))
  } catch {
    // Private window: they confirm their email again next time.
  }
}
