// MyHome from MPS-HQ's side (docs/plans/myhome.md; MyHome v2, Connor
// 2026-12-14): where each borrower's access stands, Invite / Reset passcode
// (the `myhome` function makes the login and a temporary passcode and returns
// it once; nothing is sent), Turn off, and which parts of MyHome are on for
// the company and for one borrower. Before 20270324000000_myhome_v2.sql has
// run, those reads come back null.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { db, unwrap } from './client'
import { moduleOn, type MyHomeModule } from '../../../supabase/functions/myhome/access'

export interface MyHomeAccount {
  id: string
  contactId: string
  status: 'invited' | 'active' | 'off'
  codeSentAt: string | null
  invitedAt: string
  lastSignedInAt: string | null
  /** They made it themselves on the application (Connor, 2026-12-10); the email wasn't checked. */
  selfMade: boolean
  /** Self-made and not linked yet: it sees only the file its application started. */
  limited: boolean
}

const accountsKey = (contactIds: string[]) => ['myhomeAccounts', ...[...contactIds].sort()] as const

/** The MyHome accounts of these people. Null = the MyHome script hasn't run yet. */
export function useMyHomeAccounts(contactIds: string[]) {
  return useQuery({
    queryKey: accountsKey(contactIds),
    enabled: contactIds.length > 0,
    retry: false,
    queryFn: async (): Promise<MyHomeAccount[] | null> => {
      const base = 'id, contact_id, status, code_sent_at, invited_at, last_signed_in_at'
      // The self sign-up columns, once 20270318000000_myhome_self_signup.sql has run; else without them.
      let r: { data: unknown; error: unknown } = await db().from('borrower_accounts').select(`${base}, self_made, linked_at`).in('contact_id', contactIds)
      if (r.error) r = await db().from('borrower_accounts').select(base).in('contact_id', contactIds)
      if (r.error) return null
      return (r.data as unknown as { id: string; contact_id: string; status: MyHomeAccount['status']; code_sent_at: string | null; invited_at: string; last_signed_in_at: string | null; self_made?: boolean; linked_at?: string | null }[]).map((a) => ({
        id: a.id,
        contactId: a.contact_id,
        status: a.status,
        codeSentAt: a.code_sent_at,
        invitedAt: a.invited_at,
        lastSignedInAt: a.last_signed_in_at,
        selfMade: !!a.self_made,
        limited: !!a.self_made && !a.linked_at,
      }))
    },
  })
}

/** Lets a self-made account see every file the person is on (link_myhome_account()). */
export function useLinkMyHomeAccount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (accountId: string) => {
      unwrap(await db().rpc('link_myhome_account', { p_account_id: accountId }))
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['myhomeAccounts'] }),
  })
}

// ---------------------------------------------------------------------------
// Access: status, invite and reset (MyHome v2)
// ---------------------------------------------------------------------------

export interface MyHomeStatus {
  contactId: string
  accountId: string
  state: 'not_invited' | 'invited' | 'expired' | 'active' | 'off'
  invitedAt: string | null
  expiresAt: string | null
  lastSignedInAt: string | null
}

/** Where each person's MyHome stands (no row = never invited). Null = the MyHome v2 script hasn't run yet. */
export function useMyHomeStatus(contactIds: string[]) {
  return useQuery({
    queryKey: ['myhomeStatus', ...[...contactIds].sort()],
    enabled: contactIds.length > 0,
    retry: false,
    queryFn: async (): Promise<MyHomeStatus[] | null> => {
      const r = await db().rpc('myhome_status', { p_contacts: contactIds })
      if (r.error) return null
      return (r.data as { contact_id: string; account_id: string; state: MyHomeStatus['state']; invited_at: string | null; expires_at: string | null; last_signed_in_at: string | null }[]).map((x) => ({
        contactId: x.contact_id,
        accountId: x.account_id,
        state: x.state,
        invitedAt: x.invited_at,
        expiresAt: x.expires_at,
        lastSignedInAt: x.last_signed_in_at,
      }))
    },
  })
}

/** Invites a borrower, or resets their passcode: a new link and temporary passcode, shown once. The old ones stop working. */
export function useInviteToMyHome() {
  const queryClient = useQueryClient()
  return useMutation({
    // The passcode isn't kept after the window that shows it closes.
    gcTime: 0,
    mutationFn: async (contactId: string): Promise<{ token: string; passcode: string }> => {
      const { data, error } = await db().functions.invoke<{ token: string; passcode: string }>('myhome', { body: { action: 'invite', contactId } })
      if (error) {
        const detail = error instanceof FunctionsHttpError ? ((await error.context.json().catch(() => null)) as { error?: string } | null) : null
        throw new Error(detail?.error ?? 'The invite did not go through. Try again.')
      }
      if (!data?.token || !data.passcode) throw new Error('The invite did not go through. Try again.')
      return data
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['myhomeStatus'] })
      void queryClient.invalidateQueries({ queryKey: ['myhomeAccounts'] })
    },
  })
}

