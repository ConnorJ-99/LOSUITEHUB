import { useEffect } from 'react'
import { FEATURES } from '@/lib/features'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { useAuth } from '@/lib/auth/context'
import type { MessageChannel } from './assistant'
import { db, keys, unwrap } from './client'

// GHL texts and emails in LOSuite (Phase 2b, Connor 2026-10-29). The
// ghl-inbound Edge Function copies them in; the app only reads them, marks
// them read, and (admins) says who an unmatched one is from. Who sees what is
// decided by the database: a person's messages follow their file, and only
// admins see unmatched ones.

const msgKeys = {
  all: ['messages'] as const,
  thread: (ids: string) => ['messages', 'thread', ids] as const,
  people: (loanId: string) => ['messages', 'people', loanId] as const,
  unread: ['messages', 'unread'] as const,
  inbox: ['messages', 'inbox'] as const,
  needsMatching: ['messages', 'needsMatching'] as const,
  consent: (ids: string) => ['messages', 'consent', ids] as const,
  fresh: ['messages', 'fresh'] as const,
  failed: ['messages', 'failed'] as const,
  scheduled: ['messages', 'scheduled'] as const,
}

/**
 * How often open screens look for messages that arrived. GHL's reply alert
 * and the 10-minute check save them on their own; this only refreshes what's
 * on screen (and stops while the tab is in the background).
 */
const LIVE_MS = 30_000

export type MatchedBy = 'ghl_id' | 'email' | 'phone' | 'admin'
export type MatchReason = 'shared_email' | 'shared_phone' | 'email_phone_differ' | 'linked_to_other_ghl' | 'no_match'

export const MATCHED_BY_LABEL: Record<MatchedBy, string> = { ghl_id: 'GHL link', email: 'Email', phone: 'Phone', admin: 'An admin' }
export const MATCH_REASON_LABEL: Record<MatchReason, string> = {
  shared_email: 'More than one person has this email',
  shared_phone: 'More than one person has this phone (a shared number)',
  email_phone_differ: 'The email and the phone belong to different people',
  linked_to_other_ghl: 'The person found is already linked to a different GHL contact',
  no_match: 'Nobody in MPS HQ has this email or phone',
}

export interface Message {
  id: string
  contactId: string | null
  loanId: string | null
  channel: MessageChannel
  direction: 'inbound' | 'outbound'
  subject: string | null
  body: string
  fromAddress: string | null
  toAddress: string | null
  status: string | null
  sentAt: string
  readAt: string | null
  matchStatus: 'matched' | 'needs_matching'
  matchedBy: MatchedBy | null
  matchReason: MatchReason | null
  candidateIds: string[]
  ghlContactId: string | null
  ghlContactName: string | null
  ghlContactEmail: string | null
  ghlContactPhone: string | null
  /** Documents sent with it from LOSuite. */
  attachments: { documentId: string; fileName: string }[]
  /** Why a send from MPS HQ failed; it stays on screen until it's resent or dismissed. */
  sendError: string | null
  failureClearedAt: string | null
}

export const MESSAGE_SELECT =
  'id, contact_id, loan_id, channel, direction, subject, body, from_address, to_address, status, sent_at, read_at, match_status, matched_by, match_reason, candidate_ids, ghl_contact_id, ghl_contact_name, ghl_contact_email, ghl_contact_phone, attachments, send_error, failure_cleared_at'

export interface MessageRow {
  id: string
  contact_id: string | null
  loan_id: string | null
  channel: MessageChannel
  direction: 'inbound' | 'outbound'
  subject: string | null
  body: string
  from_address: string | null
  to_address: string | null
  status: string | null
  sent_at: string
  read_at: string | null
  match_status: 'matched' | 'needs_matching'
  matched_by: MatchedBy | null
  match_reason: MatchReason | null
  candidate_ids: string[] | null
  ghl_contact_id: string | null
  ghl_contact_name: string | null
  ghl_contact_email: string | null
  ghl_contact_phone: string | null
  attachments: { documentId: string; fileName: string }[] | null
  send_error: string | null
  failure_cleared_at: string | null
}

