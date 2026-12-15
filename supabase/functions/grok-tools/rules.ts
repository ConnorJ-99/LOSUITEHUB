// Pure rules for the grok-tools Edge Function: the MCP messages, the tool list,
// which switch each tool needs, and the checks on what Grok sends. No imports,
// so `npm run function:paste -- grok-tools` can inline it. Tested in
// rules.test.ts.

export type Permission = 'read' | 'tasks' | 'notes' | 'stage' | 'loanDetails' | 'documents' | 'clients'
export type Access = Record<Permission, boolean>

export const PERMISSIONS: readonly Permission[] = ['read', 'tasks', 'notes', 'stage', 'loanDetails', 'documents', 'clients']

// ---------------------------------------------------------------------------
// The key
// ---------------------------------------------------------------------------

/** The personal key from an `Authorization: Bearer mpsg_…` header, or null. */
export function bearerKey(header: string | null | undefined): string | null {
  const m = /^Bearer\s+mpsg_([0-9a-f]{64})\s*$/i.exec(header ?? '')
  return m ? `mpsg_${m[1].toLowerCase()}` : null
}

// ---------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------

type Schema = { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean }
export interface ToolDef {
  name: string
  permission: Permission
  title: string
  description: string
  inputSchema: Schema
}

const id = (what: string) => ({ type: 'string', description: `The ${what} id (from list_files or get_file).` })

/** The stages Grok may move a file to. Closed, Lost and Nurture each need a person in MPS-HQ. */
export const MOVABLE_STAGES = ['lead', 'contacted', 'pre_qualified', 'pre_approved', 'home_search', 'under_contract', 'processing', 'underwriting', 'clear_to_close'] as const
export type MovableStage = (typeof MOVABLE_STAGES)[number]

/** Loan fields Grok may change, with their kind. Every one is in the loan change log. */
export const LOAN_FIELDS = {
  loan_amount: 'money',
  purchase_price: 'money',
  note_rate: 'rate',
  term_months: 'term',
  program_name: 'text',
  lender_name: 'text',
  lender_loan_number: 'text',
  arive_loan_number: 'text',
  next_action: 'text',
} as const
export type LoanField = keyof typeof LOAN_FIELDS

/** Loan purposes a new file can start with (the same list as New Lead). */
export const CLIENT_PURPOSES = ['purchase', 'refinance_rate_term', 'refinance_cash_out', 'heloc', 'heloan'] as const
export type ClientPurpose = (typeof CLIENT_PURPOSES)[number]

