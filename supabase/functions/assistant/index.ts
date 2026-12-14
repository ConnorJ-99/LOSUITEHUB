// LOSuite assistant: a Supabase Edge Function (Deno) that drafts follow-ups
// reads purchase contracts, call notes and lender matrices, reads Product
// Search scenarios and answers guideline questions. The only place the app
// talks to Claude. The Anthropic API key lives in Edge Function secrets and
// never reaches the browser.
//
// Every request runs as the signed-in user (their token is passed through),
// so Row Level Security decides what the assistant can read and write.
// Nothing is sent or saved on the file: drafts and contract readings land in the file's Action Queue
// for Connor to approve, edit or dismiss, and every run is logged in ai_runs.

import Anthropic from 'npm:@anthropic-ai/sdk@1.3.0'
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0'
import {
  COMPANY_NMLS,
  DRAFT_SCHEMA,
  SYSTEM_PROMPT,
  buildUserPrompt,
  complianceIssues,
  finalBody,
  parseRequest,
  validateDraft,
  type Draft,
  type FileFacts,
  type FollowUpRequest,
  type NoteFact,
  type Signer,
  type TemplateFact,
} from './followUp.ts'
import { NOTES_SCHEMA, NOTES_SYSTEM_PROMPT, normalizeNotes } from './callNotes.ts'
import { CONTRACT_FIELDS, CONTRACT_SCHEMA, CONTRACT_SYSTEM_PROMPT, CONTRACT_USER_PROMPT, normalizeReading } from './contract.ts'
import { CD_SCHEMA, CD_SYSTEM_PROMPT, CD_USER_PROMPT, MAX_CD_BYTES, normalizeCdReading } from './closingDisclosure.ts'
import { MATRIX_FORMAT_PROMPT, MATRIX_SYSTEM_PROMPT, MATRIX_USER_PROMPT, MAX_MATRIX_BYTES, normalizeMatrixReading, parseJsonReply } from './matrix.ts'
import { SCENARIO_SCHEMA, SCENARIO_SYSTEM_PROMPT, normalizeScenarioRead } from './scenarioRead.ts'
import { ANSWER_SCHEMA, ANSWER_SYSTEM_PROMPT, MAX_PASSAGES, answerPrompt, normalizeAnswer, type AnswerPassage } from './guidelineAnswer.ts'
import { MAX_PAGE_IMAGE, PAGE_SCHEMA, PAGE_SYSTEM_PROMPT, PAGE_USER_PROMPT, normalizePageReading } from './guidelinePage.ts'
import { MAX_EMAIL_CHARS, UPDATE_SCHEMA, UPDATE_SYSTEM_PROMPT, normalizeProposal, updatePrompt, type UpdateProgram } from './productUpdate.ts'
import { LEAD_MODEL, LEAD_SCHEMA, LEAD_SYSTEM, buildLeadPrompt, leadDraftIssues, lookingFor, readLeadDraft, reachedOut, reworded, type LeadKind, type LeadThreadMessage } from './leadFollowup.ts'
import { NURTURE_MODEL, NURTURE_READ_SCHEMA, NURTURE_READ_SYSTEM, NURTURE_WORD_SCHEMA, NURTURE_WORD_SYSTEM, buildNurtureReadPrompt, buildNurtureWordPrompt, isNurtureKind, nurtureDraftIssues, nurtureReworded, readNurtureDraft, readNurtureReading, type NurtureThreadMessage, type ReadMilestone } from './nurture.ts'
import { REPLY_MODEL, REPLY_SCHEMA, REPLY_SYSTEM, THREAD_SENT, buildReplyPrompt, latestBurst, readReply, replyChannel, replySubject, type ThreadMessage } from './replyDraft.ts'
import { INTAKE_MODEL, INTAKE_SCHEMA, INTAKE_SYSTEM, buildIntakePrompt, readIntakeSummary } from './intakeSummary.ts'
import { ASSESSMENT_MODEL, ASSESSMENT_SCHEMA, ASSESSMENT_SYSTEM, buildAssessmentPrompt, readAssessment } from './borrowerAssessment.ts'
import { FILL_SCHEMA, FILL_SYSTEM, buildFillPrompt, readFill } from './summaryFill.ts'
import { MAX_TRANSLATE_CHARS, TRANSLATE_MODEL, TRANSLATE_SCHEMA, TRANSLATE_SYSTEM, buildTranslatePrompt, readTranslation, type TranslateDirection } from './translate.ts'
import { READINESS_MODEL, READINESS_SCHEMA, READINESS_SYSTEM, buildReadinessPrompt, normalizeReadinessPlan, type ReadinessFacts } from './readinessPlan.ts'
import { MAX_TEXT_CHARS, SAVED_TEXT_NOTE, SCAN_SYSTEM_PROMPT, textOfDocuments, quoteFinder, redactLines, textProblem, type SavedPage, type TextLine } from './documentText.ts'
import { DOC_READ_SCHEMA, DOC_READ_SYSTEM_PROMPT, DOC_READ_USER_PROMPT, READ_FIELDS, documentFlags, normalizeDocReading, statusFor, type FlagJob } from './documentRead.ts'

/** Drafts use Sonnet (approved by Connor): fast and inexpensive for short messages. */
const MODEL = 'claude-sonnet-5-5'
const NOTES_SENT = 5
const TASKS_SENT = 5

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

/** An error whose message is safe and useful to show Connor. */
class UserError extends Error {}

function must<T>(result: { data: T | null; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`)
  if (result.data === null) throw new UserError(`${what}: not found, or you don't have access.`)
  return result.data
}

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))
const todayInDallas = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date())

interface Person {
  id: string
  first_name: string
  last_name: string
  phone: string | null
  email: string | null
}

/** Reads what the draft needs, as the signed-in user. Only ids go into the log. */
async function loadFile(db: SupabaseClient, req: FollowUpRequest, userId: string) {
  const loan = must(
    await db
      .from('loans')
      .select(
        'id, organization_id, stage, purpose, mortgage_type, purchase_price, loan_amount, cash_out_amount, contract_date, option_end_date, closing_date, assigned_lo_id, subject_property_id, borrowers:loan_borrowers ( role, contact:contacts!loan_borrowers_contact_id_fkey ( id, first_name, last_name, phone, email ) )',
      )
      .eq('id', req.loanId)
      .maybeSingle(),
    'Loan',
  ) as Record<string, unknown> & { organization_id: string; borrowers: { role: string; contact: Person | null }[] }

  const people = loan.borrowers.filter((b) => b.contact)
  const primary = (people.find((b) => b.role === 'primary') ?? people[0])?.contact
  if (!primary) throw new UserError('This file has no borrower to write to.')

  const [property, notes, tasks, profile, org, template] = await Promise.all([
    loan.subject_property_id
      ? db.from('properties').select('address_line, city').eq('id', loan.subject_property_id as string).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    db.from('notes').select('id, kind, body, created_at').eq('contact_id', primary.id).order('created_at', { ascending: false }).limit(NOTES_SENT),
    db.from('tasks').select('id, title, due_on').eq('loan_id', req.loanId).is('completed_at', null).order('due_on', { ascending: true, nullsFirst: false }).limit(TASKS_SENT),
    db.from('profiles').select('full_name, nmls, phone').eq('id', (loan.assigned_lo_id as string | null) ?? userId).maybeSingle(),
    db.from('organizations').select('name, nmls').eq('id', loan.organization_id).maybeSingle(),
    req.templateId
      ? db.from('message_templates').select('id, name, channel, subject, body').eq('id', req.templateId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])
  for (const r of [property, notes, tasks, profile, org, template]) if (r.error) throw new Error(r.error.message)
  if (req.templateId && !template.data) throw new UserError('That template was not found.')

  const noteRows = (notes.data ?? []) as { id: string; kind: string; body: string; created_at: string }[]
  const taskRows = (tasks.data ?? []) as { id: string; title: string; due_on: string | null }[]
  const prop = property.data as { address_line: string; city: string | null } | null
  const facts: FileFacts = {
    today: todayInDallas(),
    borrowerFirstName: primary.first_name,
    borrowerName: `${primary.first_name} ${primary.last_name}`.trim(),
    coBorrowerNames: people.filter((b) => b.contact!.id !== primary.id).map((b) => `${b.contact!.first_name} ${b.contact!.last_name}`.trim()),
    stage: loan.stage as string,
    purpose: loan.purpose as string,
    mortgageType: (loan.mortgage_type as string | null) ?? null,
    purchasePrice: num(loan.purchase_price),
    loanAmount: num(loan.loan_amount),
    cashOutAmount: num(loan.cash_out_amount),
    contractDate: (loan.contract_date as string | null) ?? null,
    optionEndDate: (loan.option_end_date as string | null) ?? null,
    closingDate: (loan.closing_date as string | null) ?? null,
    propertyAddress: prop ? [prop.address_line, prop.city].filter(Boolean).join(', ') : null,
    openTasks: taskRows.map((t) => ({ title: t.title, dueOn: t.due_on })),
  }
  // Oldest first reads more naturally.
  const noteFacts: NoteFact[] = noteRows.reverse().map((n) => ({ id: n.id, kind: n.kind, body: n.body, createdAt: n.created_at }))
  const p = profile.data as { full_name: string | null; nmls: string | null; phone: string | null } | null
  const o = org.data as { name: string; nmls: string | null } | null
  const signer: Signer = {
    loName: p?.full_name ?? null,
    loNmls: p?.nmls ?? null,
    loPhone: p?.phone ?? null,
    companyName: o?.name ?? 'MPS Mortgage LLC',
    companyNmls: o?.nmls ?? COMPANY_NMLS,
  }
  const t = template.data as (TemplateFact & { id: string }) | null
  return {
    organizationId: loan.organization_id,
    primary,
    facts,
    notes: noteFacts,
    signer,
    template: t,
    inputRef: { loanId: req.loanId, channel: req.channel, noteIds: noteFacts.map((n) => n.id), taskIds: taskRows.map((x) => x.id), templateId: t?.id ?? null, instructions: req.instructions },
  }
}

interface Usage {
  input: number
  output: number
  model: string
}

/** Asks Claude for a draft; one retry if the first one breaks a compliance rule. */
async function draftWithClaude(anthropic: Anthropic, req: FollowUpRequest, file: Awaited<ReturnType<typeof loadFile>>, usage: Usage): Promise<Draft> {
  const messages: { role: 'user' | 'assistant'; content: unknown }[] = [
    { role: 'user', content: buildUserPrompt(req.channel, file.facts, file.notes, file.template, req.instructions, file.signer) },
  ]
  for (let attempt = 0; attempt < 2; attempt++) {
    const params = {
      model: MODEL,
      max_tokens: 4000,
      system: SYSTEM_PROMPT,
      messages,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: DRAFT_SCHEMA } },
      // If Sonnet declines on a safety check, the API retries on a suitable model itself.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }
    const res = await anthropic.beta.messages.create(params as never)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to draft this message.')
    if (res.stop_reason === 'max_tokens') throw new UserError('The draft came back cut off. Try again.')

    const text = res.content.flatMap((b: { type: string; text?: string }) => (b.type === 'text' && b.text ? [b.text] : [])).join('')
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      throw new UserError('The assistant returned something unreadable. Try again.')
    }
    const checked = validateDraft(raw, req.channel, file.notes)
    if ('error' in checked) throw new UserError(checked.error)
    const issues = complianceIssues(req.channel, checked.draft)
    if (issues.length === 0) return checked.draft
    if (attempt === 1) throw new UserError(`The draft broke a compliance rule twice, so it was not added: ${issues.join(' ')}`)
    messages.push({ role: 'assistant', content: res.content })
    messages.push({ role: 'user', content: `That draft can't be used: ${issues.join(' ')} Rewrite it following every rule.` })
  }
  throw new Error('unreachable')
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (request.method !== 'POST') return reply(405, { error: 'Use POST.' })

  // The timers (upload analysis, lead follow-up wording): no user, the shared webhook key instead.
  if (new URL(request.url).searchParams.has('key')) return await handleTimer(request)

  const auth = request.headers.get('Authorization')
  if (!auth) return reply(401, { error: 'Sign in first.' })
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) return reply(500, { error: 'The assistant is not set up yet: add ANTHROPIC_API_KEY under Edge Functions → Secrets in Supabase.' })

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  })
  const { data: userData, error: userError } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ''))
  if (userError || !userData.user) return reply(401, { error: 'Your session expired. Sign in again.' })
  const userId = userData.user.id

  const body = await request.json().catch(() => null)
  try {
    const task = (body as { task?: unknown } | null)?.task
    // The app asks this once to know whether AI features can run (the key check above answers "not set up" first).
    if (task === 'status') return reply(200, { ready: true })
    if (task === 'contract_read') return await handleContractRead(db, body, userId, apiKey)
    if (task === 'closing_disclosure_read') return await handleClosingDisclosureRead(db, body, userId, apiKey)
    if (task === 'call_notes_read') return await handleNotesRead(db, body, userId, apiKey)
    if (task === 'matrix_read') return await handleMatrixRead(db, body, userId, apiKey)
    if (task === 'matrix_batch_submit') return await handleMatrixBatchSubmit(db, body, userId, apiKey)
    if (task === 'matrix_batch_collect') return await handleMatrixBatchCollect(db, apiKey)
    if (task === 'scenario_read') return await handleScenarioRead(db, body, userId, apiKey)
    if (task === 'guideline_page_read') return await handleGuidelinePageRead(db, body, userId, apiKey)
    if (task === 'guideline_answer') return await handleGuidelineAnswer(db, body, userId, apiKey)
    if (task === 'product_update_read') return await handleProductUpdateRead(db, body, userId, apiKey)
    if (task === 'document_page_read') return await handleDocumentPageRead(db, body, userId, apiKey)
    if (task === 'document_read_now') return await handleDocumentReadNow(db, body, apiKey)
    if (task === 'readiness_plan') return await handleReadinessPlan(db, body, userId, apiKey)
    if (task === 'reply_suggest') return await handleReplySuggest(db, body, userId, apiKey)
    if (task === 'intake_summary') return await handleIntakeSummary(db, body, userId, apiKey)
    if (task === 'borrower_assessment') return await handleBorrowerAssessment(db, body, userId, apiKey)
    if (task === 'translate') return await handleTranslate(db, body, userId, apiKey)
    if (task === 'summary_fill') return await handleSummaryFill(db, body, userId, apiKey)
    return await handleFollowUp(db, body, userId, apiKey)
  } catch (e) {
    return reply(500, { error: (e as Error).message })
  }
})

