// MPS HQ: the zuop Edge Function (Connor, 2026-12-10). Puts people into Zuop,
// the CRM, at https://api.usezu.com/v1 with the ZUOP_API_KEY secret (a
// "Read and write" key made in Zuop under Settings → API; never in code).
// - Who asks: the database (zuop_queue(), through pg_net with ?key= the
//   webhook secret) when a new lead's file starts and when a file is marked
//   Closed; or a signed-in team member who can see the person (Retry).
// - lead: a new lead, added quietly (no Zuop intake). Skipped when the person
//   is already linked to a Zuop lead.
// - customer: a closed client, as a past customer; one Zuop already has is
//   marked won and tagged "Closed loan".
// Zuop matches by phone (last 10 digits) or email and answers 409 with its
// lead id: that lead is linked instead of making a second one. The link
// (contacts.zuop_lead_id) and any problem are saved on the person; only this
// function sets them. Verify JWT is ON (the database sends the anon key).
// Sends no texts or emails itself.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0'
import { closedPatch, createBody, leadIdFrom, memberIdFor, problemFrom, type PushFacts, type PushKind } from './payload.ts'
import { secretMatches } from '../ghl-inbound/sync.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const ZUOP = 'https://api.usezu.com/v1'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const admin = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

async function zuop(key: string, method: string, path: string, body?: unknown, idempotency?: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${ZUOP}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(idempotency ? { 'Idempotency-Key': idempotency } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let json: unknown = null
  try {
    json = await res.json()
  } catch {
    // Not JSON; the status says enough.
  }
  return { status: res.status, body: json }
}

/** Who may ask: the database's key, or a team member who can see this person. */
async function allowed(request: Request, contactId: string): Promise<boolean> {
  if (secretMatches(new URL(request.url).searchParams.get('key'), Deno.env.get('GHL_WEBHOOK_SECRET'))) return true
  const jwt = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!jwt) return false
  const user = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } })
  const me = await user.auth.getUser(jwt)
  if (me.error || !me.data.user || me.data.user.app_metadata?.myhome === true) return false
  const seen = await user.from('contacts').select('id').eq('id', contactId).maybeSingle()
  return !!seen.data
}

async function save(db: SupabaseClient, contactId: string, patch: Record<string, unknown>) {
  const r = await db.from('contacts').update(patch).eq('id', contactId)
  if (r.error) console.error('zuop: saving on the person failed:', r.error.message)
}

async function push(db: SupabaseClient, contactId: string, loanId: string | null, kind: PushKind) {
  const key = Deno.env.get('ZUOP_API_KEY')?.trim()
  if (!key) {
    await save(db, contactId, { zuop_problem: 'Add ZUOP_API_KEY in Supabase Edge Function secrets.' })
    return reply(200, { ok: false, problem: 'no_key' })
  }
  const c = await db.from('contacts').select('id, first_name, last_name, email, phone, zuop_lead_id').eq('id', contactId).maybeSingle()
  const person = c.data as { id: string; first_name: string; last_name: string | null; email: string | null; phone: string | null; zuop_lead_id: string | null } | null
  if (!person) return reply(404, { error: 'No such person.' })
  if (kind === 'lead' && person.zuop_lead_id) return reply(200, { ok: true, skipped: 'already_linked', leadId: person.zuop_lead_id })

  let loan: { purpose: string | null; loan_amount: number | null; purchase_price: number | null; closing_date: string | null; assigned_lo_id: string | null; subject_property_id: string | null } | null = null
  if (loanId) loan = (await db.from('loans').select('purpose, loan_amount, purchase_price, closing_date, assigned_lo_id, subject_property_id').eq('id', loanId).maybeSingle()).data as typeof loan
  const home = loan?.subject_property_id ? ((await db.from('properties').select('address_line, city, state, zip').eq('id', loan.subject_property_id).maybeSingle()).data as { address_line: string | null; city: string | null; state: string | null; zip: string | null } | null) : null
  const lo = loan?.assigned_lo_id ? ((await db.from('profiles').select('email, full_name').eq('id', loan.assigned_lo_id).maybeSingle()).data as { email: string | null; full_name: string | null } | null) : null
  const members = lo ? await zuop(key, 'GET', '/members') : null

  const facts: PushFacts = {
    firstName: person.first_name ?? '',
    lastName: person.last_name,
    email: person.email,
    phone: person.phone,
    purpose: loan?.purpose ?? null,
    amount: loan?.loan_amount ?? loan?.purchase_price ?? null,
    closingDate: loan?.closing_date ?? null,
    home: home ? { addressLine: home.address_line, city: home.city, state: home.state, zip: home.zip } : null,
    assignedTo: members && members.status === 200 ? memberIdFor(members.body, lo?.email ?? null, lo?.full_name ?? null) : null,
  }
  const stamp = kind === 'lead' ? { zuop_sent_at: new Date().toISOString() } : { zuop_customer_at: new Date().toISOString() }

  let leadId = person.zuop_lead_id
  if (!leadId) {
    const body = createBody(kind, facts)
    if (!body) {
      await save(db, contactId, { zuop_problem: 'No email or 10-digit phone to send to Zuop.' })
      return reply(200, { ok: false, problem: 'no_contact_info' })
    }
    const made = await zuop(key, 'POST', '/leads', body, `mpshq-${kind}-${contactId}`)
    leadId = leadIdFrom(made.body)
    if (made.status === 409 && leadId) {
      // Zuop already has them by phone or email: link that lead. A closed client is marked won below.
      if (kind === 'lead') {
        await save(db, contactId, { zuop_lead_id: leadId, zuop_problem: null, ...stamp })
        return reply(200, { ok: true, linked: true, leadId })
      }
    } else if (made.status !== 201 && made.status !== 200) {
      await save(db, contactId, { zuop_problem: problemFrom(made.status, made.body) })
      return reply(200, { ok: false, status: made.status })
    } else {
      await save(db, contactId, { zuop_lead_id: leadId, zuop_problem: null, ...stamp })
      return reply(200, { ok: true, created: true, leadId, assigned: !!facts.assignedTo })
    }
  }
  // A closed client Zuop already has: won, tagged "Closed loan".
  const changed = await zuop(key, 'PATCH', `/leads/${encodeURIComponent(leadId!)}`, closedPatch(loan?.purpose ?? null), `mpshq-customer-${contactId}-${loanId ?? 'none'}`)
  if (changed.status !== 200) {
    await save(db, contactId, { zuop_lead_id: leadId, zuop_problem: problemFrom(changed.status, changed.body) })
    return reply(200, { ok: false, status: changed.status })
  }
  await save(db, contactId, { zuop_lead_id: leadId, zuop_problem: null, ...stamp })
  return reply(200, { ok: true, won: true, leadId })
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (request.method !== 'POST') return reply(405, { error: 'Use POST.' })
  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return reply(400, { error: 'The body must be JSON.' })
  }
  const contactId = typeof body.contactId === 'string' && UUID.test(body.contactId) ? body.contactId : null
  const loanId = typeof body.loanId === 'string' && UUID.test(body.loanId) ? body.loanId : null
  const kind: PushKind | null = body.kind === 'lead' || body.kind === 'customer' ? body.kind : null
  if (body.task !== 'push' || !contactId || !kind) return reply(400, { error: 'Send task push, contactId and kind (lead or customer).' })
  if (!(await allowed(request, contactId))) return reply(401, { error: 'Not allowed.' })
  try {
    return await push(admin(), contactId, loanId, kind)
  } catch (e) {
    console.error('zuop failed:', (e as Error).message)
    return reply(500, { error: 'Something went wrong sending to Zuop.' })
  }
})
