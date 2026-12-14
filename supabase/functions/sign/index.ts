// MPS HQ: the sign Edge Function (docs/plans/conditions-info-signing.md, Stage 3).
// Verify JWT stays ON (the public page sends the anon key, like myhome).
// The team (a signed-in person who can see the file under RLS):
//   send      freezes the document, its signers and boxes; returns each link once
//   new_link  a new link for someone who hasn't signed (fixes a name or email)
//   void      turns a request off
//   finish    makes the signed PDF when everyone signed but it didn't finish
//   file      a one-minute link to the frozen or signed PDF
//   purge     removes a deleted file's PDFs
// A signer (their link's token, then a 24-hour session after their email):
//   open, email, view, consent, submit, decline
// The same for a borrower signed in to MyHome (docs/plans/myhome-signing.md):
// signerId instead of a token. The document must be switched on for MyHome, and
// the signer must be that borrower by contact, name and email, on an open file.
// They type their email again, and how they got in goes on the certificate.
//   show      (the team) turns "Also show in MyHome" on or off
// Never sends a message.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0'
import * as pdfLib from 'npm:pdf-lib@1.17.1'
import { CLOSED_TEXT, CONSENT_VERSION, MAX_PAGES, SESSION_HOURS, VIA_TEXT, WRONG_EMAIL_LIMIT, centralDate, centralTime, emailOk, isMyHomeSigner, linkState, normEmail, pdfProblem, pngOf, signersProblem, type SignBox, type SignerInput, type SignStatus, type SignVia, type SignView } from './rules.ts'
import { sealPdf } from './seal.ts'
import { sessionIdOf } from '../myhome/access.ts'
import { viewFor } from '../myhome/rules.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const TOKEN = /^[0-9a-f]{64}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BUCKET = 'sign-files'

const admin = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('')
const sha = async (data: Uint8Array | string) => hex(await crypto.subtle.digest('SHA-256', (typeof data === 'string' ? new TextEncoder().encode(data) : data) as BufferSource))
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)))
const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error) throw new Error(r.error.message)
  if (r.data === null || r.data === undefined) throw new Error('Not found.')
  return r.data as NonNullable<T>
}

interface RequestRow {
  id: string
  organization_id: string
  loan_id: string
  title: string
  status: SignStatus
  source_path: string
  source_sha256: string
  signed_path: string | null
  created_by: string | null
  show_in_myhome: boolean
}

interface SignerRow {
  id: string
  organization_id: string
  request_id: string
  name: string
  email: string
  expires_at: string
  session_hash: string | null
  session_expires_at: string | null
  first_viewed_at: string | null
  consented_at: string | null
  consent_version: string | null
  signed_at: string | null
  contact_id: string | null
  request: RequestRow
  /** Which way this call came in. */
  via: SignVia
}

const REQUEST = 'id, organization_id, loan_id, title, status, source_path, source_sha256, signed_path, created_by, show_in_myhome'
const SIGNER = `id, organization_id, request_id, name, email, expires_at, session_hash, session_expires_at, first_viewed_at, consented_at, consent_version, signed_at, contact_id, request:sign_requests!sign_signers_request_id_fkey ( ${REQUEST} )`

async function download(db: SupabaseClient, bucket: string, path: string): Promise<Uint8Array> {
  const r = await db.storage.from(bucket).download(path)
  if (r.error || !r.data) throw new Error('The document could not be opened. Try again.')
  return new Uint8Array(await r.data.arrayBuffer())
}

const link = async (db: SupabaseClient, path: string, seconds: number, name?: string) => must(await db.storage.from(BUCKET).createSignedUrl(path, seconds, name ? { download: name } : undefined)).signedUrl

const fileNameOf = (title: string) => `Signed - ${title.replace(/[^\w .,'()-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'document'}.pdf`

// ---------------------------------------------------------------------------
// The signed PDF
// ---------------------------------------------------------------------------

