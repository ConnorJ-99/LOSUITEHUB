// partner-portal: the Partner Center's server side (Connor, 2026-12-16: "Yes, as planned").
//
// Verify JWT is OFF (also verify_jwt = false in supabase/config.toml): it serves
// the public co-branded prequal page and Zuop's PARTNER webhook, and checks
// every other caller itself.
//
//   POST {action: 'prequal_page', slug}         public: the realtor's and loan officer's branding
//   POST {action: 'prequal_submit', slug, form} public: a buyer's answers become a lead linked to the realtor
//   POST /partner-portal/zuop-signup            Zuop (X-Intake-Secret = LEAD_INTAKE_SECRET): someone texted PARTNER
//   POST {action: 'sign_in', email, password}   a realtor signs in (temporary passcode first)
//   POST {action: 'set_password', ...}          their own password, at the first sign-in
//   POST {action: 'me' | 'request' | 'profile' | 'image' | 'sign_out'}   a signed-in realtor
//   POST {action: 'invite', partnerId}          a team member: enroll and issue a temporary passcode
//   POST {action: 'staff_image', partnerId, kind, contentBase64 | remove}   a team member: headshot or logo
//
// MPS-HQ sends nothing: the invite's passcode comes back to the loan officer to
// copy, and the webhook's comes back to Zuop, which texts it. A realtor sees
// only files they're the agent on with "Share progress with agent" on, and only
// stage and dates. Their login is a Supabase user with a made-up address
// (loginEmailFor) and app_metadata myhome + partner, so it can never be staff
// (handle_new_user makes no profile, the team guard refuses it) and never opens
// a MyHome account; only sessions this function made count (partner_sessions).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0'
import {
  EXPIRED,
  LOCKED,
  NOT_SIGNED_IN,
  NO_MATCH,
  PUBLIC_SITE,
  checkImage,
  checkPrequal,
  checkProfile,
  checkRequest,
  checkSmsSignup,
  emailLooksValid,
  intakePayload,
  isId,
  loginEmailFor,
  normEmail,
  passwordProblem,
  portalClient,
  portalUrl,
  prequalUrl,
  sessionIdOf,
  temporaryPasscode,
  type PortalClientRow,
} from './rules.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-intake-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const URL_ = Deno.env.get('SUPABASE_URL')!
const SITE = (Deno.env.get('PUBLIC_SITE_URL') || PUBLIC_SITE).replace(/\/+$/, '')
const randomHex = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
const bearer = (request: Request) => (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
const admin = () => createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
const asPerson = (jwt: string) => createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false, autoRefreshToken: false } })
const imageUrl = (path: string | null) => (path ? `${URL_}/storage/v1/object/public/partner-brand/${path.split('/').map(encodeURIComponent).join('/')}` : null)
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })

function secretMatches(given: string | null, expected: string | undefined): boolean {
  if (!given || !expected || expected.length < 16) return false
  let diff = given.length ^ expected.length
  for (let i = 0; i < Math.max(given.length, expected.length); i++) diff |= (given.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0)
  return diff === 0
}

async function rpc<T>(db: SupabaseClient, name: string, args: Record<string, unknown>): Promise<T> {
  const r = await db.rpc(name, args)
  if (r.error) throw new Error(r.error.message)
  return r.data as T
}

/** The partner's Supabase login (made once), app_metadata myhome + partner so it is never staff. */
async function ensureLogin(db: SupabaseClient, partnerId: string): Promise<string> {
  const r = await db.from('partner_logins').select('user_id').eq('partner_id', partnerId).single()
  if (r.error) throw new Error(r.error.message)
  const existing = (r.data as { user_id: string | null }).user_id
  if (existing) return existing
  const u = await db.auth.admin.createUser({ email: loginEmailFor(partnerId), email_confirm: true, password: randomHex(), app_metadata: { myhome: true, partner: true, partner_id: partnerId } })
  let userId = u.data.user?.id ?? null
  if (!userId) {
    // Made before but not saved (a failed run): find it by its address.
    const list = await db.auth.admin.listUsers({ page: 1, perPage: 1000 })
    userId = list.data.users.find((x) => x.email === loginEmailFor(partnerId))?.id ?? null
    if (!userId) throw new Error(u.error?.message ?? 'Could not make the login.')
  }
  const saved = await db.from('partner_logins').update({ user_id: userId }).eq('partner_id', partnerId)
  if (saved.error) throw new Error(saved.error.message)
  return userId
}

