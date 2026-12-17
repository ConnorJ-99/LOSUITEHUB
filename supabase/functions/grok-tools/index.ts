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
// upload_document checks the file as the person, then puts the bytes in the
// private loan-files bucket with the service key (the Storage API has no
// "as this person" without their login) and records it as the person.
//
// Secrets: none to add. SUPABASE_DB_URL, SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.

import postgres from 'npm:postgres@3.4.5'
import {
  bearerKey,
  changeReason,
  checkClient,
  checkCondition,
  checkLoanChanges,
  checkMilestones,
  checkNote,
  checkPartner,
  checkPartnerLink,
  checkStage,
  checkTask,
  checkUpload,
  describeActions,
  gateTool,
  initializeResult,
  isId,
  isNotification,
  listResult,
  PARTNER_KINDS,
  PARTNER_ROLES,
  PERSON_ONLY_MILESTONES,
  readRpc,
  renamedFile,
  rpcError,
  rpcResult,
  storagePathFor,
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
           a.can_read, a.can_tasks, a.can_notes, a.can_stage, a.can_loan_details, a.can_documents, a.can_clients,
           a.can_partners, a.can_milestones, a.can_conditions, a.can_upload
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
    access: {
      read: r.can_read, tasks: r.can_tasks, notes: r.can_notes, stage: r.can_stage, loanDetails: r.can_loan_details, documents: r.can_documents, clients: r.can_clients,
      partners: r.can_partners, milestones: r.can_milestones, conditions: r.can_conditions, upload: r.can_upload,
    },
  }
}

type Tx = postgres.TransactionSql
interface Done {
  text: string
  loanId?: string | null
  /** Lines for the loan change log (changes the database triggers don't log themselves). */
  log?: Log | Log[]
}
interface Log {
  field: string
  oldValue?: string | null
  newValue: string
}
/** What a call did outside the database, to undo if the transaction fails. */
interface Ctx {
  uploadedPath: string | null
}

// ---------------------------------------------------------------------------
// The loan-files bucket (Storage API, service key; paths are checked as the person first)
// ---------------------------------------------------------------------------

const STORAGE = `${Deno.env.get('SUPABASE_URL')}/storage/v1/object`
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const storageHeaders = { Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY }

async function putFile(path: string, bytes: Uint8Array<ArrayBuffer>, contentType: string) {
  const r = await fetch(`${STORAGE}/loan-files/${path}`, { method: 'POST', headers: { ...storageHeaders, 'Content-Type': contentType, 'x-upsert': 'false' }, body: bytes })
  if (!r.ok) {
    console.error('grok-tools upload', r.status, await r.text().catch(() => ''))
    refuse('The file could not be saved just now. Nothing was changed.')
  }
}

/** Takes back a file this call just put in the bucket, when its record wasn't saved (as the app does). */
async function takeBackFile(path: string) {
  await fetch(`${STORAGE}/loan-files`, { method: 'DELETE', headers: { ...storageHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [path] }) }).catch((e) =>
    console.error('grok-tools take back upload', e),
  )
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