const EVENT_WORDS: Record<string, string> = { created: 'Sent for signature', new_link: 'New link made', email_ok: 'Confirmed their email', opened: 'Opened the document', consented: 'Agreed to sign electronically', signed: 'Signed' }

/** Makes and stores the signed PDF once everyone signed. Safe to call again: one caller does it. */
async function finish(db: SupabaseClient, requestId: string): Promise<boolean> {
  if (!must(await db.rpc('claim_sign_finish', { p_request: requestId }))) return false
  try {
    const r = must(await db.from('sign_requests').select(REQUEST).eq('id', requestId).single()) as unknown as RequestRow
    const source = await download(db, BUCKET, r.source_path)
    if ((await sha(source)) !== r.source_sha256) throw new Error("The stored document doesn't match the one that was signed.")
    const people = must(await db.from('sign_signers').select('id, name, email, signature_png, initials_png, signature_how, first_viewed_at, consented_at, consent_version, signed_at, signed_via, ip, user_agent').eq('request_id', requestId).order('position')) as Record<string, string | null>[]
    const fields = must(await db.from('sign_fields').select('signer_id, kind, page, x, y, w, h').eq('request_id', requestId)) as (Record<string, unknown> & { signer_id: string })[]
    const events = must(await db.from('sign_events').select('signer_id, kind, detail, ip, created_at').eq('request_id', requestId).in('kind', Object.keys(EVENT_WORDS)).order('created_at').limit(200)) as { signer_id: string | null; kind: string; detail: { via?: string } | null; ip: string | null; created_at: string }[]
    const org = must(await db.from('organizations').select('name, nmls').eq('id', r.organization_id).single()) as { name: string; nmls: string | null }
    const who = (id: string | null) => people.find((p) => p.id === id)?.name ?? null
    const last = people.map((p) => p.signed_at!).sort().at(-1)!
    const sealed = await sealPdf(pdfLib, source, {
      title: r.title,
      requestId: r.id,
      sourceSha256: r.source_sha256,
      company: `${org.name}${org.nmls ? ` · NMLS #${org.nmls}` : ''}`,
      completedOn: centralTime(last),
      events: events.map((e) => [centralTime(e.created_at), who(e.signer_id), EVENT_WORDS[e.kind], e.detail?.via === 'myhome' ? 'in MyHome' : null, e.ip ? `IP ${e.ip}` : null].filter(Boolean).join(' · ')),
      signers: people.map((p) => ({
        name: p.name!,
        email: p.email!,
        signature: pngOf(p.signature_png)!,
        initials: p.initials_png ? pngOf(p.initials_png) : null,
        how: p.signature_how ?? 'drawn',
        signedDate: centralDate(p.signed_at!),
        lines: [
          VIA_TEXT[p.signed_via === 'myhome' ? 'myhome' : 'link'],
          `Agreed to sign electronically: ${centralTime(p.consented_at!)} (${p.consent_version})`,
          `Signed: ${centralTime(p.signed_at!)} (${p.signature_how === 'typed' ? 'typed' : 'drawn'} signature)`,
          `IP address: ${p.ip ?? 'not recorded'}`,
          `Device: ${p.user_agent ?? 'not recorded'}`,
        ],
        fields: fields.filter((f) => f.signer_id === p.id).map((f) => ({ kind: f.kind as SignBox['kind'], page: Number(f.page), x: Number(f.x), y: Number(f.y), w: Number(f.w), h: Number(f.h) })),
      })),
    })
    const signedPath = `${r.organization_id}/${r.loan_id}/${r.id}/signed.pdf`
    const copyPath = `${r.organization_id}/${r.loan_id}/${crypto.randomUUID()}-signed.pdf`
    const body = new Blob([sealed as BlobPart], { type: 'application/pdf' })
    must(await db.storage.from(BUCKET).upload(signedPath, body, { contentType: 'application/pdf', upsert: true }))
    must(await db.storage.from('loan-files').upload(copyPath, body, { contentType: 'application/pdf', upsert: false }))
    const done = await db.rpc('finish_sign_request', { p_request: r.id, p_signed_path: signedPath, p_sha: await sha(sealed), p_copy_path: copyPath, p_file_name: fileNameOf(r.title), p_size: sealed.length })
    if (done.error) {
      await db.storage.from('loan-files').remove([copyPath])
      throw new Error(done.error.message)
    }
    return true
  } catch (e) {
    // Let the next try start right away.
    await db.from('sign_requests').update({ finishing_at: null }).eq('id', requestId).eq('status', 'sent')
    throw e
  }
}