/** A new temporary passcode for an enrolled partner: shown once, only its hash kept. */
async function newPasscode(db: SupabaseClient, partnerId: string, by: string | null): Promise<string> {
  const passcode = temporaryPasscode((n) => crypto.getRandomValues(new Uint8Array(n)))
  await rpc(db, 'partner_set_temporary', { p_partner: partnerId, p_passcode: passcode, p_by: by })
  await ensureLogin(db, partnerId)
  return passcode
}

// ---------------------------------------------------------------------------
// Team members
// ---------------------------------------------------------------------------

async function teamMember(db: SupabaseClient, request: Request): Promise<{ id: string; staff: SupabaseClient } | Response> {
  const jwt = bearer(request)
  const user = jwt ? (await db.auth.getUser(jwt)).data.user : null
  if (!user) return reply(401, { error: 'Please sign in to MPS-HQ again.' })
  if (user.app_metadata?.myhome === true || user.app_metadata?.partner === true) return reply(403, { error: 'Only the MPS-HQ team can do this.' })
  return { id: user.id, staff: asPerson(jwt) }
}

/** Enroll (if needed) and issue a temporary passcode. The loan officer copies the message and sends it. */
async function invite(db: SupabaseClient, request: Request, body: Record<string, unknown>): Promise<Response> {
  const who = await teamMember(db, request)
  if (who instanceof Response) return who
  if (!isId(body.partnerId)) return reply(400, { error: 'Pick the partner.' })
  const made = await who.staff.rpc('partner_center_enroll', { p_partner: body.partnerId })
  if (made.error) return reply(400, { error: made.error.message })
  const row = ((made.data ?? []) as { partner_id: string; email: string; slug: string; name: string }[])[0]
  if (!row) return reply(400, { error: 'That partner isn\'t in your company.' })
  const passcode = await newPasscode(db, row.partner_id, who.id)
  return reply(200, { name: row.name, email: row.email, passcode, portalUrl: portalUrl(SITE), prequalUrl: prequalUrl(SITE, row.slug) })
}

/** A headshot or logo, by a team member who can edit the partner. */
async function staffImage(db: SupabaseClient, request: Request, body: Record<string, unknown>): Promise<Response> {
  const who = await teamMember(db, request)
  if (who instanceof Response) return who
  if (!isId(body.partnerId)) return reply(400, { error: 'Pick the partner.' })
  const can = await who.staff.rpc('partner_center_can_edit', { p_partner: body.partnerId })
  if (can.error || can.data !== true) return reply(403, { error: 'That partner isn\'t in your company.' })
  return await saveImage(db, body.partnerId, body, who.id)
}

async function saveImage(db: SupabaseClient, partnerId: string, body: Record<string, unknown>, by: string | null): Promise<Response> {
  const c = checkImage(body)
  if (!c.ok) return reply(400, { error: c.error })
  const p = await db.from('partners').select('organization_id, headshot_path, logo_path').eq('id', partnerId).single()
  if (p.error) throw new Error(p.error.message)
  const row = p.data as { organization_id: string; headshot_path: string | null; logo_path: string | null }
  const column = c.value.kind === 'headshot' ? 'headshot_path' : 'logo_path'
  const old = row[column]
  let path: string | null = null
  if (c.value.bytes) {
    path = `${row.organization_id}/${partnerId}/${c.value.kind}-${randomHex().slice(0, 12)}.${c.value.ext}`
    const up = await db.storage.from('partner-brand').upload(path, c.value.bytes, { contentType: c.value.type, upsert: false })
    if (up.error) throw new Error(up.error.message)
  }
  const saved = await db.from('partners').update({ [column]: path, updated_at: new Date().toISOString() }).eq('id', partnerId)
  if (saved.error) {
    if (path) await db.storage.from('partner-brand').remove([path])
    throw new Error(saved.error.message)
  }
  if (old) await db.storage.from('partner-brand').remove([old])
  await db.from('partner_events').insert({ organization_id: row.organization_id, partner_id: partnerId, kind: 'image_updated', created_by: by })
  return reply(200, { url: imageUrl(path) })
}

