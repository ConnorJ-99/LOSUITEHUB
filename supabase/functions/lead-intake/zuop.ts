// Reads what Zuop, the CRM, sends when a lead comes in there (Connor,
// 2026-12-14), and turns it into the same flat fields the website sends, so
// normalizeLead() and intake_web_lead() treat both alike. Import-free and
// pure, so the Edge Function and the tests share it.
//
// Zuop's webhook (its public API spec, checked 2026-12-14): X-Webhook-Event
// names the event, X-Webhook-Signature is sha256=<hmac of the raw body>, and
// lead.created carries a lead snapshot (id, full_name, email, phone, source,
// inquiry, custom_fields, assigned_to). assigned_to is a Zuop user id, so the
// loan officer's email is looked for under every likely name first, and the
// function asks Zuop who the id is only when no email came.

type ZuopFields = Record<string, unknown>

export interface ZuopLead {
  /** Not a new lead (a text, an appointment, our own lead coming back): answered OK, nothing saved. */
  skip: string | null
  zuopLeadId: string | null
  /** The loan officer's email, when the payload has one. */
  loEmail: string | null
  /** The Zuop user id it's assigned to, when it has no email. */
  loUserId: string | null
  /** What normalizeLead() reads. */
  fields: ZuopFields
}

const zObj = (v: unknown): ZuopFields | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as ZuopFields) : null)
const zText = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')
const zEmail = (v: unknown) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(zText(v)) ? zText(v).toLowerCase() : null)

/** Custom fields as { key: value }, also when they come as a list of { key, value }. */
function zCustom(v: unknown): ZuopFields {
  if (Array.isArray(v)) return Object.fromEntries(v.flatMap((x) => (zObj(x) && zText(x.key ?? x.name ?? x.label) ? [[zText(x.key ?? x.name ?? x.label), x.value]] : [])))
  return zObj(v) ?? {}
}

/** Custom field names as plain keys: "Assigned LO Email" → assigned_lo_email. */
const zKeys = (o: ZuopFields): ZuopFields => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''), v]))

const LO_EMAIL_KEYS = ['assigned_to_email', 'assigned_lo_email', 'assigned_loan_officer_email', 'loan_officer_email', 'lo_email', 'assigned_email', 'assigned_user_email', 'assignee_email', 'owner_email']
const LO_PERSON_KEYS = ['assigned_to', 'assigned_lo', 'assigned_loan_officer', 'loan_officer', 'assigned_user', 'assignee', 'owner', 'lo']

function loEmailIn(o: ZuopFields): string | null {
  for (const k of LO_EMAIL_KEYS) if (zEmail(o[k])) return zEmail(o[k])
  for (const k of LO_PERSON_KEYS) {
    const e = zEmail(o[k]) ?? zEmail(zObj(o[k])?.email)
    if (e) return e
  }
  return null
}

/** Whether a request is from Zuop: its header, its own address (/zuop), or its shape. */
export function isZuop(path: string, event: string | null, body: unknown): boolean {
  if (/\/zuop\/?$/.test(path) || !!event) return true
  const b = zObj(body)
  return !!b && /^(agent\.)?lead[._]/.test(zText(b.event ?? b.type)) && !!(zObj(b.lead) ?? zObj(b.data) ?? zObj(b.payload))
}

/** Events that mean a new lead. No event (an automation's webhook step) counts as one. */
const NEW_LEAD_EVENTS = ['', 'lead.created', 'agent.lead_created']

export function readZuop(body: unknown, eventHeader: string | null): ZuopLead {
  const top = zObj(body) ?? {}
  const event = zText(eventHeader) || zText(top.event ?? (/^\w+\.\w+$/.test(zText(top.type)) ? top.type : '') ?? '')
  const inner = zObj(top.data) ?? zObj(top.payload) ?? {}
  const lead = zObj(top.lead) ?? zObj(inner.lead) ?? (Object.keys(inner).length ? inner : top)
  const custom = zKeys(zCustom(lead.custom_fields ?? inner.custom_fields ?? top.custom_fields))
  // The form it came from, when Zuop passes it along: only fills what the lead doesn't say.
  const form = zKeys(zObj(zObj(lead.raw_payload)?.payload) ?? zObj(lead.raw_payload) ?? {})
  const zuopLeadId = zText(lead.id ?? lead.lead_id ?? inner.lead_id ?? top.lead_id) || null

  const tags = Array.isArray(lead.tags) ? lead.tags.map(zText) : []
  const from = zText(lead.lead_source) || zText(lead.source) || zText(custom.lead_source)
  const skip = !NEW_LEAD_EVENTS.includes(event)
    ? `Nothing to do for ${event}.`
    : top.test === true || inner.test === true
      ? 'Test received.'
      : from === 'MPS-HQ' || tags.includes('MPS-HQ')
        ? 'This lead came from MPS-HQ.'
        : null

  const fields: ZuopFields = { ...form, ...custom }
  for (const [k, v] of Object.entries(lead)) if (!['custom_fields', 'raw_payload', 'id', 'lead_id', 'workspace_id'].includes(k) && v !== null && v !== '') fields[k] = v
  // The website's id for its own form steps isn't Zuop's lead; Zuop's id keeps a re-send from saving twice.
  delete fields.lead_id
  delete fields.submission_id
  delete fields.externalId
  if (zuopLeadId) fields.external_id = `zuop:${zuopLeadId}`
  else delete fields.external_id
  fields.lead_source = ['Zuop', /^(api|zuop|manual)?$/i.test(from) ? '' : from].filter(Boolean).join(' · ')
  if (!zText(fields.form_type)) fields.form_type = 'zuop_lead'
  // "Purchase · $425K", "Refinance my home": the only word on the loan type when no field says.
  if (!['loan_purpose', 'purpose', 'refinance_goal', 'product_interest', 'loan_interest', 'goal'].some((k) => zText(fields[k]))) fields.loan_purpose = zText(fields.loan_type) || zText(lead.inquiry) || undefined

  const loEmail = loEmailIn(top) ?? loEmailIn(inner) ?? loEmailIn(lead) ?? loEmailIn(custom) ?? loEmailIn(form)
  if (loEmail) fields.assigned_to_email = loEmail
  else delete fields.assigned_to_email
  const person = lead.assigned_to ?? inner.assigned_to ?? top.assigned_to
  const loUserId = loEmail ? null : zText(zObj(person)?.id ?? zObj(person)?.user_id ?? person) || null
  return { skip, zuopLeadId, loEmail, loUserId, fields }
}

/** The email behind a Zuop user id, from GET /v1/members (a list or { members }). */
export function memberEmail(answer: unknown, userId: string): string | null {
  const data = zObj(answer)?.data
  const list = Array.isArray(data) ? data : Array.isArray(zObj(data)?.members) ? (zObj(data)!.members as unknown[]) : []
  const m = list.map(zObj).find((x) => x && (zText(x.user_id) === userId || zText(x.id) === userId))
  return zEmail(m?.email)
}

/** Checks X-Webhook-Signature ("sha256=<hex>") over the raw body. */
export async function zuopSignatureOk(raw: string, given: string | null, secret: string | undefined): Promise<boolean> {
  const hex = /^sha256=([0-9a-f]{64})$/i.exec((given ?? '').trim())?.[1]
  if (!hex || !secret || secret.length < 16) return false
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  return crypto.subtle.verify('HMAC', key, Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16)), enc.encode(raw))
}
