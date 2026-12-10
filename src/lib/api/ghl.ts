import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FEATURES } from '@/lib/features'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { useAuth } from '@/lib/auth/context'
import { readSendHours, type SendHours } from '@/lib/messaging/sendHours'
import { db, unwrap } from './client'

// GoHighLevel connection (Phase 1, Connor 2026-10-29; docs/plans/ghl-messaging.md).
// The "ghl" Edge Function holds the token; the browser only ever sees results.

const ghlKeys = {
  status: ['ghl', 'status'] as const,
  check: (orgId: string) => ['ghl', 'check', orgId] as const,
  links: ['ghl', 'links'] as const,
  lastCheck: ['ghl', 'lastCheck'] as const,
  settings: ['ghl', 'settings'] as const,
  pipelines: ['ghl', 'pipelines'] as const,
  calendars: ['ghl', 'calendars'] as const,
}

export interface GhlStatus {
  ready: boolean
  /** Why not: the secrets aren't added yet, or the function can't be reached (not deployed). */
  reason?: 'not_set_up' | 'unreachable' | 'switched_off'
}

/**
 * Whether GHL features can run, like useAiStatus: nothing else in the app
 * depends on GHL, so message features ask this first and say what's missing.
 * No GHL call is made.
 */
export function useGhlStatus() {
  return useQuery({
    queryKey: ghlKeys.status,
    staleTime: 10 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<GhlStatus> => {
      // Switched off in MPS-HQ (LOS cleanup, 2026-12-10): every GHL feature reads "not ready", and nothing calls GHL.
      if (!FEATURES.ghl) return { ready: false, reason: 'switched_off' }
      const { error } = await db().functions.invoke('ghl', { body: { task: 'status' } })
      if (!error) return { ready: true }
      if (error instanceof FunctionsHttpError) {
        const detail = await error.context.json().catch(() => null)
        if (String(detail?.error ?? '').includes('not set up yet')) return { ready: false, reason: 'not_set_up' }
        // 404 = the function isn't deployed; anything else means it answered.
        return error.context.status === 404 ? { ready: false, reason: 'unreachable' } : { ready: true }
      }
      return { ready: false, reason: 'unreachable' }
    },
  })
}

/** Calls the "ghl" Edge Function. Its errors are plain English, so they're passed through as-is. */
async function invokeGhl<T>(body: Record<string, unknown>, fallback: string): Promise<T> {
  if (!FEATURES.ghl) throw new Error('GoHighLevel is switched off in MPS-HQ.')
  const { data, error } = await db().functions.invoke<T>('ghl', { body })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const detail = await error.context.json().catch(() => null)
      throw new Error(detail?.error ?? fallback)
    }
    throw new Error(fallback)
  }
  return data as T
}

export type CheckResult = 'works' | 'missing_scope' | 'bad_token' | 'failed'

export interface GhlCheck {
  key: string
  label: string
  scope: string
  result: CheckResult
  httpStatus: number | null
  detail: string
}

export interface GhlUser {
  id: string
  name: string
  email: string | null
  phone: string | null
  ghlNumber: string | null
  role: string | null
}

export interface GhlNumber {
  number: string
  name: string | null
  isDefault: boolean
  assignedUserId: string | null
  type: string | null
}

export interface GhlCheckResult {
  location: { name: string | null; timezone: string | null } | null
  users: GhlUser[]
  numbers: GhlNumber[]
  checks: GhlCheck[]
  missingScopes: string[]
  tokenRejected: boolean
  linksChecked: number
  logError: string | null
}

function useOrgId() {
  const { state } = useAuth()
  return state.status === 'signedIn' ? state.user.organizationId : null
}

/**
 * The connection check: what the token can do, the GHL users and numbers,
 * and every linked number re-confirmed. Owners and admins only; runs when
 * Settings opens (at most every 10 minutes) and on "Check connection".
 */
export function useGhlCheck(enabled: boolean) {
  const orgId = useOrgId()
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: ghlKeys.check(orgId ?? ''),
    enabled: enabled && !!orgId,
    staleTime: 10 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const result = await invokeGhl<GhlCheckResult>({ task: 'token_check', organizationId: orgId }, 'The GHL check did not finish.')
      // Links were just re-confirmed, and the check was logged.
      queryClient.invalidateQueries({ queryKey: ghlKeys.links })
      queryClient.invalidateQueries({ queryKey: ghlKeys.lastCheck })
      return result
    },
  })
}