// ---------------------------------------------------------------------------
// Which parts of MyHome are on
// ---------------------------------------------------------------------------

type Choices = Partial<Record<MyHomeModule, boolean>>

/** The company's switches and these people's own choices. Null = the MyHome v2 script hasn't run yet. */
export function useMyHomeChoices(contactIds: string[]) {
  return useQuery({
    queryKey: ['myhomeModules', ...[...contactIds].sort()],
    retry: false,
    queryFn: async (): Promise<{ company: Choices; own: Record<string, Choices> } | null> => {
      const [c, o] = await Promise.all([
        db().from('myhome_modules').select('module, enabled'),
        contactIds.length ? db().from('myhome_module_overrides').select('contact_id, module, enabled').in('contact_id', contactIds) : Promise.resolve({ data: [], error: null }),
      ])
      if (c.error || o.error) return null
      const own: Record<string, Choices> = {}
      for (const x of o.data as { contact_id: string; module: MyHomeModule; enabled: boolean }[]) own[x.contact_id] = { ...own[x.contact_id], [x.module]: x.enabled }
      return { company: Object.fromEntries((c.data as { module: MyHomeModule; enabled: boolean }[]).map((x) => [x.module, x.enabled])) as Choices, own }
    },
  })
}

/** Whether a part of MyHome is on for any of these people (none = the company's switch). Everything is off until this has loaded. */
export function useMyHomeOn(contactIds: string[]): (m: MyHomeModule) => boolean {
  const { data } = useMyHomeChoices(contactIds)
  return (m) => !!data && (contactIds.length ? contactIds.some((id) => moduleOn(m, data.company, data.own[id])) : moduleOn(m, data.company))
}

/** The company's switch for one part (owners and admins). */
export function useSetMyHomeModule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { organizationId: string; module: MyHomeModule; enabled: boolean; userId: string }) => {
      const r = unwrap<{ module: string }[]>(await db().from('myhome_modules').upsert({ organization_id: v.organizationId, module: v.module, enabled: v.enabled, updated_by: v.userId }).select('module'))
      if (!r.length) throw new Error('Only owners and admins can change this.')
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['myhomeModules'] }),
  })
}

/** One borrower's own choice; null takes it away, so they follow the company's. */
export function useSetMyHomeOverride() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { organizationId: string; contactId: string; module: MyHomeModule; enabled: boolean | null }) => {
      if (v.enabled == null) unwrap(await db().from('myhome_module_overrides').delete().eq('contact_id', v.contactId).eq('module', v.module).select('module'))
      else unwrap(await db().from('myhome_module_overrides').upsert({ organization_id: v.organizationId, contact_id: v.contactId, module: v.module, enabled: v.enabled }, { onConflict: 'contact_id,module' }).select('module'))
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['myhomeModules'] }),
  })
}

export function useTurnOffMyHome() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (accountId: string) => {
      unwrap(await db().rpc('turn_off_myhome', { p_account_id: accountId }))
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['myhomeStatus'] })
      void queryClient.invalidateQueries({ queryKey: ['myhomeAccounts'] })
    },
  })
}

// ---------------------------------------------------------------------------
// Asks from MyHome on a file (Connor, 2026-11-23)
// ---------------------------------------------------------------------------

export type MyHomeAskKind = 'value_check' | 'refi_check' | 'equity_check' | 'start_new'

export interface MyHomeAsk {
  id: string
  kind: MyHomeAskKind
  createdAt: string
  handledAt: string | null
  /** Start something new: what they picked (purchase, refinance, equity). */
  goal?: string | null
}

export const ASK_LABEL: Record<MyHomeAskKind, string> = {
  value_check: "Asked you to check their home's value",
  refi_check: 'Asked you to check their refinance options',
  equity_check: 'Asked you to check their equity / HELOC options',
  start_new: 'Started a new application from MyHome',
}

const START_WORDS: Record<string, string> = { purchase: 'buy another home', refinance: 'refinance their home', equity: 'borrow against their equity' }

/** What an ask says ("Started a new application from MyHome to buy another home"). */
export const askLabel = (ask: Pick<MyHomeAsk, 'kind' | 'goal'>) => (ask.kind === 'start_new' && ask.goal && START_WORDS[ask.goal] ? `${ASK_LABEL.start_new} to ${START_WORDS[ask.goal]}` : ASK_LABEL[ask.kind])

const ASK_EVENTS = ['value_check_requested', 'refi_check_requested', 'equity_check_requested', 'start_new_requested']

const asksKey = (loanId: string) => ['myhomeAsks', loanId] as const