// ---------------------------------------------------------------------------
// Public: the co-branded page and the PARTNER text
// ---------------------------------------------------------------------------

interface PrequalPage {
  partnerId: string
  partner: { name: string; licenseNumber: string | null; brokerage: string | null; phone: string | null; email: string | null; headshotPath: string | null; logoPath: string | null }
  lo: { name: string | null; nmls: string | null; phone: string | null; email: string | null }
  company: { name: string | null; nmls: string | null; phone: string | null }
}

const SLUG = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/
const PAGE_GONE = 'This link is no longer active. Please contact the agent who sent it.'

async function prequalTarget(db: SupabaseClient, slug: unknown): Promise<PrequalPage | null> {
  const s = typeof slug === 'string' ? slug.trim().toLowerCase() : ''
  if (!SLUG.test(s)) return null
  return await rpc<PrequalPage | null>(db, 'partner_prequal_page', { p_slug: s })
}

async function prequalPage(db: SupabaseClient, body: Record<string, unknown>): Promise<Response> {
  const page = await prequalTarget(db, body.slug)
  if (!page) return reply(404, { error: PAGE_GONE })
  const { partnerId: _hidden, ...shown } = page
  return reply(200, { ...shown, partner: { ...page.partner, headshotUrl: imageUrl(page.partner.headshotPath), logoUrl: imageUrl(page.partner.logoPath), headshotPath: undefined, logoPath: undefined } })
}

async function prequalSubmit(db: SupabaseClient, body: Record<string, unknown>): Promise<Response> {
  const page = await prequalTarget(db, body.slug)
  if (!page) return reply(404, { error: PAGE_GONE })
  const c = checkPrequal(body.form)
  if (!c.ok) return reply(400, { error: c.error })
  // A link posted somewhere public: at most 30 forms an hour per realtor.
  const recent = await db.from('partner_events').select('id', { count: 'exact', head: true }).eq('partner_id', page.partnerId).eq('kind', 'prequal_lead').gte('created_at', new Date(Date.now() - 3600_000).toISOString())
  if ((recent.count ?? 0) >= 30) return reply(429, { error: 'We got a lot of forms in the last hour. Please try again later or call us.' })
  const slug = String(body.slug).trim().toLowerCase()
  const made = await rpc<{ outcome: string; loan_id?: string }>(db, 'intake_web_lead', { p_lead: intakePayload(c.value, { name: page.partner.name, slug }, page.lo.email) })
  if (made.loan_id) await rpc(db, 'partner_prequal_link', { p_partner: page.partnerId, p_loan: made.loan_id, p_outcome: made.outcome })
  return reply(200, { ok: true })
}

/** Zuop: someone texted PARTNER. Returns what Zuop texts back; a login already in use gets no new passcode. */
async function zuopSignup(db: SupabaseClient, request: Request): Promise<Response> {
  if (!secretMatches(request.headers.get('x-intake-secret'), Deno.env.get('LEAD_INTAKE_SECRET'))) return reply(401, { error: 'Missing or wrong X-Intake-Secret.' })
  const c = checkSmsSignup(await request.json().catch(() => null))
  if (!c.ok) return reply(400, { error: c.error })
  const r = await db.rpc('partner_sms_signup', { p_signup: c.value })
  if (r.error) return reply(400, { error: r.error.message })
  const row = ((r.data ?? []) as { partner_id: string; slug: string | null; email: string; login_status: string; created: boolean }[])[0]
  if (!row) throw new Error('No partner came back.')
  if (row.login_status === 'off') {
    return reply(200, { partner_id: row.partner_id, status: 'turned_off', portal_url: null, temp_passcode: null, prequal_url: null, login_email: null, message: 'Your loan officer turned off this Partner Center login. Please contact them.' })
  }
  const active = row.login_status === 'active'
  const passcode = active ? null : await newPasscode(db, row.partner_id, null)
  return reply(200, {
    partner_id: row.partner_id,
    status: active ? 'already_active' : row.created ? 'created' : 'enrolled',
    portal_url: portalUrl(SITE),
    temp_passcode: passcode,
    prequal_url: row.slug ? prequalUrl(SITE, row.slug) : null,
    login_email: row.email,
    message: active ? 'You already have a Partner Center password. Sign in with it, or ask your loan officer to reset it.' : 'Sign in with your email and this temporary passcode (good for 7 days), then pick your own password.',
  })
}

