// LOSuite lead intake: a Supabase Edge Function (Deno) that receives web
// form submissions from the mps.mortgage website's own server function.
// Same fields and the same X-Intake-Secret header as the old app's
// /api/public/intake/lead, so switching the website over is a new address
// and secret only.
//
//   POST .../functions/v1/lead-intake           borrower leads
//   POST .../functions/v1/lead-intake/partner   realtor and builder inquiries
//   POST .../functions/v1/lead-intake/zuop      new leads from Zuop, the CRM
//
// Zuop (Connor, 2026-12-14; ./zuop.ts) proves itself with the same
// X-Intake-Secret header (its webhook's "header" auth) or with its own
// signature (ZUOP_WEBHOOK_SECRET). The lead goes to the loan officer whose
// email is in the payload, else the one Zuop assigned it to (looked up with
// ZUOP_API_KEY), else the company owner.
//
// Deploy with "Verify JWT" turned off: the website proves itself with the
// shared secret (LEAD_INTAKE_SECRET in Edge Function secrets), not a user
// login. The duplicate rules live in the database function intake_web_lead,
// which only this function's service role can run. No first text or email is
// drafted here: Connor's GoHighLevel workflow sends those (2026-11-16).

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0'
import { normalizeLead, secretMatches } from './normalize.ts'
import { isZuop, memberEmail, readZuop, zuopSignatureOk, type ZuopLead } from './zuop.ts'

/** Form submissions are small; anything bigger isn't a form. */
const MAX_BODY_BYTES = 100_000

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Asks Zuop who a lead is assigned to. Null when it can't say; the lead is saved either way. */
async function zuopLoEmail(lead: ZuopLead): Promise<string | null> {
  const key = Deno.env.get('ZUOP_API_KEY')?.trim()
  if (!key) return null
  const ask = async (path: string): Promise<unknown> => {
    const res = await fetch(`https://api.usezu.com/v1${path}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5000) })
    return res.ok ? await res.json() : null
  }
  try {
    let userId = lead.loUserId
    if (!userId && lead.zuopLeadId) {
      // Round robin can assign it a moment after the lead is made.
      const now = readZuop(await ask(`/leads/${encodeURIComponent(lead.zuopLeadId)}`), null)
      if (now.loEmail) return now.loEmail
      userId = now.loUserId
    }
    return userId ? memberEmail(await ask('/members'), userId) : null
  } catch (e) {
    console.error('lead-intake: asking Zuop who the lead is for failed:', (e as Error).message)
    return null
  }
}

/** The same person's form, already received in the last hour from the website: Zuop is only passing it on. */
async function justArrived(db: SupabaseClient, email: string | null, phone: string | null): Promise<{ submission_id: string; contact_id: string; loan_id: string } | null> {
  const people = [
    ...(email ? ((await db.from('contacts').select('id').eq('email', email).limit(5)).data ?? []) : []),
    ...(phone ? ((await db.from('contacts').select('id').like('phone_digits', `%${phone}`).limit(5)).data ?? []) : []),
  ] as { id: string }[]
  if (!people.length) return null
  const r = await db
    .from('lead_submissions')
    .select('id, contact_id, loan_id')
    .in('contact_id', people.map((p) => p.id))
    .eq('kind', 'lead')
    .not('loan_id', 'is', null)
    .gte('received_at', new Date(Date.now() - 3_600_000).toISOString())
    .order('received_at', { ascending: false })
    .limit(1)
  const s = r.data?.[0] as { id: string; contact_id: string; loan_id: string } | undefined
  return s ? { submission_id: s.id, contact_id: s.contact_id, loan_id: s.loan_id } : null
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return reply(405, { ok: false, error: 'Use POST.' })
  const raw = await request.text()
  if (raw.length > MAX_BODY_BYTES) return reply(413, { ok: false, error: 'Submission is too large.' })
  const known = secretMatches(request.headers.get('x-intake-secret'), Deno.env.get('LEAD_INTAKE_SECRET')) || (await zuopSignatureOk(raw, request.headers.get('x-webhook-signature'), Deno.env.get('ZUOP_WEBHOOK_SECRET')?.trim()))
  if (!known) return reply(401, { ok: false, error: 'Missing or wrong X-Intake-Secret.' })
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return reply(400, { ok: false, error: 'The body must be JSON.' })
  }

  const path = new URL(request.url).pathname.replace(/\/+$/, '')
  const kind = path.endsWith('/partner') ? 'partner' : 'lead'
  const event = request.headers.get('x-webhook-event')
  const fromZuop = isZuop(path, event, body) ? readZuop(body, event) : null
  if (fromZuop?.skip) return reply(200, { ok: true, outcome: 'ignored', reason: fromZuop.skip })
  const lead = normalizeLead(fromZuop ? fromZuop.fields : body, kind)
  if ('error' in lead) return reply(400, { ok: false, error: lead.error })
  if (fromZuop && !lead.assignedToEmail) lead.assignedToEmail = await zuopLoEmail(fromZuop)

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  // Which Zuop lead this person is, so "Send to Zuop" and a closed loan use it instead of making another.
  const linkZuop = async (contactId: string | undefined) => {
    if (!fromZuop?.zuopLeadId || !contactId) return
    const link = await db.from('contacts').update({ zuop_lead_id: fromZuop.zuopLeadId }).eq('id', contactId).is('zuop_lead_id', null)
    if (link.error) console.error('lead-intake: saving the Zuop link failed:', link.error.message)
  }
  const here = fromZuop ? await justArrived(db, lead.email, lead.phone) : null
  if (here) {
    await linkZuop(here.contact_id)
    return reply(200, { ok: true, outcome: 'already_received', submission_id: here.submission_id, lead_id: here.loan_id })
  }
  const { data, error } = await db.rpc('intake_web_lead', {
    p_lead: {
      kind: lead.kind,
      first_name: lead.firstName,
      last_name: lead.lastName,
      email: lead.email,
      phone: lead.phone,
      purpose: lead.purpose,
      purchase_price: lead.purchasePrice,
      down_payment: lead.downPayment,
      cash_out: lead.cashOut,
      credit_score: lead.creditScore,
      timeline: lead.timeline,
      sms_consent: lead.smsConsent,
      form_lead_id: lead.formLeadId,
      source: lead.source,
      form_type: lead.formType,
      assigned_to_email: lead.assignedToEmail,
      external_id: lead.externalId,
      tracking: lead.tracking,
      answers: lead.answers,
    },
  })
  if (error) {
    const plain = /email or phone|No company/.test(error.message)
    return reply(plain ? 400 : 500, { ok: false, error: plain ? error.message : 'Could not save the submission. It can be sent again safely.' })
  }
  const result = data as { outcome: string; submission_id: string; loan_id?: string; contact_id?: string }
  await linkZuop(result.contact_id)
  // No first-touch drafts here (Connor, 2026-11-16): his GoHighLevel workflow sends the first text and
  // the prequal email to website leads, and MPS HQ never sends those.
  return reply(200, { ok: true, outcome: result.outcome, submission_id: result.submission_id, lead_id: result.loan_id ?? null })
})