export interface GhlLink {
  id: string
  profileId: string
  ghlUserId: string
  ghlName: string | null
  ghlEmail: string | null
  ghlNumber: string | null
  /** When GHL last showed ghlNumber assigned to this user; null = not confirmed, nothing texts from it. */
  numberConfirmedAt: string | null
  checkedAt: string
  /** The GHL calendar their appointments are booked on (Settings); undefined before the calendars script has run. */
  calendarId?: string | null
  calendarName?: string | null
}

/** Team members' GHL users. Everyone in the company can see them. Read with * so the calendar fields appear once the script has run. */
export function useGhlLinks() {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ghlKeys.links,
    enabled: !!orgId,
    queryFn: async () => {
      const rows = unwrap<
        {
          id: string
          profile_id: string
          ghl_user_id: string
          ghl_name: string | null
          ghl_email: string | null
          ghl_number: string | null
          number_confirmed_at: string | null
          checked_at: string
          ghl_calendar_id?: string | null
          ghl_calendar_name?: string | null
        }[]
      >(await db().from('ghl_user_links').select('*').eq('organization_id', orgId!))
      return rows.map(
        (r): GhlLink => ({
          id: r.id,
          profileId: r.profile_id,
          ghlUserId: r.ghl_user_id,
          ghlName: r.ghl_name,
          ghlEmail: r.ghl_email,
          ghlNumber: r.ghl_number,
          numberConfirmedAt: r.number_confirmed_at,
          checkedAt: r.checked_at,
          calendarId: r.ghl_calendar_id,
          calendarName: r.ghl_calendar_name,
        }),
      )
    },
  })
}

/** When the connection was last checked (owners and admins; others see nothing). */
export function useLastGhlCheck() {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ghlKeys.lastCheck,
    enabled: !!orgId,
    queryFn: async () => {
      const rows = unwrap<{ called_at: string }[]>(
        await db().from('ghl_calls').select('called_at').eq('organization_id', orgId!).eq('task', 'token_check').order('called_at', { ascending: false }).limit(1),
      )
      return rows[0]?.called_at ?? null
    },
  })
}

/** Links a team member to a GHL user; the function confirms the number with GHL first. */
export function useLinkGhlUser() {
  const orgId = useOrgId()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { profileId: string; ghlUserId: string }) =>
      invokeGhl<{ link: { ghl_name: string | null; ghl_number: string | null; number_confirmed_at: string | null }; logError: string | null }>(
        { task: 'link_user', organizationId: orgId, ...v },
        'The link was not saved.',
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ghlKeys.links }),
  })
}

export function useUnlinkGhlUser() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const rows = unwrap<{ id: string }[]>(await db().from('ghl_user_links').delete().eq('id', id).select('id'))
      if (rows.length === 0) throw new Error('Only owners and admins can unlink someone.')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ghlKeys.links }),
  })
}

export interface MessagingSettings {
  sendHours: SendHours
  timeZone: string
  /** mps.mortgage verified for sending in GHL: yes = LOs email from their own address, no = info@mps.mortgage. */
  emailDomainVerified: boolean
  /** Test mode: only people named TEST are sent to or saved from GHL (switched to all at cutover). */
  testMode: boolean
  /** How many assistant bulk messages one loan officer may approve a day (Settings → Sending). */
  bulkDailyCap: number
  /** How many days a shared estimates link works (Settings → Sending; 1–60). */
  estimateShareDays: number
  /** False when the company has no saved row yet (defaults apply). */
  saved: boolean
  /** Where a closed client's GHL opportunity goes (decision 2: "Closed" / "Recently Closed"); null = not picked yet. */
  closedStage: PipelineStageChoice | null
  /** Where it goes back to when a closed client starts a new loan; null = not picked yet. */
  comebackStage: PipelineStageChoice | null
  /** Where a realtor's GHL opportunity starts when they're added to GoHighLevel; null = not picked yet. */
  realtorStage: PipelineStageChoice | null
  /** The last time GHL was checked for new messages (the 10-minute scheduler, or Check for new messages). */
  lastSyncedAt: string | null
}