async function runTool(tx: Tx, tool: string, args: Record<string, unknown>, today: string, person: Person, company: CompanyCheck | null, ctx: Ctx): Promise<Done> {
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
        select id, organization_id, stage, purpose, mortgage_type, occupancy, loan_amount, purchase_price, note_rate, term_months, program_name,
               lender_name, lender_loan_number, arive_loan_number, contract_date::text, option_end_date::text, closing_date::text, funding_date::text,
               next_action, stage_changed_at::date::text as in_stage_since
        from public.loans where id = ${args.loanId as string}`
      if (!loan) refuse(NOT_FOUND)
      const { organization_id: org, ...loanFacts } = loan
      const [borrowers, tasks, notes, conditions, documents, team, steps] = await Promise.all([
        tx`select trim(c.first_name || ' ' || c.last_name) as name, lb.role from public.loan_borrowers lb join public.contacts c on c.id = lb.contact_id where lb.loan_id = ${loan.id} order by (lb.role <> 'primary')`,
        tx`select id, title, due_on::text from public.tasks where loan_id = ${loan.id} and completed_at is null order by due_on nulls last, created_at`,
        tx`select kind, body, created_at::date::text as written_on from public.notes where loan_id = ${loan.id} order by created_at desc limit 10`,
        tx`select c.id, c.body, c.status, c.party, c.due_on::text, c.notes, exists (select 1 from public.document_requests r where r.condition_id = c.id) as has_document_slot
           from public.loan_conditions c where c.loan_id = ${loan.id} order by c.position, c.created_at`,
        tx`select d.id, d.file_name, d.kind, r.condition_id from public.loan_documents d left join public.document_requests r on r.id = d.document_request_id
           where d.loan_id = ${loan.id} order by d.created_at desc limit 100`,
        tx`select t.role, t.partner_id as "partnerId", coalesce(nullif(trim(t.name), ''), nullif(trim(pr.full_name), ''), pr.email) as name, t.company, t.email, t.phone,
                  p.license_number as "licenseNumber", p.office_address as "officeAddress", (t.profile_id is not null) as "onOurTeam"
           from public.loan_team_members t left join public.partners p on p.id = t.partner_id left join public.profiles pr on pr.id = t.profile_id
           where t.loan_id = ${loan.id} order by t.role`,
        tx`select st.key as step, st.name, st.milestone, ls.status, ls.done_on::text as "doneOn", ls.partner_notified_at as "partnerNotifiedAt"
           from public.step_templates st left join public.loan_steps ls on ls.loan_id = ${loan.id} and ls.step_key = st.key
           where st.organization_id = ${org} and st.active and (st.purposes is null or ${loan.purpose}::public.loan_purpose = any(st.purposes))
           order by st.step_group, st.sort_order`,
      ])
      return { text: JSON.stringify({ loan: loanFacts, borrowers, team, steps, openTasks: tasks, latestNotes: notes, conditions, documents }), loanId: loan.id }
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
      // The file's first facts, as the person, through the loan's own columns (its trigger logs the ones it watches).
      const facts: Record<string, string | number> = {}
      if (v.loanType) facts.mortgage_type = v.loanType
      if (v.purchasePrice != null) facts.purchase_price = v.purchasePrice
      if (v.loanAmount != null) facts.loan_amount = v.loanAmount
      if (v.stage !== 'lead') facts.stage = v.stage
      if (Object.keys(facts).length) await tx`update public.loans set ${tx(facts)} where id = ${made.loan_id}`
      if (v.note) {
        await tx`insert into public.notes (organization_id, contact_id, loan_id, kind, body)
                 values (${person.organizationId}::uuid, ${link.contact_id}::uuid, ${made.loan_id}::uuid, 'note'::public.note_kind, ${v.note}::text)`
      }
      const added = [v.loanType, v.purchasePrice != null && `price ${v.purchasePrice}`, v.loanAmount != null && `loan ${v.loanAmount}`, v.note && 'a first note'].filter(Boolean)
      return {
        text:
          `Added ${name} as a new file (${v.purpose}) in ${v.stage}, assigned to you${priorLoanId ? ' and linked to their earlier loan' : ''}${added.length ? `, with ${added.join(', ')}` : ''}. ` +
          `Nothing was sent to them. loanId ${made.loan_id}, contactId ${link?.contact_id ?? v.existingContactId}.`,
        loanId: made.loan_id,
        log: { field: 'grok_client_added', newValue: `${name} (${v.purpose}, ${v.stage})${v.existingContactId ? ', person already in MPS-HQ' : ''}` },
      }
    }

    // ---- Realtors and deal contacts ----

    case 'list_partners': {
      const search = typeof args.search === 'string' ? args.search.trim().slice(0, 80) : ''
      const kind = PARTNER_KINDS.find((k) => k === args.kind) ?? ''
      const like = '%' + search.replace(/[%_\\]/g, '\\$&') + '%'
      const rows = await tx`
        select id as "partnerId", kind, name, company, email, phone, license_number as "licenseNumber", office_address as "officeAddress",
          (select count(*)::int from public.loan_team_members t where t.partner_id = p.id) as files
        from public.partners p
        where p.organization_id = ${person.organizationId}
          and (${kind}::text = '' or p.kind::text = ${kind}::text)
          and (${search}::text = '' or p.name ilike ${like} or p.company ilike ${like} or p.email ilike ${like})
        order by lower(p.name)
        limit 60`
      return { text: rows.length ? JSON.stringify({ partners: rows, shown: rows.length, note: rows.length === 60 ? 'Only the first 60; narrow the search.' : undefined }) : 'No partners match.' }
    }

    case 'add_partner': {
      const c = checkPartner(args, 'add')
      if (!c.ok) return refuse(c.error)
      const f = c.value.fields
      const same = await tx`
        select id as "partnerId", kind, name, company, email, phone from public.partners
        where organization_id = ${person.organizationId}
          and ((${f.email ?? null}::text is not null and email_key = ${f.email ?? null}::text) or (${f.phone10 ?? null}::text is not null and phone_digits = ${f.phone10 ?? null}::text))
        limit 5`
      if (same.length) refuse(`Already in Partners (same email or phone), so nothing was added: ${JSON.stringify(same)}. Use update_partner to change their details.`)
      const [row] = await tx`
        insert into public.partners (organization_id, kind, name, company, email, phone, license_number, office_address, added_from)
        values (${person.organizationId}::uuid, ${f.kind!}::public.partner_kind, ${f.name!}::text, ${f.company ?? null}::text, ${f.email ?? null}::text,
                ${f.phone ?? null}::text, ${f.licenseNumber ?? null}::text, ${f.officeAddress ?? null}::text, 'manual')
        returning id`
      return { text: `Added ${f.name} (${f.kind}) to Partners. Nothing was sent to them. partnerId ${row.id}.` }
    }

    case 'update_partner': {
      const c = checkPartner(args, 'update')
      if (!c.ok) return refuse(c.error)
      const f = c.value.fields
      const [before] = await tx`select id, name, company, email, phone, license_number, office_address from public.partners where id = ${c.value.partnerId!} and organization_id = ${person.organizationId}`
      if (!before) refuse('No partner with that id. Use list_partners for the partnerId.')
      if (f.email) {
        const [other] = await tx`select id, name from public.partners where organization_id = ${person.organizationId} and email_key = ${f.email} and id <> ${before.id}`
        if (other) refuse(`${other.name} (partnerId ${other.id}) already has that email, so nothing was changed. One person, one record.`)
      }
      const set: Record<string, string> = {}
      if (f.name) set.name = f.name
      if (f.company) set.company = f.company
      if (f.email) set.email = f.email
      if (f.phone) set.phone = f.phone
      if (f.licenseNumber) set.license_number = f.licenseNumber
      if (f.officeAddress) set.office_address = f.officeAddress
      // Column names come only from the fields above. The database copies the new details onto every file the partner is on.
      const [row] = await tx`update public.partners set ${tx(set)} where id = ${before.id} returning id`
      if (!row) refuse("This login can't change partners.")
      const was = Object.keys(set).map((k) => `${k}: ${before[k] ?? '(blank)'} → ${set[k]}`).join('; ')
      return { text: `Updated ${before.name}: ${was}.` }
    }

    case 'link_partner_to_file': {
      const c = checkPartnerLink(args)
      if (!c.ok) return refuse(c.error)
      const { loanId, partnerId, role, replace } = c.value
      const [loan] = await tx`select id, organization_id from public.loans where id = ${loanId}`
      if (!loan) refuse(NOT_FOUND)
      const [partner] = await tx`select id, kind::text as kind, name from public.partners where id = ${partnerId} and organization_id = ${loan.organization_id}`
      if (!partner) refuse('No partner with that id. Use list_partners for the partnerId.')
      if (partner.kind !== PARTNER_ROLES[role]) refuse(`${partner.name} is a ${partner.kind} partner; the ${role} must be a ${PARTNER_ROLES[role]} partner.`)
      const [current] = await tx`select id, partner_id, coalesce(nullif(trim(name), ''), 'a team member') as name from public.loan_team_members where loan_id = ${loan.id} and role = ${role}::public.team_role`
      if (current?.partner_id === partner.id) return { text: `${partner.name} is already the ${role} on this file.`, loanId: loan.id }
      if (current && !replace) refuse(`${current.name} is already the ${role} on this file, so nothing changed. To put ${partner.name} in their place, call again with replace: true.`)
      // The database fills the name, company, email and phone from the partner.
      if (current) {
        await tx`update public.loan_team_members set partner_id = ${partner.id}, profile_id = null, name = ${partner.name} where id = ${current.id}`
      } else {
        await tx`insert into public.loan_team_members (organization_id, loan_id, role, partner_id, name)
                 values (${loan.organization_id}::uuid, ${loan.id}::uuid, ${role}::public.team_role, ${partner.id}::uuid, ${partner.name}::text)`
      }
      return {
        text: `${partner.name} is now the ${role} on this file${current ? ` (in place of ${current.name})` : ''}. Nothing was sent to them.`,
        loanId: loan.id,
        log: { field: `grok_team_${role}`, oldValue: current?.name ?? null, newValue: partner.name },
      }
    }

    // ---- Milestones and dates ----

    case 'update_milestones': {
      const c = checkMilestones(args, today)
      if (!c.ok) return refuse(c.error)
      const { loanId, dates, steps } = c.value
      const [loan] = await tx`select id, organization_id, stage::text as stage, contract_date::text, option_end_date::text, closing_date::text from public.loans where id = ${loanId}`
      if (!loan) refuse(NOT_FOUND)
      const logs: Log[] = []
      const said: string[] = []
      if (Object.keys(dates).length) {
        // Column names come only from LOAN_DATES. The loan's trigger logs closing_date; the others are logged here.
        const [row] = await tx`update public.loans set ${tx(dates as Record<string, string>)} where id = ${loan.id} returning id`
        if (!row) refuse("This login can't change that file.")
        for (const [field, value] of Object.entries(dates)) {
          said.push(`${field} ${value}`)
          if (field !== 'closing_date' && loan[field] !== value) logs.push({ field: `grok_${field}`, oldValue: loan[field], newValue: value })
        }
      }
      if (steps.length) {
        const templates = await tx`
          select key, name, milestone::text as milestone from public.step_templates
          where organization_id = ${loan.organization_id} and active and key = any(${steps.map((s) => s.step)}::text[])`
        for (const s of steps) {
          const t = templates.find((x) => x.key === s.step)
          if (!t) return refuse(`No step "${s.step}". get_file lists the steps by key.`)
          if (t.milestone && (PERSON_ONLY_MILESTONES as readonly string[]).includes(t.milestone)) refuse(`${t.name} is marked by a person in MPS-HQ.`)
          const [was] = await tx`select status::text as status, done_on::text as done_on, partner_notified_at from public.loan_steps where loan_id = ${loan.id} and step_key = ${t.key}`
          const doneOn = s.doneOn ?? (was?.status === 'done' && was.done_on ? was.done_on : today)
          const [row] = await tx`
            insert into public.loan_steps as ls (loan_id, organization_id, step_key, status, done_on, partner_notified_at)
            values (${loan.id}::uuid, ${loan.organization_id}::uuid, ${t.key}::text, 'done', ${doneOn}::date, case when ${s.partnerNotified}::boolean then now() end)
            on conflict (loan_id, step_key) do update set status = 'done', done_on = excluded.done_on,
              partner_notified_at = case when ${s.partnerNotified}::boolean is null then ls.partner_notified_at
                                         when ${s.partnerNotified}::boolean then coalesce(ls.partner_notified_at, now()) end
            returning partner_notified_at`
          // Reaching a milestone moves the file's stage forward in the database, as marking the step in MPS-HQ does.
          if (t.milestone) {
            await tx`insert into public.loan_milestones (loan_id, organization_id, milestone, reached_on)
                     values (${loan.id}::uuid, ${loan.organization_id}::uuid, ${t.milestone}::public.loan_milestone, ${doneOn}::date)
                     on conflict (loan_id, milestone) do update set reached_on = excluded.reached_on`
          }
          const notified = row.partner_notified_at ? ', partners notified' : ''
          said.push(`${t.name} done ${doneOn}${notified}`)
          const before = was ? `${was.status} ${was.done_on ?? ''}${was.partner_notified_at ? ', partners notified' : ''}`.trim() : null
          const after = `done ${doneOn}${notified}`
          if (before !== after) logs.push({ field: `grok_step_${t.key}`, oldValue: before, newValue: after })
        }
      }
      const [now] = await tx`select stage::text as stage from public.loans where id = ${loan.id}`
      return {
        text: `Saved: ${said.join('; ')}.${now.stage !== loan.stage ? ` The file moved from ${loan.stage} to ${now.stage}.` : ''} Nothing was sent to anyone.`,
        loanId: loan.id,
        log: logs,
      }
    }

    // ---- Conditions ----

    case 'add_condition': {
      const c = checkCondition(args, 'add', today)
      if (!c.ok) return refuse(c.error)
      const f = c.value.fields
      const [row] = await tx`
        insert into public.loan_conditions (organization_id, loan_id, body, party, due_on, notes, position)
        select l.organization_id, l.id, ${f.body!}::text, ${f.party ?? 'borrower'}::public.condition_party, ${f.dueOn ?? null}::date, ${f.notes ?? null}::text,
               coalesce((select max(c.position) + 1 from public.loan_conditions c where c.loan_id = l.id), 0)
        from public.loans l where l.id = ${c.value.id}
        returning id`
      if (!row) refuse(NOT_FOUND)
      return {
        text: `Condition added (outstanding, ${f.party ?? 'borrower'}): "${f.body!.slice(0, 80)}". It isn't shown in MyHome. conditionId ${row.id}.`,
        loanId: c.value.id,
        log: { field: 'grok_condition_added', newValue: f.body!.slice(0, 200) },
      }
    }

    case 'update_condition':
    case 'clear_condition': {
      const c = tool === 'clear_condition' ? (isId(args.conditionId) ? { ok: true as const, value: { id: args.conditionId, fields: { status: 'cleared' as const } } } : null) : checkCondition(args, 'update', today)
      if (!c) return refuse('Give the conditionId from get_file.')
      if (!c.ok) return refuse(c.error)
      const f = c.value.fields
      const [before] = await tx`select id, loan_id, body, status::text as status from public.loan_conditions where id = ${c.value.id}`
      if (!before) refuse('No condition with that id that this login can see. get_file lists them.')
      if (tool === 'clear_condition' && before.status === 'cleared') return { text: 'Already cleared.', loanId: before.loan_id }
      const set: Record<string, string> = {}
      if (f.body) set.body = f.body
      if (f.party) set.party = f.party
      if (f.status) set.status = f.status
      if (f.dueOn) set.due_on = f.dueOn
      if (f.notes) set.notes = f.notes
      // Column names come only from the fields above; the database records the condition's history itself.
      const [row] = await tx`update public.loan_conditions set ${tx(set)} where id = ${before.id} returning id`
      if (!row) refuse("This login can't change that condition.")
      const label = String(before.body).slice(0, 80)
      return {
        text: f.status === 'cleared' && tool === 'clear_condition' ? `Cleared: "${label}". It stays on the file.` : `Updated "${label}": ${Object.entries(set).map(([k, v]) => `${k} = ${String(v).slice(0, 80)}`).join(', ')}.`,
        loanId: before.loan_id,
        log: { field: f.status ? 'grok_condition_status' : 'grok_condition_changed', oldValue: f.status ? before.status : label, newValue: f.status ?? Object.keys(set).join(', ') },
      }
    }

    // ---- Uploads ----

    case 'upload_document': {
      const c = checkUpload(args)
      if (!c.ok) return refuse(c.error)
      const u = c.value
      const [loan] = await tx`select id, organization_id from public.loans where id = ${u.loanId}`
      if (!loan) refuse(NOT_FOUND)
      let slotId: string | null = null
      let under = ''
      if (u.conditionId) {
        const [cond] = await tx`select id, body from public.loan_conditions where id = ${u.conditionId} and loan_id = ${loan.id}`
        if (!cond) refuse('No condition with that id on the same file.')
        const [slot] = await tx`select id from public.document_requests where condition_id = ${cond.id} and loan_id = ${loan.id} order by requested_at limit 1`
        if (!slot) refuse('That condition has no document slot yet, so nothing was saved. Upload without conditionId, or ask the loan officer to add a slot in MPS-HQ.')
        slotId = slot.id
        under = ` under the condition "${String(cond.body).slice(0, 80)}"`
      }
      const path = storagePathFor(loan.organization_id, loan.id, u.fileName, crypto.randomUUID())
      await putFile(path, u.bytes, u.contentType)
      ctx.uploadedPath = path
      const [row] = await tx`
        insert into public.loan_documents (organization_id, loan_id, kind, file_name, storage_path, content_type, size_bytes, document_request_id)
        values (${loan.organization_id}::uuid, ${loan.id}::uuid, ${u.kind}::public.document_kind, ${u.fileName}::text, ${path}::text,
                ${u.contentType}::text, ${u.bytes.length}::bigint, ${slotId}::uuid)
        returning id`
      return {
        text: `Saved "${u.fileName}" (${Math.max(1, Math.round(u.bytes.length / 1024))} KB, ${u.kind}) to the file${under}. It isn't shared in MyHome. documentId ${row.id}.`,
        loanId: loan.id,
        log: { field: 'grok_document_uploaded', newValue: `${u.fileName}${under}`.slice(0, 200) },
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
  const ctx: Ctx = { uploadedPath: null }
  try {
    done = await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${claims}, true), set_config('request.jwt.claim.sub', ${person.userId}, true),
                      set_config('request.jwt.claim.role', 'authenticated', true), set_config('mps.change_reason', ${reason}, true)`
      await tx`set local statement_timeout = '15s'`
      const company = tool.name === 'create_client' ? await companyCheck(tx, person.organizationId, args) : null
      await tx`set local role authenticated`
      const out = await runTool(tx, tool.name, args, today, person, company, ctx)
      await tx`reset role`
      for (const log of out.log && out.loanId ? [out.log].flat() : []) {
        await tx`insert into public.loan_change_log (organization_id, loan_id, field, old_value, new_value, changed_by, reason)
                 select l.organization_id, l.id, ${log.field}::text, ${log.oldValue ?? null}::text, ${log.newValue}::text, ${person.userId}::uuid, ${reason}::text
                 from public.loans l where l.id = ${out.loanId!}`
      }
      return out
    })
  } catch (e) {
    // A file put in the bucket by a call that didn't finish leaves no trace.
    if (ctx.uploadedPath) await takeBackFile(ctx.uploadedPath)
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
