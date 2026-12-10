// MPS HQ: the apply Edge Function (Stage 5, the borrower application).
// Verify JWT is OFF: the function checks the MyHome session itself. Three ways in:
//   standalone (/apply, for mps.mortgage): `start` makes an application and
//     returns a resume code (only its hash is saved) the page keeps on the
//     borrower's device; `lo` names the loan officer (else the owner).
//   portal (/u/{token}): the portal link's token + its 24-hour session (after
//     the email check, same rules as the portal); the application belongs to
//     that borrower's file.
//   account (/apply, Connor 2026-12-10): `create_account` comes first: name,
//     email, phone and a password. It makes the lead at once (intake_web_lead)
//     and, only when that's a brand-new person, a MyHome login and account
//     (self-made, seeing only this file until Connor links it). Someone who
//     matches a person already here gets no account (Connor sends their MyHome
//     sign-in). After that the page sends the MyHome session (Authorization)
//     and the application is the account's latest one.
// Actions: create_account, start, load, save (one step at a time), submit.
// submit: every step checked again here (form.ts); no Social Security number
// anywhere; the credit authorization consent saved with its wording version
// and a one-way IP code. Standalone: lead intake (intake_web_lead(): matched
// by email or phone, never by name); a new file gets the answers in its 1003
// at once (apply_application()), a file that was already open waits for
// Connor's "Add to the 1003". Portal: waits for that click too. Then the GHL
// contact is matched or made (the ghl function's own matching, test mode
// respected) and a thank-you text and email are DRAFTED in the Action Queue.
// Nothing is ever sent from here.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0'
import { CREDIT_AUTH_VERSION, STEPS, blankAnswers, hasSsn, intakePayload, loanFromFile, normalizeAnswers, stepProblems, submitProblems, thankYouDrafts, type ApplicationAnswers, type StepId } from './form.ts'
import { linkState, sessionValid } from '../document-upload/rules.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const MAX_BODY_BYTES = 200_000
const HEX64 = /^[0-9a-f]{64}$/i
const STARTS_PER_HOUR = 5
const MIN_PASSWORD = 8
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const admin = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}
const randomHex = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
const todayInDallas = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date())

async function ipHash(request: Request): Promise<string | null> {
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || request.headers.get('x-real-ip') || ''
  if (!ip) return null
  return sha256(`${Deno.env.get('PAGE_IP_SALT') ?? Deno.env.get('SUPABASE_URL') ?? 'mps-hq'}:${ip}`)
}

interface AppRow {
  id: string
  organization_id: string
  loan_id: string | null
  contact_id: string | null
  link_id: string | null
  assigned_to_email: string | null
  answers: ApplicationAnswers
  step: string | null
  status: 'in_progress' | 'submitted'
  outcome: Outcome | null
  borrower_account_id: string | null
}

type Outcome = 'new_lead' | 'new_loan_existing_person' | 'existing_open_loan' | 'portal'

const APP_SELECT = 'id, organization_id, loan_id, contact_id, link_id, assigned_to_email, answers, step, status, outcome, borrower_account_id'

interface Account {
  id: string
  organization_id: string
  contact_id: string
  limited_to_loan_id: string | null
}

/** The signed-in MyHome account (the page's MyHome session), or a reply to send back. */
async function signedInAccount(db: SupabaseClient, request: Request): Promise<Account | Response> {
  const jwt = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const u = jwt ? await db.auth.getUser(jwt) : null
  const user = u?.data.user
  if (!user || user.app_metadata?.myhome !== true) return reply(401, { state: 'sign_in', error: 'Sign in to your account to continue.' })
  const a = await db.from('borrower_accounts').select('id, organization_id, contact_id, status, self_made, linked_at, limited_to_loan_id').eq('user_id', user.id).maybeSingle()
  const row = a.data as (Account & { status: string; self_made: boolean | null; linked_at: string | null }) | null
  if (!row) return reply(401, { state: 'sign_in', error: 'Sign in to your account to continue.' })
  if (row.status === 'off') return reply(403, { error: 'This account is turned off. Contact your loan officer.' })
  // Self-made and not linked yet: only the file its application started.
  return { id: row.id, organization_id: row.organization_id, contact_id: row.contact_id, limited_to_loan_id: row.self_made && !row.linked_at ? row.limited_to_loan_id : null }
}