/** A GHL pipeline and stage, with the names as GHL had them when picked. */
export interface PipelineStageChoice {
  pipelineId: string
  stageId: string
  label: string | null
}

const choice = (pipelineId: string | null, stageId: string | null, label: string | null): PipelineStageChoice | null =>
  pipelineId && stageId ? { pipelineId, stageId, label } : null

export function useMessagingSettings() {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ghlKeys.settings,
    enabled: !!orgId,
    queryFn: async (): Promise<MessagingSettings> => {
      const row = unwrap<
        | ({ send_hours: unknown; time_zone: string; email_domain_verified: boolean; inbound_mode: string | null; last_synced_at: string | null; bulk_daily_cap: number | null; estimate_share_days?: number | null } & Record<
            'closed_pipeline_id' | 'closed_stage_id' | 'closed_label' | 'comeback_pipeline_id' | 'comeback_stage_id' | 'comeback_label' | 'realtor_pipeline_id' | 'realtor_stage_id' | 'realtor_label',
            string | null
          >)
        | null
      >(
        await db()
          .from('messaging_settings')
          // * so it works before the realtor pipeline script adds its columns.
          .select('*')
          .eq('organization_id', orgId!)
          .maybeSingle(),
      )
      return {
        sendHours: readSendHours(row?.send_hours),
        timeZone: row?.time_zone ?? 'America/Chicago',
        emailDomainVerified: row?.email_domain_verified ?? false,
        testMode: (row?.inbound_mode ?? 'test_only') === 'test_only',
        bulkDailyCap: row?.bulk_daily_cap ?? 250,
        estimateShareDays: row?.estimate_share_days ?? 7,
        saved: !!row,
        closedStage: choice(row?.closed_pipeline_id ?? null, row?.closed_stage_id ?? null, row?.closed_label ?? null),
        comebackStage: choice(row?.comeback_pipeline_id ?? null, row?.comeback_stage_id ?? null, row?.comeback_label ?? null),
        realtorStage: choice(row?.realtor_pipeline_id ?? null, row?.realtor_stage_id ?? null, row?.realtor_label ?? null),
        lastSyncedAt: row?.last_synced_at ?? null,
      }
    },
  })
}

export function useSaveMessagingSettings() {
  const orgId = useOrgId()
  const { state } = useAuth()
  const userId = state.status === 'signedIn' ? state.user.id : null
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { sendHours?: SendHours; emailDomainVerified?: boolean; closedStage?: PipelineStageChoice; comebackStage?: PipelineStageChoice; realtorStage?: PipelineStageChoice; bulkDailyCap?: number; estimateShareDays?: number }) => {
      const row = {
        organization_id: orgId,
        updated_by: userId,
        ...(v.sendHours ? { send_hours: v.sendHours } : {}),
        ...(v.emailDomainVerified === undefined ? {} : { email_domain_verified: v.emailDomainVerified }),
        ...(v.bulkDailyCap === undefined ? {} : { bulk_daily_cap: v.bulkDailyCap }),
        ...(v.estimateShareDays === undefined ? {} : { estimate_share_days: v.estimateShareDays }),
        ...(v.closedStage ? { closed_pipeline_id: v.closedStage.pipelineId, closed_stage_id: v.closedStage.stageId, closed_label: v.closedStage.label } : {}),
        ...(v.comebackStage ? { comeback_pipeline_id: v.comebackStage.pipelineId, comeback_stage_id: v.comebackStage.stageId, comeback_label: v.comebackStage.label } : {}),
        ...(v.realtorStage ? { realtor_pipeline_id: v.realtorStage.pipelineId, realtor_stage_id: v.realtorStage.stageId, realtor_label: v.realtorStage.label } : {}),
      }
      const rows = unwrap<{ organization_id: string }[]>(await db().from('messaging_settings').upsert(row, { onConflict: 'organization_id' }).select('organization_id'))
      if (rows.length === 0) throw new Error('Only owners and admins can change sending settings.')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ghlKeys.settings }),
  })
}