// ---------------------------------------------------------------------------
// The realtor
// ---------------------------------------------------------------------------

async function signIn(db: SupabaseClient, body: Record<string, unknown>): Promise<Response> {
  const email = normEmail(body.email)
  if (!email || !emailLooksValid(email)) return reply(400, { error: 'Type your email address.' })
  const password = typeof body.password === 'string' ? body.password : ''
  if (!password) return reply(400, { error: 'Type your password or temporary passcode.' })
  const found = ((await rpc<{ partner_id: string }[]>(db, 'partner_login_for_email', { p_email: email })) ?? [])[0] ?? null
  // No login: the same work and the same answer as a wrong password.
  const check = await rpc<string>(db, 'partner_check_passcode', { p_partner: found?.partner_id ?? null, p_passcode: password })
  if (check === 'locked') return reply(429, { error: LOCKED })
  if (check === 'expired') return reply(403, { error: EXPIRED })
  if (!found || (check !== 'ok' && check !== 'must_change')) return reply(403, { error: NO_MATCH })

  await ensureLogin(db, found.partner_id)
  // A one-time key (nothing is emailed), traded for the session here.
  const key = await db.auth.admin.generateLink({ type: 'magiclink', email: loginEmailFor(found.partner_id) })
  if (key.error || !key.data.properties?.hashed_token) throw new Error(key.error?.message ?? 'Could not sign you in. Try again.')
  const anon = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } })
  const got = await anon.auth.verifyOtp({ token_hash: key.data.properties.hashed_token, type: 'magiclink' })
  const session = got.data.session
  const sessionId = session ? sessionIdOf(session.access_token) : null
  if (got.error || !session || !sessionId) throw new Error(got.error?.message ?? 'Could not sign you in. Try again.')
  await rpc(db, 'partner_add_session', { p_partner: found.partner_id, p_session: sessionId })
  if (check === 'ok') {
    const l = await db.from('partner_logins').update({ last_signed_in_at: new Date().toISOString() }).eq('partner_id', found.partner_id).select('organization_id').single()
    if (l.data) await db.from('partner_events').insert({ organization_id: (l.data as { organization_id: string }).organization_id, partner_id: found.partner_id, kind: 'signed_in' })
  }
  return reply(200, { accessToken: session.access_token, refreshToken: session.refresh_token, mustChange: check === 'must_change' })
}

interface SignedIn {
  partnerId: string
  organizationId: string
  sessionId: string
  mustChange: boolean
  jwt: string
}

/** A live portal sign-in (made by this function, login not off), or the reply to send instead. */
async function signedIn(db: SupabaseClient, request: Request): Promise<SignedIn | Response> {
  const jwt = bearer(request)
  const sessionId = jwt ? sessionIdOf(jwt) : null
  if (!jwt || !sessionId) return reply(401, { error: NOT_SIGNED_IN })
  const u = await db.auth.getUser(jwt)
  const user = u.data.user
  if (u.error || !user) return reply(401, { error: NOT_SIGNED_IN })
  if (user.app_metadata?.partner !== true) return reply(403, { error: 'This login is not a Partner Center login.' })
  const l = await db.from('partner_logins').select('partner_id, organization_id, status, must_change_passcode').eq('user_id', user.id).maybeSingle()
  if (l.error) throw new Error(l.error.message)
  const row = l.data as { partner_id: string; organization_id: string; status: string; must_change_passcode: boolean } | null
  if (!row) return reply(401, { error: NOT_SIGNED_IN })
  if (row.status === 'off') return reply(403, { error: 'Your Partner Center login is turned off. Please contact your loan officer.', state: 'off' })
  const live = await db.from('partner_sessions').select('session_id').eq('partner_id', row.partner_id).eq('session_id', sessionId).maybeSingle()
  if (!live.data) return reply(401, { error: NOT_SIGNED_IN })
  return { partnerId: row.partner_id, organizationId: row.organization_id, sessionId, mustChange: row.must_change_passcode, jwt }
}