/** A page call in account mode: no resume code and no portal link. */
const isAccountCall = (body: Record<string, unknown>) => typeof body.resume !== 'string' && typeof body.portalToken !== 'string'

/** The account's latest application, or null. */
async function accountApp(db: SupabaseClient, account: Account): Promise<AppRow | null> {
  const r = await db.from('borrower_applications').select(APP_SELECT).eq('borrower_account_id', account.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
  return (r.data as AppRow | null) ?? null
}

/** Answers that start from what MPS-HQ knows about the person. */
async function answersFor(db: SupabaseClient, contactId: string): Promise<ApplicationAnswers> {
  const c = await db.from('contacts').select('first_name, last_name, email, phone').eq('id', contactId).single()
  const p = c.data as { first_name: string; last_name: string | null; email: string | null; phone: string | null } | null
  const answers = blankAnswers()
  answers.borrower = { ...answers.borrower, firstName: p?.first_name ?? '', lastName: p?.last_name ?? '', email: p?.email ?? '', phone: p?.phone ?? '' }
  return answers
}

/** Too many starts from this visitor in the last hour. */
async function tooManyStarts(db: SupabaseClient, ip: string | null) {
  if (!ip) return false
  const hourAgo = new Date(Date.now() - 3600_000).toISOString()
  const recent = await db.from('borrower_applications').select('id', { count: 'exact', head: true }).eq('ip_hash', ip).gte('created_at', hourAgo)
  return (recent.count ?? 0) >= STARTS_PER_HOUR
}

const text = (v: unknown, max = 100) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const randomDigits = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => String(b % 10)).join('')

/**
 * "Create your account" (Connor, 2026-12-10): the lead is made now. A brand-new
 * person gets a MyHome login with their password and an account that sees only
 * this file until Connor links it. Nothing is emailed or texted.
 */