// ---------------------------------------------------------------------------
// The team
// ---------------------------------------------------------------------------

interface Staff {
  id: string
  name: string
  /** Reads as them, so the file rule decides. */
  as: SupabaseClient
}

async function staff(db: SupabaseClient, request: Request): Promise<Staff | Response> {
  const jwt = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const u = jwt ? (await db.auth.getUser(jwt)).data?.user : null
  if (!u || u.app_metadata?.myhome === true) return reply(401, { error: 'Sign in to MPS HQ again.' })
  const p = await db.from('profiles').select('full_name, email').eq('id', u.id).maybeSingle()
  if (!p.data) return reply(401, { error: 'Sign in to MPS HQ again.' })
  const prof = p.data as { full_name: string | null; email: string }
  return { id: u.id, name: prof.full_name || prof.email, as: createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } }) }
}

const NOT_ON_FILE = reply.bind(null, 403, { error: 'You do not have access to this file.' })

async function send(db: SupabaseClient, me: Staff, body: Record<string, unknown>): Promise<Response> {
  const { documentId, conditionId, title } = body
  if (typeof documentId !== 'string' || !UUID.test(documentId)) return reply(400, { error: 'Pick a document.' })
  if (conditionId !== null && conditionId !== undefined && (typeof conditionId !== 'string' || !UUID.test(conditionId))) return reply(400, { error: 'Pick a condition on this file.' })
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 150) return reply(400, { error: 'Give the document a name (up to 150 characters).' })
  // Read as them: a document they can't see isn't there.
  const found = await me.as.from('loan_documents').select('id, organization_id, loan_id, kind, storage_path').eq('id', documentId).maybeSingle()
  const doc = found.data as { organization_id: string; loan_id: string; kind: string; storage_path: string } | null
  if (!doc) return NOT_ON_FILE()
  // Its file is in its own file's folder, whatever the row says.
  if (!doc.storage_path.startsWith(`${doc.organization_id}/${doc.loan_id}/`) || doc.storage_path.includes('..')) return reply(400, { error: 'That document can not be signed.' })
  const bytes = await download(db, 'loan-files', doc.storage_path)
  const bad = pdfProblem(bytes)
  if (bad) return reply(400, { error: bad })
  let pages = 0
  try {
    pages = (await pdfLib.PDFDocument.load(bytes, { updateMetadata: false })).getPageCount()
  } catch (e) {
    return reply(400, { error: /encrypt/i.test((e as Error).message) ? 'That PDF is locked. Print it to a new PDF first.' : 'That PDF could not be read. Print it to a new PDF and try again.' })
  }
  if (pages > MAX_PAGES) return reply(400, { error: `That PDF has ${pages} pages. The most is ${MAX_PAGES}.` })
  const signers = (Array.isArray(body.signers) ? body.signers : []) as SignerInput[]
  const wrong = signersProblem(signers, pages)
  if (wrong) return reply(400, { error: wrong })
  if (signers.some((s) => s.contactId !== null && (typeof s.contactId !== 'string' || !UUID.test(s.contactId)))) return reply(400, { error: 'Pick a borrower on this file.' })

  const id = crypto.randomUUID()
  const path = `${doc.organization_id}/${doc.loan_id}/${id}/source.pdf`
  must(await db.storage.from(BUCKET).upload(path, new Blob([bytes as BlobPart], { type: 'application/pdf' }), { contentType: 'application/pdf', upsert: false }))
  const tokens = signers.map(() => random())
  const made = await db.rpc('create_sign_request', {
    p: {
      id,
      loanId: doc.loan_id,
      conditionId: conditionId ?? null,
      title: title.trim(),
      kind: body.kind === 'letter' ? 'letter' : 'upload',
      documentKind: doc.kind,
      sourcePath: path,
      sourceSha256: await sha(bytes),
      pages,
      createdBy: me.id,
      createdByName: me.name,
      showInMyhome: body.showInMyhome === true,
      signers: await Promise.all(signers.map(async (s, i) => ({ name: s.name.trim(), email: normEmail(s.email), contactId: s.contactId, tokenHash: await sha(tokens[i]), fields: s.fields.map((f) => ({ kind: f.kind, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h })) }))),
    },
  })
  if (made.error) {
    await db.storage.from(BUCKET).remove([path])
    return reply(400, { error: made.error.message })
  }
  return reply(200, { id, links: (made.data as string[]).map((signerId, i) => ({ signerId, token: tokens[i] })) })
}