export const toMessage = (r: MessageRow): Message => ({
  id: r.id,
  contactId: r.contact_id,
  loanId: r.loan_id,
  channel: r.channel,
  direction: r.direction,
  subject: r.subject,
  body: r.body,
  fromAddress: r.from_address,
  toAddress: r.to_address,
  status: r.status,
  sentAt: r.sent_at,
  readAt: r.read_at,
  matchStatus: r.match_status,
  matchedBy: r.matched_by,
  matchReason: r.match_reason,
  candidateIds: r.candidate_ids ?? [],
  ghlContactId: r.ghl_contact_id,
  ghlContactName: r.ghl_contact_name,
  ghlContactEmail: r.ghl_contact_email,
  ghlContactPhone: r.ghl_contact_phone,
  attachments: r.attachments ?? [],
  sendError: r.send_error,
  failureClearedAt: r.failure_cleared_at,
})

/** A send that failed and nobody has resent or dismissed yet. */
export const isOpenFailure = (m: Message) => m.direction === 'outbound' && m.status === 'failed' && !m.failureClearedAt

/** A borrower on the file, with what messaging needs to know about them. */
export interface FilePerson {
  id: string
  role: 'primary' | 'co_borrower'
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
  phoneDigits: string | null
  smsConsent: boolean | null
  emailConsent: boolean | null
  smsOptedOutAt: string | null
  emailOptedOutAt: string | null
  ghlContactId: string | null
}

export function useFilePeople(loanId: string) {
  return useQuery({
    queryKey: msgKeys.people(loanId),
    queryFn: async () => {
      const rows = unwrap<
        {
          role: 'primary' | 'co_borrower'
          contact: {
            id: string
            first_name: string
            last_name: string
            email: string | null
            phone: string | null
            phone_digits: string | null
            sms_consent: boolean | null
            email_consent: boolean | null
            sms_opted_out_at: string | null
            email_opted_out_at: string | null
            ghl_contact_id: string | null
          } | null
        }[]
      >(
        await db()
          .from('loan_borrowers')
          .select(
            'role, contact:contacts!loan_borrowers_contact_id_fkey ( id, first_name, last_name, email, phone, phone_digits, sms_consent, email_consent, sms_opted_out_at, email_opted_out_at, ghl_contact_id )',
          )
          .eq('loan_id', loanId),
      )
      return rows
        .filter((r) => r.contact)
        .map(
          ({ role, contact: c }): FilePerson => ({
            id: c!.id,
            role,
            firstName: c!.first_name,
            lastName: c!.last_name,
            email: c!.email,
            phone: c!.phone,
            phoneDigits: c!.phone_digits,
            smsConsent: c!.sms_consent,
            emailConsent: c!.email_consent,
            smsOptedOutAt: c!.sms_opted_out_at,
            emailOptedOutAt: c!.email_opted_out_at,
            ghlContactId: c!.ghl_contact_id,
          }),
        )
        .sort((a, b) => (a.role === b.role ? 0 : a.role === 'primary' ? -1 : 1))
    },
  })
}

/** Every text and email with these people, oldest first (the newest 300). */
export function useThread(contactIds: string[]) {
  const ids = [...contactIds].sort().join(',')
  return useQuery({
    queryKey: msgKeys.thread(ids),
    enabled: contactIds.length > 0,
    refetchInterval: LIVE_MS,
    queryFn: async () => {
      const rows = unwrap<MessageRow[]>(await db().from('messages').select(MESSAGE_SELECT).in('contact_id', contactIds).order('sent_at', { ascending: false }).limit(300))
      return rows.map(toMessage).reverse()
    },
  })
}