async function createAccount(request: Request, db: SupabaseClient, body: Record<string, unknown>) {
  const firstName = text(body.firstName)
  const lastName = text(body.lastName)
  const email = text(body.email, 200).toLowerCase()
  const phone = text(body.phone, 30).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
  const password = typeof body.password === 'string' ? body.password : ''
  if (!firstName || !lastName) return reply(400, { error: 'Type your first and last name.' })
  if (!EMAIL.test(email)) return reply(400, { error: 'Type your email address.' })
  if (phone && phone.length !== 10) return reply(400, { error: 'Type a 10-digit phone number, or leave it blank.' })
  if (password.length < MIN_PASSWORD || password.length > 72) return reply(400, { error: `Pick a password of at least ${MIN_PASSWORD} characters.` })
  if (password.trim().toLowerCase() === email) return reply(400, { error: "Your password can't be your email." })
  const ip = await ipHash(request)
  if (await tooManyStarts(db, ip)) return reply(429, { error: 'Thanks! You have started a few applications already. Please try again in an hour.' })

  // Already a login with this email (theirs, or a team login): sign in instead.
  const login = await db.rpc('myhome_auth_user', { p_email: email })
  if (login.error) throw new Error(login.error.message)
  if (((login.data ?? []) as unknown[]).length) return reply(409, { state: 'has_account', error: 'There is already an account with this email. Sign in instead.' })

  const org = await db.from('organizations').select('id').order('created_at').limit(1).single()
  if (org.error) throw new Error(org.error.message)
  const organizationId = (org.data as { id: string }).id
  const lo = typeof body.lo === 'string' && EMAIL.test(body.lo.trim()) ? body.lo.trim().toLowerCase() : null
  const appId = crypto.randomUUID()
  const answers = blankAnswers()
  answers.borrower = { ...answers.borrower, firstName, lastName, email, phone }

  // The lead, now (Connor: they show in MPS-HQ the moment the account is made).
  const intake = await db.rpc('intake_web_lead', { p_lead: intakePayload(answers, appId, lo) })
  if (intake.error) throw new Error(intake.error.message)
  const r = intake.data as { outcome: string; first_outcome?: string; loan_id: string; contact_id: string }
  const o = r.outcome === 'already_received' ? r.first_outcome : r.outcome
  if (o !== 'new_lead') {
    // Someone already here: no account made from a typed email. Their loan officer has the file and sends the MyHome sign-in.
    return reply(200, { matched: true })
  }

  const user = await db.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { myhome: true }, user_metadata: { full_name: `${firstName} ${lastName}` } })
  if (user.error || !user.data.user) {
    console.error('create_account login failed:', user.error?.message)
    return reply(400, { error: /password/i.test(user.error?.message ?? '') ? 'Pick a stronger password (longer, with letters and numbers).' : 'Your account could not be made. Try again, or contact your loan officer.' })
  }
  const acct = await db
    .from('borrower_accounts')
    .insert({ organization_id: organizationId, contact_id: r.contact_id, user_id: user.data.user.id, status: 'active', activated_at: new Date().toISOString(), invite_code: randomDigits(6), invite_token: randomHex(), self_made: true, limited_to_loan_id: r.loan_id })
    .select('id')
    .single()
  if (acct.error) {
    await db.auth.admin.deleteUser(user.data.user.id)
    throw new Error(acct.error.message)
  }
  const accountId = (acct.data as { id: string }).id
  const ins = await db.from('borrower_applications').insert({ id: appId, organization_id: organizationId, loan_id: r.loan_id, contact_id: r.contact_id, borrower_account_id: accountId, assigned_to_email: lo, answers, step: STEPS[0].id, outcome: 'new_lead', ip_hash: ip })
  if (ins.error) throw new Error(ins.error.message)
  await db.from('myhome_events').insert({ organization_id: organizationId, account_id: accountId, contact_id: r.contact_id, loan_id: r.loan_id, kind: 'self_signup' })
  return reply(200, { ok: true })
}

/** The portal link and session the page presents (same rules as the portal), or a reply to send back. */
async function portalLink(db: SupabaseClient, body: Record<string, unknown>) {
  const token = typeof body.portalToken === 'string' && HEX64.test(body.portalToken) ? body.portalToken.toLowerCase() : null
  if (!token) return reply(404, { error: 'This link is not available.' })
  const r = await db.from('document_upload_links').select('id, organization_id, loan_id, contact_id, kind, expires_at, revoked_at, session_hash, session_expires_at').eq('token_hash', await sha256(token)).maybeSingle()
  const l = r.data as { id: string; organization_id: string; loan_id: string; contact_id: string; kind: string; expires_at: string; revoked_at: string | null; session_hash: string | null; session_expires_at: string | null } | null
  if (!l || l.kind !== 'portal') return reply(404, { error: 'This link is not available.' })
  if (linkState({ expiresAt: l.expires_at, revokedAt: l.revoked_at }, new Date()) !== 'open') return reply(410, { state: 'expired' })
  const presented = typeof body.session === 'string' && body.session.length >= 32 ? await sha256(body.session) : null
  if (!sessionValid({ sessionHash: l.session_hash, sessionExpiresAt: l.session_expires_at }, presented, new Date())) return reply(401, { state: 'ask_email' })
  return l
}

