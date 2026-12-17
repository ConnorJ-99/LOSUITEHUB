// Partner Center rules (Connor, 2026-12-16: "Yes, as planned"): the realtor
// portal's checks, the progress tracker a realtor sees, the PARTNER text's
// fields and the co-branded prequal form. Pure: no imports, so the function
// and the app share it and Vitest runs it.

export const PUBLIC_SITE = 'https://losuitehub-qovh.vercel.app'

/** Where a realtor signs in, and their co-branded prequal link. */
export const portalUrl = (site: string) => `${site.replace(/\/+$/, '')}/partner`
export const prequalUrl = (site: string, slug: string) => `${site.replace(/\/+$/, '')}/prequal/${slug}`

// ---------------------------------------------------------------------------
// Passcodes (as MyHome: the temporary one is 8 capitals and digits, 7 days)
// ---------------------------------------------------------------------------

export const TEMPORARY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 64

/** A temporary passcode from random bytes; every character equally likely. */
export function temporaryPasscode(randomBytes: (n: number) => Uint8Array): string {
  const top = 256 - (256 % TEMPORARY_ALPHABET.length)
  let out = ''
  while (out.length < 8) for (const b of randomBytes(16)) if (b < top && out.length < 8) out += TEMPORARY_ALPHABET[b % TEMPORARY_ALPHABET.length]
  return out
}