async function team(db: SupabaseClient, request: Request, body: Record<string, unknown>): Promise<Response> {
  const me = await staff(db, request)
  if (me instanceof Response) return me
  if (body.action === 'send') return await send(db, me, body)

  if (body.action === 'purge') {
    // After a file is deleted: its PDFs go too. Only when the file is really gone, and only for their own company.
    const { organizationId, loanId } = body
    if (typeof organizationId !== 'string' || !UUID.test(organizationId) || typeof loanId !== 'string' || !UUID.test(loanId)) return reply(400, { error: 'Which file?' })
    const member = await db.from('organization_members').select('user_id').eq('organization_id', organizationId).eq('user_id', me.id).maybeSingle()
    if (member.error) throw new Error(member.error.message)
    if (!member.data) return NOT_ON_FILE()
    const loan = await db.from('loans').select('id').eq('id', loanId).maybeSingle()
    if (loan.error) throw new Error(loan.error.message)
    if (loan.data) return reply(409, { error: 'That file still exists.' })
    const folder = `${organizationId}/${loanId}`
    const dirs = must(await db.storage.from(BUCKET).list(folder, { limit: 1000 }))
    const paths = dirs.flatMap((d) => [`${folder}/${d.name}/source.pdf`, `${folder}/${d.name}/signed.pdf`])
    if (paths.length) must(await db.storage.from(BUCKET).remove(paths))
    return reply(200, { ok: true })
  }

  if (body.action === 'new_link') {
    if (typeof body.signerId !== 'string' || !UUID.test(body.signerId)) return reply(400, { error: 'Which signer?' })
    const seen = await me.as.from('sign_signers').select('id').eq('id', body.signerId).maybeSingle()
    if (!seen.data) return NOT_ON_FILE()
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const email = normEmail(body.email)
    if (name.length < 2 || name.length > 100) return reply(400, { error: "Type the signer's name." })
    if (!emailOk(email)) return reply(400, { error: "Type the signer's email." })
    const token = random()
    const r = await db.rpc('sign_new_link', { p_signer: body.signerId, p_name: name, p_email: email, p_hash: await sha(token), p_by: me.name })
    if (r.error) return reply(400, { error: r.error.message })
    return reply(200, { token })
  }

  if (typeof body.requestId !== 'string' || !UUID.test(body.requestId)) return reply(400, { error: 'Which document?' })
  const seen = await me.as.from('sign_requests').select(REQUEST).eq('id', body.requestId).maybeSingle()
  const r = seen.data as unknown as RequestRow | null
  if (!r) return NOT_ON_FILE()
  if (body.action === 'void') {
    const v = await db.rpc('sign_void', { p_request: r.id, p_by: me.name })
    return v.error ? reply(400, { error: v.error.message }) : reply(200, { ok: true })
  }
  if (body.action === 'show') {
    const v = await db.rpc('sign_show_in_myhome', { p_request: r.id, p_on: body.on === true, p_by: me.name })
    return v.error ? reply(400, { error: v.error.message }) : reply(200, { ok: true })
  }
  if (body.action === 'finish') return reply(200, { ok: await finish(db, r.id) })
  return reply(200, { url: await link(db, r.signed_path ?? r.source_path, 60) })
}