/** What turning test mode off would skip (drafts waiting in the Action Queue, approvals not yet sent). */
export async function testModeOffPreview(organizationId: string): Promise<{ drafts: number; approvals: number }> {
  const rows = unwrap<{ drafts: number; approvals: number }[]>(await db().rpc('test_mode_off_preview', { p_organization_id: organizationId }))
  return rows[0] ?? { drafts: 0, approvals: 0 }
}

/**
 * Turns test mode on or off (owners and admins). Turning it off makes MPS HQ
 * live for everyone, and the database marks everything waiting from test mode
 * as skipped: nothing is sent.
 */
export function useSetTestMode() {
  const orgId = useOrgId()
  const { state } = useAuth()
  const userId = state.status === 'signedIn' ? state.user.id : null
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (testMode: boolean) => {
      const rows = unwrap<{ organization_id: string }[]>(
        await db().from('messaging_settings').update({ inbound_mode: testMode ? 'test_only' : 'all', updated_by: userId }).eq('organization_id', orgId!).select('organization_id'),
      )
      if (rows.length === 0) throw new Error('Run Check connection in Settings → GoHighLevel first. Only owners and admins can change test mode.')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['ghl'] }),
  })
}

export interface GhlCalendar {
  id: string
  name: string
  active: boolean
  type: string | null
  userIds: string[]
  slotMinutes: number | null
}

/** GHL's calendars for the Settings picker (owners and admins), with a suggested calendar per team member (profile id → calendar id). */
export function useGhlCalendars(enabled: boolean) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ghlKeys.calendars,
    enabled: enabled && !!orgId,
    staleTime: 10 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () =>
      invokeGhl<{ calendars: GhlCalendar[]; suggested: Record<string, string>; logError: string | null }>({ task: 'calendars', organizationId: orgId }, "GHL's calendars could not be loaded."),
  })
}

/** Picks (or clears) the GHL calendar a team member's appointments go on. Owners and admins (the GHL links rule). */
export function useSetGhlCalendar() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { linkId: string; calendar: { id: string; name: string } | null }) => {
      const rows = unwrap<{ id: string }[]>(
        await db()
          .from('ghl_user_links')
          .update({ ghl_calendar_id: v.calendar?.id ?? null, ghl_calendar_name: v.calendar?.name ?? null })
          .eq('id', v.linkId)
          .select('id'),
      )
      if (rows.length === 0) throw new Error('Only an owner or admin can pick calendars.')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ghlKeys.links }),
  })
}

export interface GhlPipeline {
  id: string
  name: string
  stages: { id: string; name: string }[]
}

/** GHL's pipelines and stages for the Settings picker (owners and admins), loaded when asked. */
export function useGhlPipelines(enabled: boolean) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ghlKeys.pipelines,
    enabled: enabled && !!orgId,
    staleTime: 10 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () =>
      invokeGhl<{ pipelines: GhlPipeline[]; suggestedClosed: { pipelineId: string; stageId: string } | null; logError: string | null }>(
        { task: 'pipelines', organizationId: orgId },
        "GHL's pipelines could not be loaded.",
      ),
  })
}

/** What happened to the borrower's GHL opportunity. `skipped` = GHL wasn't changed, and why. */
export type OpportunityResult =
  | { skipped: string }
  | {
      moved: true
      created: boolean
      contactCreated: boolean
      to: string | null
      otherOpportunities: number
      /** Closing only: what happened to the MyHome code fields, in words (null before the function is redeployed). */
      myhome?: string | null
    }

/**
 * Moves the file's borrower's one GHL opportunity: "closed" when the loan
 * closes, "comeback" when a closed client starts a new loan (decision 3).
 * On "closed" the function first puts the MyHome code and link on their GHL
 * contact (no tag), so it needs the app's address for the link.
 */
export function moveGhlOpportunity(organizationId: string, loanId: string, move: 'closed' | 'comeback') {
  return invokeGhl<OpportunityResult>({ task: 'opportunity', organizationId, loanId, move, appUrl: window.location.origin }, 'The GHL opportunity was not moved.')
}

/** What happened to the borrower's GHL contact. `skipped` = GHL wasn't changed, and why. */
export type ContactLinkResult = { skipped: string } | { linked: true; created: boolean; /** Realtors: what happened in the realtor pipeline, in words. */ pipeline?: string | null }