/** The borrower's MyHome asks on this file, newest first (open ones and the last few done). Null before the MyHome script. */
export function useMyHomeAsks(loanId: string) {
  return useQuery({
    queryKey: asksKey(loanId),
    retry: false,
    queryFn: async (): Promise<MyHomeAsk[] | null> => {
      const r = await db()
        .from('myhome_events')
        .select('id, kind, created_at, handled_at, detail')
        .eq('loan_id', loanId)
        .in('kind', ASK_EVENTS)
        .order('created_at', { ascending: false })
        .limit(10)
      if (r.error) return null
      return (r.data as { id: string; kind: string; created_at: string; handled_at: string | null; detail: { goal?: string } | null }[]).map((e) => ({
        id: e.id,
        kind: e.kind.replace(/_requested$/, '') as MyHomeAskKind,
        createdAt: e.created_at,
        handledAt: e.handled_at,
        goal: e.detail?.goal ?? null,
      }))
    },
  })
}

/** Marks an ask done (handle_myhome_ask()); with a value, first saves it on the home (dated by the database). */
export function useHandleMyHomeAsk(loanId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { askId: string; homeId?: string; value?: number }) => {
      if (v.homeId && v.value != null) unwrap(await db().from('properties').update({ estimated_value: v.value }).eq('id', v.homeId).select('id'))
      unwrap(await db().rpc('handle_myhome_ask', { p_event: v.askId }))
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: asksKey(loanId) })
      queryClient.invalidateQueries({ queryKey: ['closedLoans'] })
      queryClient.invalidateQueries({ queryKey: ['properties', loanId] })
    },
  })
}

/** Extra payments the borrower logged in MyHome on this loan (not removed), oldest first. Null before the script. */
export function useMyHomeExtraPayments(loanId: string) {
  return useQuery({
    queryKey: ['myhomeExtraPayments', loanId],
    retry: false,
    queryFn: async (): Promise<{ id: string; paidOn: string; amount: number; loggedAt: string }[] | null> => {
      const r = await db().from('myhome_extra_payments').select('id, paid_on, amount, created_at').eq('loan_id', loanId).is('removed_at', null).order('paid_on')
      if (r.error) return null
      return (r.data as { id: string; paid_on: string; amount: number; created_at: string }[]).map((p) => ({ id: p.id, paidOn: p.paid_on, amount: Number(p.amount), loggedAt: p.created_at }))
    },
  })
}

// ---------------------------------------------------------------------------
// Today's MyHome box (nurture goals Phase 4): open asks and goal updates to verify
// ---------------------------------------------------------------------------

export interface MyHomeActivity {
  id: string
  loanId: string
  name: string
  what: string
  at: string
  kind: 'ask' | 'goal'
}

/** What borrowers sent from MyHome that waits for you, on files you can see: open asks and goal updates to verify (newest first). */
export function useMyHomeActivity() {
  return useQuery({
    queryKey: ['myhomeActivity'],
    retry: false,
    refetchInterval: 60_000,
    queryFn: async (): Promise<MyHomeActivity[]> => {
      const since = new Date(Date.now() - 60 * 86_400_000).toISOString()
      const [asks, goals] = await Promise.all([
        db().from('myhome_events').select('id, kind, created_at, loan_id, contact_id, detail').in('kind', ASK_EVENTS).is('handled_at', null).gte('created_at', since).order('created_at', { ascending: false }).limit(20),
        db().from('nurture_updates').select('id, loan_id, contact_id, summary, created_at').eq('source', 'myhome').eq('status', 'unverified').order('created_at', { ascending: false }).limit(20),
      ])
      const a = asks.error ? [] : (asks.data as { id: string; kind: string; created_at: string; loan_id: string | null; contact_id: string; detail: { goal?: string } | null }[]).filter((x) => x.loan_id)
      const g = goals.error ? [] : (goals.data as { id: string; loan_id: string; contact_id: string | null; summary: string | null; created_at: string }[])
      const ids = [...new Set([...a.map((x) => x.contact_id), ...g.map((x) => x.contact_id).filter((x): x is string => !!x)])]
      const people = ids.length ? (((await db().from('contacts').select('id, first_name, last_name').in('id', ids)).data ?? []) as { id: string; first_name: string; last_name: string | null }[]) : []
      const nameOf = (id: string | null) => {
        const p = people.find((x) => x.id === id)
        return p ? [p.first_name, p.last_name].filter(Boolean).join(' ') : 'A borrower'
      }
      return [
        ...a.map((x) => ({ id: x.id, loanId: x.loan_id!, name: nameOf(x.contact_id), what: askLabel({ kind: x.kind.replace(/_requested$/, '') as MyHomeAskKind, goal: x.detail?.goal ?? null }), at: x.created_at, kind: 'ask' as const })),
        // The summary starts with the person's name ("Maya TEST added $700 to savings…"); show what they did.
        ...g.map((x) => {
          const name = nameOf(x.contact_id)
          const full = x.summary ?? 'Sent a goal update'
          const s = full.startsWith(`${name} `) ? full.slice(name.length + 1) : full
          return { id: x.id, loanId: x.loan_id, name, what: s.charAt(0).toUpperCase() + s.slice(1), at: x.created_at, kind: 'goal' as const }
        }),
      ].sort((p, q) => q.at.localeCompare(p.at))
    },
  })
}
