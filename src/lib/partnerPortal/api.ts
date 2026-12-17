// The realtor's side of the Partner Center (/partner and /prequal/<name>):
// it talks only to the partner-portal Edge Function. A realtor is signed in on
// its own Supabase client (createPartnerClient), never the team's.
import type { SupabaseClient } from '@supabase/supabase-js'
import { createPartnerClient, supabase } from '@/lib/supabase'
import type { PortalClient } from '../../../supabase/functions/partner-portal/rules'

let client: SupabaseClient | null | undefined
const partnerClient = () => {
  if (client === undefined) client = createPartnerClient()
  return client
}

export interface PortalReply<T> {
  status: number
  body: T & { error?: string; state?: string }
}

/** One call to the function, signed in as the realtor (or not at all, for the public page). */
async function call<T>(body: Record<string, unknown>, signedIn = true): Promise<PortalReply<T>> {
  const c = signedIn ? partnerClient() : supabase
  if (!c) return { status: 0, body: { error: 'The Partner Center is not set up yet.' } as T & { error: string } }
  const { data, error } = await c.functions.invoke('partner-portal', { body })
  if (!error) return { status: 200, body: (data ?? {}) as PortalReply<T>['body'] }
  const ctx = (error as { context?: Response }).context
  if (ctx && typeof ctx.json === 'function') return { status: ctx.status, body: ((await ctx.json().catch(() => null)) ?? {}) as T & { error?: string } }
  return { status: 0, body: { error: 'Could not connect. Check your connection and try again.' } as T & { error: string } }
}

export async function hasSession(): Promise<boolean> {
  const c = partnerClient()
  return !!c && !!(await c.auth.getSession()).data.session
}

export async function signIn(email: string, password: string): Promise<{ problem: string } | { mustChange: boolean }> {
  const c = partnerClient()
  if (!c) return { problem: 'The Partner Center is not set up yet.' }
  const r = await call<{ accessToken?: string; refreshToken?: string; mustChange?: boolean }>({ action: 'sign_in', email, password }, false)
  if (r.status !== 200 || !r.body.accessToken || !r.body.refreshToken) return { problem: r.body.error ?? 'Could not sign you in. Try again.' }
  const { error } = await c.auth.setSession({ access_token: r.body.accessToken, refresh_token: r.body.refreshToken })
  return error ? { problem: 'Could not sign you in. Try again.' } : { mustChange: r.body.mustChange === true }
}

export async function signOut() {
  await call({ action: 'sign_out' }).catch(() => null)
  await partnerClient()?.auth.signOut({ scope: 'local' })
}

export const setPassword = (password: string, again: string) => call<{ ok?: boolean }>({ action: 'set_password', password, again })

export interface PortalMe {
  partner: { id: string; name: string; licenseNumber: string | null; brokerage: string | null; phone: string | null; email: string; headshotUrl: string | null; logoUrl: string | null; slug: string | null; prequalUrl: string | null }
  lo: { name: string | null; nmls: string | null; phone: string | null; email: string | null }
  company: { name: string | null; nmls: string | null }
  clients: PortalClient[]
}

export const fetchMe = () => call<Partial<PortalMe>>({ action: 'me' })

export const sendRequest = (v: { loanId: string; address: string; city: string; state: string; zip: string; purchasePrice: number | null; taxesYearly: number | null; hoaMonthly: number | null; targetClosingOn: string; notes: string }) =>
  call<{ id?: string }>({ action: 'request', ...v })

export const saveProfile = (profile: { name: string; phone: string; licenseNumber: string; brokerage: string }) => call<{ ok?: boolean }>({ action: 'profile', profile })

export const saveImage = (kind: 'headshot' | 'logo', contentBase64: string | null) => call<{ url?: string | null }>({ action: 'image', kind, ...(contentBase64 ? { contentBase64 } : { remove: true }) })

export interface PrequalPage {
  partner: { name: string; licenseNumber: string | null; brokerage: string | null; phone: string | null; email: string | null; headshotUrl: string | null; logoUrl: string | null }
  lo: { name: string | null; nmls: string | null; phone: string | null; email: string | null }
  company: { name: string | null; nmls: string | null; phone: string | null }
}

export const fetchPrequalPage = (slug: string) => call<Partial<PrequalPage>>({ action: 'prequal_page', slug }, false)
export const submitPrequal = (slug: string, form: Record<string, unknown>) => call<{ ok?: boolean }>({ action: 'prequal_submit', slug, form }, false)