export const TOOLS: readonly ToolDef[] = [
  {
    name: 'list_files',
    permission: 'read',
    title: 'List pipeline files',
    description: 'Lists the loan files this MPS-HQ login can see (active ones unless includeClosed), newest stage change first, with borrower names, stage, purpose, loan amount, next action and open tasks. Filter by borrower name or stage.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Part of a borrower name.' },
        stage: { type: 'string', description: 'Only this stage, e.g. processing.' },
        includeClosed: { type: 'boolean', description: 'Also list closed and lost files.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_file',
    permission: 'read',
    title: 'Open one file',
    description: "One loan file: its main facts, borrowers, open tasks, latest notes, conditions and documents (with ids for the other tools).",
    inputSchema: { type: 'object', properties: { loanId: id('loan') }, required: ['loanId'], additionalProperties: false },
  },
  {
    name: 'create_task',
    permission: 'tasks',
    title: 'Create a task',
    description: 'Adds a task to a loan file, assigned to this login. Optional due date (YYYY-MM-DD).',
    inputSchema: {
      type: 'object',
      properties: { loanId: id('loan'), title: { type: 'string', maxLength: 200 }, dueOn: { type: 'string', description: 'YYYY-MM-DD' } },
      required: ['loanId', 'title'],
      additionalProperties: false,
    },
  },
  {
    name: 'complete_task',
    permission: 'tasks',
    title: 'Complete a task',
    description: 'Marks an open task done.',
    inputSchema: { type: 'object', properties: { taskId: id('task') }, required: ['taskId'], additionalProperties: false },
  },
  {
    name: 'add_note',
    permission: 'notes',
    title: 'Add a note',
    description: "Adds a note to a loan file (on the primary borrower, tagged with the loan), marked as from Grok. Never put a Social Security number in a note.",
    inputSchema: { type: 'object', properties: { loanId: id('loan'), body: { type: 'string', maxLength: 4000 } }, required: ['loanId', 'body'], additionalProperties: false },
  },
  {
    name: 'move_stage',
    permission: 'stage',
    title: "Move a file's stage",
    description: `Moves an active file to another stage: ${MOVABLE_STAGES.join(', ')}. Closing, Lost and Nurture are done by a person in MPS-HQ.`,
    inputSchema: {
      type: 'object',
      properties: { loanId: id('loan'), stage: { type: 'string', enum: [...MOVABLE_STAGES] } },
      required: ['loanId', 'stage'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_loan_details',
    permission: 'loanDetails',
    title: 'Edit loan details',
    description: `Changes one or more of these loan fields: ${Object.keys(LOAN_FIELDS).join(', ')}. Money in dollars, note_rate in percent (6.875), term_months in months. Each change goes in the loan change log.`,
    inputSchema: {
      type: 'object',
      properties: {
        loanId: id('loan'),
        changes: {
          type: 'object',
          properties: Object.fromEntries(Object.entries(LOAN_FIELDS).map(([k, kind]) => [k, { type: kind === 'text' ? 'string' : 'number' }])),
          additionalProperties: false,
        },
      },
      required: ['loanId', 'changes'],
      additionalProperties: false,
    },
  },
  {
    name: 'rename_document',
    permission: 'documents',
    title: 'Rename a document',
    description: "Renames a document on a loan file. Its file type (.pdf etc.) is kept.",
    inputSchema: { type: 'object', properties: { documentId: id('document'), name: { type: 'string', maxLength: 150 } }, required: ['documentId', 'name'], additionalProperties: false },
  },
  {
    name: 'move_document',
    permission: 'documents',
    title: 'Move a document to a condition',
    description: 'Files a document under another condition on the same loan. The condition must already have a document slot (as listed by get_file).',
    inputSchema: { type: 'object', properties: { documentId: id('document'), conditionId: id('condition') }, required: ['documentId', 'conditionId'], additionalProperties: false },
  },
  {
    name: 'create_client',
    permission: 'clients',
    title: 'Add a new client',
    description:
      "Adds a new lead file in the Lead stage, assigned to this login, the way New Lead does in MPS-HQ: first and last name plus an email or phone. Nothing is sent to the borrower. One person, one record: if someone in MPS-HQ already has that email or phone, nothing is added and you get their contactId and files. To start a new loan for that same person (a repeat or refi client with no open file), call again with only existingContactId (and purpose). Never put a Social Security number in any field.",
    inputSchema: {
      type: 'object',
      properties: {
        firstName: { type: 'string', maxLength: 60 },
        lastName: { type: 'string', maxLength: 60 },
        email: { type: 'string', maxLength: 254 },
        phone: { type: 'string', description: 'US phone, 10 digits.' },
        purpose: { type: 'string', enum: [...CLIENT_PURPOSES], description: 'Defaults to purchase.' },
        referralSource: { type: 'string', maxLength: 120, description: "Who sent them, e.g. a realtor's name." },
        existingContactId: { type: 'string', description: 'Only to add a new file for a person already in MPS-HQ (the contactId create_client gave back).' },
      },
      additionalProperties: false,
    },
  },
]

export const toolsFor = (access: Access) => TOOLS.filter((t) => access[t.permission])
export const findTool = (name: unknown) => TOOLS.find((t) => t.name === name) ?? null

/** Words for Grok when a switch is off. */
export const PERMISSION_LABEL: Record<Permission, string> = {
  read: 'Read pipeline and files',
  tasks: 'Create and complete tasks',
  notes: 'Add notes',
  stage: "Move a file's stage",
  loanDetails: 'Edit loan details',
  documents: 'Organize documents',
  clients: 'Add new clients',
}

// ---------------------------------------------------------------------------
// Checks on what Grok sends
// ---------------------------------------------------------------------------

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string }
const bad = (error: string): { ok: false; error: string } => ({ ok: false, error })

export const SSN_REFUSED = 'Refused: MPS-HQ never stores Social Security numbers. Leave the number out.'

/** True when the text looks like it holds a Social Security number. */
export function hasSsn(text: string): boolean {
  if (/\b\d{3}[-\s.]\d{2}[-\s.]\d{4}\b/.test(text)) return true
  // Nine digits in a row next to a word that names it.
  return /\b(ssn|ss#|social\s*security|soc\s*sec)\b/i.test(text) && /\d{9}|\d{3}\D{1,3}\d{2}\D{1,3}\d{4}/.test(text)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

const cleanText = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  // Drop control characters, keeping tabs and line breaks.
  const t = [...v].filter((ch) => { const c = ch.charCodeAt(0); return c === 9 || c === 10 || c === 13 || (c >= 32 && c !== 127) }).join('').trim()
  return t.length > 0 && t.length <= max ? t : null
}

/** A real calendar date YYYY-MM-DD within 5 years either way of today. */
export function checkDate(v: unknown, today: string): Checked<string> {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return bad('Give the due date as YYYY-MM-DD.')
  const d = new Date(`${v}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return bad('That due date is not a real date.')
  const years = Math.abs(d.getTime() - new Date(`${today}T00:00:00Z`).getTime()) / (365.25 * 864e5)
  return years > 5 ? bad('That due date is too far away.') : { ok: true, value: v }
}

export function checkTask(args: Record<string, unknown>, today: string): Checked<{ loanId: string; title: string; dueOn: string | null }> {
  if (!isId(args.loanId)) return bad('Give the loanId from list_files.')
  const title = cleanText(args.title, 200)
  if (!title) return bad('Give the task a title of up to 200 characters.')
  if (hasSsn(title)) return bad(SSN_REFUSED)
  if (args.dueOn == null || args.dueOn === '') return { ok: true, value: { loanId: args.loanId, title, dueOn: null } }
  const due = checkDate(args.dueOn, today)
  return due.ok ? { ok: true, value: { loanId: args.loanId, title, dueOn: due.value } } : due
}

export const NOTE_PREFIX = 'From Grok: '

export function checkNote(args: Record<string, unknown>): Checked<{ loanId: string; body: string }> {
  if (!isId(args.loanId)) return bad('Give the loanId from list_files.')
  const body = cleanText(args.body, 4000)
  if (!body) return bad('Write the note (up to 4,000 characters).')
  if (hasSsn(body)) return bad(SSN_REFUSED)
  return { ok: true, value: { loanId: args.loanId, body: NOTE_PREFIX + body } }
}

export function checkStage(args: Record<string, unknown>): Checked<{ loanId: string; stage: MovableStage }> {
  if (!isId(args.loanId)) return bad('Give the loanId from list_files.')
  const stage = MOVABLE_STAGES.find((s) => s === args.stage)
  if (!stage) return bad(`Pick one of: ${MOVABLE_STAGES.join(', ')}. Closing, Lost and Nurture are done by a person in MPS-HQ.`)
  return { ok: true, value: { loanId: args.loanId, stage } }
}

export function checkLoanChanges(args: Record<string, unknown>): Checked<{ loanId: string; changes: Partial<Record<LoanField, string | number>> }> {
  if (!isId(args.loanId)) return bad('Give the loanId from list_files.')
  const raw = args.changes
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('Give the changes as fields and values.')
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length === 0) return bad('Nothing to change.')
  const changes: Partial<Record<LoanField, string | number>> = {}
  for (const [field, value] of entries) {
    if (!(field in LOAN_FIELDS)) return bad(`${field} can't be changed from Grok. Fields allowed: ${Object.keys(LOAN_FIELDS).join(', ')}.`)
    const kind = LOAN_FIELDS[field as LoanField]
    if (kind === 'text') {
      const t = cleanText(value, field === 'next_action' ? 300 : 120)
      if (!t) return bad(`${field} needs words (up to ${field === 'next_action' ? 300 : 120} characters).`)
      if (hasSsn(t)) return bad(SSN_REFUSED)
      changes[field as LoanField] = t
      continue
    }
    const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(/[$,%\s]/g, '')) : NaN
    if (!Number.isFinite(n)) return bad(`${field} needs a number.`)
    if (kind === 'money' && (n < 1000 || n > 100_000_000)) return bad(`${field} should be in dollars, between $1,000 and $100,000,000.`)
    if (kind === 'rate' && (n <= 0 || n > 20)) return bad('note_rate is a percent, e.g. 6.875.')
    if (kind === 'term' && (!Number.isInteger(n) || n < 12 || n > 480)) return bad('term_months is whole months, 12 to 480 (360 = 30 years).')
    changes[field as LoanField] = kind === 'money' ? Math.round(n * 100) / 100 : n
  }
  return { ok: true, value: { loanId: args.loanId, changes } }
}

export interface NewClient {
  /** Set when adding a new file for someone already in MPS-HQ; then the name, email and phone are theirs already. */
  existingContactId: string | null
  firstName: string
  lastName: string
  /** Lower case, or null. */
  email: string | null
  /** Shown as (214) 555-0100, or null. */
  phone: string | null
  /** The 10 digits, for the one-person-one-record check, or null. */
  phone10: string | null
  purpose: ClientPurpose
  referralSource: string | null
}

/** A new client from Grok: what New Lead asks for (first and last name, and an email or phone), checked. */
export function checkClient(args: Record<string, unknown>): Checked<NewClient> {
  const purpose = args.purpose == null || args.purpose === '' ? 'purchase' : CLIENT_PURPOSES.find((p) => p === args.purpose)
  if (!purpose) return bad(`purpose is one of: ${CLIENT_PURPOSES.join(', ')}.`)
  let referralSource: string | null = null
  if (args.referralSource != null && args.referralSource !== '') {
    referralSource = cleanText(args.referralSource, 120)
    if (!referralSource) return bad('referralSource is up to 120 characters.')
    if (hasSsn(referralSource)) return bad(SSN_REFUSED)
  }
  const none = { firstName: '', lastName: '', email: null, phone: null, phone10: null, purpose, referralSource }
  if (args.existingContactId != null && args.existingContactId !== '') {
    if (!isId(args.existingContactId)) return bad('Give the existingContactId create_client gave back.')
    return { ok: true, value: { ...none, existingContactId: args.existingContactId } }
  }
  const firstName = cleanText(args.firstName, 60)
  const lastName = cleanText(args.lastName, 60)
  if (!firstName || !lastName) return bad('Give a first and last name (up to 60 characters each).')
  if (hasSsn(`${firstName} ${lastName}`)) return bad(SSN_REFUSED)
  if (/[\r\n\t]|\d{3}/.test(firstName + lastName)) return bad('A name is words on one line, without numbers.')
  let email: string | null = null
  if (args.email != null && args.email !== '') {
    const e = (cleanText(args.email, 254) ?? '').toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return bad('That email does not look right.')
    email = e
  }
  let phone: string | null = null
  let phone10: string | null = null
  if (args.phone != null && args.phone !== '') {
    const raw = typeof args.phone === 'string' || typeof args.phone === 'number' ? String(args.phone) : ''
    const digits = raw.replace(/\D/g, '')
    const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
    if (ten.length !== 10 || /[a-z]/i.test(raw)) return bad('Give a US phone number with 10 digits.')
    phone10 = ten
    phone = `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`
  }
  if (!email && !phone) return bad('Give an email or a phone number, as New Lead asks.')
  return { ok: true, value: { ...none, existingContactId: null, firstName, lastName, email, phone, phone10 } }
}

/** The new name keeps the old file's type (.pdf etc.). */
export function renamedFile(oldName: string, wanted: unknown): Checked<string> {
  const name = cleanText(wanted, 150)
  if (!name) return bad('Give the new name (up to 150 characters).')
  if (/[\\/:*?"<>|]/.test(name)) return bad('A file name cannot have \\ / : * ? " < > |')
  if (hasSsn(name)) return bad(SSN_REFUSED)
  const ext = /\.[a-z0-9]{1,6}$/i.exec(oldName)?.[0] ?? ''
  const base = ext && name.toLowerCase().endsWith(ext.toLowerCase()) ? name.slice(0, -ext.length).trim() : name
  if (!base) return bad('Give the new name (up to 150 characters).')
  return { ok: true, value: base + ext }
}

// ---------------------------------------------------------------------------
// MCP (JSON-RPC 2.0 over Streamable HTTP, one JSON reply per request)
// ---------------------------------------------------------------------------

export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const

export interface RpcRequest {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

/** A JSON-RPC request or notification, or null when it isn't one. */
export function readRpc(body: unknown): RpcRequest | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const b = body as Record<string, unknown>
  if (b.jsonrpc !== '2.0' || typeof b.method !== 'string') return null
  if ('id' in b && !(typeof b.id === 'string' || typeof b.id === 'number' || b.id === null)) return null
  const params = b.params && typeof b.params === 'object' && !Array.isArray(b.params) ? (b.params as Record<string, unknown>) : undefined
  return { jsonrpc: '2.0', id: b.id as RpcRequest['id'], method: b.method, params }
}

export const isNotification = (r: RpcRequest) => r.id === undefined

export const rpcResult = (id: RpcRequest['id'], result: unknown) => ({ jsonrpc: '2.0' as const, id: id ?? null, result })
export const rpcError = (id: RpcRequest['id'], code: number, message: string) => ({ jsonrpc: '2.0' as const, id: id ?? null, error: { code, message } })

export const INSTRUCTIONS =
  "MPS-HQ is MPS Mortgage's loan-file system. You act for the loan officer who connected you and see only their files. Only the tools their switches allow are listed. You can't delete anything, send anything to a borrower, or store a Social Security number. Use list_files to find a file's loanId first, and before adding a client."

export function initializeResult(requested: unknown) {
  const protocolVersion = PROTOCOL_VERSIONS.find((v) => v === requested) ?? PROTOCOL_VERSIONS[0]
  return {
    protocolVersion,
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: 'mps-hq', title: 'MPS-HQ', version: '1.0.0' },
    instructions: INSTRUCTIONS,
  }
}

export const listResult = (access: Access) => ({
  tools: toolsFor(access).map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema })),
})

