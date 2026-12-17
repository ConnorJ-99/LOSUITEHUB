// The Partner Center on the team's side (Connor, 2026-12-16: "Yes, as planned"):
// realtor logins, invites and new passcodes (through the partner-portal
// function; nothing is sent), headshots and logos, the realtors' pre-approval
// requests, and "Share progress with agent" on a file.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FunctionsHttpError } from '@supabase/supabase-js'
import type { PartnerLogin, PartnerLoginStatus } from '@/lib/partners/portal'
import { db, keys, unwrap } from './client'

const loginsKey = ['partner-logins'] as const
const requestsKey = ['partner-requests'] as const

/** What the partner-portal function said went wrong, in its own words. */
async function invokePortal<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await db().functions.invoke<T>('partner-portal', { body })
  if (error) {
    const said = error instanceof FunctionsHttpError ? ((await error.context.json().catch(() => null)) as { error?: string } | null)?.error : null
    throw new Error(said ?? "Couldn't reach the Partner Center. Try again.")
  }
  return data as T
}

/** Every realtor login in the company (never a passcode), by partner id. */
export function usePartnerLogins() {
  return useQuery({
    queryKey: loginsKey,
    queryFn: async (): Promise<Map<string, PartnerLogin>> => {
      const rows = unwrap<{ partner_id: string; status: PartnerLoginStatus; must_change_passcode: boolean; temporary_expires_at: string | null; invited_at: string; activated_at: string | null; last_signed_in_at: string | null }[]>(await db().rpc('partner_login_status'))
      return new Map(rows.map((r) => [r.partner_id, { status: r.status, mustChange: r.must_change_passcode, temporaryExpiresAt: r.temporary_expires_at, invitedAt: r.invited_at, activatedAt: r.activated_at, lastSignedInAt: r.last_signed_in_at }]))
    },
  })
}

export interface PartnerInvite {
  name: string
  email: string
  passcode: string
  portalUrl: string
  prequalUrl: string
}

/** Enroll a realtor in the Partner Center (if they aren't) and get a temporary passcode to send them. */
export function useInvitePartner() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (partnerId: string) => invokePortal<PartnerInvite>({ action: 'invite', partnerId }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: loginsKey })
      void queryClient.invalidateQueries({ queryKey: keys.partners })
    },
  })
}

/** Turn off a realtor's portal login: they are signed out at once. Their record and link stay. */
export function useTurnOffPartnerLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (partnerId: string) => {
      unwrap(await db().rpc('partner_turn_off', { p_partner: partnerId }))
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: loginsKey }),
  })
}

/** Read a picked file as base64 (no data: prefix). */
export const fileToBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
    reader.onerror = () => reject(new Error("Couldn't read that picture."))
    reader.readAsDataURL(file)
  })

/** A realtor's headshot or brokerage logo (PNG, JPEG or WebP, up to 2 MB), or remove it. */
export function usePartnerImage() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { partnerId: string; kind: 'headshot' | 'logo'; file: File | null }) =>
      invokePortal<{ url: string | null }>({ action: 'staff_image', partnerId: v.partnerId, kind: v.kind, ...(v.file ? { contentBase64: await fileToBase64(v.file) } : { remove: true }) }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: keys.partners }),
  })
}

/** A public picture in partner-brand. */
export const partnerImageUrl = (path: string | null | undefined) => {
  if (!path) return null
  const base = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/+$/, '')
  return base ? `${base}/storage/v1/object/public/partner-brand/${path.split('/').map(encodeURIComponent).join('/')}` : null
}

export interface PartnerRequest {
  id: string
  partnerId: string
  partnerName: string
  loanId: string
  borrowerName: string
  address: string
  city: string | null
  state: string | null
  zip: string | null
  purchasePrice: number
  taxesYearly: number | null
  hoaMonthly: number | null
  targetClosingOn: string | null
  notes: string | null
  status: 'pending' | 'issued' | 'declined'
  createdAt: string
  decidedAt: string | null
}

/** Pre-approval requests from the portal, newest first (the ones on files you can see). */
export function usePartnerRequests(enabled = true) {
  return useQuery({
    queryKey: requestsKey,
    enabled,
    queryFn: async (): Promise<PartnerRequest[]> => {
      type Row = {
        id: string; partner_id: string; loan_id: string; address: string; city: string | null; state: string | null; zip: string | null; purchase_price: number; taxes_yearly: number | null; hoa_monthly: number | null
        target_closing_on: string | null; notes: string | null; status: PartnerRequest['status']; created_at: string; decided_at: string | null
        partner: { name: string } | null
        loan: { borrowers: { role: string; contact: { first_name: string; last_name: string } | null }[] } | null
      }
      const rows = unwrap<Row[]>(
        await db()
          .from('partner_requests')
          .select('*, partner:partners!partner_requests_partner_fkey ( name ), loan:loans!partner_requests_loan_fkey ( borrowers:loan_borrowers ( role, contact:contacts!loan_borrowers_contact_id_fkey ( first_name, last_name ) ) )')
          .order('created_at', { ascending: false })
          .limit(200),
      )
      return rows
        .filter((r) => r.loan)
        .map((r) => {
          const c = r.loan!.borrowers.find((b) => b.role === 'primary')?.contact ?? r.loan!.borrowers[0]?.contact
          return {
            id: r.id, partnerId: r.partner_id, partnerName: r.partner?.name ?? 'Partner', loanId: r.loan_id, borrowerName: c ? `${c.first_name} ${c.last_name}`.trim() : 'Borrower',
            address: r.address, city: r.city, state: r.state, zip: r.zip, purchasePrice: Number(r.purchase_price), taxesYearly: r.taxes_yearly === null ? null : Number(r.taxes_yearly),
            hoaMonthly: r.hoa_monthly === null ? null : Number(r.hoa_monthly), targetClosingOn: r.target_closing_on, notes: r.notes, status: r.status, createdAt: r.created_at, decidedAt: r.decided_at,
          }
        })
    },
  })
}

/** Issued, declined or back to pending (issued and declined finish its task). */
export function useDecidePartnerRequest() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { id: string; status: PartnerRequest['status'] }) => {
      unwrap(await db().rpc('decide_partner_request', { p_request: v.id, p_status: v.status }))
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: requestsKey })
      void queryClient.invalidateQueries({ queryKey: ['tasks'] })
    },
  })
}

/** Share progress with agent, on one file's team member. */
export function useSharePartnerView(loanId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (v: { teamMemberId: string; on: boolean }) => {
      const rows = unwrap<{ id: string }[]>(await db().from('loan_team_members').update({ partner_can_view: v.on }).eq('id', v.teamMemberId).select('id'))
      if (!rows.length) throw new Error("You can't change this file's team.")
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: keys.loanFile(loanId) }),
  })
}
