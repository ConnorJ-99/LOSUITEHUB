// Grok tools: a remote MCP server (Streamable HTTP, JSON replies) that each
// person's own Grok Build cloud agents call to work in MPS-HQ (Connor,
// 2026-12-15). Grok sends `Authorization: Bearer mpsg_…`, the personal key
// made in Settings → Grok. Deploy with Verify JWT OFF: the key is not a
// Supabase login, this function checks it itself.
//
// It finds whose key it is (grok_tool_access keeps only its SHA-256), then
// does every tool inside one database transaction AS THAT PERSON
// (role authenticated, their user id as auth.uid()), so Row Level Security
// shows and changes only the files that login can. Each tool needs its switch.
// Nothing is deleted, nothing is sent to a borrower, SSNs are refused.
// Each call is logged in ai_runs (task_type grok_tool) and each change in the
// loan change log as "Done by Grok for <person>".
//
// Secrets: none to add. SUPABASE_DB_URL is provided by Supabase.

import postgres from 'npm:postgres@3.4.5'
import {
  bearerKey,
  changeReason,
  checkClient,
  checkLoanChanges,
  checkNote,
  checkStage,
  checkTask,
  describeActions,
  gateTool,
  initializeResult,
  isId,
  isNotification,
  listResult,
  readRpc,
  renamedFile,
  rpcError,
  rpcResult,
  toolText,
  type Access,
  type RpcRequest,
  wantsEventStream,
} from './rules.ts'

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 2, idle_timeout: 20 })

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

