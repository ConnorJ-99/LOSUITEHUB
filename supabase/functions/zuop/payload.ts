// What MPS-HQ sends to Zuop, the CRM (Connor, 2026-12-10). Import-free and
// pure, so the zuop Edge Function and the tests share it.
// - A new lead goes in quietly: run_intake false, so Zuop's own first text,
//   follow-ups and team alert don't run (Zuop automations that start on any
//   new lead or tag still do; that's set up in Zuop).
// - A closed client goes in as a past customer (existing_customer), or, when
//   Zuop already has them, is marked won with a "Closed loan" tag.
// Never a Social Security number, date of birth, income or account number:
// only name, email, phone, the home's address and a one-line inquiry.

export type PushKind = 'lead' | 'customer'

export interface PushFacts {
  firstName: string
  lastName: string | null
  email: string | null
  phone: string | null
  purpose: string | null
  amount: number | null
  closingDate: string | null
  home: { addressLine: string | null; city: string | null; state: string | null; zip: string | null } | null
  /** The file's loan officer's Zuop user id, when their email is a member there. */
  assignedTo: string | null
}

export const PURPOSE_LABEL: Record<string, string> = {
  purchase: 'Purchase',
  refinance_rate_term: 'Refinance',
  refinance_cash_out: 'Cash-out refinance',
  heloc: 'HELOC',
  heloan: 'HELOAN',
  investment_dscr: 'Investment',
}

export const SOURCE_TAG = 'MPS-HQ'
export const CLOSED_TAG = 'Closed loan'

/** 10 digits for a US number, else null (Zuop refuses what it can't read). */
export function phone10(v: string | null): string | null {
  const d = (v ?? '').replace(/\D/g, '')
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d
  return ten.length === 10 ? ten : null
}

const cleanEmail = (v: string | null) => {
  const e = (v ?? '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null
}

/** "$425K", "$1.2M". */
export function shortMoney(n: number | null): string | null {
  if (!n || n <= 0) return null
  if (n >= 1_000_000) return `$${(Math.round(n / 100_000) / 10).toString()}M`
  return `$${Math.round(n / 1000)}K`
}

const monthYear = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })

/** "Purchase · $425K", or for a closed loan "Closed Dec 2026 · Purchase · $425K". */
export function inquiryFor(kind: PushKind, f: Pick<PushFacts, 'purpose' | 'amount' | 'closingDate'>): string {
  const parts = [PURPOSE_LABEL[f.purpose ?? ''] ?? 'Mortgage', shortMoney(f.amount)].filter(Boolean)
  if (kind === 'customer') parts.unshift(f.closingDate ? `Closed ${monthYear(f.closingDate)}` : 'Closed loan')
  return parts.join(' · ')
}

/** A home address worth sending: not blank, "TBD" or "empty". */
const realLine = (v: string | null) => (v && !/^(tbd|empty|n\/a|none)$/i.test(v.trim()) ? v.trim() : null)

/** The body for POST /v1/leads. Null = nothing to match them by (Zuop needs an email or phone). */
export function createBody(kind: PushKind, f: PushFacts): Record<string, unknown> | null {
  const email = cleanEmail(f.email)
  const phone = phone10(f.phone)
  if (!email && !phone) return null
  const purpose = PURPOSE_LABEL[f.purpose ?? '']
  const body: Record<string, unknown> = {
    full_name: [f.firstName.trim(), (f.lastName ?? '').trim()].filter(Boolean).join(' ') || undefined,
    inquiry: inquiryFor(kind, f),
    lead_source: SOURCE_TAG,
    tags: [SOURCE_TAG, ...(purpose ? [purpose] : []), ...(kind === 'customer' ? [CLOSED_TAG] : [])],
    run_intake: false,
  }
  if (email) body.email = email
  if (phone) body.phone = phone
  const line = realLine(f.home?.addressLine ?? null)
  if (line) body.address = line
  if (f.home?.city) body.city = f.home.city
  if (f.home?.state) body.state = f.home.state
  if (f.home?.zip) body.zip = f.home.zip
  if (f.assignedTo) body.assigned_to = f.assignedTo
  if (kind === 'customer') {
    // A past customer: out of Zuop's pipeline and lead counts. Zuop refuses run_intake with it.
    body.existing_customer = true
    delete body.run_intake
  }
  return body
}

/** The change for a closed client Zuop already has: won, tagged, nothing else touched. */
export const closedPatch = (purpose: string | null) => ({ status: 'won', add_tags: [SOURCE_TAG, CLOSED_TAG, ...(PURPOSE_LABEL[purpose ?? ''] ? [PURPOSE_LABEL[purpose ?? '']] : [])] })

/** The lead id in a Zuop answer: a new lead's own id, or the matched one on a 409. */
export function leadIdFrom(body: unknown): string | null {
  const b = (body ?? {}) as { data?: { id?: unknown; lead_id?: unknown; lead?: { id?: unknown } } | null; details?: { lead_id?: unknown } | null; error?: { details?: { lead_id?: unknown } } | null }
  const v = b.data?.id ?? b.data?.lead_id ?? b.data?.lead?.id ?? b.details?.lead_id ?? (typeof b.error === 'object' ? b.error?.details?.lead_id : undefined)
  return typeof v === 'string' || typeof v === 'number' ? String(v) : null
}

/** The Zuop user id for the loan officer in GET /v1/members (data may be a list or { members }): their email first,
 *  else their full name (their Zuop login may use another email). */
export function memberIdFor(body: unknown, email: string | null, name: string | null = null): string | null {
  const data = (body as { data?: unknown } | null)?.data
  const list = (Array.isArray(data) ? data : Array.isArray((data as { members?: unknown } | null)?.members) ? (data as { members: unknown[] }).members : []) as { user_id?: unknown; email?: unknown; full_name?: unknown }[]
  const want = cleanEmail(email)
  if (want) for (const m of list) if (typeof m?.email === 'string' && m.email.trim().toLowerCase() === want && m.user_id) return String(m.user_id)
  const who = (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
  if (who) for (const m of list) if (typeof m?.full_name === 'string' && m.full_name.trim().replace(/\s+/g, ' ').toLowerCase() === who && m.user_id) return String(m.user_id)
  return null
}

/** Zuop's error words, short enough to keep on the person. */
export function problemFrom(status: number, body: unknown): string {
  const e = (body as { error?: unknown } | null)?.error
  const words = typeof e === 'string' ? e : typeof (e as { message?: unknown } | null)?.message === 'string' ? (e as { message: string }).message : ''
  return `Zuop answered ${status}${words ? `: ${words}` : ''}`.slice(0, 300)
}