/** Received messages nobody has opened yet (only the ones you can see). */
export function useUnreadCount() {
  const { state } = useAuth()
  return useQuery({
    queryKey: msgKeys.unread,
    enabled: state.status === 'signedIn',
    refetchInterval: LIVE_MS,
    queryFn: async () => {
      const { count, error } = await db().from('messages').select('id', { count: 'exact', head: true }).eq('direction', 'inbound').is('read_at', null)
      if (error) throw new Error(error.message)
      return count ?? 0
    },
  })
}

/** Marks these people's received messages read (opening their Messages tab does this). */
export function useMarkRead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (contactIds: string[]) => {
      let total = 0
      for (const id of contactIds) total += unwrap<number>(await db().rpc('mark_messages_read', { p_contact_id: id }))
      return total
    },
    onSuccess: (n) => {
      if (n > 0) queryClient.invalidateQueries({ queryKey: msgKeys.all })
    },
  })
}

export interface InboxRow {
  contactId: string
  name: string
  loanId: string | null
  last: Message
  unread: number
}

/** The latest message per person you can see, newest first, with how many are unread. */
export function useInbox() {
  return useQuery({
    queryKey: msgKeys.inbox,
    refetchInterval: LIVE_MS,
    queryFn: async () => {
      const rows = unwrap<(MessageRow & { contact: { first_name: string; last_name: string } | null })[]>(
        await db()
          .from('messages')
          .select(`${MESSAGE_SELECT}, contact:contacts!messages_contact_id_fkey ( first_name, last_name )`)
          .eq('match_status', 'matched')
          .order('sent_at', { ascending: false })
          .limit(500),
      )
      const byPerson = new Map<string, InboxRow>()
      for (const r of rows) {
        const m = toMessage(r)
        if (!m.contactId) continue
        const row = byPerson.get(m.contactId) ?? { contactId: m.contactId, name: [r.contact?.first_name, r.contact?.last_name].filter(Boolean).join(' ') || 'Unknown', loanId: m.loanId, last: m, unread: 0 }
        if (m.direction === 'inbound' && !m.readAt) row.unread++
        byPerson.set(m.contactId, row)
      }
      return [...byPerson.values()]
    },
  })
}

export interface ReplySuggestion {
  channel: MessageChannel
  subject: string | null
  body: string
}

/**
 * "Suggest a reply" (Connor, 2026-11-16): the assistant writes a reply to the
 * person's latest messages, only when asked. Nothing is saved or sent; the
 * words go into the composer for the loan officer to edit and send.
 */
export async function suggestReply(v: { loanId: string; contactId: string; channel: MessageChannel }): Promise<ReplySuggestion> {
  const { data, error } = await db().functions.invoke<ReplySuggestion>('assistant', { body: { task: 'reply_suggest', ...v } })
  if (error || !data) {
    const detail = error instanceof FunctionsHttpError ? await error.context.json().catch(() => null) : null
    throw new Error(detail?.error ?? 'No suggestion this time. Try again.')
  }
  return data
}

/**
 * Translation (Connor, 2026-11-18), only when pressed: a client's message into
 * English (messageId), or what you typed into Spanish (text + loanId). Nothing
 * is saved or sent.
 */
export async function translateText(v: { messageId: string } | { loanId: string; text: string }): Promise<string> {
  const direction = 'messageId' in v ? 'to_en' : 'to_es'
  const { data, error } = await db().functions.invoke<{ translation: string }>('assistant', { body: { task: 'translate', direction, ...v } })
  if (error || !data?.translation) {
    const detail = error instanceof FunctionsHttpError ? await error.context.json().catch(() => null) : null
    throw new Error(detail?.error ?? "Couldn't translate this time. Try again.")
  }
  return data.translation
}

/** Whether you are this file's processor (file_role), who drafts for the loan officer; false before the file roles script has run. An LO Assistant sends from their own number. */
export async function isFileProcessor(loanId: string): Promise<boolean> {
  const r = await db().rpc('file_role', { loan: loanId })
  return !r.error && r.data === 'processor'
}

/** The toast after a send that may have been a processor's draft. */
export const sentOrDrafted = (r: SendResult, sent: string) => (r.drafted ? 'Saved for the loan officer to approve. Nothing was sent.' : sent)