/** The application this request is about: by resume code (standalone) or by portal link. */
async function findApp(request: Request, db: SupabaseClient, body: Record<string, unknown>): Promise<AppRow | Response> {
  if (isAccountCall(body)) {
    const account = await signedInAccount(db, request)
    if (account instanceof Response) return account
    const app = await accountApp(db, account)
    return app ?? reply(404, { error: 'No application yet.' })
  }
  if (typeof body.resume === 'string') {
    if (!HEX64.test(body.resume)) return reply(404, { error: 'That application was not found. Start a new one.' })
    const r = await db.from('borrower_applications').select(APP_SELECT).eq('resume_hash', await sha256(body.resume.toLowerCase())).maybeSingle()
    if (!r.data) return reply(404, { error: 'That application was not found. Start a new one.' })
    return r.data as AppRow
  }
  const l = await portalLink(db, body)
  if (l instanceof Response) return l
  const r = await db.from('borrower_applications').select(APP_SELECT).eq('link_id', l.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (!r.data) return reply(404, { error: 'No application yet.' })
  return r.data as AppRow
}

/** Answers from the page: the known shape only (unknown keys dropped), never with an SSN. */
function cleanAnswers(raw: unknown): ApplicationAnswers | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  // Only the known keys, in this version's shape, with each job's monthly income worked out here (the 1003 reads it).
  const base = blankAnswers() as unknown as Record<string, unknown>
  const r = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(base)) out[key] = key in r ? r[key] : base[key]
  return normalizeAnswers(out as Partial<ApplicationAnswers>)
}

async function start(request: Request, db: SupabaseClient, body: Record<string, unknown>) {
  // Account: their latest application, else a new one (for a linked account, its file is found on submit).
  if (isAccountCall(body) && !('lo' in body)) {
    const account = await signedInAccount(db, request)
    if (account instanceof Response) return account
    const existing = await accountApp(db, account)
    if (existing) return reply(200, { answers: existing.answers, step: existing.step, status: existing.status })
    const answers = await answersFor(db, account.contact_id)
    const ins = await db.from('borrower_applications').insert({ organization_id: account.organization_id, contact_id: account.contact_id, loan_id: account.limited_to_loan_id, borrower_account_id: account.id, answers, step: STEPS[0].id, outcome: account.limited_to_loan_id ? 'new_lead' : null }).select('id').single()
    if (ins.error) throw new Error(ins.error.message)
    return reply(200, { answers, step: STEPS[0].id, status: 'in_progress' })
  }
  // Portal: the borrower's own application for this file (one in progress at a time), started with what the file knows.
  if (typeof body.portalToken === 'string') {
    const l = await portalLink(db, body)
    if (l instanceof Response) return l
    const existing = await db.from('borrower_applications').select(APP_SELECT).eq('link_id', l.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (existing.data) return reply(200, { answers: (existing.data as AppRow).answers, step: (existing.data as AppRow).step, status: (existing.data as AppRow).status })
    const c = await db.from('contacts').select('first_name, last_name, email, phone').eq('id', l.contact_id).single()
    const p = c.data as { first_name: string; last_name: string | null; email: string | null; phone: string | null }
    const answers = blankAnswers()
    answers.borrower = { ...answers.borrower, firstName: p.first_name ?? '', lastName: p.last_name ?? '', email: p.email ?? '', phone: p.phone ?? '' }
    // The file's loan type, occupancy and DSCR to start with (the borrower confirms or changes them; the file keeps its own).
    const f = await db.from('loans').select('purpose, occupancy, income_doc_type').eq('id', l.loan_id).maybeSingle()
    if (f.data) answers.loan = loanFromFile(answers.loan, f.data as { purpose: string | null; occupancy: string | null; income_doc_type: string | null })
    const ins = await db.from('borrower_applications').insert({ organization_id: l.organization_id, loan_id: l.loan_id, contact_id: l.contact_id, link_id: l.id, answers, step: STEPS[0].id }).select(APP_SELECT).single()
    if (ins.error) throw new Error(ins.error.message)
    return reply(200, { answers, step: STEPS[0].id, status: 'in_progress' })
  }
  // Standalone: a fresh application with a resume code, a few per hour per visitor.
  const ip = await ipHash(request)
  if (await tooManyStarts(db, ip)) return reply(429, { error: 'Thanks! You have started a few applications already. Please continue the one you started, or try again in an hour.' })
  const org = await db.from('organizations').select('id').order('created_at').limit(1).single()
  if (org.error) throw new Error(org.error.message)
  const lo = typeof body.lo === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.lo.trim()) ? body.lo.trim().toLowerCase() : null
  const resume = randomHex()
  const answers = blankAnswers()
  const ins = await db.from('borrower_applications').insert({ organization_id: (org.data as { id: string }).id, resume_hash: await sha256(resume), assigned_to_email: lo, answers, step: STEPS[0].id, ip_hash: ip }).select('id').single()
  if (ins.error) throw new Error(ins.error.message)
  return reply(200, { resume, answers, step: STEPS[0].id, status: 'in_progress' })
}