// ---------------------------------------------------------------------------
// A signer
// ---------------------------------------------------------------------------

const ipOf = (request: Request) => (request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim().slice(0, 60) || null
const uaOf = (request: Request) => (request.headers.get('user-agent') ?? '').slice(0, 300) || null

const event = async (db: SupabaseClient, s: SignerRow, kind: string, request: Request, detail: Record<string, unknown> = {}) => {
  const r = await db.from('sign_events').insert({ organization_id: s.organization_id, request_id: s.request_id, signer_id: s.id, kind, detail: { ...detail, via: s.via }, ip: ipOf(request), user_agent: uaOf(request) })
  if (r.error) throw new Error(r.error.message)
}

async function loadSigner(db: SupabaseClient, token: unknown): Promise<SignerRow | null> {
  if (typeof token !== 'string' || !TOKEN.test(token)) return null
  const r = await db.from('sign_signers').select(SIGNER).eq('token_hash', await sha(token)).maybeSingle()
  if (r.error) throw new Error(r.error.message)
  return r.data ? { ...(r.data as unknown as SignerRow), via: 'link' } : null
}

/** A signed-in MyHome borrower's own document, or the reply to send instead. Checked on every call. */
async function loadMyHomeSigner(db: SupabaseClient, request: Request, signerId: string): Promise<SignerRow | Response> {
  const gone = () => reply(404, { error: 'This document is not available in MyHome.' })
  const jwt = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const u = jwt ? (await db.auth.getUser(jwt)).data?.user : null
  if (!u || u.app_metadata?.myhome !== true) return reply(401, { error: 'Please sign in to MyHome again.', state: 'signed_out' })
  const account = await db.from('borrower_accounts').select('organization_id, contact_id, status').eq('user_id', u.id).maybeSingle()
  if (account.error) throw new Error(account.error.message)
  const a = account.data as { organization_id: string; contact_id: string; status: string } | null
  if (!a || a.status === 'off') return reply(401, { error: 'Please sign in to MyHome again.', state: 'signed_out' })
  // A MyHome sign-in that is still live, with Signing switched on for them (Settings → MyHome).
  const ok = await db.rpc('myhome_session_ok', { p_user: u.id, p_session: sessionIdOf(jwt), p_module: 'signing' })
  if (ok.error) throw new Error(ok.error.message)
  if (ok.data !== true || !UUID.test(signerId)) return gone()
  const found = await db.from('sign_signers').select(SIGNER).eq('id', signerId).eq('contact_id', a.contact_id).eq('organization_id', a.organization_id).maybeSingle()
  if (found.error) throw new Error(found.error.message)
  const s = found.data as unknown as SignerRow | null
  if (!s || !s.request.show_in_myhome) return gone()
  const [person, loan, on] = await Promise.all([
    db.from('contacts').select('first_name, last_name, email').eq('id', a.contact_id).maybeSingle(),
    db.from('loans').select('stage').eq('id', s.request.loan_id).maybeSingle(),
    db.from('loan_borrowers').select('loan_id').eq('loan_id', s.request.loan_id).eq('contact_id', a.contact_id).maybeSingle(),
  ])
  for (const r of [person, loan, on]) if (r.error) throw new Error(r.error.message)
  const p = person.data as { first_name: string; last_name: string | null; email: string | null } | null
  if (!p || !on.data || viewFor((loan.data as { stage: string } | null)?.stage ?? 'lost') !== 'active') return gone()
  // Both the email on file and the one they signed in with.
  const name = `${p.first_name} ${p.last_name ?? ''}`
  if (!isMyHomeSigner({ name, email: p.email }, s) || normEmail(u.email) !== s.email) return gone()
  return { ...s, via: 'myhome' }
}

/** A MyHome session can't be used on the link, or the other way around. */
const sessionHash = (s: SignerRow, session: string) => sha(s.via === 'myhome' ? `myhome:${session}` : session)

const stateOf = (s: SignerRow) => linkState({ status: s.request.status, expiresAt: s.expires_at, signedAt: s.signed_at }, new Date())

/** Who sent it: the file's loan officer, else whoever made it. */
async function sender(db: SupabaseClient, r: RequestRow): Promise<SignView['from']> {
  const loan = await db.from('loans').select('assigned_lo_id').eq('id', r.loan_id).maybeSingle()
  const id = (loan.data as { assigned_lo_id: string | null } | null)?.assigned_lo_id ?? r.created_by
  const none = { name: 'MPS Mortgage', nmls: null, phone: null, email: null }
  if (!id) return none
  const [prof, ghl] = await Promise.all([db.from('profiles').select('full_name, email, nmls, phone').eq('id', id).maybeSingle(), db.from('ghl_user_links').select('ghl_number, ghl_email').eq('organization_id', r.organization_id).eq('profile_id', id).maybeSingle()])
  const p = prof.data as { full_name: string | null; email: string; nmls: string | null; phone: string | null } | null
  const g = ghl.data as { ghl_number: string | null; ghl_email: string | null } | null
  return p ? { name: p.full_name || 'Your loan officer', nmls: p.nmls, phone: g?.ghl_number ?? p.phone, email: g?.ghl_email ?? p.email } : none
}

async function view(db: SupabaseClient, s: SignerRow): Promise<SignView> {
  const state = stateOf(s)
  const [from, fields, people] = await Promise.all([
    sender(db, s.request),
    db.from('sign_fields').select('kind, page, x, y, w, h').eq('signer_id', s.id),
    db.from('sign_signers').select('id, name, signed_at').eq('request_id', s.request_id).order('position'),
  ])
  return {
    title: s.request.title,
    state,
    signerName: s.name,
    from,
    consented: !!s.consented_at && s.consent_version === CONSENT_VERSION,
    fields: (must(fields) as Record<string, unknown>[]).map((f) => ({ kind: f.kind as SignBox['kind'], page: Number(f.page), x: Number(f.x), y: Number(f.y), w: Number(f.w), h: Number(f.h) })),
    people: (must(people) as { id: string; name: string; signed_at: string | null }[]).map((p) => ({ name: p.name, you: p.id === s.id, signed: !!p.signed_at })),
    documentUrl: state === 'open' || state === 'signed' ? await link(db, s.request.source_path, 300) : null,
    signedUrl: state === 'completed' && s.request.signed_path ? await link(db, s.request.signed_path, 300, fileNameOf(s.request.title)) : null,
  }
}

async function signer(db: SupabaseClient, request: Request, body: Record<string, unknown>): Promise<Response> {
  const load = () => (typeof body.signerId === 'string' ? loadMyHomeSigner(db, request, body.signerId) : loadSigner(db, body.token))
  const s = await load()
  if (s instanceof Response) return s
  if (!s) return reply(404, { error: 'This link is not available.' })
  const state = stateOf(s)
  if (state === 'expired' || state === 'voided' || state === 'declined') return reply(410, { state, error: CLOSED_TEXT[state] })

  if (body.action === 'open') return reply(200, { state: 'ask_email', from: await sender(db, s.request) })

  if (body.action === 'email') {
    const since = new Date(Date.now() - 3600_000).toISOString()
    const wrong = await db.from('sign_events').select('id', { count: 'exact', head: true }).eq('signer_id', s.id).eq('kind', 'email_wrong').gte('created_at', since)
    if (wrong.error) throw new Error(wrong.error.message)
    if ((wrong.count ?? 0) >= WRONG_EMAIL_LIMIT) {
      return reply(429, { error: 'Too many tries. Please wait an hour, or contact your loan officer.' })
    }
    if (normEmail(body.email) !== s.email) {
      await event(db, s, 'email_wrong', request)
      return reply(403, { error: "We couldn't verify that email." })
    }
    const session = random()
    must(await db.from('sign_signers').update({ session_hash: await sessionHash(s, session), session_expires_at: new Date(Date.now() + SESSION_HOURS * 3600_000).toISOString() }).eq('id', s.id).select('id'))
    await event(db, s, 'email_ok', request)
    return reply(200, { session })
  }

  const presented = typeof body.session === 'string' && TOKEN.test(body.session) ? await sessionHash(s, body.session) : null
  if (!presented || presented !== s.session_hash || !s.session_expires_at || Date.parse(s.session_expires_at) <= Date.now()) return reply(401, { state: 'ask_email' })

  if (body.action === 'view') {
    if (body.opened === true && state === 'open') {
      if (!s.first_viewed_at) must(await db.from('sign_signers').update({ first_viewed_at: new Date().toISOString() }).eq('id', s.id).is('signed_at', null).select('id'))
      await event(db, s, 'opened', request)
    }
    // Everyone signed but the PDF didn't get made: try again now.
    if (state === 'signed') {
      try {
        if (await finish(db, s.request_id)) {
          const now = await load()
          if (now && !(now instanceof Response)) return reply(200, await view(db, now))
        }
      } catch (e) {
        console.error('finish', (e as Error).message)
      }
    }
    if (state === 'completed' && body.opened === true) await event(db, s, 'downloaded', request)
    return reply(200, await view(db, s))
  }

  if (state !== 'open') return reply(409, { error: 'You already signed this document.' })

  if (body.action === 'consent') {
    if (body.version !== CONSENT_VERSION) return reply(409, { error: 'Please reload this page and read the agreement again.' })
    if (!s.consented_at || s.consent_version !== CONSENT_VERSION) {
      must(await db.from('sign_signers').update({ consented_at: new Date().toISOString(), consent_version: CONSENT_VERSION }).eq('id', s.id).is('signed_at', null).select('id'))
      await event(db, s, 'consented', request, { version: CONSENT_VERSION })
    }
    return reply(200, { ok: true })
  }

  if (body.action === 'decline') {
    const r = await db.rpc('sign_decline', { p_signer: s.id, p_reason: typeof body.reason === 'string' ? body.reason : '', p_ip: ipOf(request), p_ua: uaOf(request), p_via: s.via })
    return r.error ? reply(400, { error: r.error.message }) : reply(200, { ok: true })
  }

  if (body.action === 'submit') {
    const sig = pngOf(body.signature)
    const ini = body.initials === null || body.initials === undefined ? null : pngOf(body.initials)
    if (!sig || (body.initials && !ini)) return reply(400, { error: 'Please sign again.' })
    try {
      // It must really be a picture, or the signed PDF could never be made.
      const probe = await pdfLib.PDFDocument.create()
      await probe.embedPng(sig)
      if (ini) await probe.embedPng(ini)
    } catch {
      return reply(400, { error: 'Please sign again.' })
    }
    const r = await db.rpc('sign_submit', { p_signer: s.id, p_signature: body.signature, p_initials: ini ? body.initials : null, p_how: body.how === 'typed' ? 'typed' : 'drawn', p_consent: CONSENT_VERSION, p_ip: ipOf(request), p_ua: uaOf(request), p_via: s.via })
    if (r.error) return reply(400, { error: r.error.message })
    // Their signature is saved either way; a PDF that fails now is made on the next visit or from the file.
    if (r.data === true) {
      try {
        await finish(db, s.request_id)
      } catch (e) {
        console.error('finish', (e as Error).message)
      }
    }
    return reply(200, { ok: true })
  }
  return reply(400, { error: 'Unknown action.' })
}

const TEAM = ['send', 'new_link', 'void', 'finish', 'file', 'show', 'purge']

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (request.method !== 'POST') return reply(405, { error: 'Use POST.' })
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const db = admin()
  try {
    return typeof body.action === 'string' && TEAM.includes(body.action) ? await team(db, request, body) : await signer(db, request, body)
  } catch (e) {
    console.error(body.action, (e as Error).message)
    return reply(500, { error: 'Something went wrong. Please try again.' })
  }
})