/**
 * Approves one text or email now, to go out at a chosen time (Phase 2a).
 * Nothing is sent here: the every-minute timer sends it when it's due, as
 * the person who approved it, with every check run again then.
 */
export function useScheduleMessage() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { contactId: string; loanId: string; channel: MessageChannel; body: string; subject: string | null; idempotencyKey: string; documentIds?: string[]; sendAt: Date }) => {
      if (!FEATURES.ghl) throw new Error('GoHighLevel is switched off: MPS-HQ sends no messages. Copy it and send it from your CRM.')
      if (await isFileProcessor(v.loanId)) throw new Error("You're this file's processor: use Send, and it goes to the loan officer to approve.")
      return unwrap<string>(
        await db().rpc('approve_send', {
          p_loan_id: v.loanId,
          p_contact_id: v.contactId,
          p_channel: v.channel,
          p_subject: v.channel === 'email' ? v.subject : null,
          p_body: v.body,
          p_document_ids: v.documentIds ?? [],
          p_client_key: v.idempotencyKey,
          p_send_at: v.sendAt.toISOString(),
        }),
      )
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: msgKeys.all }),
  })
}

export interface ScheduledSend {
  id: string
  contactId: string
  loanId: string
  name: string
  channel: MessageChannel
  subject: string | null
  body: string
  sendAt: string
  approvedBy: string
  /** Set when it was cancelled, missed, or couldn't go at its time (with the reason). */
  voidedAt: string | null
  voidReason: string | null
}

/** Messages scheduled for later that haven't gone yet, plus ones from the last 3 days that didn't go (not the ones someone cancelled). */
export function useScheduledSends() {
  const { state } = useAuth()
  return useQuery({
    queryKey: msgKeys.scheduled,
    enabled: state.status === 'signedIn',
    refetchInterval: LIVE_MS,
    queryFn: async (): Promise<ScheduledSend[]> => {
      const since = new Date(Date.now() - 3 * 86400e3).toISOString()
      const rows = unwrap<
        {
          id: string
          contact_id: string
          loan_id: string
          channel: MessageChannel
          subject: string | null
          body: string
          send_at: string
          approved_by: string
          voided_at: string | null
          void_reason: string | null
          contact: { first_name: string; last_name: string } | null
        }[]
      >(
        await db()
          .from('send_approvals')
          .select('id, contact_id, loan_id, channel, subject, body, send_at, approved_by, voided_at, void_reason, contact:contacts!send_approvals_contact_id_fkey ( first_name, last_name )')
          .not('send_at', 'is', null)
          .is('used_at', null)
          .or(`voided_at.is.null,voided_at.gte.${since}`)
          .order('send_at')
          .limit(100),
      )
      return rows
        .filter((r) => r.void_reason !== 'cancelled')
        .map((r) => ({
          id: r.id,
          contactId: r.contact_id,
          loanId: r.loan_id,
          name: [r.contact?.first_name, r.contact?.last_name].filter(Boolean).join(' ') || 'Unknown',
          channel: r.channel,
          subject: r.subject,
          body: r.body,
          sendAt: r.send_at,
          approvedBy: r.approved_by,
          voidedAt: r.voided_at,
          voidReason: r.void_reason,
        }))
    },
  })
}

/** Cancels a scheduled message before it goes (whoever scheduled it, or an admin). */
export function useCancelScheduled() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (approvalId: string) => {
      unwrap(await db().rpc('cancel_scheduled_send', { p_approval_id: approvalId }))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: msgKeys.all }),
  })
}

export interface FailedSend {
  message: Message
  name: string
}