/** A tool's answer: words for Grok, and isError when it didn't happen. */
export const toolText = (text: string, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) })

/** What a tool call may do right now: the tool, or the reason it can't run. */
export function gateTool(name: unknown, access: Access): Checked<ToolDef> {
  const tool = findTool(name)
  if (!tool) return bad(`Unknown tool ${String(name)}.`)
  if (!access[tool.permission]) return bad(`The switch "${PERMISSION_LABEL[tool.permission]}" is off in MPS-HQ Settings → Grok, so ${tool.name} can't run. Ask the loan officer to switch it on.`)
  return { ok: true, value: tool }
}

/** The line in the loan change log's reason column. */
export const changeReason = (person: string, tool: string) => `Done by Grok for ${person} (${tool})`.slice(0, 200)

// ---------------------------------------------------------------------------
// GET with a valid key: the actions it accepts and the JSON for each one
// ---------------------------------------------------------------------------

const EXAMPLE_LOAN = '00000000-0000-0000-0000-000000000000'
/** A sample `arguments` object per tool, for the GET help. */
export const EXAMPLE_ARGS: Record<string, Record<string, unknown>> = {
  list_files: { search: 'Smith', stage: 'processing', includeClosed: false },
  get_file: { loanId: EXAMPLE_LOAN },
  create_task: { loanId: EXAMPLE_LOAN, title: 'Order appraisal', dueOn: '2026-12-20' },
  complete_task: { taskId: EXAMPLE_LOAN },
  add_note: { loanId: EXAMPLE_LOAN, body: 'Borrower sent November pay stubs.' },
  move_stage: { loanId: EXAMPLE_LOAN, stage: 'processing' },
  update_loan_details: { loanId: EXAMPLE_LOAN, changes: { loan_amount: 350000, note_rate: 6.875 } },
  rename_document: { documentId: EXAMPLE_LOAN, name: 'Pay stub Nov 2026' },
  move_document: { documentId: EXAMPLE_LOAN, conditionId: EXAMPLE_LOAN },
  create_client: { firstName: 'Jane', lastName: 'Smith', email: 'jane@example.com', phone: '214-555-0100', purpose: 'purchase', referralSource: 'Realtor Pat Lee' },
}