/** Starts a run in the log; every assistant run is logged, whatever happens next. */
async function startRun(db: SupabaseClient, organizationId: string, loanId: string | null, taskType: string, inputRef: unknown, model: string, userId: string): Promise<string> {
  const run = await db.from('ai_runs').insert({ organization_id: organizationId, loan_id: loanId, task_type: taskType, input_ref: inputRef, model, created_by: userId }).select('id').single()
  if (run.error) throw new Error(`Could not log the run: ${run.error.message}`)
  return run.data.id as string
}

/** Records a failed run and turns the error into a reply Connor can read. */
async function failRun(db: SupabaseClient, runId: string, usage: Usage, e: unknown) {
  const message = e instanceof UserError ? e.message : e instanceof Anthropic.APIError ? `Claude API error (${e.status ?? 'network'}): ${e.message}` : (e as Error).message
  await db.from('ai_runs').update({ status: 'failed', error: message, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
  return reply(e instanceof UserError ? 422 : 502, { error: message, runId })
}

/** The API's answer when a structured-output form is too big to enforce. */
const FORM_TOO_LARGE = /compiled grammar is too large|too complex for compilation/i

interface JsonParams {
  system: string
  output_config: { effort: string; format: { type: string; schema: unknown } }
  [param: string]: unknown
}

/**
 * Asks Claude for JSON in a structured-output form. If the API says the form is
 * too large to enforce, asks once more with the form written into the
 * instructions instead (as matrix reading does) and notes that on the run. The
 * caller checks every field of the reply either way (parse it with parseJsonReply).
 */
async function createForJson(anthropic: Anthropic, params: JsonParams, db: SupabaseClient, runId: string) {
  try {
    return await anthropic.beta.messages.create(params as never)
  } catch (e) {
    if (!(e instanceof Anthropic.BadRequestError) || !FORM_TOO_LARGE.test(e.message)) throw e
    const { format, ...outputConfig } = params.output_config
    const run = await db.from('ai_runs').select('input_ref').eq('id', runId).maybeSingle()
    await db.from('ai_runs').update({ input_ref: { ...((run.data?.input_ref as object | null) ?? {}), formInPrompt: true } }).eq('id', runId)
    const system = `${params.system}\n\nReply with one JSON object and nothing else (no Markdown, no commentary). It must match this JSON Schema exactly; use only the listed words where a list is given:\n${JSON.stringify(format.schema)}`
    return await anthropic.beta.messages.create({ ...params, system, output_config: outputConfig } as never)
  }
}

// ---------------------------------------------------------------------------
// Draft a follow-up
// ---------------------------------------------------------------------------

async function handleFollowUp(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const req = parseRequest(body)
  if ('error' in req) return reply(400, req)

  let file: Awaited<ReturnType<typeof loadFile>>
  try {
    file = await loadFile(db, req, userId)
  } catch (e) {
    return reply(e instanceof UserError ? 400 : 500, { error: (e as Error).message })
  }

  const runId = await startRun(db, file.organizationId, req.loanId, 'follow_up_draft', file.inputRef, MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: MODEL }
  try {
    const draft = await draftWithClaude(new Anthropic({ apiKey }), req, file, usage)
    const contact = req.channel === 'text' ? file.primary.phone : file.primary.email
    const payload = {
      channel: req.channel,
      to: `${file.facts.borrowerName}${contact ? ` · ${contact}` : ''}`,
      subject: draft.subject,
      body: finalBody(req.channel, draft.body, file.signer),
    }
    const item = await db
      .from('action_items')
      .insert({
        organization_id: file.organizationId,
        loan_id: req.loanId,
        kind: 'draft_message',
        title: `Follow-up ${req.channel} to ${file.facts.borrowerFirstName}`,
        payload,
        sources: draft.sources,
        confidence: draft.confidence,
        ai_run_id: runId,
      })
      .select('id')
      .single()
    if (item.error) throw new Error(`Could not add the draft to the queue: ${item.error.message}`)
    await db.from('ai_runs').update({ status: 'succeeded', output: { draft, payload }, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { actionId: item.data.id, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

// ---------------------------------------------------------------------------
// Read the contract
// ---------------------------------------------------------------------------

/** Contracts are read with Opus (approved by Connor): misreading a date or amount costs more than the price difference. */
const READ_MODEL = 'claude-opus-5-5'
const READABLE: Record<string, 'document' | 'image'> = { 'application/pdf': 'document', 'image/jpeg': 'image', 'image/png': 'image' }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface DocRow {
  id: string
  kind: string
  file_name: string
  storage_path: string
  content_type: string | null
  size_bytes: number | null
}

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/**
 * Documents as one text, from what was saved when each was first read. Throws
 * a UserError when one isn't saved yet, has scanned pages waiting or is too long.
 */
async function savedText(db: SupabaseClient, files: { id: string; file_name: string }[]): Promise<string> {
  const docs: { fileName: string; pages: SavedPage[] }[] = []
  for (const f of files) {
    const pages: SavedPage[] = []
    // The database hands back at most 1,000 rows at a time.
    for (let from = 0; ; from += 1000) {
      const r = await db.from('document_pages').select('page, source, lines').eq('document_id', f.id).order('page').range(from, from + 999)
      if (r.error) throw new Error(`Could not open the saved text of ${f.file_name}: ${r.error.message}`)
      pages.push(...((r.data ?? []) as SavedPage[]))
      if ((r.data ?? []).length < 1000) break
    }
    const problem = textProblem(pages)
    if (problem) throw new UserError(`${f.file_name}: ${problem}`)
    docs.push({ fileName: f.file_name, pages })
  }
  const text = textOfDocuments(docs)
  if (text.length > MAX_TEXT_CHARS) throw new UserError("That's too many pages to read in one go. Upload only the pages that matter.")
  return text
}

async function handleContractRead(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const loanId = (body as { loanId?: unknown } | null)?.loanId
  if (typeof loanId !== 'string' || !UUID.test(loanId)) return reply(400, { error: 'Missing or invalid loan.' })

  const loan = await db.from('loans').select('id, organization_id').eq('id', loanId).maybeSingle()
  if (loan.error || !loan.data) return reply(400, { error: "Loan not found, or you don't have access." })
  const organizationId = loan.data.organization_id as string
  const docs = await db.from('loan_documents').select('id, kind, file_name, storage_path, content_type, size_bytes').eq('loan_id', loanId).in('kind', ['purchase_contract', 'contract_addendum']).order('created_at')
  if (docs.error) return reply(500, { error: docs.error.message })
  // The contract first, then addenda in the order they were uploaded.
  const files = ((docs.data ?? []) as DocRow[]).sort((a, b) => Number(b.kind === 'purchase_contract') - Number(a.kind === 'purchase_contract'))
  if (files.length === 0) return reply(400, { error: 'Upload the executed contract first.' })
  const unsupported = files.filter((f) => !f.content_type || !READABLE[f.content_type])
  if (unsupported.length) return reply(400, { error: `The assistant reads PDFs, JPGs and PNGs. Re-upload ${unsupported.map((f) => f.file_name).join(', ')} in one of those formats.` })
  // Only the saved text goes to the AI, never the PDF.
  let text: string
  try {
    text = await savedText(db, files)
  } catch (e) {
    return reply(e instanceof UserError ? 409 : 500, { error: (e as Error).message })
  }

  const runId = await startRun(db, organizationId, loanId, 'contract_read', { loanId, documentIds: files.map((f) => f.id) }, READ_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: READ_MODEL }
  try {
    const content = `${text}\n\n${CONTRACT_USER_PROMPT}\n\nFor each page number use the one in its "--- Page N ---" heading.`

    const params = {
      model: READ_MODEL,
      max_tokens: 16000,
      system: `${CONTRACT_SYSTEM_PROMPT}\n\n${SAVED_TEXT_NOTE}`,
      messages: [{ role: 'user', content }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: CONTRACT_SCHEMA } },
      // If Opus declines on a safety check, the API retries on a suitable model itself.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }
    const res = await createForJson(new Anthropic({ apiKey }), params, db, runId)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to read these documents.')
    if (res.stop_reason === 'max_tokens') throw new UserError('The reading came back cut off. Try again.')
    const raw = parseJsonReply(replyText(res))
    if (raw == null) throw new UserError('The assistant returned something unreadable. Try again.')
    const reading = normalizeReading(raw)
    if ('error' in reading) throw new UserError(reading.error)

    // A term whose quote isn't in the contract's text is marked unsure, so it stands out in the review.
    const inText = quoteFinder(text)
    for (const f of reading.fields) if (f.confidence !== 'low' && !inText(f.quote)) f.confidence = 'low'

    const labels = new Map<string, string>(CONTRACT_FIELDS.map((f) => [f.key, f.label]))
    const unreadableNote = reading.unreadable.length ? `Couldn't read cleanly: ${reading.unreadable.map((u) => `${labels.get(u.key)} ("${u.text}")`).join('; ')}.` : null
    const notes = [reading.notes, unreadableNote].filter(Boolean).join('\n') || null

    // A new reading replaces any earlier one still waiting for review.
    const now = new Date().toISOString()
    const older = await db.from('contract_extractions').update({ status: 'discarded', decided_at: now, decided_by: userId }).eq('loan_id', loanId).eq('status', 'pending_review').select('id')
    for (const o of (older.data ?? []) as { id: string }[]) {
      await db.from('action_items').update({ status: 'dismissed', decided_at: now, decided_by: userId }).eq('loan_id', loanId).eq('status', 'pending').eq('payload->>extractionId', o.id)
    }

    const extraction = await db
      .from('contract_extractions')
      .insert({ organization_id: organizationId, loan_id: loanId, document_ids: files.map((f) => f.id), ai_run_id: runId, fields: reading.fields.map((f) => ({ ...f, decision: null, final: null })), contacts: reading.contacts, notes })
      .select('id')
      .single()
    if (extraction.error) throw new Error(`Could not save the reading: ${extraction.error.message}`)
    const extractionId = extraction.data.id as string

    const lowest = reading.fields.some((f) => f.confidence === 'low') ? 'low' : reading.fields.some((f) => f.confidence === 'medium') ? 'medium' : 'high'
    const item = await db
      .from('action_items')
      .insert({
        organization_id: organizationId,
        loan_id: loanId,
        kind: 'field_update',
        title: `Review the contract reading (${reading.fields.length} terms, ${reading.contacts.length} people)`,
        payload: { extractionId, section: 'contract' },
        sources: reading.fields.filter((f) => f.quote).slice(0, 3).map((f) => ({ label: labels.get(f.key), quote: f.quote, page: f.page })),
        confidence: lowest,
        ai_run_id: runId,
      })
      .select('id')
      .single()
    if (item.error) throw new Error(`Could not add the review to the queue: ${item.error.message}`)
    await db.from('ai_runs').update({ status: 'succeeded', output: reading, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { extractionId, actionId: item.data.id, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

// ---------------------------------------------------------------------------
// Read the final Closing Disclosure
// ---------------------------------------------------------------------------

/**
 * Reads one uploaded Closing Disclosure with Opus (Connor, 2026-11-19: money
 * figures) and saves the reading for review in closing_disclosure_readings.
 * Nothing on the file changes here; the app applies what Connor accepts.
 */
async function handleClosingDisclosureRead(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { loanId, documentId } = (body ?? {}) as { loanId?: unknown; documentId?: unknown }
  if (typeof loanId !== 'string' || !UUID.test(loanId)) return reply(400, { error: 'Missing or invalid loan.' })
  if (typeof documentId !== 'string' || !UUID.test(documentId)) return reply(400, { error: 'Missing or invalid document.' })

  const loan = await db.from('loans').select('id, organization_id').eq('id', loanId).maybeSingle()
  if (loan.error || !loan.data) return reply(400, { error: "Loan not found, or you don't have access." })
  const organizationId = loan.data.organization_id as string
  const doc = await db.from('loan_documents').select('id, kind, file_name, storage_path, content_type, size_bytes').eq('id', documentId).eq('loan_id', loanId).maybeSingle()
  if (doc.error || !doc.data) return reply(400, { error: 'That Closing Disclosure is not on this file.' })
  const f = doc.data as DocRow
  if (f.kind !== 'closing_disclosure') return reply(400, { error: 'Upload the file as a Closing Disclosure first.' })
  if (!f.content_type || !READABLE[f.content_type]) return reply(400, { error: `The assistant reads PDFs, JPGs and PNGs. Re-upload ${f.file_name} in one of those formats.` })
  if ((f.size_bytes ?? 0) > MAX_CD_BYTES) return reply(400, { error: `${f.file_name} is ${Math.round((f.size_bytes ?? 0) / 1024 / 1024)} MB; the assistant can read 20 MB at a time.` })

  const runId = await startRun(db, organizationId, loanId, 'closing_disclosure_read', { loanId, documentId }, READ_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: READ_MODEL }
  try {
    const blob = await db.storage.from('loan-files').download(f.storage_path)
    if (blob.error || !blob.data) throw new Error(`Could not open ${f.file_name}: ${blob.error?.message ?? 'missing file'}`)
    const data = base64(new Uint8Array(await blob.data.arrayBuffer()))
    const content: unknown[] = [
      READABLE[f.content_type] === 'document'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data }, title: f.file_name }
        : { type: 'image', source: { type: 'base64', media_type: f.content_type, data } },
      { type: 'text', text: CD_USER_PROMPT },
    ]
    const params = {
      model: READ_MODEL,
      max_tokens: 12000,
      system: CD_SYSTEM_PROMPT,
      messages: [{ role: 'user', content }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: CD_SCHEMA } },
      // If Opus declines on a safety check, the API retries on a suitable model itself.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }
    const res = await createForJson(new Anthropic({ apiKey }), params, db, runId)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to read this document.')
    if (res.stop_reason === 'max_tokens') throw new UserError('The reading came back cut off. Try again.')
    const raw = parseJsonReply(replyText(res))
    if (raw == null) throw new UserError('The assistant returned something unreadable. Try again.')
    const reading = normalizeCdReading(raw)
    if ('error' in reading) throw new UserError(reading.error)

    // A new reading replaces any earlier one still waiting for review.
    await db.from('closing_disclosure_readings').update({ status: 'discarded' }).eq('loan_id', loanId).eq('status', 'pending_review')
    const saved = await db
      .from('closing_disclosure_readings')
      .insert({ organization_id: organizationId, loan_id: loanId, document_id: documentId, ai_run_id: runId, reading, created_by: userId })
      .select('id')
      .single()
    if (saved.error) throw new Error(`Could not save the reading: ${saved.error.message}`)
    await db.from('ai_runs').update({ status: 'succeeded', output: reading, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { readingId: saved.data.id, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

// ---------------------------------------------------------------------------
// Read call notes
// ---------------------------------------------------------------------------

/** Call notes are read with Opus (approved by Connor): misreading income or a debt changes the prequal. */
const NOTES_MODEL = 'claude-opus-5-5'

async function handleNotesRead(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { loanId, noteId } = (body ?? {}) as { loanId?: unknown; noteId?: unknown }
  if (typeof loanId !== 'string' || !UUID.test(loanId) || typeof noteId !== 'string' || !UUID.test(noteId)) return reply(400, { error: 'Missing or invalid loan or note.' })

  const loan = await db.from('loans').select('id, organization_id, purpose, borrowers:loan_borrowers ( role, contact_id, contact:contacts!loan_borrowers_contact_id_fkey ( first_name ) )').eq('id', loanId).maybeSingle()
  if (loan.error || !loan.data) return reply(400, { error: "Loan not found, or you don't have access." })
  const organizationId = loan.data.organization_id as string
  const people = (loan.data.borrowers ?? []) as unknown as { role: string; contact_id: string; contact: { first_name: string } | null }[]
  const note = await db.from('notes').select('id, contact_id, body').eq('id', noteId).maybeSingle()
  if (note.error || !note.data) return reply(400, { error: "Note not found, or you don't have access." })
  const noteRow = note.data as { id: string; contact_id: string; body: string }
  if (!people.some((p) => p.contact_id === noteRow.contact_id)) return reply(400, { error: 'That note belongs to someone who is not on this loan.' })
  const noteText = noteRow.body

  const runId = await startRun(db, organizationId, loanId, 'call_notes_read', { loanId, noteId }, NOTES_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: NOTES_MODEL }
  try {
    const names = people.map((p) => `${p.contact?.first_name ?? 'Unknown'} (${p.role === 'primary' ? 'main borrower' : 'co-borrower'})`).join(', ')
    const params = {
      model: NOTES_MODEL,
      max_tokens: 16000,
      system: NOTES_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: `People on this file: ${names}. Loan purpose: ${String(loan.data.purpose).replace(/_/g, ' ')}.

<call_notes>
${noteText}
</call_notes>` }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: NOTES_SCHEMA } },
      // If Opus declines on a safety check, the API retries on a suitable model itself.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }
    const res = await createForJson(new Anthropic({ apiKey }), params, db, runId)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to read this note.')
    if (res.stop_reason === 'max_tokens') throw new UserError('The reading came back cut off. Try again.')
    const raw = parseJsonReply(replyText(res))
    if (raw == null) throw new UserError('The assistant returned something unreadable. Try again.')
    const reading = normalizeNotes(raw, noteText)
    if ('error' in reading) throw new UserError(reading.error)

    // A new reading replaces any earlier one still waiting for review.
    const now = new Date().toISOString()
    const older = await db.from('call_note_readings').update({ status: 'discarded', decided_at: now, decided_by: userId }).eq('loan_id', loanId).eq('status', 'pending_review').select('id')
    for (const o of (older.data ?? []) as { id: string }[]) {
      await db.from('action_items').update({ status: 'dismissed', decided_at: now, decided_by: userId }).eq('loan_id', loanId).eq('status', 'pending').eq('payload->>readingId', o.id)
    }

    const saved = await db
      .from('call_note_readings')
      .insert({ organization_id: organizationId, loan_id: loanId, note_id: noteId, ai_run_id: runId, items: reading.items.map((i) => ({ ...i, decision: null })), notes: reading.notes })
      .select('id')
      .single()
    if (saved.error) throw new Error(`Could not save the reading: ${saved.error.message}`)
    const readingId = saved.data.id as string

    const lowest = reading.items.some((i) => i.confidence === 'low') ? 'low' : reading.items.some((i) => i.confidence === 'medium') ? 'medium' : 'high'
    const item = await db
      .from('action_items')
      .insert({
        organization_id: organizationId,
        loan_id: loanId,
        kind: 'field_update',
        title: `Review the call notes reading (${reading.items.length} items)`,
        payload: { readingId, section: 'prequal' },
        sources: reading.items.filter((i) => i.quote && i.quoteFound).slice(0, 3).map((i) => ({ label: 'Call notes', quote: i.quote })),
        confidence: lowest,
        ai_run_id: runId,
      })
      .select('id')
      .single()
    if (item.error) throw new Error(`Could not add the review to the queue: ${item.error.message}`)
    await db.from('ai_runs').update({ status: 'succeeded', output: reading, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { readingId, actionId: item.data.id, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

// ---------------------------------------------------------------------------
// Read a lender matrix (Product Search)
// ---------------------------------------------------------------------------

/** Matrices are read with Opus: a misread cell sends a borrower to the wrong lender. */
const MATRIX_MODEL = 'claude-opus-5-5'

interface MatrixDoc {
  organizationId: string
  lenderId: string
  title: string
  storagePath: string
}

/** The lender document to read, or why it can't be read. */
async function findMatrixDoc(db: SupabaseClient, documentId: unknown): Promise<MatrixDoc | { error: string }> {
  if (typeof documentId !== 'string' || !UUID.test(documentId)) return { error: 'Missing or invalid document.' }
  const doc = await db.from('guideline_documents').select('id, organization_id, lender_id, title, storage_path').eq('id', documentId).maybeSingle()
  if (doc.error || !doc.data) return { error: "Document not found, or you don't have access." }
  const { organization_id: organizationId, lender_id: lenderId, title, storage_path: storagePath } = doc.data as { organization_id: string; lender_id: string; title: string; storage_path: string | null }
  if (!storagePath) return { error: 'This document has no stored PDF. Upload the matrix PDF first.' }
  return { organizationId, lenderId, title, storagePath }
}

async function downloadMatrix(db: SupabaseClient, doc: MatrixDoc): Promise<Uint8Array> {
  const blob = await db.storage.from('guideline-files').download(doc.storagePath)
  if (blob.error || !blob.data) throw new Error(`Could not open ${doc.title}: ${blob.error?.message ?? 'missing file'}`)
  const bytes = new Uint8Array(await blob.data.arrayBuffer())
  if (bytes.length > MAX_MATRIX_BYTES) throw new UserError(`${doc.title} is ${Math.round(bytes.length / 1024 / 1024)} MB; the assistant reads matrices up to 20 MB. Upload just the matrix pages.`)
  return bytes
}

/** What a matrix read sends Claude, the same whether it's read now or in a batch. */
function matrixParams(bytes: Uint8Array, title: string) {
  return {
    model: MATRIX_MODEL,
    max_tokens: 64000,
    system: MATRIX_SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64(bytes) }, title },
          { type: 'text', text: `${MATRIX_USER_PROMPT}\n\n${MATRIX_FORMAT_PROMPT}` },
        ],
      },
    ],
    // No structured-output format: the matrix form is too large for it; the reply is checked field by field.
    output_config: { effort: 'medium' },
  }
}

interface MatrixReply {
  stop_reason: string | null
  content: { type: string; text?: string }[]
}

/** Checks the assistant's reply and saves the reading for review; returns the import's id. */
async function saveMatrixReply(db: SupabaseClient, runId: string, usage: Usage, doc: { organizationId: string; lenderId: string; documentId: string }, res: MatrixReply): Promise<string> {
  if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to read this document.')
  if (res.stop_reason === 'max_tokens') throw new UserError('The matrix is too long to read in one go. Upload it in smaller parts (a few programs per PDF).')
  const text = res.content.flatMap((b) => (b.type === 'text' && b.text ? [b.text] : [])).join('')
  const raw = parseJsonReply(text)
  if (raw == null) throw new UserError('The assistant returned something unreadable. Try again.')
  const reading = normalizeMatrixReading(raw)
  if ('error' in reading) throw new UserError(reading.error)

  const saved = await db.from('matrix_imports').insert({ organization_id: doc.organizationId, lender_id: doc.lenderId, document_id: doc.documentId, ai_run_id: runId, reading }).select('id').single()
  if (saved.error) throw new Error(`Could not save the reading: ${saved.error.message}`)
  await db.from('ai_runs').update({ status: 'succeeded', output: reading, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
  return saved.data.id as string
}

async function handleMatrixRead(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const documentId = (body as { documentId?: unknown } | null)?.documentId
  const doc = await findMatrixDoc(db, documentId)
  if ('error' in doc) return reply(400, doc)

  const runId = await startRun(db, doc.organizationId, null, 'matrix_read', { documentId }, MATRIX_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: MATRIX_MODEL }
  try {
    const bytes = await downloadMatrix(db, doc)
    const params = {
      ...matrixParams(bytes, doc.title),
      // If Opus declines on a safety check, the API retries on a suitable model itself.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }
    // Streamed: a full matrix is a long answer.
    const res = await new Anthropic({ apiKey }).beta.messages.stream(params as never).finalMessage()
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    const importId = await saveMatrixReply(db, runId, usage, { organizationId: doc.organizationId, lenderId: doc.lenderId, documentId: documentId as string }, res as MatrixReply)
    return reply(200, { importId, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

// Batch reading: half price and no time limit, so long matrices that run past
// the function's time limit still get read. Results come back within minutes
// to a few hours; "collect" saves each finished reading for review, the same
// as a reading done right away. Each document is its own run in ai_runs,
// marked with its batch (input_ref.batchId) and "running" until collected.

/** PDF bytes sent per call, so one call stays well inside the function's memory. Documents past it come back as "left" for the next call. */
const BATCH_BYTES = 25 * 1024 * 1024
const MAX_BATCH_DOCS = 50

async function handleMatrixBatchSubmit(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const ids = (body as { documentIds?: unknown } | null)?.documentIds
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BATCH_DOCS) return reply(400, { error: `Send 1 to ${MAX_BATCH_DOCS} documents.` })

  const requests: { custom_id: string; params: ReturnType<typeof matrixParams> }[] = []
  const runs: { runId: string; documentId: string; lenderId: string }[] = []
  const skipped: { documentId: unknown; error: string }[] = []
  const left: unknown[] = []
  let bytesSent = 0
  for (const documentId of ids) {
    if (requests.length > 0 && bytesSent >= BATCH_BYTES) {
      left.push(documentId)
      continue
    }
    const doc = await findMatrixDoc(db, documentId)
    if ('error' in doc) {
      skipped.push({ documentId, error: doc.error })
      continue
    }
    let bytes: Uint8Array
    try {
      bytes = await downloadMatrix(db, doc)
    } catch (e) {
      skipped.push({ documentId, error: (e as Error).message })
      continue
    }
    bytesSent += bytes.length
    const runId = await startRun(db, doc.organizationId, null, 'matrix_read', { documentId, lenderId: doc.lenderId }, MATRIX_MODEL, userId)
    // The run's id matches each result to its document when the batch comes back.
    requests.push({ custom_id: runId, params: matrixParams(bytes, doc.title) })
    runs.push({ runId, documentId: documentId as string, lenderId: doc.lenderId })
  }
  if (requests.length === 0) return reply(200, { batchId: null, queued: 0, skipped, left })

  try {
    const batch = await new Anthropic({ apiKey }).messages.batches.create({ requests } as never)
    await Promise.all(runs.map((r) => db.from('ai_runs').update({ input_ref: { documentId: r.documentId, lenderId: r.lenderId, batchId: batch.id } }).eq('id', r.runId)))
    return reply(200, { batchId: batch.id, queued: runs.length, skipped, left })
  } catch (e) {
    const message = e instanceof Anthropic.APIError ? `Claude API error (${e.status ?? 'network'}): ${e.message}` : (e as Error).message
    await db.from('ai_runs').update({ status: 'failed', error: message }).in('id', runs.map((r) => r.runId))
    return reply(502, { error: message })
  }
}

/** Stops saving results a little before the function's time limit; the rest are saved on the next call. */
const COLLECT_SECONDS = 100

interface BatchRun {
  id: string
  organization_id: string
  input_ref: { documentId: string; lenderId: string; batchId: string }
}

async function handleMatrixBatchCollect(db: SupabaseClient, apiKey: string) {
  const open = await db.from('ai_runs').select('id, organization_id, input_ref').eq('task_type', 'matrix_read').eq('status', 'running').not('input_ref->>batchId', 'is', null)
  if (open.error) throw new Error(`Could not list batch reads: ${open.error.message}`)
  const runs = new Map((open.data as BatchRun[]).map((r) => [r.id, r]))
  const batchIds = [...new Set([...runs.values()].map((r) => r.input_ref.batchId))]

  const client = new Anthropic({ apiKey })
  const started = Date.now()
  const outOfTime = () => Date.now() - started > COLLECT_SECONDS * 1000
  let saved = 0
  let failed = 0
  let waiting = 0
  let more = false
  for (const batchId of batchIds) {
    if (outOfTime()) {
      more = true
      break
    }
    const batch = await client.messages.batches.retrieve(batchId)
    if (batch.processing_status !== 'ended') {
      waiting += [...runs.values()].filter((r) => r.input_ref.batchId === batchId).length
      continue
    }
    for await (const result of await client.messages.batches.results(batchId)) {
      const run = runs.get(result.custom_id)
      // Already collected, or another person's run.
      if (!run) continue
      if (outOfTime()) {
        more = true
        break
      }
      const usage: Usage = { input: 0, output: 0, model: MATRIX_MODEL }
      try {
        if (result.result.type === 'errored') throw new UserError(`The read failed (${result.result.error.error.type}): ${result.result.error.error.message} Send it again.`)
        if (result.result.type === 'expired') throw new UserError('The batch ran out of time before reading this one. Send it again.')
        if (result.result.type === 'canceled') throw new UserError('This read was canceled. Send it again.')
        const res = result.result.message
        usage.input = res.usage.input_tokens
        usage.output = res.usage.output_tokens
        usage.model = res.model
        await saveMatrixReply(db, run.id, usage, { organizationId: run.organization_id, lenderId: run.input_ref.lenderId, documentId: run.input_ref.documentId }, res as MatrixReply)
        saved++
      } catch (e) {
        await failRun(db, run.id, usage, e)
        failed++
      }
    }
  }
  return reply(200, { saved, failed, waiting, more })
}

// ---------------------------------------------------------------------------
// Ask the assistant (Product Search): read a scenario sentence
// ---------------------------------------------------------------------------

/** Reading a sentence is short and simple: Sonnet (approved by Connor, 2026-10-27). */
const SCENARIO_MODEL = 'claude-sonnet-5-5'
const MAX_SENTENCE = 1000

/** The company the run is logged under: the loan's, or the user's first company. */
async function organizationFor(db: SupabaseClient, loanId: string | null): Promise<string> {
  if (loanId) {
    const loan = await db.from('loans').select('organization_id').eq('id', loanId).maybeSingle()
    if (loan.error || !loan.data) throw new UserError("Loan not found, or you don't have access.")
    return loan.data.organization_id as string
  }
  const org = await db.from('organizations').select('id').order('created_at').limit(1).maybeSingle()
  if (org.error || !org.data) throw new UserError('You are not part of a company yet.')
  return org.data.id as string
}

/** The JSON text of a structured-output reply. */
const replyText = (res: { content: { type: string; text?: string }[] }) => res.content.flatMap((b) => (b.type === 'text' && b.text ? [b.text] : [])).join('')

async function handleScenarioRead(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { sentence, loanId } = (body ?? {}) as { sentence?: unknown; loanId?: unknown }
  if (typeof sentence !== 'string' || !sentence.trim()) return reply(400, { error: 'Type the scenario first.' })
  if (sentence.length > MAX_SENTENCE) return reply(400, { error: `Keep the scenario under ${MAX_SENTENCE} characters.` })
  if (loanId != null && (typeof loanId !== 'string' || !UUID.test(loanId))) return reply(400, { error: 'Invalid loan.' })
  const loan = (loanId as string | undefined) ?? null
  const organizationId = await organizationFor(db, loan)

  const runId = await startRun(db, organizationId, loan, 'scenario_read', { loanId: loan, characters: sentence.length }, SCENARIO_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: SCENARIO_MODEL }
  try {
    const params = {
      model: SCENARIO_MODEL,
      max_tokens: 4000,
      system: SCENARIO_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: `<scenario>\n${sentence.trim()}\n</scenario>` }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCENARIO_SCHEMA } },
    }
    const res = await createForJson(new Anthropic({ apiKey }), params, db, runId)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to read this.')
    if (res.stop_reason === 'max_tokens') throw new UserError('The reading came back cut off. Try a shorter sentence.')
    const raw = parseJsonReply(replyText(res))
    if (raw == null) throw new UserError('The assistant returned something unreadable. Try again.')
    const reading = normalizeScenarioRead(raw, sentence)
    if ('error' in reading) throw new UserError(reading.error)
    await db.from('ai_runs').update({ status: 'succeeded', output: reading, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { reading, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

// ---------------------------------------------------------------------------
// Ask the assistant (Product Search): answer from guideline passages
// ---------------------------------------------------------------------------

/** Quoting lender guidelines exactly matters most: Opus (approved by Connor, 2026-10-27). */
const ANSWER_MODEL = 'claude-opus-5-5'

interface PassageRow {
  id: string
  organization_id: string
  page: number
  section_number: string | null
  heading: string | null
  body: string
  document: { title: string; lender: { name: string } | null } | null
}

async function handleGuidelineAnswer(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { question, passageIds, loanId, scenario } = (body ?? {}) as { question?: unknown; passageIds?: unknown; loanId?: unknown; scenario?: unknown }
  if (typeof question !== 'string' || !question.trim()) return reply(400, { error: 'Type a question first.' })
  if (question.length > MAX_SENTENCE) return reply(400, { error: `Keep the question under ${MAX_SENTENCE} characters.` })
  if (!Array.isArray(passageIds) || passageIds.length === 0 || passageIds.length > MAX_PASSAGES || !passageIds.every((id) => typeof id === 'string' && UUID.test(id)))
    return reply(400, { error: 'Missing or invalid guideline passages.' })
  if (loanId != null && (typeof loanId !== 'string' || !UUID.test(loanId))) return reply(400, { error: 'Invalid loan.' })
  const loan = (loanId as string | undefined) ?? null
  const summary = typeof scenario === 'string' ? scenario.slice(0, 500) : null

  // Reload the passages here, as the user, so their text can't be faked.
  const rows = await db.from('guideline_passages').select('id, organization_id, page, section_number, heading, body, document:guideline_documents(title, lender:lenders(name))').in('id', passageIds as string[])
  if (rows.error) throw new Error(rows.error.message)
  const found = (rows.data ?? []) as unknown as PassageRow[]
  if (found.length === 0) return reply(400, { error: "Those guideline passages weren't found, or you don't have access." })
  const passages: AnswerPassage[] = found.map((p) => ({ id: p.id, lender: p.document?.lender?.name ?? 'Unknown lender', document: p.document?.title ?? 'Guidelines', page: p.page, section: p.section_number, heading: p.heading, body: p.body }))

  const runId = await startRun(db, found[0].organization_id, loan, 'guideline_answer', { loanId: loan, passageIds, characters: question.length }, ANSWER_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: ANSWER_MODEL }
  try {
    const params = {
      model: ANSWER_MODEL,
      max_tokens: 8000,
      system: ANSWER_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: answerPrompt(question.trim(), passages, summary) }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: ANSWER_SCHEMA } },
      // If Opus declines on a safety check, the API retries on a suitable model itself.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }
    const res = await new Anthropic({ apiKey }).beta.messages.create(params as never)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to answer this.')
    if (res.stop_reason === 'max_tokens') throw new UserError('The answer came back cut off. Try a narrower question.')
    let raw: unknown
    try {
      raw = JSON.parse(replyText(res))
    } catch {
      throw new UserError('The assistant returned something unreadable. Try again.')
    }
    const answer = normalizeAnswer(raw, passages)
    if ('error' in answer) throw new UserError(answer.error)
    await db.from('ai_runs').update({ status: 'succeeded', output: answer, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { answer, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

// ---------------------------------------------------------------------------
// Read a scanned guideline page (Scenario Desk step 1)
// ---------------------------------------------------------------------------

/** Copying out a page: Sonnet. A matrix's numbers are still read by Opus for review. */
const PAGE_MODEL = 'claude-sonnet-5-5'

/** Reads one page waiting as a picture and saves its text. A page already read isn't read (or paid for) again. */
async function handleGuidelinePageRead(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { documentId, page, image } = (body ?? {}) as { documentId?: unknown; page?: unknown; image?: unknown }
  if (typeof documentId !== 'string' || !UUID.test(documentId) || !Number.isInteger(page)) return reply(400, { error: 'Missing or invalid page.' })
  if (typeof image !== 'string' || !image || image.length > MAX_PAGE_IMAGE) return reply(400, { error: 'The page picture is missing or too large.' })

  const found = await db.from('guideline_pages').select('id, organization_id, source').eq('document_id', documentId).eq('page', page as number).maybeSingle()
  if (found.error || !found.data) return reply(400, { error: "That page wasn't found, or you don't have access." })
  const row = found.data as { id: string; organization_id: string; source: string }
  if (row.source !== 'unread') return reply(200, { already: true })
  // Only the people who can save the page may spend on reading it.
  const role = await db.from('organization_members').select('role').eq('organization_id', row.organization_id).eq('user_id', userId).maybeSingle()
  if (!['owner', 'admin'].includes((role.data as { role: string } | null)?.role ?? '')) return reply(403, { error: 'Only owners and admins can have guides read.' })

  const runId = await startRun(db, row.organization_id, null, 'guideline_page_read', { documentId, page }, PAGE_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: PAGE_MODEL }
  try {
    const params = {
      model: PAGE_MODEL,
      max_tokens: 16000,
      system: PAGE_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } },
            { type: 'text', text: PAGE_USER_PROMPT },
          ],
        },
      ],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: PAGE_SCHEMA } },
      // If Sonnet declines on a safety check, the API retries on a suitable model itself.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }
    const res = await new Anthropic({ apiKey }).beta.messages.create(params as never)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to read this page.')
    if (res.stop_reason === 'max_tokens') throw new UserError('This page has too much on it to read in one go.')
    let raw: unknown
    try {
      raw = JSON.parse(replyText(res))
    } catch {
      throw new UserError('The assistant returned something unreadable. Try again.')
    }
    const reading = normalizePageReading(raw)
    if ('error' in reading) throw new UserError(reading.error)
    const saved = await db.from('guideline_pages').update({ source: reading.lines.length ? 'scan' : 'blank', lines: reading.lines, ai_run_id: runId }).eq('id', row.id).select('id')
    if (saved.error || !saved.data?.length) throw new Error(`Could not save the page: ${saved.error?.message ?? 'not allowed'}`)
    await db.from('ai_runs').update({ status: 'succeeded', output: { lines: reading.lines.length }, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { lines: reading.lines.length, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

// ---------------------------------------------------------------------------
// Lender product updates pasted from email (Phase 0b)
// ---------------------------------------------------------------------------

/** Reading guideline changes exactly matters most: Opus, like guideline answers. */
const UPDATE_MODEL = 'claude-opus-5-5'

/**
 * Reads a pasted product-update email against the lender's programs and the
 * rules each has on file. Saves the checked proposal on the update (every
 * quote found word for word in the email); changes nothing in the catalog.
 */
async function handleProductUpdateRead(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { updateId } = (body ?? {}) as { updateId?: unknown }
  if (typeof updateId !== 'string' || !UUID.test(updateId)) return reply(400, { error: 'Missing or invalid update.' })
  const update = must(await db.from('product_updates').select('id, organization_id, lender_id, subject, pasted_text, status, lender:lenders(name)').eq('id', updateId).maybeSingle(), 'Product update') as {
    id: string
    organization_id: string
    lender_id: string | null
    subject: string | null
    pasted_text: string
    status: string
    lender: { name: string } | null
  }
  if (update.status !== 'pending_review') return reply(400, { error: 'This update was already decided.' })
  if (!update.lender_id) return reply(400, { error: 'Pick the lender first.' })
  if (update.pasted_text.length > MAX_EMAIL_CHARS) return reply(400, { error: `Paste less than ${MAX_EMAIL_CHARS.toLocaleString('en-US')} characters (the email body is enough).` })

  const rows = await db.from('programs').select('id, name, product_family, lien, matrix_versions(id, status)').eq('lender_id', update.lender_id).eq('active', true).order('name')
  if (rows.error) throw new Error(rows.error.message)
  const progs = (rows.data ?? []) as { id: string; name: string; product_family: string; lien: string; matrix_versions: { id: string; status: string }[] }[]
  if (progs.length === 0) return reply(400, { error: 'This lender has no programs yet. Add its matrix first.' })
  const versionIds = progs.flatMap((p) => p.matrix_versions.filter((v) => v.status === 'approved').map((v) => v.id))
  const ruleRows = versionIds.length ? await db.from('program_rules').select('program_id, matrix_version_id, field, op, value, applies_when, message').in('matrix_version_id', versionIds) : { data: [], error: null }
  if (ruleRows.error) throw new Error(ruleRows.error.message)
  const rules = (ruleRows.data ?? []) as { program_id: string; field: string; op: string; value: unknown; applies_when: unknown; message: string }[]
  const programs: UpdateProgram[] = progs.map((p) => ({
    id: p.id,
    name: p.name,
    family: p.product_family,
    lien: p.lien,
    rules: rules.filter((r) => r.program_id === p.id).map((r) => ({ field: r.field, op: r.op, value: r.value, appliesWhen: r.applies_when, message: r.message }) as UpdateProgram['rules'][number]),
  }))

  const runId = await startRun(db, update.organization_id, null, 'product_update_read', { updateId: update.id, lenderId: update.lender_id, programIds: programs.map((p) => p.id), characters: update.pasted_text.length }, UPDATE_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: UPDATE_MODEL }
  try {
    const params = {
      model: UPDATE_MODEL,
      max_tokens: 16000,
      system: UPDATE_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: updatePrompt(update.pasted_text, update.subject, update.lender?.name ?? 'the lender', programs) }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: UPDATE_SCHEMA } },
      // If Opus declines on a safety check, the API retries on a suitable model itself.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }
    const res = await new Anthropic({ apiKey }).beta.messages.create(params as never)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to read this email.')
    if (res.stop_reason === 'max_tokens') throw new UserError('The reading came back cut off. Paste a shorter part of the email.')
    const proposal = normalizeProposal(parseJsonReply(replyText(res)), `${update.subject ?? ''}\n${update.pasted_text}`, programs.map((p) => p.id))
    if ('error' in proposal) throw new UserError(proposal.error)
    const saved = await db.from('product_updates').update({ proposal, ai_run_id: runId, program_ids: proposal.programIds }).eq('id', update.id).eq('status', 'pending_review').select('id')
    if (saved.error) throw new Error(saved.error.message)
    if (!saved.data?.length) throw new UserError('Only owners and admins can read product updates, and only while they wait for review.')
    await db.from('ai_runs').update({ status: 'succeeded', output: proposal, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { proposal, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

// ---------------------------------------------------------------------------
// Read uploads (Stage 3b): the timer asks every minute; up to 3 at a time
// ---------------------------------------------------------------------------

/** Uploads are read with Sonnet (Connor, 2026-11-12): many short documents, sorting and copying fields. */
const DOC_READ_MODEL = 'claude-sonnet-5-5'

interface AnalysisRow {
  id: string
  organization_id: string
  loan_id: string
  document_id: string
}

interface FinishValues {
  status?: string
  kind?: string
  confidence?: string
  fields?: unknown
  flags?: unknown
  model?: string | null
  run?: string | null
  error?: string | null
  waitKey?: boolean
}

async function handleTimer(request: Request) {
  const expected = Deno.env.get('GHL_WEBHOOK_SECRET')
  const key = new URL(request.url).searchParams.get('key')
  if (!expected || key !== expected) return reply(401, { error: 'Not allowed.' })
  const body = await request.json().catch(() => null)
  const task = (body as { task?: unknown } | null)?.task
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  if (task === 'document_read_due') return await handleDocumentReadDue(db)
  if (task === 'lead_followup_word_due') return await handleLeadFollowupWording(db)
  if (task === 'nurture_due') return await handleNurtureDue(db)
  return reply(400, { error: 'Unknown task.' })
}

async function handleDocumentReadDue(db: SupabaseClient) {
  const claimed = await db.rpc('claim_document_analyses', { p_limit: 3 })
  if (claimed.error) return reply(500, { error: claimed.error.message })
  const rows = (claimed.data ?? []) as AnalysisRow[]
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  let done = 0
  for (const a of rows) if (await readOneAnalysis(db, a, apiKey)) done++
  return reply(200, { claimed: rows.length, done })
}

/**
 * Reads one claimed analysis (status 'analyzing') and records the result or
 * the error. Shared by the timer and "Analyze" on the Income tab. Returns
 * true when it finished with a result.
 */
async function readOneAnalysis(db: SupabaseClient, a: AnalysisRow, apiKey: string | undefined): Promise<boolean> {
  const finish = (id: string, v: FinishValues) =>
    db.rpc('finish_document_analysis', {
      p_id: id,
      p_status: v.status ?? null,
      p_kind: v.kind ?? null,
      p_confidence: v.confidence ?? null,
      p_fields: v.fields ?? null,
      p_flags: v.flags ?? null,
      p_model: v.model ?? null,
      p_run: v.run ?? null,
      p_error: v.error ?? null,
      p_wait_key: v.waitKey ?? false,
    })
  {
    if (!apiKey) {
      await finish(a.id, { error: 'Waiting for the AI key: add ANTHROPIC_API_KEY under Edge Functions → Secrets.', waitKey: true })
      return false
    }
    let runId: string | null = null
    const usage: Usage = { input: 0, output: 0, model: DOC_READ_MODEL }
    try {
      const doc = must(await db.from('loan_documents').select('kind, file_name, storage_path, content_type, size_bytes, contact_id').eq('id', a.document_id).maybeSingle(), 'The document') as DocRow & { contact_id: string | null }
      const readable = doc.content_type ? READABLE[doc.content_type] : undefined
      if (!readable) {
        // Nothing to retry: say so and let Connor look at it.
        const text = 'This file type (an iPhone HEIC photo) is not read automatically. Check it by hand.'
        await finish(a.id, { status: 'needs_review', kind: 'other', confidence: 'low', fields: {}, flags: [{ code: 'low_confidence', text }] })
        return true
      }
      // The borrower's jobs on the 1003 (every borrower on the file when the upload isn't tied to one person).
      const people = doc.contact_id ? [doc.contact_id] : ((await db.from('loan_borrowers').select('contact_id').eq('loan_id', a.loan_id)).data ?? []).map((r) => (r as { contact_id: string }).contact_id)
      const jobRows = people.length ? ((await db.from('employments').select('id, employer_name, status, start_date, end_date').in('contact_id', people)).data ?? []) : []
      const jobs: FlagJob[] = (jobRows as { id: string; employer_name: string; status: string; start_date: string | null; end_date: string | null }[]).map((j) => ({
        id: j.id,
        employerName: j.employer_name,
        current: j.status === 'current',
        startDate: j.start_date,
        endDate: j.end_date,
      }))

      // Only the saved text goes to the AI, never the PDF or photo.
      const text = await savedText(db, [{ id: a.document_id, file_name: doc.file_name }])
      const run = await db.from('ai_runs').insert({ organization_id: a.organization_id, loan_id: a.loan_id, task_type: 'document_read', input_ref: { analysisId: a.id, documentId: a.document_id }, model: DOC_READ_MODEL, created_by: null }).select('id').single()
      if (run.error) throw new Error(`Could not log the run: ${run.error.message}`)
      runId = run.data.id as string
      const params = {
        model: DOC_READ_MODEL,
        max_tokens: 8000,
        system: `${DOC_READ_SYSTEM_PROMPT}\n${SAVED_TEXT_NOTE}`,
        messages: [{ role: 'user', content: `${text}\n\n${DOC_READ_USER_PROMPT}` }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema: DOC_READ_SCHEMA } },
        // If Sonnet declines on a safety check, the API retries on a suitable model itself.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      }
      const res = await createForJson(new Anthropic({ apiKey }), params, db, runId)
      usage.input += res.usage.input_tokens
      usage.output += res.usage.output_tokens
      usage.model = res.model
      if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to read this document.')
      if (res.stop_reason === 'max_tokens') throw new UserError('The reading came back cut off. Try again.')
      const raw = parseJsonReply(replyText(res))
      if (raw == null) throw new UserError('The assistant returned something unreadable.')
      const reading = normalizeDocReading(raw)
      if ('error' in reading) throw new UserError(reading.error)
      const flags = documentFlags(reading, doc.kind, jobs, todayInDallas())
      // Figures whose words aren't in the document's text are pointed out, never passed along quietly.
      const inText = quoteFinder(text)
      const unseen = READ_FIELDS.filter((d) => reading.fields[d.key] && !inText(reading.fields[d.key]!.quote)).map((d) => d.label)
      if (unseen.length) flags.push({ code: 'low_confidence', text: `Check against the document: ${unseen.join(', ')}. The words quoted weren't found in it.` })
      await db.from('ai_runs').update({ status: 'succeeded', output: reading, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
      await finish(a.id, { status: statusFor(reading, flags), kind: reading.kind, confidence: reading.confidence, fields: reading.deposits ? { ...reading.fields, deposits: reading.deposits } : reading.fields, flags, model: usage.model, run: runId })
      return true
    } catch (e) {
      const message = e instanceof Anthropic.APIError ? `Claude API error (${e.status ?? 'network'}): ${e.message}` : (e as Error).message
      if (runId) await db.from('ai_runs').update({ status: 'failed', error: message, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
      await finish(a.id, { error: message })
      return false
    }
  }
}

/**
 * Copies out one scanned page of a borrower's document, once, and saves its
 * words. The signed-in person must be able to see the document; the page is
 * written with the service role, since the app itself can't fill one in.
 */
async function handleDocumentPageRead(userDb: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { documentId, page, image } = (body ?? {}) as { documentId?: unknown; page?: unknown; image?: unknown }
  if (typeof documentId !== 'string' || !UUID.test(documentId) || !Number.isInteger(page)) return reply(400, { error: 'Missing or invalid page.' })
  if (typeof image !== 'string' || !image || image.length > MAX_PAGE_IMAGE) return reply(400, { error: 'The page picture is missing or too large.' })
  const found = await userDb.from('document_pages').select('id, organization_id, loan_id, source').eq('document_id', documentId).eq('page', page as number).maybeSingle()
  if (found.error || !found.data) return reply(400, { error: "That page wasn't found, or you don't have access." })
  const row = found.data as { id: string; organization_id: string; loan_id: string; source: string }
  if (row.source !== 'unread') return reply(200, { already: true })

  const runId = await startRun(userDb, row.organization_id, row.loan_id, 'document_page_read', { documentId, page }, PAGE_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: PAGE_MODEL }
  try {
    const params = {
      model: PAGE_MODEL,
      max_tokens: 16000,
      system: SCAN_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } },
            { type: 'text', text: PAGE_USER_PROMPT },
          ],
        },
      ],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: PAGE_SCHEMA } },
      // If Sonnet declines on a safety check, the API retries on a suitable model itself.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }
    const res = await new Anthropic({ apiKey }).beta.messages.create(params as never)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to read this page.')
    if (res.stop_reason === 'max_tokens') throw new UserError('This page has too much on it to read in one go.')
    const raw = parseJsonReply(replyText(res))
    if (raw == null) throw new UserError('The assistant returned something unreadable. Try again.')
    const reading = normalizePageReading(raw)
    if ('error' in reading) throw new UserError(reading.error)
    const lines = redactLines(reading.lines as TextLine[])
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
    const saved = await db.from('document_pages').update({ source: lines.length ? 'scan' : 'blank', lines, ai_run_id: runId }).eq('id', row.id).eq('source', 'unread').select('id')
    if (saved.error) throw new Error(`Could not save the page: ${saved.error.message}`)
    await userDb.from('ai_runs').update({ status: 'succeeded', output: { lines: lines.length }, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { lines: lines.length, runId })
  } catch (e) {
    return failRun(userDb, runId, usage, e)
  }
}

/**
 * "Analyze" on the Income tab (Stage 4d): reads one document now instead of
 * waiting for the timer. The signed-in person must be able to see the
 * document (their own RLS); the reading itself runs with the service role,
 * like the timer. A document with no analysis yet gets one.
 */
async function handleDocumentReadNow(userDb: SupabaseClient, body: unknown, apiKey: string) {
  const documentId = (body as { documentId?: unknown } | null)?.documentId
  if (typeof documentId !== 'string') return reply(400, { error: 'Pick a document.' })
  const seen = await userDb.from('loan_documents').select('id, organization_id, loan_id, file_name, content_type').eq('id', documentId).maybeSingle()
  if (seen.error || !seen.data) return reply(404, { error: 'That document was not found on a file you can see.' })
  const doc = seen.data as { id: string; organization_id: string; loan_id: string; file_name: string; content_type: string | null }
  // Say so now when its text isn't saved, instead of using up one of its tries.
  if (doc.content_type && READABLE[doc.content_type]) {
    try {
      await savedText(userDb, [doc])
    } catch (e) {
      return reply(e instanceof UserError ? 409 : 500, { error: (e as Error).message })
    }
  }
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const ins = await db.from('document_analyses').upsert({ organization_id: doc.organization_id, loan_id: doc.loan_id, document_id: doc.id }, { onConflict: 'document_id', ignoreDuplicates: true })
  if (ins.error) return reply(500, { error: ins.error.message })
  // Claim it (not one already being read).
  const claimed = await db
    .from('document_analyses')
    .update({ status: 'analyzing', started_at: new Date().toISOString(), last_error: null })
    .eq('document_id', doc.id)
    .neq('status', 'analyzing')
    .select('id, organization_id, loan_id, document_id')
    .maybeSingle()
  if (claimed.error) return reply(500, { error: claimed.error.message })
  if (!claimed.data) return reply(409, { error: 'That document is already being read. Give it a minute.' })
  await readOneAnalysis(db, claimed.data as AnalysisRow, apiKey)
  const after = await db.from('document_analyses').select('status, last_error').eq('document_id', doc.id).single()
  const r = after.data as { status: string; last_error: string | null } | null
  return reply(200, { status: r?.status ?? 'queued', error: r?.status === 'ready' || r?.status === 'needs_review' ? null : (r?.last_error ?? null) })
}

// ---------------------------------------------------------------------------
// Lead follow-up wording (Connor, 2026-11-16): the lead follow-up timer
// (run_lead_followups) asks this once it has drafted. Each waiting text that
// hasn't been worded gets ONE Sonnet 5.5 call with the recent conversation;
// a draft that breaks a rule keeps the template. Logged in ai_runs. Without
// the key, the templates stay as they are.
// ---------------------------------------------------------------------------

interface LeadItemRow {
  id: string
  organization_id: string
  loan_id: string
  payload: Record<string, unknown> & { channel?: string; body?: string; contactId?: string; lead?: { nextAction?: string; timeline?: string | null } }
}

async function handleLeadFollowupWording(db: SupabaseClient) {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) return reply(200, { worded: 0, note: 'No Anthropic key: the templates stay.' })
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString()
  const r = await db
    .from('action_items')
    .select('id, organization_id, loan_id, payload')
    .eq('source', 'lead_followup')
    .eq('status', 'pending')
    .eq('kind', 'draft_message')
    .is('payload->>worded', null)
    .gte('created_at', since)
    .order('created_at')
    .limit(12)
  if (r.error) return reply(500, { error: r.error.message })
  const anthropic = new Anthropic({ apiKey })
  let worded = 0
  for (const item of (r.data ?? []) as LeadItemRow[]) {
    if (await wordLeadFollowup(db, anthropic, item)) worded++
  }
  return reply(200, { looked_at: (r.data ?? []).length, worded })
}

async function wordLeadFollowup(db: SupabaseClient, anthropic: Anthropic, item: LeadItemRow): Promise<boolean> {
  const p = item.payload
  const kind = p.lead?.nextAction ?? ''
  const template = typeof p.body === 'string' ? p.body : ''
  const mark = (patch: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    db.from('action_items').update({ payload: { ...p, ...patch }, ...extra }).eq('id', item.id).eq('status', 'pending')
  if (!reworded(kind, p.channel ?? '') || !template || typeof p.contactId !== 'string') {
    await mark({ worded: 'template' })
    return false
  }
  const [contact, loan, thread] = await Promise.all([
    db.from('contacts').select('first_name').eq('id', p.contactId).maybeSingle(),
    db.from('loans').select('purpose, occupancy, income_doc_type, created_at, lo:profiles!loans_assigned_lo_id_fkey ( full_name )').eq('id', item.loan_id).maybeSingle(),
    db.from('messages').select('direction, channel, body, sent_at').eq('contact_id', p.contactId).order('sent_at', { ascending: false }).limit(10),
  ])
  const firstName = ((contact.data as { first_name: string | null } | null)?.first_name ?? '').trim()
  const ld =loan.data as { purpose: string | null; occupancy: string | null; income_doc_type: string | null; created_at: string | null; lo: { full_name: string | null } | null } | null
  const loFull = (ld?.lo?.full_name ?? '').trim()
  const messages: LeadThreadMessage[] = ((thread.data ?? []) as { direction: string; channel: string; body: string | null; sent_at: string }[]).flatMap((m) =>
    (m.direction === 'inbound' || m.direction === 'outbound') && (m.channel === 'text' || m.channel === 'email') && m.body
      ? [{ direction: m.direction, channel: m.channel, body: m.body, sentAt: m.sent_at }]
      : [],
  )
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date())
  const prompt = buildLeadPrompt(
    {
      kind: kind as LeadKind,
      firstName: firstName || 'there',
      loFirstName: loFull.split(' ')[0] || 'your loan officer',
      loFullName: loFull || null,
      lookingFor: lookingFor({ purpose: ld?.purpose ?? null, occupancy: ld?.occupancy ?? null, incomeDocType: ld?.income_doc_type ?? null }),
      reachedOut: reachedOut(ld?.created_at ?? null, today),
      timeline: p.lead?.timeline ?? null,
      today,
    },
    template,
    messages,
  )
  const run = await db
    .from('ai_runs')
    .insert({ organization_id: item.organization_id, loan_id: item.loan_id, task_type: 'lead_followup', input_ref: { actionItemId: item.id, kind, messages: messages.length }, model: LEAD_MODEL, created_by: null })
    .select('id')
    .single()
  const runId = (run.data as { id: string } | null)?.id ?? null
  try {
    const res = (await anthropic.beta.messages.create({
      model: LEAD_MODEL,
      max_tokens: 1000,
      system: LEAD_SYSTEM,
      messages: [{ role: 'user', content: prompt }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: LEAD_SCHEMA } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    } as never)) as unknown as { stop_reason: string; model: string; usage: { input_tokens: number; output_tokens: number }; content: { type: string; text?: string }[] }
    const text = res.content.flatMap((b) => (b.type === 'text' && b.text ? [b.text] : [])).join('')
    let parsed: unknown = null
    try {
      parsed = JSON.parse(text)
    } catch {
      // Unreadable: the template stays.
    }
    const body = res.stop_reason === 'end_turn' ? readLeadDraft(parsed) : null
    const issues = body ? leadDraftIssues(body, template, firstName, complianceIssues('text', { subject: null, body })) : [`unusable answer (${res.stop_reason})`]
    const usage = { model: res.model, input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens }
    if (body && issues.length === 0) {
      await mark({ body, worded: 'ai', template_body: template }, { ai_run_id: runId })
      if (runId) await db.from('ai_runs').update({ status: 'succeeded', output: { body }, ...usage }).eq('id', runId)
      return true
    }
    await mark({ worded: 'template' })
    if (runId) await db.from('ai_runs').update({ status: 'failed', error: `Template kept: ${issues.join(' ')}`.slice(0, 500), ...usage }).eq('id', runId)
    return false
  } catch (e) {
    await mark({ worded: 'template' })
    if (runId) await db.from('ai_runs').update({ status: 'failed', error: (e as Error).message.slice(0, 500) }).eq('id', runId)
    return false
  }
}

// ---------------------------------------------------------------------------
// Buyer Readiness Plan (Connor, 2026-11-16): Opus 5.5 drafts, the loan
// officer edits and approves in the app. Facts come from the file the person
// can see; the plan is returned, never saved or sent from here.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Suggest a reply (Connor, 2026-11-16): only when the loan officer presses
// "Suggest a reply" in a file's Messages tab. New client texts no longer get an
// automatic draft. Runs as the signed-in person (Row Level Security decides the
// file and the messages), writes nothing but the ai_runs log, and returns the
// words for the composer; the person edits and sends them the usual way.
// ---------------------------------------------------------------------------

async function handleReplySuggest(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { loanId, contactId, channel: wanted } = (body ?? {}) as { loanId?: unknown; contactId?: unknown; channel?: unknown }
  if (typeof loanId !== 'string' || !UUID.test(loanId) || typeof contactId !== 'string' || !UUID.test(contactId)) return reply(400, { error: 'Invalid file or person.' })
  const [loan, person, recent] = await Promise.all([
    db.from('loans').select('organization_id, stage, purpose, assigned_lo_id').eq('id', loanId).maybeSingle(),
    db.from('contacts').select('first_name').eq('id', contactId).maybeSingle(),
    db.from('messages').select('id, channel, direction, subject, body, sent_at').eq('contact_id', contactId).order('sent_at', { ascending: false }).limit(30),
  ])
  const l = loan.data as { organization_id: string; stage: string; purpose: string; assigned_lo_id: string | null } | null
  if (!l || !person.data) return reply(404, { error: "That file wasn't found, or it isn't yours." })
  const thread: ThreadMessage[] = ((recent.data ?? []) as { id: string; channel: 'text' | 'email'; direction: 'inbound' | 'outbound'; subject: string | null; body: string | null; sent_at: string }[])
    .filter((m) => m.body)
    .map((m) => ({ id: m.id, channel: m.channel, direction: m.direction, subject: m.subject, body: m.body!, sentAt: m.sent_at }))
  if (!thread.length) return reply(422, { error: 'There are no messages with them yet to reply to.' })
  const burst = latestBurst(thread)
  const channel = wanted === 'text' || wanted === 'email' ? wanted : burst.length ? replyChannel(burst) : thread.some((m) => m.channel === 'text') ? 'text' : 'email'
  const subject = channel === 'email' ? replySubject(burst.length ? burst : thread.filter((m) => m.direction === 'inbound')) : null
  const [profile, org] = await Promise.all([
    l.assigned_lo_id ? db.from('profiles').select('full_name, nmls, phone').eq('id', l.assigned_lo_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from('organizations').select('name, nmls').eq('id', l.organization_id).maybeSingle(),
  ])
  const pr = profile.data as { full_name: string | null; nmls: string | null; phone: string | null } | null
  const o = org.data as { name: string; nmls: string | null } | null
  const firstName = ((person.data as { first_name: string | null }).first_name ?? '').trim()

  const runId = await startRun(db, l.organization_id, loanId, 'reply_draft', { contactId, messageIds: thread.slice(0, THREAD_SENT).map((m) => m.id), channel, onDemand: true }, REPLY_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: REPLY_MODEL }
  try {
    const params = {
      model: REPLY_MODEL,
      max_tokens: 2000,
      system: REPLY_SYSTEM,
      messages: [{ role: 'user', content: buildReplyPrompt(channel, { firstName: firstName || 'the client', stage: l.stage, purpose: l.purpose, loName: pr?.full_name ?? null }, thread) }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: REPLY_SCHEMA } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }
    const res = await createForJson(new Anthropic({ apiKey }), params, db, runId)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to suggest a reply. Write this one yourself.')
    const read = res.stop_reason === 'end_turn' ? readReply(parseJsonReply(replyText(res))) : { error: res.stop_reason }
    if ('error' in read) throw new UserError('The suggestion came back unusable. Try again.')
    const issues = complianceIssues(channel, { subject, body: read.body })
    if (issues.length) throw new UserError(`The suggestion broke a rule (${issues.join(' ')}). Try again or write it yourself.`)
    const signer: Signer = { loName: pr?.full_name ?? null, loNmls: pr?.nmls ?? null, loPhone: pr?.phone ?? null, companyName: o?.name ?? 'MPS Mortgage LLC', companyNmls: o?.nmls ?? COMPANY_NMLS }
    const text = channel === 'email' ? finalBody('email', read.body, signer) : read.body
    await db.from('ai_runs').update({ status: 'succeeded', output: { body: text, confidence: read.confidence }, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { channel, subject, body: text, confidence: read.confidence, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

/**
 * Translation in the message thread (Connor, 2026-11-18), only when pressed.
 * A client's message (messageId, read as the signed-in person) → English, shown
 * under the original; or the loan officer's typed words (text + loanId) →
 * Spanish, put back in the message box. Nothing is saved or sent.
 */
async function handleTranslate(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { messageId, text: typed, loanId, direction: wanted } = (body ?? {}) as { messageId?: unknown; text?: unknown; loanId?: unknown; direction?: unknown }
  const direction: TranslateDirection = wanted === 'to_es' ? 'to_es' : 'to_en'
  let text: string
  let organizationId: string
  let fileId: string | null
  if (typeof messageId === 'string') {
    if (!UUID.test(messageId)) return reply(400, { error: 'Invalid message.' })
    const m = await db.from('messages').select('organization_id, loan_id, body').eq('id', messageId).maybeSingle()
    const row = m.data as { organization_id: string; loan_id: string | null; body: string | null } | null
    if (!row) return reply(404, { error: "That message wasn't found, or it isn't yours." })
    text = (row.body ?? '').trim()
    organizationId = row.organization_id
    fileId = row.loan_id
  } else {
    if (typeof loanId !== 'string' || !UUID.test(loanId)) return reply(400, { error: 'Invalid file.' })
    text = typeof typed === 'string' ? typed.trim() : ''
    try {
      organizationId = await organizationFor(db, loanId)
    } catch (e) {
      return reply(404, { error: (e as Error).message })
    }
    fileId = loanId
  }
  if (!text) return reply(400, { error: direction === 'to_es' ? 'Write the message first.' : 'That message has no text.' })
  if (text.length > MAX_TRANSLATE_CHARS) return reply(400, { error: `That's too long to translate here (over ${MAX_TRANSLATE_CHARS} characters).` })

  const runId = await startRun(db, organizationId, fileId, 'translate', { direction, messageId: typeof messageId === 'string' ? messageId : null, chars: text.length }, TRANSLATE_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: TRANSLATE_MODEL }
  try {
    const params = {
      model: TRANSLATE_MODEL,
      max_tokens: 4000,
      system: TRANSLATE_SYSTEM,
      messages: [{ role: 'user', content: buildTranslatePrompt(direction, text) }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: TRANSLATE_SCHEMA } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }
    const res = await createForJson(new Anthropic({ apiKey }), params, db, runId)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError("The assistant couldn't translate this one.")
    const read = res.stop_reason === 'end_turn' ? readTranslation(parseJsonReply(replyText(res)), text) : { error: res.stop_reason }
    if ('error' in read) throw new UserError(read.error === 'changed a link or field' ? 'The translation changed a link or field, so it was not used. Try again.' : 'The translation came back unusable. Try again.')
    await db.from('ai_runs').update({ status: 'succeeded', output: { chars: read.translation.length }, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { translation: read.translation, direction })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

const FILL_MODEL = 'claude-sonnet-5-5'
const MAX_FILL_NOTES = 8000

/**
 * AI Summary Fill (Connor, 2026-11-19): reads call notes into facts for the
 * file's 1003 fields (summaryFill.ts). Reads only: nothing on the file changes
 * here; the app shows what was found and fills the form on screen. The
 * borrowers come from the file as the caller sees it; `current` (the 1003's
 * values now) and `existingRowIds` are context from the app.
 */
async function handleSummaryFill(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { loanId, notes: rawNotes, current, existingRowIds } = (body ?? {}) as { loanId?: unknown; notes?: unknown; current?: unknown; existingRowIds?: unknown }
  if (typeof loanId !== 'string' || !UUID.test(loanId)) return reply(400, { error: 'Invalid file.' })
  const notes = typeof rawNotes === 'string' ? rawNotes.trim() : ''
  if (!notes) return reply(400, { error: 'Type or paste the call notes first.' })
  if (notes.length > MAX_FILL_NOTES) return reply(400, { error: `Keep the notes under ${MAX_FILL_NOTES.toLocaleString('en-US')} characters.` })

  const onFile = await db.from('loan_borrowers').select('contact_id, role, loan:loans ( organization_id ), contact:contacts ( first_name )').eq('loan_id', loanId)
  if (onFile.error) return reply(500, { error: onFile.error.message })
  const rows = (onFile.data ?? []) as unknown as { contact_id: string; role: string; loan: { organization_id: string } | null; contact: { first_name: string | null } | null }[]
  if (!rows.length || !rows[0].loan) return reply(404, { error: "That file wasn't found, or it isn't yours." })
  const borrowers = rows.map((r) => ({ contactId: r.contact_id, firstName: (r.contact?.first_name ?? '').trim(), role: r.role === 'primary' ? ('primary' as const) : ('co_borrower' as const) }))
  const rowIds = Array.isArray(existingRowIds) ? existingRowIds.filter((x): x is string => typeof x === 'string' && UUID.test(x)) : []

  const runId = await startRun(db, rows[0].loan.organization_id, loanId, 'summary_fill', { loanId, chars: notes.length }, FILL_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: FILL_MODEL }
  try {
    const params = {
      model: FILL_MODEL,
      max_tokens: 8000,
      system: FILL_SYSTEM,
      messages: [{ role: 'user', content: buildFillPrompt(notes, borrowers, current) }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: FILL_SCHEMA } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }
    const res = await createForJson(new Anthropic({ apiKey }), params, db, runId)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError("The assistant couldn't read these notes. Fill the 1003 by hand.")
    if (res.stop_reason === 'max_tokens') throw new UserError('The notes gave too much to read at once. Try them in two parts.')
    const read = readFill(parseJsonReply(replyText(res)), notes, borrowers, rowIds)
    if ('error' in read) throw new UserError('The reading came back unusable. Try again.')
    await db
      .from('ai_runs')
      .update({
        status: 'succeeded',
        output: { facts: read.facts.length, ambiguous: read.ambiguous.length, unmapped: read.unmapped.length, dropped: read.dropped },
        model: usage.model,
        input_tokens: usage.input,
        output_tokens: usage.output,
      })
      .eq('id', runId)
    return reply(200, { ...read, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

async function handleReadinessPlan(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { loanId, facts } = (body ?? {}) as { loanId?: unknown; facts?: unknown }
  if (typeof loanId !== 'string' || !UUID.test(loanId)) return reply(400, { error: 'Invalid loan.' })
  const f = facts as ReadinessFacts | undefined
  if (!f || !Array.isArray(f.obstacles) || f.obstacles.length === 0) return reply(400, { error: 'Pick at least one readiness obstacle first.' })
  const organizationId = await organizationFor(db, loanId)
  const runId = await startRun(db, organizationId, loanId, 'readiness_plan', { loanId, obstacles: f.obstacles.map((o) => o.key) }, READINESS_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: READINESS_MODEL }
  try {
    const params = {
      model: READINESS_MODEL,
      max_tokens: 8000,
      system: READINESS_SYSTEM,
      messages: [{ role: 'user', content: buildReadinessPrompt(f) }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: READINESS_SCHEMA } },
    }
    const res = await createForJson(new Anthropic({ apiKey }), params, db, runId)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to draft this plan.')
    if (res.stop_reason === 'max_tokens') throw new UserError('The plan came back cut off. Try again with fewer obstacles.')
    const raw = parseJsonReply(replyText(res))
    if (raw == null) throw new UserError('The assistant returned something unreadable. Try again.')
    const plan = normalizeReadinessPlan(raw, f.obstacles.map((o) => o.key))
    if ('error' in plan) throw new UserError(plan.error)
    await db.from('ai_runs').update({ status: 'succeeded', output: plan, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { plan, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

// The intake review's paragraph (LO Assistant step 5, Connor 2026-11-17): Sonnet 5.5 reads the
// submitted answers (as the signed-in person sees them) and the facts the app worked out, and
// writes a headline and 3–5 sentences for the loan officer. The app saves it with the facts.
async function handleIntakeSummary(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { intakeId, facts } = (body ?? {}) as { intakeId?: unknown; facts?: unknown }
  if (typeof intakeId !== 'string' || !UUID.test(intakeId)) return reply(400, { error: 'Invalid intake.' })
  const found = await db.from('intake_interviews').select('loan_id, organization_id, status, answers').eq('id', intakeId).maybeSingle()
  const it = found.data as { loan_id: string; organization_id: string; status: string; answers: unknown } | null
  if (!it) return reply(404, { error: "That intake wasn't found, or it isn't yours." })
  if (it.status === 'draft') return reply(422, { error: 'Submit the intake first.' })
  const runId = await startRun(db, it.organization_id, it.loan_id, 'intake_summary', { intakeId }, INTAKE_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: INTAKE_MODEL }
  try {
    const params = {
      model: INTAKE_MODEL,
      max_tokens: 2000,
      system: INTAKE_SYSTEM,
      messages: [{ role: 'user', content: buildIntakePrompt(it.answers, facts) }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: INTAKE_SCHEMA } },
    }
    const res = await createForJson(new Anthropic({ apiKey }), params, db, runId)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to summarize this intake.')
    const read = res.stop_reason === 'end_turn' ? readIntakeSummary(parseJsonReply(replyText(res))) : { error: res.stop_reason }
    if ('error' in read) throw new UserError(`The summary came back unusable (${read.error}). The worked-out facts are still shown.`)
    await db.from('ai_runs').update({ status: 'succeeded', output: read, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { ...read, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

// The Borrower Profile's assessment draft (Stage 2, Connor 2026-11-24): Sonnet 5.5 drafts the
// eight Loan Officer Assessment fields from the profile the app worked out (as the signed-in
// person sees the file). The app fills only empty fields and marks them "AI draft, not reviewed".
async function handleBorrowerAssessment(db: SupabaseClient, body: unknown, userId: string, apiKey: string) {
  const { loanId, profile } = (body ?? {}) as { loanId?: unknown; profile?: unknown }
  if (typeof loanId !== 'string' || !UUID.test(loanId)) return reply(400, { error: 'Invalid file.' })
  const found = await db.from('loans').select('id, organization_id').eq('id', loanId).maybeSingle()
  const loan = found.data as { id: string; organization_id: string } | null
  if (!loan) return reply(404, { error: "That file wasn't found, or it isn't yours." })
  const runId = await startRun(db, loan.organization_id, loan.id, 'borrower_assessment', { loanId }, ASSESSMENT_MODEL, userId)
  const usage: Usage = { input: 0, output: 0, model: ASSESSMENT_MODEL }
  try {
    const params = {
      model: ASSESSMENT_MODEL,
      max_tokens: 4000,
      system: ASSESSMENT_SYSTEM,
      messages: [{ role: 'user', content: buildAssessmentPrompt(profile) }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: ASSESSMENT_SCHEMA } },
    }
    const res = await createForJson(new Anthropic({ apiKey }), params, db, runId)
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.model = res.model
    if (res.stop_reason === 'refusal') throw new UserError('The assistant declined to draft this assessment.')
    const read = res.stop_reason === 'end_turn' ? readAssessment(parseJsonReply(replyText(res))) : { error: res.stop_reason }
    if ('error' in read) throw new UserError(`The draft came back unusable (${read.error}). Try again, or write it yourself.`)
    await db.from('ai_runs').update({ status: 'succeeded', output: read, model: usage.model, input_tokens: usage.input, output_tokens: usage.output }).eq('id', runId)
    return reply(200, { draft: read, runId })
  } catch (e) {
    return failRun(db, runId, usage, e)
  }
}

// ---------------------------------------------------------------------------
// Nurture follow-ups (Connor, 2026-11-16; Steps 6–7): the nurture timer
// (run_nurture_followups) asks this when a reply is waiting to be read or a
// milestone text hasn't been worded. Replies are recorded as UNVERIFIED
// updates (never a completed milestone); texts are reworded once, else the
// template stays. Sonnet 5.5, logged in ai_runs. Without the key nothing
// changes: replies show unread and texts keep their template.
// ---------------------------------------------------------------------------

interface NurtureItemRow {
  id: string
  organization_id: string
  loan_id: string
  payload: Record<string, unknown> & { channel?: string; body?: string; contactId?: string; nurture?: { kind?: string; goal?: string | null; milestoneTitle?: string | null; measure?: string | null; targetDate?: string | null } }
}

interface NurtureUpdateRow {
  id: string
  organization_id: string
  loan_id: string
  contact_id: string | null
}

type SonnetReply = { stop_reason: string; model: string; usage: { input_tokens: number; output_tokens: number }; content: { type: string; text?: string }[] }

async function askSonnet(anthropic: Anthropic, system: string, prompt: string, schema: unknown): Promise<{ res: SonnetReply; parsed: unknown }> {
  const res = (await anthropic.beta.messages.create({
    model: NURTURE_MODEL,
    max_tokens: 1500,
    system,
    messages: [{ role: 'user', content: prompt }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  } as never)) as unknown as SonnetReply
  const text = res.content.flatMap((b) => (b.type === 'text' && b.text ? [b.text] : [])).join('')
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text)
  } catch {
    // Unreadable: treated as no answer.
  }
  return { res, parsed }
}

async function nurtureThread(db: SupabaseClient, contactIds: string[]): Promise<NurtureThreadMessage[]> {
  if (!contactIds.length) return []
  const r = await db.from('messages').select('direction, channel, body, sent_at').in('contact_id', contactIds).order('sent_at', { ascending: false }).limit(12)
  return ((r.data ?? []) as { direction: string; channel: string; body: string | null; sent_at: string }[]).flatMap((m) =>
    (m.direction === 'inbound' || m.direction === 'outbound') && (m.channel === 'text' || m.channel === 'email') && m.body ? [{ direction: m.direction, channel: m.channel, body: m.body, sentAt: m.sent_at }] : [],
  )
}

async function handleNurtureDue(db: SupabaseClient) {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) return reply(200, { read: 0, worded: 0, note: 'No Anthropic key: replies show unread and texts keep their template.' })
  const anthropic = new Anthropic({ apiKey })
  let read = 0
  let worded = 0
  const claimed = await db.rpc('claim_nurture_updates', { p_limit: 5 })
  if (claimed.error) return reply(500, { error: claimed.error.message })
  for (const u of (claimed.data ?? []) as NurtureUpdateRow[]) if (await readNurtureReply(db, anthropic, u)) read++
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString()
  const items = await db
    .from('action_items')
    .select('id, organization_id, loan_id, payload')
    .eq('source', 'nurture_milestone')
    .eq('status', 'pending')
    .eq('kind', 'draft_message')
    .is('payload->>worded', null)
    .gte('created_at', since)
    .order('created_at')
    .limit(12)
  for (const item of (items.data ?? []) as NurtureItemRow[]) if (await wordNurtureFollowup(db, anthropic, item)) worded++
  return reply(200, { read, worded })
}

async function readNurtureReply(db: SupabaseClient, anthropic: Anthropic, u: NurtureUpdateRow): Promise<boolean> {
  const [loan, people, plan] = await Promise.all([
    db.from('loans').select('lo:profiles!loans_assigned_lo_id_fkey ( full_name )').eq('id', u.loan_id).maybeSingle(),
    db.from('loan_borrowers').select('contact_id, role, contact:contacts ( first_name )').eq('loan_id', u.loan_id),
    db.from('readiness_plans').select('id, goal').eq('loan_id', u.loan_id).eq('status', 'approved').maybeSingle(),
  ])
  const borrowers = (people.data ?? []) as unknown as { contact_id: string; role: string; contact: { first_name: string | null } | null }[]
  const who = borrowers.find((b) => b.contact_id === u.contact_id) ?? borrowers.find((b) => b.role === 'primary')
  const firstName = (who?.contact?.first_name ?? '').trim() || 'The borrower'
  const loFirst = ((loan.data as { lo: { full_name: string | null } | null } | null)?.lo?.full_name ?? '').trim().split(' ')[0] || 'Connor'
  const p = plan.data as { id: string; goal: string | null } | null
  const ms = p
    ? (((await db.from('readiness_milestones').select('id, title, measure, target_date, status, sort_order, action:readiness_actions ( title )').eq('plan_id', p.id).order('sort_order')).data ?? []) as unknown as { id: string; title: string; measure: string | null; target_date: string | null; status: string; action: { title: string } | null }[])
    : []
  const milestones: ReadMilestone[] = ms.map((m) => ({ id: m.id, title: m.title, measure: m.measure, targetDate: m.target_date, done: m.status === 'done', action: m.action?.title ?? null }))
  const thread = await nurtureThread(db, borrowers.map((b) => b.contact_id))
  const lastOut = thread.find((m) => m.direction === 'outbound')?.sentAt ?? null
  const run = await db.from('ai_runs').insert({ organization_id: u.organization_id, loan_id: u.loan_id, task_type: 'nurture_reply', input_ref: { updateId: u.id, messages: thread.length }, model: NURTURE_MODEL, created_by: null }).select('id').single()
  const runId = (run.data as { id: string } | null)?.id ?? null
  try {
    const { res, parsed } = await askSonnet(anthropic, NURTURE_READ_SYSTEM, buildNurtureReadPrompt(firstName, loFirst, p?.goal ?? null, milestones, thread, lastOut), NURTURE_READ_SCHEMA)
    const reading = res.stop_reason === 'end_turn' ? readNurtureReading(parsed, milestones) : { error: `unusable answer (${res.stop_reason})` }
    const usage = { model: res.model, input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens }
    if ('error' in reading) {
      if (runId) await db.from('ai_runs').update({ status: 'failed', error: reading.error, ...usage }).eq('id', runId)
      return false
    }
    const saved = await db
      .from('nurture_updates')
      .update({ status: 'unverified', milestone_id: reading.milestoneId, kind: reading.kind, summary: reading.summary, suggested_next: reading.suggestedNext || null, confidence: reading.confidence, ai_run_id: runId })
      .eq('id', u.id)
      .eq('status', 'queued')
    if (saved.error) throw new Error(saved.error.message)
    if (runId) await db.from('ai_runs').update({ status: 'succeeded', output: reading, ...usage }).eq('id', runId)
    return true
  } catch (e) {
    if (runId) await db.from('ai_runs').update({ status: 'failed', error: (e as Error).message.slice(0, 500) }).eq('id', runId)
    return false
  }
}

async function wordNurtureFollowup(db: SupabaseClient, anthropic: Anthropic, item: NurtureItemRow): Promise<boolean> {
  const p = item.payload
  const n = p.nurture ?? {}
  const kind = n.kind ?? ''
  const template = typeof p.body === 'string' ? p.body : ''
  const mark = (patch: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    db.from('action_items').update({ payload: { ...p, ...patch }, ...extra }).eq('id', item.id).eq('status', 'pending')
  if (!nurtureReworded(kind, p.channel ?? '') || !isNurtureKind(kind) || !template || typeof p.contactId !== 'string') {
    await mark({ worded: 'template' })
    return false
  }
  const [contact, loan, thread] = await Promise.all([
    db.from('contacts').select('first_name').eq('id', p.contactId).maybeSingle(),
    db.from('loans').select('lo:profiles!loans_assigned_lo_id_fkey ( full_name )').eq('id', item.loan_id).maybeSingle(),
    nurtureThread(db, [p.contactId]),
  ])
  const firstName = ((contact.data as { first_name: string | null } | null)?.first_name ?? '').trim()
  const loFull = ((loan.data as { lo: { full_name: string | null } | null } | null)?.lo?.full_name ?? '').trim()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date())
  const prompt = buildNurtureWordPrompt({ kind, firstName: firstName || 'there', loFirstName: loFull.split(' ')[0] || 'your loan officer', goal: n.goal ?? null, milestone: n.milestoneTitle ?? null, measure: n.measure ?? null, targetDate: n.targetDate ?? null, today }, template, thread)
  const run = await db.from('ai_runs').insert({ organization_id: item.organization_id, loan_id: item.loan_id, task_type: 'nurture_followup', input_ref: { actionItemId: item.id, kind, messages: thread.length }, model: NURTURE_MODEL, created_by: null }).select('id').single()
  const runId = (run.data as { id: string } | null)?.id ?? null
  try {
    const { res, parsed } = await askSonnet(anthropic, NURTURE_WORD_SYSTEM, prompt, NURTURE_WORD_SCHEMA)
    const body = res.stop_reason === 'end_turn' ? readNurtureDraft(parsed) : null
    const issues = body ? nurtureDraftIssues(body, firstName, complianceIssues('text', { subject: null, body })) : [`unusable answer (${res.stop_reason})`]
    const usage = { model: res.model, input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens }
    if (body && issues.length === 0) {
      await mark({ body, worded: 'ai', template_body: template }, { ai_run_id: runId })
      if (runId) await db.from('ai_runs').update({ status: 'succeeded', output: { body }, ...usage }).eq('id', runId)
      return true
    }
    await mark({ worded: 'template' })
    if (runId) await db.from('ai_runs').update({ status: 'failed', error: `Template kept: ${issues.join(' ')}`.slice(0, 500), ...usage }).eq('id', runId)
    return false
  } catch (e) {
    await mark({ worded: 'template' })
    if (runId) await db.from('ai_runs').update({ status: 'failed', error: (e as Error).message.slice(0, 500) }).eq('id', runId)
    return false
  }
}