/** Sends that failed and are still waiting to be resent or dismissed (the ones you can see), newest first. */
export function useFailedSends() {
  const { state } = useAuth()
  return useQuery({
    queryKey: msgKeys.failed,
    enabled: state.status === 'signedIn',
    refetchInterval: LIVE_MS,
    queryFn: async () => {
      const rows = unwrap<(MessageRow & { contact: { first_name: string; last_name: string } | null })[]>(
        await db()
          .from('messages')
          .select(`${MESSAGE_SELECT}, contact:contacts!messages_contact_id_fkey ( first_name, last_name )`)
          .eq('direction', 'outbound')
          .eq('status', 'failed')
          .is('failure_cleared_at', null)
          .order('sent_at', { ascending: false })
          .limit(50),
      )
      return rows.map((r) => ({ message: toMessage(r), name: [r.contact?.first_name, r.contact?.last_name].filter(Boolean).join(' ') || 'Unknown' }))
    },
  })
}

/** Takes a failed send off the "failed" lists: it was resent, or someone dismissed it. */
export function useClearFailedSend() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { messageId: string; reason: 'resent' | 'dismissed' }) => {
      unwrap(await db().rpc('clear_failed_send', { p_message_id: v.messageId, p_reason: v.reason }))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: msgKeys.all }),
  })
}

/**
 * Live updates: Supabase Realtime tells open screens the moment a message is
 * saved or changes (each person only hears about messages they may see), and
 * the message lists reload. The 30-second refresh stays as a backup.
 */