/** What a GET with a valid key returns: every action, whether this key may use it, and the exact JSON to POST. */
export function describeActions(access: Access) {
  return {
    server: 'MPS-HQ grok-tools (MCP over HTTP)',
    howToCall:
      'POST to this same address with headers Authorization: Bearer <your mpsg_ key> and Content-Type: application/json, and a JSON-RPC 2.0 body. MCP clients (Grok) send initialize, then tools/list, then tools/call. Each action below shows its tools/call body.',
    otherMethods: {
      initialize: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: { name: 'grok', version: '1' } } },
      'tools/list': { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    },
    actions: TOOLS.map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      switch: PERMISSION_LABEL[t.permission],
      allowedForThisKey: access[t.permission],
      inputSchema: t.inputSchema,
      request: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: t.name, arguments: EXAMPLE_ARGS[t.name] ?? {} } },
    })),
    reply: { jsonrpc: '2.0', id: 3, result: { content: [{ type: 'text', text: '…what happened, or the reason it did not…' }], isError: 'true only when nothing was done' } },
  }
}

/** An MCP client asking for a server-sent event stream (not offered here) rather than a person or script asking for the help. */
export const wantsEventStream = (accept: string | null | undefined) => /text\/event-stream/i.test(accept ?? '') && !/application\/json/i.test(accept ?? '')