interface Person {
  userId: string
  organizationId: string
  name: string
  access: Access
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Whose key this is, if it is live and they are still on the team. */
async function findPerson(key: string): Promise<Person | null> {
  const hash = await sha256Hex(key)
  const rows = await sql`
    select a.user_id, a.organization_id, coalesce(nullif(trim(p.full_name), ''), p.email) as name,
           a.can_read, a.can_tasks, a.can_notes, a.can_stage, a.can_loan_details, a.can_documents, a.can_clients
    from public.grok_tool_access a
    join public.organization_members m on m.user_id = a.user_id and m.organization_id = a.organization_id
    join public.profiles p on p.id = a.user_id
    where a.key_hash = ${hash}`
  const r = rows[0]
  if (!r) return null
  await sql`update public.grok_tool_access set last_used_at = now() where user_id = ${r.user_id} and (last_used_at is null or last_used_at < now() - interval '1 minute')`
  return {
    userId: r.user_id,
    organizationId: r.organization_id,
    name: r.name,
    access: { read: r.can_read, tasks: r.can_tasks, notes: r.can_notes, stage: r.can_stage, loanDetails: r.can_loan_details, documents: r.can_documents, clients: r.can_clients },
  }
}

type Tx = postgres.TransactionSql
interface Done {
  text: string
  loanId?: string | null
  /** A line for the loan change log (changes the database trigger doesn't log itself). */
  log?: { field: string; oldValue?: string | null; newValue: string }
}

class Refused extends Error {}
const refuse = (message: string): never => {
  throw new Refused(message)
}
const NOT_FOUND = "No file with that id that this login can see. Use list_files for the loanId."

/**
 * One person, one record, across the whole company: create_client's check
 * before the transaction becomes the person, since their login can't see
 * other loan officers' clients. Only ids come back; what the person may see of
 * them is read again as the person.
 */
interface CompanyCheck {
  /** People in the company with the same email or phone. */
  matchIds: string[]
  /** The existing person's files that aren't closed or lost. */
  openFileIds: string[]
}
async function companyCheck(tx: Tx, organizationId: string, args: Record<string, unknown>): Promise<CompanyCheck> {
  const c = checkClient(args)
  if (!c.ok) return { matchIds: [], openFileIds: [] }
  if (c.value.existingContactId) {
    const rows = await tx`
      select l.id from public.loan_borrowers lb join public.loans l on l.id = lb.loan_id
      where lb.contact_id = ${c.value.existingContactId} and l.organization_id = ${organizationId} and l.stage not in ('closed', 'lost')`
    return { matchIds: [], openFileIds: rows.map((r) => r.id) }
  }
  const rows = await tx`
    select c.id from public.contacts c
    where c.organization_id = ${organizationId}
      and ((${c.value.email}::text is not null and lower(c.email) = ${c.value.email}::text)
        or (${c.value.phone10}::text is not null and right(c.phone_digits, 10) = ${c.value.phone10}::text))
    order by c.created_at
    limit 5`
  return { matchIds: rows.map((r) => r.id), openFileIds: [] }
}

// ---------------------------------------------------------------------------
// The tools (run inside the person's transaction; RLS applies to every query)
// ---------------------------------------------------------------------------

async function runTool(tx: Tx, tool: string, args: Record<string, unknown>, today: string, person: Person, company: CompanyCheck | null): Promise<Done> {
  switch (tool) {
    case 'list_files': {
      const search = typeof args.search === 'string' ? args.search.trim().slice(0, 80) : ''
      const stage = typeof args.stage === 'string' ? args.stage.trim().slice(0, 40) : ''
      const includeClosed = args.includeClosed === true
      const rows = await tx`
        select l.id, l.stage, l.purpose, l.loan_amount, l.next_action, l.stage_changed_at::date::text as in_stage_since,
          (select string_agg(trim(c.first_name || ' ' || c.last_name), ' & ' order by (lb.role <> 'primary'))
             from public.loan_borrowers lb join public.contacts c on c.id = lb.contact_id where lb.loan_id = l.id) as borrowers,
          (select count(*)::int from public.tasks t where t.loan_id = l.id and t.completed_at is null) as open_tasks
        from public.loans l
        where (${includeClosed} or l.stage not in ('closed', 'lost'))
          and (${stage}::text = '' or l.stage::text = ${stage}::text)
          and (${search}::text = '' or exists (
            select 1 from public.loan_borrowers lb join public.contacts c on c.id = lb.contact_id
            where lb.loan_id = l.id and (c.first_name || ' ' || c.last_name) ilike ${'%' + search.replace(/[%_\\]/g, '\\$&') + '%'}))
        order by l.stage_changed_at desc
        limit 60`
      return { text: rows.length ? JSON.stringify({ files: rows, shown: rows.length, note: rows.length === 60 ? 'Only the first 60; narrow the search.' : undefined }) : 'No files match.' }
    }

    case 'get_file': {
      if (!isId(args.loanId)) refuse('Give the loanId from list_files.')
      const [loan] = await tx`
        select id, stage, purpose, mortgage_type, occupancy, loan_amount, purchase_price, note_rate, term_months, program_name,
               lender_name, lender_loan_number, arive_loan_number, closing_date::text, funding_date::text, next_action, stage_changed_at::date::text as in_stage_since
        from public.loans where id = ${args.loanId as string}`
      if (!loan) refuse(NOT_FOUND)
      const [borrowers, tasks, notes, conditions, documents] = await Promise.all([
        tx`select trim(c.first_name || ' ' || c.last_name) as name, lb.role from public.loan_borrowers lb join public.contacts c on c.id = lb.contact_id where lb.loan_id = ${loan.id} order by (lb.role <> 'primary')`,
        tx`select id, title, due_on::text from public.tasks where loan_id = ${loan.id} and completed_at is null order by due_on nulls last, created_at`,
        tx`select kind, body, created_at::date::text as written_on from public.notes where loan_id = ${loan.id} order by created_at desc limit 10`,
        tx`select c.id, c.body, c.status, c.party, exists (select 1 from public.document_requests r where r.condition_id = c.id) as has_document_slot
           from public.loan_conditions c where c.loan_id = ${loan.id} order by c.position, c.created_at`,
        tx`select d.id, d.file_name, d.kind, r.condition_id from public.loan_documents d left join public.document_requests r on r.id = d.document_request_id
           where d.loan_id = ${loan.id} order by d.created_at desc limit 100`,
      ])
      return { text: JSON.stringify({ loan, borrowers, openTasks: tasks, latestNotes: notes, conditions, documents }), loanId: loan.id }
    }

    case 'create_task': {
      const c = checkTask(args, today)
      if (!c.ok) return refuse(c.error)
      const [row] = await tx`
        insert into public.tasks (organization_id, loan_id, title, due_on)
        select l.organization_id, l.id, ${c.value.title}::text, ${c.value.dueOn}::date from public.loans l where l.id = ${c.value.loanId}
        returning id`
      if (!row) refuse(NOT_FOUND)
      return { text: `Task added: "${c.value.title}"${c.value.dueOn ? `, due ${c.value.dueOn}` : ''}. Task id ${row.id}.`, loanId: c.value.loanId, log: { field: 'grok_task_added', newValue: c.value.title } }
    }

    case 'complete_task': {
      if (!isId(args.taskId)) refuse('Give the taskId from get_file.')
      const [row] = await tx`update public.tasks set completed_at = now() where id = ${args.taskId as string} and completed_at is null returning loan_id, title`
      if (!row) refuse('No open task with that id that this login can see.')
      return { text: `Done: "${row.title}".`, loanId: row.loan_id, log: { field: 'grok_task_completed', newValue: row.title } }
    }

    case 'add_note': {
      const c = checkNote(args)
      if (!c.ok) return refuse(c.error)
      const [row] = await tx`
        insert into public.notes (organization_id, contact_id, loan_id, kind, body)
        select l.organization_id, lb.contact_id, l.id, 'note'::public.note_kind, ${c.value.body}::text
        from public.loans l join public.loan_borrowers lb on lb.loan_id = l.id
        where l.id = ${c.value.loanId}
        order by (lb.role <> 'primary')
        limit 1
        returning id`
      if (!row) refuse(`${NOT_FOUND} (A file needs a borrower before it can take a note.)`)
      return { text: 'Note added.', loanId: c.value.loanId, log: { field: 'grok_note_added', newValue: c.value.body.slice(0, 200) } }
    }

    case 'move_stage': {
      const c = checkStage(args)
      if (!c.ok) return refuse(c.error)
      const [before] = await tx`select stage::text as stage from public.loans where id = ${c.value.loanId}`
      if (!before) refuse(NOT_FOUND)
      if (['closed', 'lost', 'nurture'].includes(before.stage)) refuse(`This file is ${before.stage}. Moving it out of there is done by a person in MPS-HQ.`)
      if (before.stage === c.value.stage) return { text: `Already in ${c.value.stage}.`, loanId: c.value.loanId }
      const [row] = await tx`update public.loans set stage = ${c.value.stage}, lost_reason = null where id = ${c.value.loanId} returning id`
      if (!row) refuse("This login can't change that file.")
      return { text: `Moved from ${before.stage} to ${c.value.stage}.`, loanId: c.value.loanId, log: { field: 'grok_stage', oldValue: before.stage, newValue: c.value.stage } }
    }

    case 'update_loan_details': {
      const c = checkLoanChanges(args)
      if (!c.ok) return refuse(c.error)
      // Column names come only from LOAN_FIELDS; the loan's own trigger logs each change with the reason set for this transaction.
      const [row] = await tx`update public.loans set ${tx(c.value.changes as Record<string, string | number>)} where id = ${c.value.loanId} returning id`
      if (!row) refuse(NOT_FOUND)
      return { text: `Saved: ${Object.entries(c.value.changes).map(([k, v]) => `${k} = ${v}`).join(', ')}.`, loanId: c.value.loanId }
    }

    case 'rename_document': {
      if (!isId(args.documentId)) refuse('Give the documentId from get_file.')
      const [doc] = await tx`select id, loan_id, file_name from public.loan_documents where id = ${args.documentId as string}`
      if (!doc) refuse('No document with that id that this login can see.')
      const c = renamedFile(doc.file_name, args.name)
      if (!c.ok) return refuse(c.error)
      const [row] = await tx`update public.loan_documents set file_name = ${c.value} where id = ${doc.id} returning id`
      if (!row) refuse("This login can't rename that document.")
      return { text: `Renamed to "${c.value}".`, loanId: doc.loan_id, log: { field: 'grok_document_renamed', oldValue: doc.file_name, newValue: c.value } }
    }

    case 'move_document': {
      if (!isId(args.documentId) || !isId(args.conditionId)) refuse('Give the documentId and conditionId from get_file.')
      const [doc] = await tx`select id, loan_id, file_name from public.loan_documents where id = ${args.documentId as string}`
      if (!doc) refuse('No document with that id that this login can see.')
      const [cond] = await tx`select id, body from public.loan_conditions where id = ${args.conditionId as string} and loan_id = ${doc.loan_id}`
      if (!cond) refuse('No condition with that id on the same file.')
      const [slot] = await tx`select id from public.document_requests where condition_id = ${cond.id} and loan_id = ${doc.loan_id} order by requested_at limit 1`
      if (!slot) refuse('That condition has no document slot yet. Ask the loan officer to add one in MPS-HQ.')
      const [row] = await tx`update public.loan_documents set document_request_id = ${slot.id} where id = ${doc.id} returning id`
      if (!row) refuse("This login can't move that document.")
      return { text: `"${doc.file_name}" is now under the condition "${String(cond.body).slice(0, 80)}".`, loanId: doc.loan_id, log: { field: 'grok_document_moved', newValue: `${doc.file_name} → ${String(cond.body).slice(0, 120)}` } }
    }

    case 'create_client': {
      const c = checkClient(args)
      if (!c.ok) return refuse(c.error)
      const v = c.value
      const check = company ?? { matchIds: [], openFileIds: [] }
      let name = `${v.firstName} ${v.lastName}`
      let priorLoanId: string | null = null
      if (!v.existingContactId) {
        if (check.matchIds.length) {
          const seen = await tx`
            select c.id as "contactId", trim(c.first_name || ' ' || c.last_name) as name,
              coalesce((select json_agg(json_build_object('loanId', l.id, 'stage', l.stage) order by l.created_at desc)
                        from public.loan_borrowers lb join public.loans l on l.id = lb.loan_id where lb.contact_id = c.id), '[]'::json) as files
            from public.contacts c where c.id = any(${check.matchIds}::uuid[])`
          if (!seen.length) refuse("This person is already in MPS-HQ (same email or phone) with another loan officer, so nothing was added. Ask in MPS-HQ who has them.")
          refuse(
            `Already in MPS-HQ (same email or phone), so nothing was added: one person, one record. ${JSON.stringify(seen)} ` +
              'If this is a new loan for that same person (a repeat or refi with no open file), call create_client with their existingContactId.',
          )
        }
      } else {
        const [who] = await tx`select id, trim(first_name || ' ' || last_name) as name from public.contacts where id = ${v.existingContactId} and organization_id = ${person.organizationId}`
        if (!who) refuse('No person with that id that this login can see.')
        name = who.name
        if (check.openFileIds.length) {
          const open = await tx`select id as "loanId", stage from public.loans where id = any(${check.openFileIds}::uuid[])`
          refuse(
            open.length
              ? `${name} already has an open file, so nothing was added: ${JSON.stringify(open)}. Work on that file instead.`
              : `${name} already has an open file with another loan officer, so nothing was added.`,
          )
        }
        const [prior] = await tx`
          select l.id from public.loan_borrowers lb join public.loans l on l.id = lb.loan_id
          where lb.contact_id = ${v.existingContactId} order by l.created_at desc limit 1`
        priorLoanId = prior?.id ?? null
      }
      // The same database step as New Lead: the person (unless they're already here), the loan as this login's, the link.
      const [made] = await tx`
        select public.create_lead(${person.organizationId}::uuid, ${v.firstName}::text, ${v.lastName}::text, ${v.email}::text, ${v.phone}::text,
          ${v.purpose}::public.loan_purpose, ${v.referralSource}::text, ${person.userId}::uuid, ${v.existingContactId}::uuid, ${priorLoanId}::uuid) as loan_id`
      const [link] = await tx`select contact_id from public.loan_borrowers where loan_id = ${made.loan_id} and role = 'primary'`
      return {
        text: `Added ${name} as a new lead (${v.purpose}), assigned to you${priorLoanId ? ' and linked to their earlier loan' : ''}. Nothing was sent to them. loanId ${made.loan_id}, contactId ${link?.contact_id ?? v.existingContactId}.`,
        loanId: made.loan_id,
        log: { field: 'grok_client_added', newValue: `${name} (${v.purpose})${v.existingContactId ? ', person already in MPS-HQ' : ''}` },
      }
    }
  }
  return refuse(`Unknown tool ${tool}.`)
}

/** One tool call as the person, in one transaction, logged. */
async function callTool(person: Person, name: unknown, rawArgs: unknown) {
  const gate = gateTool(name, person.access)
  if (!gate.ok) return toolText(gate.error, true)
  const tool = gate.value
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {}
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
  const reason = changeReason(person.name, tool.name)
  const claims = JSON.stringify({ sub: person.userId, role: 'authenticated' })
  const ids = Object.fromEntries(Object.entries(args).filter(([k]) => /Id$/.test(k) || k === 'stage'))

  let done: Done | null = null
  let failure: string | null = null
  try {
    done = await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${claims}, true), set_config('request.jwt.claim.sub', ${person.userId}, true),
                      set_config('request.jwt.claim.role', 'authenticated', true), set_config('mps.change_reason', ${reason}, true)`
      await tx`set local statement_timeout = '15s'`
      const company = tool.name === 'create_client' ? await companyCheck(tx, person.organizationId, args) : null
      await tx`set local role authenticated`
      const out = await runTool(tx, tool.name, args, today, person, company)
      await tx`reset role`
      if (out.log && out.loanId) {
        await tx`insert into public.loan_change_log (organization_id, loan_id, field, old_value, new_value, changed_by, reason)
                 select l.organization_id, l.id, ${out.log.field}::text, ${out.log.oldValue ?? null}::text, ${out.log.newValue}::text, ${person.userId}::uuid, ${reason}::text
                 from public.loans l where l.id = ${out.loanId}`
      }
      return out
    })
  } catch (e) {
    // 42501: Row Level Security said no (for example a role that can't add files).
    const denied = (e as { code?: string } | null)?.code === '42501'
    failure = e instanceof Refused ? e.message : denied ? "This MPS-HQ login isn't allowed to do that. Nothing was changed." : 'MPS-HQ could not do that just now. Nothing was changed.'
    if (!(e instanceof Refused) && !denied) console.error('grok-tools', tool.name, e)
  }

  try {
    await sql`insert into public.ai_runs (organization_id, loan_id, task_type, input_ref, output, model, status, error, created_by)
              select ${person.organizationId}::uuid, (select l.id from public.loans l where l.id = ${done?.loanId ?? (isId(args.loanId) ? (args.loanId as string) : null)}::uuid and l.organization_id = ${person.organizationId}),
                     'grok_tool', ${sql.json({ tool: tool.name, ...ids })}::jsonb, ${done && tool.permission !== 'read' ? sql.json({ result: done.text.slice(0, 500) }) : null}::jsonb,
                     'grok-build-agent', ${failure ? 'failed' : 'succeeded'}::public.ai_run_status, ${failure}::text, ${person.userId}::uuid`
  } catch (e) {
    console.error('grok-tools ai_runs', e)
  }

  return failure ? toolText(failure, true) : toolText(done!.text)
}

async function answer(req: RpcRequest, person: Person) {
  switch (req.method) {
    case 'initialize':
      return rpcResult(req.id, initializeResult(req.params?.protocolVersion))
    case 'ping':
      return rpcResult(req.id, {})
    case 'tools/list':
      return rpcResult(req.id, listResult(person.access))
    case 'tools/call':
      return rpcResult(req.id, await callTool(person, req.params?.name, req.params?.arguments))
    default:
      return rpcError(req.id, -32601, `Method not found: ${req.method}`)
  }
}

Deno.serve(async (request) => {
  // No server-to-Grok stream and no sessions. GET (with a valid key) lists the actions; an MCP client's GET for a stream gets 405, as the MCP spec asks.
  if (request.method === 'GET' && wantsEventStream(request.headers.get('Accept'))) return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } })
  if (request.method !== 'POST' && request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } })

  // The header must be exactly "Bearer mpsg_<64 hex>", and that key must be live in grok_tool_access.
  const key = bearerKey(request.headers.get('Authorization'))
  const person = key ? await findPerson(key).catch(() => null) : null
  if (!person) return json(401, rpcError(null, -32001, 'This MPS-HQ key is not on. Make a new one in MPS-HQ → Settings → Grok and paste it into Grok.'))

  if (request.method === 'GET') return json(200, describeActions(person.access))

  const body = await request.json().catch(() => undefined)
  const req = readRpc(body)
  if (!req) return json(400, rpcError(null, -32600, 'Send one JSON-RPC 2.0 message.'))
  if (isNotification(req)) return new Response(null, { status: 202 })
  return json(200, await answer(req, person))
})