async function save(request: Request, db: SupabaseClient, body: Record<string, unknown>) {
  const app = await findApp(request, db, body)
  if (app instanceof Response) return app
  if (app.status === 'submitted') return reply(409, { error: 'This application was already submitted. Thank you!' })
  const answers = cleanAnswers(body.answers)
  if (!answers) return reply(400, { error: 'Those answers could not be read.' })
  if (hasSsn(answers)) return reply(400, { error: "Please don't enter a Social Security number. We'll ask for it securely later." })
  const step = typeof body.step === 'string' ? (body.step as StepId) : app.step
  const r = await db.from('borrower_applications').update({ answers, step }).eq('id', app.id).eq('status', 'in_progress')
  if (r.error) throw new Error(r.error.message)
  // Problems on the step they're leaving, so the page can show them (saving still happens).
  return reply(200, { ok: true, problems: typeof body.leaving === 'string' ? stepProblems(body.leaving as StepId, answers, todayInDallas()) : [] })
}

async function submit(request: Request, db: SupabaseClient, body: Record<string, unknown>) {
  const app = await findApp(request, db, body)
  if (app instanceof Response) return app
  if (app.status === 'submitted') return reply(200, { ok: true, already: true })
  const answers = cleanAnswers(body.answers) ?? app.answers
  const problems = submitProblems(answers, todayInDallas())
  if (problems.length) return reply(400, { error: problems[0], problems })

  let loanId = app.loan_id
  let contactId = app.contact_id
  // A portal application, or one a self-made account started, already has its file.
  let outcome: Outcome = app.outcome ?? 'portal'
  if (!app.loan_id) {
    const intake = await db.rpc('intake_web_lead', { p_lead: intakePayload(answers, app.id, app.assigned_to_email) })
    if (intake.error) throw new Error(intake.error.message)
    const r = intake.data as { outcome: string; first_outcome?: string; loan_id: string; contact_id: string }
    loanId = r.loan_id
    contactId = r.contact_id
    const o = r.outcome === 'already_received' ? r.first_outcome : r.outcome
    outcome = o === 'new_lead' || o === 'new_loan_existing_person' ? o : 'existing_open_loan'
  }
  const upd = await db
    .from('borrower_applications')
    .update({ answers, loan_id: loanId, contact_id: contactId, status: 'submitted', submitted_at: new Date().toISOString(), outcome, step: 'review', credit_auth_at: new Date().toISOString(), credit_auth_version: CREDIT_AUTH_VERSION, ip_hash: await ipHash(request) })
    .eq('id', app.id)
    .eq('status', 'in_progress')
  if (upd.error) throw new Error(upd.error.message)

  // The file a self-made account's lead started before the loan step: it takes the purpose they picked (while still a new lead).
  if (app.borrower_account_id && app.loan_id && outcome === 'new_lead' && answers.loan.purpose) {
    const pick = await db.from('loans').update({ purpose: answers.loan.purpose }).eq('id', app.loan_id).eq('stage', 'lead').eq('organization_id', app.organization_id)
    if (pick.error) console.error('purpose update failed:', pick.error.message)
  }
  // A file this application made gets the answers now; an open file waits for Connor.
  if (outcome === 'new_lead' || outcome === 'new_loan_existing_person') {
    const applied = await db.rpc('apply_application', { p_id: app.id })
    if (applied.error) console.error('apply_application failed:', applied.error.message)
  }
  await Promise.allSettled([linkGhl(app.organization_id, contactId!, loanId!), draftThankYou(db, app.organization_id, loanId!, contactId!, app.id, answers)])
  return reply(200, { ok: true })
}