async function me(db: SupabaseClient, who: SignedIn): Promise<Response> {
  const view = await rpc<{
    partner: { id: string; name: string; licenseNumber: string | null; brokerage: string | null; phone: string | null; email: string; headshotPath: string | null; logoPath: string | null; slug: string | null }
    lo: { name: string | null; nmls: string | null; phone: string | null; email: string | null }
    company: { name: string | null; nmls: string | null }
    clients: PortalClientRow[]
  } | null>(db, 'partner_portal_view', { p_partner: who.partnerId })
  if (!view) return reply(401, { error: NOT_SIGNED_IN })
  const { headshotPath, logoPath, ...partner } = view.partner
  return reply(200, {
    partner: { ...partner, headshotUrl: imageUrl(headshotPath), logoUrl: imageUrl(logoPath), prequalUrl: partner.slug ? prequalUrl(SITE, partner.slug) : null },
    lo: view.lo,
    company: view.company,
    clients: view.clients.map(portalClient),
  })
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (request.method !== 'POST') return reply(405, { error: 'Use POST.' })
  const db = admin()
  try {
    if (new URL(request.url).pathname.replace(/\/+$/, '').endsWith('/zuop-signup')) return await zuopSignup(db, request)
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const action = typeof body.action === 'string' ? body.action : ''
    if (action === 'prequal_page') return await prequalPage(db, body)
    if (action === 'prequal_submit') return await prequalSubmit(db, body)
    if (action === 'sign_in') return await signIn(db, body)
    if (action === 'invite') return await invite(db, request, body)
    if (action === 'staff_image') return await staffImage(db, request, body)

    const who = await signedIn(db, request)
    if (who instanceof Response) return who
    if (action === 'sign_out') {
      await db.from('partner_sessions').delete().eq('session_id', who.sessionId)
      await db.auth.admin.signOut(who.jwt, 'local')
      return reply(200, { ok: true })
    }
    if (action === 'set_password') {
      const password = typeof body.password === 'string' ? body.password : ''
      const problem = passwordProblem(password, typeof body.again === 'string' ? body.again : '')
      if (problem) return reply(400, { error: problem })
      const r = await db.rpc('partner_set_own', { p_partner: who.partnerId, p_session: who.sessionId, p_passcode: password })
      if (r.error) return reply(400, { error: r.error.message })
      return reply(200, { ok: true })
    }
    if (who.mustChange) return reply(403, { error: 'Pick your own password first.', state: 'must_change' })
    if (action === 'me') return await me(db, who)
    if (action === 'request') {
      const c = checkRequest(body, today())
      if (!c.ok) return reply(400, { error: c.error })
      const r = await db.rpc('partner_request_create', { p_partner: who.partnerId, p_loan: c.value.loanId, p_request: c.value.request })
      if (r.error) return reply(400, { error: r.error.message })
      return reply(200, { id: r.data })
    }
    if (action === 'profile') {
      const c = checkProfile(body.profile)
      if (!c.ok) return reply(400, { error: c.error })
      await rpc(db, 'partner_profile_save', { p_partner: who.partnerId, p_fields: c.value })
      return reply(200, { ok: true })
    }
    if (action === 'image') return await saveImage(db, who.partnerId, body, null)
    return reply(400, { error: 'Unknown action.' })
  } catch (e) {
    console.error('partner-portal', e instanceof Error ? e.message : e)
    return reply(500, { error: 'Something went wrong. Please try again.' })
  }
})