export function useMessagesLive() {
  const queryClient = useQueryClient()
  const { state } = useAuth()
  const userId = state.status === 'signedIn' ? state.user.id : null
  useEffect(() => {
    if (!userId) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const channel = db()
      .channel(`messages-live-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, () => {
        // A catch-up can save many at once: reload once they've landed.
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => queryClient.invalidateQueries({ queryKey: msgKeys.all }), 300)
      })
      .subscribe()
    return () => {
      if (timer) clearTimeout(timer)
      void db().removeChannel(channel)
    }
  }, [userId, queryClient])
}

export interface FreshMessage {
  id: string
  /** A borrower's message; null for a partner's (title, insurance, realtor). */
  contactId: string | null
  partnerId: string | null
  loanId: string | null
  name: string
  channel: MessageChannel
  /** The subject for an email, else the start of the text. */
  preview: string
  sentAt: string
}

/** Received messages nobody has opened yet, newest first (the home page box and the "new text" pop-ups). */
export interface UnreadMessage {
  id: string
  contactId: string | null
  partnerId: string | null
  loanId: string | null
  name: string
  sentAt: string
}

/** Every received message nobody opened, for the dashboard's count and its partner replies. */
export function useUnreadMessages() {
  const { state } = useAuth()
  return useQuery({
    queryKey: [...msgKeys.unread, 'list'],
    enabled: state.status === 'signedIn',
    refetchInterval: LIVE_MS,
    queryFn: async (): Promise<UnreadMessage[]> => {
      type Row = { id: string; contact_id: string | null; partner_id: string | null; loan_id: string | null; sent_at: string; partner: { name: string; company: string | null } | null }
      const rows = unwrap<Row[]>(await db().from('messages').select('id, contact_id, partner_id, loan_id, sent_at, partner:partners!messages_partner_id_fkey ( name, company )').eq('direction', 'inbound').is('read_at', null).order('sent_at', { ascending: false }).limit(1000))
      return rows.map((r) => ({ id: r.id, contactId: r.contact_id, partnerId: r.partner_id, loanId: r.loan_id, name: r.partner ? r.partner.company || r.partner.name : '', sentAt: r.sent_at }))
    },
  })
}

export function useNewMessages() {
  const { state } = useAuth()
  return useQuery({
    queryKey: msgKeys.fresh,
    enabled: state.status === 'signedIn',
    refetchInterval: LIVE_MS,
    queryFn: async () => {
      // Partners' messages too (title and insurance replies, Connor 2026-11-14).
      const rows = unwrap<(MessageRow & { partner_id: string | null; contact: { first_name: string; last_name: string } | null; partner: { name: string; company: string | null } | null })[]>(
        await db()
          .from('messages')
          .select(`${MESSAGE_SELECT}, partner_id, contact:contacts!messages_contact_id_fkey ( first_name, last_name ), partner:partners!messages_partner_id_fkey ( name, company )`)
          .eq('direction', 'inbound')
          .eq('match_status', 'matched')
          .is('read_at', null)
          .order('sent_at', { ascending: false })
          .limit(20),
      )
      return rows.flatMap((r): FreshMessage[] => {
        const m = toMessage(r)
        if (!m.contactId && !r.partner_id) return []
        const text = (m.channel === 'email' && m.subject ? m.subject : m.body ?? '').replace(/\s+/g, ' ').trim()
        return [
          {
            id: m.id,
            contactId: m.contactId,
            partnerId: r.partner_id,
            loanId: m.loanId,
            name: r.partner ? r.partner.company || r.partner.name : [r.contact?.first_name, r.contact?.last_name].filter(Boolean).join(' ') || 'Unknown',
            channel: m.channel,
            preview: text.length > 90 ? `${text.slice(0, 89)}…` : text,
            sentAt: m.sentAt,
          },
        ]
      })
    },
  })
}

export interface NeedsMatchingGroup {
  /** One GHL contact's waiting messages, newest first. */
  ghlContactId: string | null
  name: string | null
  email: string | null
  phone: string | null
  reason: MatchReason | null
  candidateIds: string[]
  messages: Message[]
}

/** Messages waiting for an admin to say who they're from, one group per GHL contact. Others see none. */
export function useNeedsMatching(enabled: boolean) {
  return useQuery({
    queryKey: msgKeys.needsMatching,
    enabled,
    queryFn: async () => {
      const rows = unwrap<MessageRow[]>(await db().from('messages').select(MESSAGE_SELECT).eq('match_status', 'needs_matching').order('sent_at', { ascending: false }).limit(300))
      const groups = new Map<string, NeedsMatchingGroup>()
      for (const m of rows.map(toMessage)) {
        const key = m.ghlContactId ?? m.id
        const g = groups.get(key) ?? { ghlContactId: m.ghlContactId, name: m.ghlContactName, email: m.ghlContactEmail, phone: m.ghlContactPhone, reason: m.matchReason, candidateIds: m.candidateIds, messages: [] }
        g.messages.push(m)
        groups.set(key, g)
      }
      return [...groups.values()]
    },
  })
}

/** An admin says who a waiting message is from; the rest from that GHL contact go too. */
export function useMatchMessage() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { messageId: string; contactId: string }) => unwrap<number>(await db().rpc('match_message', { p_message_id: v.messageId, p_contact_id: v.contactId })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: msgKeys.all }),
  })
}

export interface ConsentEvent {
  id: string
  contactId: string
  channel: MessageChannel
  change: 'opted_out' | 'restored' | 'granted'
  source: 'stop_reply' | 'ghl_dnd' | 'person'
  note: string | null
  createdAt: string
}

export function useConsentHistory(contactIds: string[]) {
  const ids = [...contactIds].sort().join(',')
  return useQuery({
    queryKey: msgKeys.consent(ids),
    enabled: contactIds.length > 0,
    queryFn: async () => {
      const rows = unwrap<{ id: string; contact_id: string; channel: MessageChannel; change: ConsentEvent['change']; source: ConsentEvent['source']; note: string | null; created_at: string }[]>(
        await db().from('consent_events').select('id, contact_id, channel, change, source, note, created_at').in('contact_id', contactIds).order('created_at', { ascending: false }).limit(20),
      )
      return rows.map((r): ConsentEvent => ({ id: r.id, contactId: r.contact_id, channel: r.channel, change: r.change, source: r.source, note: r.note, createdAt: r.created_at }))
    },
  })
}

/** Turns consent back on after an opt-out. Only a person can, with a note saying how they agreed again. */
export function useRestoreConsent() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { contactId: string; channel: MessageChannel; note: string }) => {
      unwrap(await db().rpc('restore_consent', { p_contact_id: v.contactId, p_channel: v.channel, p_note: v.note }))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: msgKeys.all }),
  })
}

export interface CatchUpResult {
  conversations: number
  saved: number
  updated: number
  needsMatching: number
  skippedNotTest: number
  optOuts: number
  failed: number
  mode: 'test_only' | 'all'
  logError: string | null
}

/** Asks GHL for anything new since the last check (owners and admins). */
export function useCheckNewMessages() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await db().functions.invoke<CatchUpResult>('ghl-inbound', { body: { task: 'catch_up' } })
      if (error) {
        const detail = error instanceof FunctionsHttpError ? await error.context.json().catch(() => null) : null
        throw new Error(detail?.error ?? 'The check for new messages did not finish.')
      }
      return data as CatchUpResult
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: msgKeys.all }),
  })
}

/** Records that someone agreed to texts or email, with a note saying how. After an opt-out, use useRestoreConsent. */
export function useRecordConsent() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { contactId: string; channel: MessageChannel; note: string }) => {
      unwrap(await db().rpc('record_consent', { p_contact_id: v.contactId, p_channel: v.channel, p_note: v.note }))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: msgKeys.all }),
  })
}

export interface SendResult {
  sent?: boolean
  /** True when you are the file's processor: the message was saved for the loan officer to approve, nothing was sent. */
  drafted?: boolean
  alreadySent?: boolean
  status: string | null
  error?: string | null
  from?: string | null
  to?: string | null
}

/**
 * Approves and sends one text or email through GHL, after the person clicked
 * Send in a confirm box. Rule #0 (Connor, 2026-11-03): approve_send() first
 * records who approved this exact message (the file's loan officer or an
 * admin); the ghl function then sends only what that approval says, once.
 * The server re-checks every rule (consent, opt-outs, sending hours, test
 * mode, the LO's confirmed number). The key makes a double click find the
 * same approval, so the same message can't go twice.
 */
export function useSendMessage() {
  const queryClient = useQueryClient()
  const { state } = useAuth()
  const orgId = state.status === 'signedIn' ? state.user.organizationId : null
  return useMutation({
    mutationFn: async (v: { contactId: string; loanId: string; channel: MessageChannel; body: string; subject: string | null; idempotencyKey: string; documentIds?: string[] }) => {
      // A file's processor drafts for the loan officer instead (Connor, 2026-11-16): nothing sends.
      if (await isFileProcessor(v.loanId)) {
        unwrap(
          await db().rpc('draft_for_lo', {
            p_loan_id: v.loanId,
            p_contact_id: v.contactId,
            p_channel: v.channel,
            p_subject: v.channel === 'email' ? v.subject : null,
            p_body: v.body,
            p_document_ids: v.documentIds ?? [],
            p_client_key: v.idempotencyKey,
          }),
        )
        for (const key of [keys.queue(v.loanId), keys.today]) queryClient.invalidateQueries({ queryKey: key })
        return { drafted: true, sent: false, status: 'drafted' } as SendResult
      }
      // GHL is off (LOS cleanup, 2026-12-10): nothing is approved or sent.
      if (!FEATURES.ghl) throw new Error('GoHighLevel is switched off: MPS-HQ sends no messages. Copy it and send it from your CRM.')
      const approvalId = unwrap<string>(
        await db().rpc('approve_send', {
          p_loan_id: v.loanId,
          p_contact_id: v.contactId,
          p_channel: v.channel,
          p_subject: v.channel === 'email' ? v.subject : null,
          p_body: v.body,
          p_document_ids: v.documentIds ?? [],
          p_client_key: v.idempotencyKey,
        }),
      )
      const { data, error } = await db().functions.invoke<SendResult>('ghl', { body: { task: 'send', organizationId: orgId, approvalId } })
      if (error) {
        const detail = error instanceof FunctionsHttpError ? await error.context.json().catch(() => null) : null
        throw new Error(detail?.error ?? 'The message was not sent.')
      }
      return data as SendResult
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: msgKeys.all }),
  })
}