/** What's wrong with the password they picked, or null. */
export function passwordProblem(password: string, again: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`
  if (password.length > PASSWORD_MAX) return `Use ${PASSWORD_MAX} characters or fewer.`
  if (password !== again) return "The two passwords don't match."
  return null
}

/** The session id inside a sign-in token (Supabase checks the token itself first). */
export function sessionIdOf(jwt: string): string | null {
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const id = (JSON.parse(atob(part)) as { session_id?: unknown }).session_id
    return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null
  } catch {
    return null
  }
}

/** The realtor's Supabase login uses this address, never their real email, so it can't collide with a borrower's or the team's. */
export const loginEmailFor = (partnerId: string) => `partner-${partnerId}@portal.mps.mortgage`

export const NO_MATCH = "That didn't match. Check your email and password, or contact your loan officer."
export const LOCKED = 'Too many tries. Please wait 15 minutes and try again, or contact your loan officer.'
export const EXPIRED = 'Your temporary passcode has expired. Ask your loan officer for a new one.'
export const NOT_SIGNED_IN = 'Please sign in again.'

// ---------------------------------------------------------------------------
// Small checks
// ---------------------------------------------------------------------------

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string }
const bad = (error: string): { ok: false; error: string } => ({ ok: false, error })

export const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

/** 9 digits that look like an SSN (123-45-6789, 123 45 6789, 123456789). */
export const hasSsn = (text: string) => /\b\d{3}[-\s]?\d{2}[-\s]?\d{4}\b/.test(text)

export const emailLooksValid = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 200
export const normEmail = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '')
export const phone10 = (v: unknown) => {
  const d = typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\D/g, '') : ''
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d
  return ten.length === 10 ? ten : null
}

function text(v: unknown, max: number): string | null {
  if (v == null) return null
  if (typeof v !== 'string') return null
  const t = v.trim().replace(/\s+/g, ' ')
  return t ? t.slice(0, max) : null
}

function money(v: unknown, min: number, max: number): number | null | 'bad' {
  if (v == null || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, ''))
  if (!Number.isFinite(n) || n < min || n > max) return 'bad'
  return Math.round(n * 100) / 100
}

// ---------------------------------------------------------------------------
// The PARTNER text (Zuop)
// ---------------------------------------------------------------------------

export interface SmsSignup {
  first_name: string
  last_name: string
  phone: string | null
  email: string
  assigned_lo: string | null
}

/** Zuop's fields, flat or under contact / data; email is required (it's the login). */
export function checkSmsSignup(raw: unknown): Checked<SmsSignup> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('Send a JSON object.')
  const top = raw as Record<string, unknown>
  const inner = [top, top.contact, top.data, top.customData].find((o) => o && typeof o === 'object' && !Array.isArray(o) && ('email' in (o as object) || 'phone' in (o as object))) as Record<string, unknown> | undefined
  const o = inner ?? top
  const first = text(o.first_name ?? o.firstName, 80)
  const last = text(o.last_name ?? o.lastName, 80)
  const email = normEmail(o.email)
  if (!first && !last) return bad('first_name or last_name is required.')
  if (!email || !emailLooksValid(email)) return bad('A valid email is required: it is the partner\'s login.')
  const lo = normEmail(top.assigned_lo ?? o.assigned_lo ?? top.assignedLo)
  return { ok: true, value: { first_name: first ?? '', last_name: last ?? '', phone: phone10(o.phone), email, assigned_lo: lo && emailLooksValid(lo) ? lo : null } }
}

// ---------------------------------------------------------------------------
// The co-branded prequal form
// ---------------------------------------------------------------------------

export const CREDIT_RANGES = [
  { value: '760+', label: '760 or higher', score: 760 },
  { value: '720-759', label: '720–759', score: 720 },
  { value: '680-719', label: '680–719', score: 680 },
  { value: '640-679', label: '640–679', score: 640 },
  { value: '600-639', label: '600–639', score: 600 },
  { value: 'under-600', label: 'Under 600', score: 580 },
  { value: 'unsure', label: "I'm not sure", score: null },
] as const

export const TIMELINES = ['Right away', 'In 1–3 months', 'In 3–6 months', '6 months or more', 'Just looking'] as const

export interface PrequalForm {
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
  purchasePrice: number | null
  downPayment: number | null
  creditRange: string | null
  timeline: string | null
  firstTimeBuyer: boolean | null
  vaEligible: boolean | null
  note: string | null
  textsOk: boolean
}

/** The buyer's answers. No Social Security numbers, no account numbers; "website" is a hidden field only robots fill. */
export function checkPrequal(raw: unknown): Checked<PrequalForm> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('Fill out the form.')
  const f = raw as Record<string, unknown>
  if (typeof f.website === 'string' && f.website.trim()) return bad('Something went wrong. Please try again.')
  const firstName = text(f.firstName, 80)
  const lastName = text(f.lastName, 80)
  if (!firstName || !lastName) return bad('Type your first and last name.')
  const email = normEmail(f.email) || null
  if (email && !emailLooksValid(email)) return bad('Check your email address.')
  const phone = f.phone == null || f.phone === '' ? null : phone10(f.phone)
  if (f.phone != null && f.phone !== '' && !phone) return bad('Use a 10-digit phone number.')
  if (!email && !phone) return bad('Give an email or a phone number so we can reach you.')
  const price = money(f.purchasePrice, 10000, 100000000)
  if (price === 'bad') return bad('Check the price range you are shopping in.')
  const down = money(f.downPayment, 0, 100000000)
  if (down === 'bad') return bad('Check the down payment.')
  const creditRange = f.creditRange == null || f.creditRange === '' ? null : CREDIT_RANGES.find((c) => c.value === f.creditRange)?.value ?? 'bad'
  if (creditRange === 'bad') return bad('Pick a credit range.')
  const timeline = f.timeline == null || f.timeline === '' ? null : (TIMELINES as readonly string[]).includes(String(f.timeline)) ? String(f.timeline) : 'bad'
  if (timeline === 'bad') return bad('Pick when you plan to buy.')
  const note = text(f.note, 1000)
  for (const v of [firstName, lastName, note ?? '']) if (hasSsn(v)) return bad('Please leave out Social Security numbers. We never ask for one here.')
  const yesNo = (v: unknown) => (v === true ? true : v === false ? false : null)
  return { ok: true, value: { firstName, lastName, email, phone, purchasePrice: price, downPayment: down, creditRange, timeline, firstTimeBuyer: yesNo(f.firstTimeBuyer), vaEligible: yesNo(f.vaEligible), note, textsOk: f.textsOk === true } }
}

/** What intake_web_lead() takes: a purchase lead for the realtor's loan officer. */
export function intakePayload(form: PrequalForm, partner: { name: string; slug: string }, loEmail: string | null) {
  const score = CREDIT_RANGES.find((c) => c.value === form.creditRange)?.score ?? null
  return {
    kind: 'lead',
    first_name: form.firstName,
    last_name: form.lastName,
    email: form.email,
    phone: form.phone,
    purpose: 'purchase',
    purchase_price: form.purchasePrice,
    down_payment: form.downPayment,
    credit_score: score,
    timeline: form.timeline,
    sms_consent: form.textsOk ? 'true' : 'false',
    source: `Partner link: ${partner.name}`,
    form_type: 'partner_prequal',
    assigned_to_email: loEmail,
    answers: {
      partner: partner.name,
      partner_link: partner.slug,
      credit_range: form.creditRange,
      timeline: form.timeline,
      first_time_buyer: form.firstTimeBuyer,
      va_eligible: form.vaEligible,
      note: form.note,
    },
  }
}

// ---------------------------------------------------------------------------
// The portal: requests and profile
// ---------------------------------------------------------------------------

export interface RequestInput {
  address: string
  city: string | null
  state: string | null
  zip: string | null
  purchasePrice: number
  taxesYearly: number | null
  hoaMonthly: number | null
  targetClosingOn: string | null
  notes: string | null
}

export function checkRequest(raw: unknown, today: string): Checked<{ loanId: string; request: RequestInput }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('Fill out the property.')
  const f = raw as Record<string, unknown>
  if (!isId(f.loanId)) return bad('Pick the client.')
  const address = text(f.address, 200)
  if (!address || address.length < 3) return bad('Type the property address.')
  const state = text(f.state, 20)?.toUpperCase() ?? null
  if (state && !/^[A-Z]{2}$/.test(state)) return bad('Use the 2-letter state, like TX.')
  const zip = text(f.zip, 20)
  if (zip && !/^\d{5}$/.test(zip)) return bad('Use the 5-digit ZIP code.')
  const price = money(f.purchasePrice, 1000, 100000000)
  if (price === null || price === 'bad') return bad('Type the purchase price.')
  const taxes = money(f.taxesYearly, 0, 1000000)
  if (taxes === 'bad') return bad('Check the yearly taxes.')
  const hoa = money(f.hoaMonthly, 0, 100000)
  if (hoa === 'bad') return bad('Check the monthly HOA.')
  let target: string | null = null
  if (f.targetClosingOn != null && f.targetClosingOn !== '') {
    target = String(f.targetClosingOn)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(target) || Number.isNaN(Date.parse(target))) return bad('Pick the target closing date.')
    if (target < today) return bad('The target closing date is in the past.')
  }
  const notes = text(f.notes, 1000)
  for (const v of [address, notes ?? '', text(f.city, 100) ?? '']) if (hasSsn(v)) return bad('Please leave out Social Security numbers.')
  return { ok: true, value: { loanId: f.loanId, request: { address, city: text(f.city, 100), state, zip, purchasePrice: price, taxesYearly: taxes, hoaMonthly: hoa, targetClosingOn: target, notes } } }
}

export interface ProfileInput {
  name?: string
  phone?: string | null
  licenseNumber?: string | null
  brokerage?: string | null
}

/** Their own details (not the email: it's their login). Only fields sent change. */
export function checkProfile(raw: unknown): Checked<ProfileInput> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('Nothing to save.')
  const f = raw as Record<string, unknown>
  const out: ProfileInput = {}
  if ('name' in f) {
    const n = text(f.name, 120)
    if (!n) return bad('Type your name.')
    out.name = n
  }
  if ('phone' in f) {
    if (f.phone === '' || f.phone == null) out.phone = null
    else {
      const p = phone10(f.phone)
      if (!p) return bad('Use a 10-digit phone number.')
      out.phone = `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}`
    }
  }
  if ('licenseNumber' in f) {
    const l = text(f.licenseNumber, 40)
    if (l && !/^[A-Za-z0-9-]{3,40}$/.test(l)) return bad('Check the license number.')
    out.licenseNumber = l
  }
  if ('brokerage' in f) out.brokerage = text(f.brokerage, 120)
  for (const v of Object.values(out)) if (typeof v === 'string' && hasSsn(v)) return bad('Please leave out Social Security numbers.')
  if (Object.keys(out).length === 0) return bad('Nothing to save.')
  return { ok: true, value: out }
}

// ---------------------------------------------------------------------------
// Headshot and logo
// ---------------------------------------------------------------------------

export const IMAGE_KINDS = ['headshot', 'logo'] as const
export type ImageKind = (typeof IMAGE_KINDS)[number]
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024

/** PNG, JPEG or WebP, by its first bytes (never its name). */
export function sniffImage(b: Uint8Array): { ext: string; type: string } | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: 'png', type: 'image/png' }
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' }
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return { ext: 'webp', type: 'image/webp' }
  return null
}

export function checkImage(raw: unknown): Checked<{ kind: ImageKind; bytes: Uint8Array<ArrayBuffer> | null; ext: string; type: string }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('Pick a picture.')
  const f = raw as Record<string, unknown>
  const kind = IMAGE_KINDS.find((k) => k === f.kind)
  if (!kind) return bad('Pick headshot or logo.')
  if (f.remove === true) return { ok: true, value: { kind, bytes: null, ext: '', type: '' } }
  if (typeof f.contentBase64 !== 'string') return bad('Pick a picture.')
  const b64 = f.contentBase64.replace(/^data:[^,]*,/, '').replace(/\s/g, '')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length === 0) return bad("That picture couldn't be read.")
  if (b64.length * 0.75 > MAX_IMAGE_BYTES + 4) return bad('Use a picture under 2 MB.')
  const bin = atob(b64)
  const bytes = new Uint8Array(new ArrayBuffer(bin.length))
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  if (bytes.length > MAX_IMAGE_BYTES) return bad('Use a picture under 2 MB.')
  const t = sniffImage(bytes)
  if (!t) return bad('Use a PNG, JPEG or WebP picture.')
  return { ok: true, value: { kind, bytes, ext: t.ext, type: t.type } }
}

// ---------------------------------------------------------------------------
// The progress a realtor sees
// ---------------------------------------------------------------------------

/** One client, as partner_portal_view() returns it. */
export interface PortalClientRow {
  loanId: string
  borrower: string | null
  role: string
  purpose: string
  stage: string
  createdOn: string
  contractDate: string | null
  closingDate: string | null
  stageDates: Record<string, string>
  milestones: Record<string, string>
  steps: Record<string, string>
  requests: PortalRequest[]
}

export interface PortalRequest {
  id: string
  address: string
  city: string | null
  state: string | null
  zip: string | null
  purchasePrice: number
  status: 'pending' | 'issued' | 'declined'
  createdAt: string
  decidedAt: string | null
}

export interface TrackerStep {
  key: string
  label: string
  done: boolean
  on: string | null
  /** A date that is planned, not reached (the closing date). */
  planned?: boolean
}

export interface PortalClient {
  loanId: string
  borrower: string
  role: 'buyer_agent' | 'listing_agent'
  stageLabel: string
  tracker: TrackerStep[]
  canRequest: boolean
  requests: PortalRequest[]
}

const STAGE_ORDER = ['lead', 'contacted', 'pre_qualified', 'pre_approved', 'home_search', 'under_contract', 'processing', 'underwriting', 'clear_to_close', 'closed']
const rank = (stage: string) => STAGE_ORDER.indexOf(stage)

/** Partner-safe stage names (a lead or "contacted" file reads "Getting started"). */
export function partnerStageLabel(stage: string): string {
  const labels: Record<string, string> = {
    lead: 'Getting started',
    contacted: 'Getting started',
    pre_qualified: 'Pre-qualified',
    pre_approved: 'Pre-approved',
    home_search: 'Pre-approved, shopping',
    under_contract: 'Under contract',
    processing: 'Processing',
    underwriting: 'Underwriting',
    clear_to_close: 'Clear to close',
    closed: 'Closed',
  }
  return labels[stage] ?? 'In progress'
}

/** Pre-approval requests are for clients who are pre-qualified, pre-approved or shopping. */
export const canRequestLetter = (stage: string) => stage === 'pre_qualified' || stage === 'pre_approved' || stage === 'home_search'

const earliest = (...d: (string | null | undefined)[]) => d.filter((x): x is string => !!x).sort()[0] ?? null

/**
 * Pre-Qualified, Pre-Approved, Under Contract, Appraisal Ordered and Received,
 * Underwriting, Clear to Close, Closing. A step is done once its date is known
 * or the file is past it; the closing date shows as planned until it closes.
 * Stage and dates only: never figures, documents, conditions or notes.
 */
export function trackerFor(c: PortalClientRow): TrackerStep[] {
  const r = rank(c.stage)
  const past = (stage: string) => r >= rank(stage)
  const at = (stage: string) => c.stageDates[stage] ?? null
  const step = (key: string, label: string, on: string | null, reached: boolean): TrackerStep => ({ key, label, done: reached || on !== null, on })
  const uw = earliest(c.milestones.in_underwriting, c.milestones.submitted, at('underwriting'))
  const ctc = earliest(c.milestones.clear_to_close, at('clear_to_close'))
  return [
    step('pre_qualified', 'Pre-qualified', at('pre_qualified'), past('pre_qualified')),
    step('pre_approved', 'Pre-approved', at('pre_approved'), past('pre_approved')),
    step('under_contract', 'Under contract', earliest(c.contractDate, at('under_contract')), past('under_contract')),
    step('appraisal_ordered', 'Appraisal ordered', c.steps.appraisal ?? null, !!c.steps.appraisal_received),
    step('appraisal_received', 'Appraisal received', c.steps.appraisal_received ?? null, false),
    step('underwriting', 'Underwriting', uw, past('underwriting') || past('clear_to_close')),
    step('clear_to_close', 'Clear to close', ctc, past('clear_to_close')),
    { key: 'closing', label: c.stage === 'closed' ? 'Closed' : 'Closing date', done: c.stage === 'closed', on: c.closingDate, planned: c.stage !== 'closed' && !!c.closingDate },
  ]
}

export function portalClient(c: PortalClientRow): PortalClient {
  return {
    loanId: c.loanId,
    borrower: c.borrower?.trim() || 'Your client',
    role: c.role === 'listing_agent' ? 'listing_agent' : 'buyer_agent',
    stageLabel: partnerStageLabel(c.stage),
    tracker: trackerFor(c),
    canRequest: canRequestLetter(c.stage),
    requests: c.requests ?? [],
  }
}

/** Words the realtor sees for a request. */
export const REQUEST_STATUS_LABEL: Record<PortalRequest['status'], string> = { pending: 'Pending LO review', issued: 'Issued', declined: 'Not issued: call your loan officer' }