/** The ghl function's own contact matching (server to server, with the timer key). */
async function linkGhl(organizationId: string, contactId: string, loanId: string) {
  const key = Deno.env.get('GHL_WEBHOOK_SECRET')
  if (!key) return
  await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/ghl?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SUPABASE_ANON_KEY') ?? ''}` },
    body: JSON.stringify({ task: 'page_contact', organizationId, contactId, loanId }),
  })
}

/** The thank-you text and email, as Action Queue drafts (never sent from here). */
async function draftThankYou(db: SupabaseClient, organizationId: string, loanId: string, contactId: string, appId: string, a: ApplicationAnswers) {
  const loan = await db.from('loans').select('assigned_lo_id').eq('id', loanId).single()
  const loId = (loan.data as { assigned_lo_id: string | null } | null)?.assigned_lo_id
  const lo = loId ? await db.from('profiles').select('full_name').eq('id', loId).maybeSingle() : null
  const loName = (lo?.data as { full_name: string | null } | null)?.full_name || 'MPS Mortgage'
  const person = await db.from('contacts').select('phone, email, sms_opted_out_at, email_opted_out_at').eq('id', contactId).single()
  const p = person.data as { phone: string | null; email: string | null; sms_opted_out_at: string | null; email_opted_out_at: string | null }
  const words = thankYouDrafts(a.borrower.firstName.trim() || 'there', loName)
  const name = `${a.borrower.firstName} ${a.borrower.lastName}`.trim()
  const items = [
    ...(p.phone && !p.sms_opted_out_at ? [{ channel: 'text', to: p.phone, subject: null, body: words.text }] : []),
    ...(p.email && !p.email_opted_out_at ? [{ channel: 'email', to: p.email, subject: words.subject, body: words.email }] : []),
  ]
  for (const d of items) {
    const ins = await db.from('action_items').insert({
      organization_id: organizationId,
      loan_id: loanId,
      kind: 'draft_message',
      title: `Thank ${name} for their application (${d.channel})`,
      payload: { ...d, contactId },
      sources: [],
      confidence: null,
      due_on: todayInDallas(),
      source_key: `application:${appId}:${d.channel}`,
    })
    if (ins.error && !ins.error.message.includes('duplicate')) console.error('thank-you draft failed:', ins.error.message)
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (request.method !== 'POST') return reply(405, { error: 'Use POST.' })
  const raw = await request.text()
  if (raw.length > MAX_BODY_BYTES) return reply(413, { error: 'That is too much to send at once.' })
  let body: Record<string, unknown>
  try {
    body = JSON.parse(raw)
  } catch {
    return reply(400, { error: 'The body must be JSON.' })
  }
  try {
    const db = admin()
    if (body.action === 'create_account') return await createAccount(request, db, body)
    if (body.action === 'start') return await start(request, db, body)
    if (body.action === 'load') {
      const app = await findApp(request, db, body)
      if (app instanceof Response) return app
      return reply(200, { answers: app.answers, step: app.step, status: app.status })
    }
    if (body.action === 'save') return await save(request, db, body)
    if (body.action === 'submit') return await submit(request, db, body)
    return reply(400, { error: 'Unknown action.' })
  } catch (e) {
    console.error('apply failed:', (e as Error).message)
    return reply(500, { error: 'Something went wrong. Please try again.' })
  }
})