/** Matches or creates the borrower's GHL contact, assigned to the file's loan officer (prequal results, decision 7). */
export function linkGhlContact(organizationId: string, loanId: string, contactId: string) {
  return invokeGhl<ContactLinkResult>({ task: 'contact', organizationId, loanId, contactId }, 'The GHL contact was not matched or added.')
}

/** What happened to GHL ownership after a reassignment. `skipped` = GHL wasn't changed, and why. */
export type TransferResult = { skipped: string } | { moved: boolean; contacts: number; opportunities: number; to: string; notes: string[] }

/**
 * After a file is reassigned (Connor, 2026-11-16): the new loan officer's GHL
 * user becomes the owner of the borrowers' GHL contacts and the opportunity.
 */
export function transferGhlOwner(organizationId: string, loanId: string, toLoId: string) {
  return invokeGhl<TransferResult>({ task: 'transfer_owner', organizationId, loanId, toLoId }, 'GHL ownership was not moved.')
}

/** What happened to the borrowers' GHL followers after the Processor slot changed. */
export type FollowerResult = { followed: number; unfollowed: number; notes: string[] }

/**
 * After the Processor slot changes (Connor, 2026-11-16): the processor's GHL
 * user follows every borrower's GHL contact on the file; the one they
 * replaced stops following.
 */
export function syncProcessorFollowers(organizationId: string, loanId: string, add: string | null, remove: string | null) {
  return invokeGhl<FollowerResult>({ task: 'processor_followers', organizationId, loanId, add, remove }, 'GHL followers were not changed.')
}

/** One line for a toast: what moved in GHL, or why not. */
export function transferSummary(r: TransferResult | { error: string }): string {
  if ('error' in r) return `GHL ownership wasn't moved: ${r.error}`
  if ('skipped' in r) return r.skipped
  const parts = [r.contacts ? `${r.contacts} contact${r.contacts === 1 ? '' : 's'}` : null, r.opportunities ? `the opportunity` : null].filter(Boolean)
  return [parts.length ? `In GHL, ${parts.join(' and ')} now belong${r.contacts + r.opportunities === 1 ? 's' : ''} to ${r.to}.` : 'Nothing in GHL needed moving.', ...r.notes].join(' ')
}

/** Matches or creates a partner's GHL contact by email and phone (never by name), assigned to the person clicking. */
export function linkGhlPartner(organizationId: string, partnerId: string) {
  return invokeGhl<ContactLinkResult>({ task: 'contact', organizationId, partnerId }, 'The GHL contact was not matched or added.')
}

// ---------------------------------------------------------------------------
// Booking appointments (Connor, 2026-11-18): from a client's text thread, the
// file's loan officer or an admin books an open time on the loan officer's
// GHL calendar (Settings → GHL calendars). Checked again by the ghl function.
// ---------------------------------------------------------------------------

export interface CalendarSlots {
  calendar: { id: string; name: string; minutes: number }
  /** Open start times (ISO), oldest first. */
  slots: string[]
}

/** The file's loan officer's open times for the next `days` days, loaded when the booking window opens. */
export function useCalendarSlots(loanId: string, enabled: boolean, days = 14) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ['ghl', 'slots', loanId, days],
    enabled: enabled && !!orgId,
    staleTime: 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => invokeGhl<CalendarSlots>({ task: 'calendar_slots', organizationId: orgId, loanId, days }, "The loan officer's open times could not be loaded."),
  })
}

export interface BookingResult {
  booked: true
  appointmentId: string | null
  start: string
  end: string
  calendar: string
  name: string
  /** Booked in GHL but not saved in MPS HQ (shown, never hidden). */
  saveError: string | null
}

/** Books one open time for a borrower on the file. Only on a click; GHL sends nothing itself. */
export function useBookAppointment() {
  const orgId = useOrgId()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (v: { loanId: string; contactId: string; start: string; title: string; notes: string }) =>
      invokeGhl<BookingResult>({ task: 'book_appointment', organizationId: orgId, ...v }, 'The appointment was not booked.'),
    onSuccess: (_r, v) => {
      queryClient.invalidateQueries({ queryKey: ['ghl', 'slots', v.loanId] })
      queryClient.invalidateQueries({ queryKey: ['appointments'] })
      queryClient.invalidateQueries({ queryKey: ['notes'] })
    },
  })
}
