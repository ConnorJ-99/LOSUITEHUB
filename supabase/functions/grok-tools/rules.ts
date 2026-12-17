// Pure rules for the grok-tools Edge Function: the MCP messages, the tool list,
// which switch each tool needs, and the checks on what Grok sends. No imports,
// so `npm run function:paste -- grok-tools` can inline it. Tested in
// rules.test.ts.

export type Permission = 'read' | 'tasks' | 'notes' | 'stage' | 'loanDetails' | 'documents' | 'clients' | 'partners' | 'milestones' | 'conditions' | 'upload'
export type Access = Record<Permission, boolean>

export const PERMISSIONS: readonly Permission[] = ['read', 'tasks', 'notes', 'stage', 'loanDetails', 'documents', 'clients', 'partners', 'milestones', 'conditions', 'upload']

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

/** Loan types (mortgage_type). */
export const LOAN_TYPES = ['conventional', 'fha', 'va', 'usda_rural', 'other'] as const
export type LoanType = (typeof LOAN_TYPES)[number]

/** Partner kinds, and the file roles a partner can fill (each needs its kind). */
export const PARTNER_KINDS = ['realtor', 'title', 'insurance', 'builder', 'referral', 'other'] as const
export type PartnerKind = (typeof PARTNER_KINDS)[number]
export const PARTNER_ROLES = { buyer_agent: 'realtor', listing_agent: 'realtor', title: 'title', escrow_officer: 'title', insurance_agent: 'insurance' } as const
export type PartnerRole = keyof typeof PARTNER_ROLES
/** Other spellings Grok may use for a role (Connor's Grok agent, 2026-12-16). */
export const ROLE_ALIASES: Record<string, PartnerRole> = { buyers_agent: 'buyer_agent', buyer_s_agent: 'buyer_agent', listing: 'listing_agent', escrow: 'escrow_officer', insurance: 'insurance_agent' }
/** Grok's own names for the partner tools; each runs the tool it names here. */
export const TOOL_ALIASES: Record<string, string> = { add_contact: 'add_partner', update_contact: 'update_partner', link_contact_to_file: 'link_partner_to_file' }

/** The loan's own key dates Grok may set. closing_date is the scheduled closing; closing a file stays with a person. */
export const LOAN_DATES = ['contract_date', 'option_end_date', 'closing_date'] as const
export type LoanDate = (typeof LOAN_DATES)[number]
/** Checklist steps that close or fund a file: a person marks those in MPS-HQ. */
export const PERSON_ONLY_STEPS = ['closing', 'funded'] as const
export const PERSON_ONLY_MILESTONES = ['closed', 'funded'] as const

export const CONDITION_PARTIES = ['borrower', 'title', 'realtor', 'processor_lo', 'appraisal'] as const
export const CONDITION_STATUSES = ['outstanding', 'requested', 'received', 'submitted', 'cleared', 'waived'] as const
export type ConditionParty = (typeof CONDITION_PARTIES)[number]
export type ConditionStatus = (typeof CONDITION_STATUSES)[number]

/** Kinds Grok may file an upload as. */
export const UPLOAD_KINDS = [
  'paystub', 'w2', 'form_1099', 'tax_return', 'business_return', 'profit_loss', 'bank_statement', 'investment_statement', 'photo_id', 'award_letter',
  'gift_letter', 'divorce_decree', 'bankruptcy_papers', 'explanation_letter', 'mortgage_statement', 'insurance_declarations', 'lease', 'appraisal',
  'title_commitment', 'purchase_contract', 'contract_addendum', 'closing_disclosure', 'other',
] as const
export type UploadKind = (typeof UPLOAD_KINDS)[number]
/** The largest upload, after decoding. The bucket takes 25 MB; base64 in one MCP message makes 10 MB the sensible limit. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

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
      "Adds a new borrower file (for example from an email inquiry), assigned to this login, the way New Lead does in MPS-HQ: first and last name plus an email or phone. Optional: purpose, loan type, purchase price, loan amount, a starting stage (an active one; Lead if left out) and a first note. Nothing is sent to the borrower. One person, one record: if someone in MPS-HQ already has that email or phone, nothing is added and you get their contactId and files. To start a new loan for that same person (a repeat or refi client with no open file), call again with existingContactId instead of name, email and phone. Never put a Social Security number in any field.",
    inputSchema: {
      type: 'object',
      properties: {
        firstName: { type: 'string', maxLength: 60 },
        lastName: { type: 'string', maxLength: 60 },
        email: { type: 'string', maxLength: 254 },
        phone: { type: 'string', description: 'US phone, 10 digits.' },
        purpose: { type: 'string', enum: [...CLIENT_PURPOSES], description: 'Defaults to purchase.' },
        loanType: { type: 'string', enum: [...LOAN_TYPES] },
        purchasePrice: { type: 'number', description: 'Dollars.' },
        loanAmount: { type: 'number', description: 'Dollars.' },
        stage: { type: 'string', enum: [...MOVABLE_STAGES], description: 'Defaults to lead.' },
        note: { type: 'string', maxLength: 4000, description: 'Saved as a note marked "From Grok:".' },
        referralSource: { type: 'string', maxLength: 120, description: "Who sent them, e.g. a realtor's name." },
        existingContactId: { type: 'string', description: 'Only to add a new file for a person already in MPS-HQ (the contactId create_client gave back).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_partners',
    permission: 'partners',
    title: 'Find realtors and partners',
    description: "Lists the company's partners (realtors, title, insurance, builders, referral sources) with partnerId, kind, name, company, email, phone, license and office address. Filter by part of a name, company or email, or by kind. get_file shows who is on each file and in which role.",
    inputSchema: {
      type: 'object',
      properties: { search: { type: 'string', maxLength: 80 }, kind: { type: 'string', enum: [...PARTNER_KINDS] } },
      additionalProperties: false,
    },
  },
  {
    name: 'add_partner',
    permission: 'partners',
    title: 'Add a partner',
    description: "Adds a realtor, title officer, insurance agent or other partner to the company's Partners list. Needs a name and an email or phone. If a partner with that email already exists, nothing is added and you get their partnerId. Also called add_contact.",
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: [...PARTNER_KINDS] },
        name: { type: 'string', maxLength: 120 },
        company: { type: 'string', maxLength: 120, description: 'Brokerage or company.' },
        email: { type: 'string', maxLength: 254 },
        phone: { type: 'string', description: 'US phone, 10 digits.' },
        licenseNumber: { type: 'string', maxLength: 40 },
        officeAddress: { type: 'string', maxLength: 200 },
      },
      required: ['kind', 'name'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_partner',
    permission: 'partners',
    title: 'Update a partner',
    description: "Changes a partner's name, company, email, phone, license or office address. Only the fields you give change; nothing is blanked out. Files the partner is on show the new details. Also called update_contact.",
    inputSchema: {
      type: 'object',
      properties: {
        partnerId: { type: 'string', description: 'From list_partners or get_file.' },
        name: { type: 'string', maxLength: 120 },
        company: { type: 'string', maxLength: 120 },
        email: { type: 'string', maxLength: 254 },
        phone: { type: 'string' },
        licenseNumber: { type: 'string', maxLength: 40 },
        officeAddress: { type: 'string', maxLength: 200 },
      },
      required: ['partnerId'],
      additionalProperties: false,
    },
  },
  {
    name: 'link_partner_to_file',
    permission: 'partners',
    title: 'Put a partner on a file',
    description: `Puts a partner on a loan file's team in one role: ${Object.keys(PARTNER_ROLES).join(', ')}. Agents must be realtors, title and escrow must be title partners, the insurance agent an insurance partner. If someone else already has that role, nothing changes unless replace is true. Also called link_contact_to_file; buyers_agent, escrow and insurance are accepted for buyer_agent, escrow_officer and insurance_agent.`,
    inputSchema: {
      type: 'object',
      properties: { loanId: id('loan'), partnerId: { type: 'string' }, role: { type: 'string', enum: [...Object.keys(PARTNER_ROLES), ...Object.keys(ROLE_ALIASES)] }, replace: { type: 'boolean' } },
      required: ['loanId', 'partnerId', 'role'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_milestones',
    permission: 'milestones',
    title: 'Record milestones and dates',
    description: `Sets a file's key dates (${LOAN_DATES.join(', ')}) and marks checklist steps done with the day they happened (get_file lists the steps by key: contract, appraisal = appraisal ordered, appraisal_received, submit = submitted to underwriting, approval = conditional approval, ctc = clear to close, and more). A step can also be marked partnerNotified once its update went to the realtors, so it isn't sent twice; get_file shows partnerNotifiedAt. Reaching a milestone moves the file's stage forward, as in MPS-HQ. Closing and funding are marked by a person.`,
    inputSchema: {
      type: 'object',
      properties: {
        loanId: id('loan'),
        dates: { type: 'object', properties: Object.fromEntries(LOAN_DATES.map((d) => [d, { type: 'string', description: 'YYYY-MM-DD' }])), additionalProperties: false },
        steps: {
          type: 'array',
          maxItems: 20,
          items: {
            type: 'object',
            properties: { step: { type: 'string', description: 'The step key from get_file.' }, doneOn: { type: 'string', description: 'YYYY-MM-DD; today if left out on a step not done yet.' }, partnerNotified: { type: 'boolean' } },
            required: ['step'],
            additionalProperties: false,
          },
        },
      },
      required: ['loanId'],
      additionalProperties: false,
    },
  },
  {
    name: 'add_condition',
    permission: 'conditions',
    title: 'Add a condition',
    description: `Adds a condition to a loan file (for example from a lender's conditional approval), outstanding until it changes. Party: ${CONDITION_PARTIES.join(', ')} (borrower if left out). It is not shown in MyHome until a person switches that on.`,
    inputSchema: {
      type: 'object',
      properties: {
        loanId: id('loan'),
        body: { type: 'string', maxLength: 1000, description: "The condition's words." },
        party: { type: 'string', enum: [...CONDITION_PARTIES] },
        dueOn: { type: 'string', description: 'YYYY-MM-DD' },
        notes: { type: 'string', maxLength: 2000 },
      },
      required: ['loanId', 'body'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_condition',
    permission: 'conditions',
    title: 'Update a condition',
    description: `Changes a condition's words, party, due date, notes or status (${CONDITION_STATUSES.join(', ')}), for example received when the borrower sends the document. Only the fields you give change.`,
    inputSchema: {
      type: 'object',
      properties: {
        conditionId: id('condition'),
        body: { type: 'string', maxLength: 1000 },
        party: { type: 'string', enum: [...CONDITION_PARTIES] },
        status: { type: 'string', enum: [...CONDITION_STATUSES] },
        dueOn: { type: 'string', description: 'YYYY-MM-DD' },
        notes: { type: 'string', maxLength: 2000 },
      },
      required: ['conditionId'],
      additionalProperties: false,
    },
  },
  {
    name: 'clear_condition',
    permission: 'conditions',
    title: 'Clear a condition',
    description: 'Marks a condition cleared (the lender signed it off). The condition stays on the file.',
    inputSchema: { type: 'object', properties: { conditionId: id('condition') }, required: ['conditionId'], additionalProperties: false },
  },
  {
    name: 'upload_document',
    permission: 'upload',
    title: 'Upload a document',
    description: `Saves a PDF or photo (JPEG, PNG, HEIC) to a loan file, up to 10 MB, sent as base64 in contentBase64. Optional: the kind (${UPLOAD_KINDS.join(', ')}) and a conditionId to file it under (the condition needs a document slot, as move_document). It is not shared in MyHome.`,
    inputSchema: {
      type: 'object',
      properties: {
        loanId: id('loan'),
        fileName: { type: 'string', maxLength: 150 },
        contentBase64: { type: 'string', description: 'The file itself, base64.' },
        kind: { type: 'string', enum: [...UPLOAD_KINDS] },
        conditionId: { type: 'string' },
      },
      required: ['loanId', 'fileName', 'contentBase64'],
      additionalProperties: false,
    },
  },
]

export const toolsFor = (access: Access) => TOOLS.filter((t) => access[t.permission])
export const findTool = (name: unknown) => {
  const real = typeof name === 'string' && Object.hasOwn(TOOL_ALIASES, name) ? TOOL_ALIASES[name] : name
  return TOOLS.find((t) => t.name === real) ?? null
}

/** Words for Grok when a switch is off. */
export const PERMISSION_LABEL: Record<Permission, string> = {
  read: 'Read pipeline and files',
  tasks: 'Create and complete tasks',
  notes: 'Add notes',
  stage: "Move a file's stage",
  loanDetails: 'Edit loan details',
  documents: 'Organize documents',
  clients: 'Add new clients',
  partners: 'Realtors and deal contacts',
  milestones: 'Milestones and dates',
  conditions: 'Manage conditions',
  upload: 'Upload documents',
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
export function checkDate(v: unknown, today: string, label = 'due date'): Checked<string> {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return bad(`Give the ${label} as YYYY-MM-DD.`)
  const d = new Date(`${v}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return bad(`That ${label} is not a real date.`)
  const years = Math.abs(d.getTime() - new Date(`${today}T00:00:00Z`).getTime()) / (365.25 * 864e5)
  return years > 5 ? bad(`That ${label} is too far away.`) : { ok: true, value: v }
}

/** An email, lower case; null when not given. */
function checkEmail(v: unknown): Checked<string | null> {
  if (v == null || v === '') return { ok: true, value: null }
  const e = (cleanText(v, 254) ?? '').toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? { ok: true, value: e } : bad('That email does not look right.')
}

/** A US phone shown as (214) 555-0100 and its 10 digits; null when not given. */
function checkPhone(v: unknown): Checked<{ phone: string; phone10: string } | null> {
  if (v == null || v === '') return { ok: true, value: null }
  const raw = typeof v === 'string' || typeof v === 'number' ? String(v) : ''
  const digits = raw.replace(/\D/g, '')
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
  if (ten.length !== 10 || /[a-z]/i.test(raw)) return bad('Give a US phone number with 10 digits.')
  return { ok: true, value: { phone: `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`, phone10: ten } }
}

/** Dollars between $1,000 and $100,000,000, as update_loan_details takes them; null when not given. */
function checkMoney(v: unknown, field: string): Checked<number | null> {
  if (v == null || v === '') return { ok: true, value: null }
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[$,\s]/g, '')) : NaN
  if (!Number.isFinite(n) || n < 1000 || n > 100_000_000) return bad(`${field} should be in dollars, between $1,000 and $100,000,000.`)
  return { ok: true, value: Math.round(n * 100) / 100 }
}

/** Optional words: null when not given, refused when too long or holding an SSN. */
function optionalText(v: unknown, field: string, max: number): Checked<string | null> {
  if (v == null || v === '') return { ok: true, value: null }
  const t = cleanText(v, max)
  if (!t) return bad(`${field} is up to ${max.toLocaleString('en-US')} characters.`)
  return hasSsn(t) ? bad(SSN_REFUSED) : { ok: true, value: t }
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
  loanType: LoanType | null
  purchasePrice: number | null
  loanAmount: number | null
  /** Where the new file starts; lead unless asked. */
  stage: MovableStage
  /** The first note, already marked "From Grok: ", or null. */
  note: string | null
}

/** A new client from Grok: what New Lead asks for (first and last name, and an email or phone), checked, plus the file's first facts. */
export function checkClient(args: Record<string, unknown>): Checked<NewClient> {
  const purpose = args.purpose == null || args.purpose === '' ? 'purchase' : CLIENT_PURPOSES.find((p) => p === args.purpose)
  if (!purpose) return bad(`purpose is one of: ${CLIENT_PURPOSES.join(', ')}.`)
  const referral = optionalText(args.referralSource, 'referralSource', 120)
  if (!referral.ok) return referral
  const loanType = args.loanType == null || args.loanType === '' ? null : LOAN_TYPES.find((t) => t === args.loanType)
  if (loanType === undefined) return bad(`loanType is one of: ${LOAN_TYPES.join(', ')}.`)
  const price = checkMoney(args.purchasePrice, 'purchasePrice')
  if (!price.ok) return price
  const amount = checkMoney(args.loanAmount, 'loanAmount')
  if (!amount.ok) return amount
  const stage = args.stage == null || args.stage === '' ? 'lead' : MOVABLE_STAGES.find((s) => s === args.stage)
  if (!stage) return bad(`stage is one of: ${MOVABLE_STAGES.join(', ')}.`)
  const note = optionalText(args.note, 'note', 4000)
  if (!note.ok) return note
  const none = {
    firstName: '', lastName: '', email: null, phone: null, phone10: null, purpose, referralSource: referral.value,
    loanType, purchasePrice: price.value, loanAmount: amount.value, stage, note: note.value ? NOTE_PREFIX + note.value : null,
  }
  if (args.existingContactId != null && args.existingContactId !== '') {
    if (!isId(args.existingContactId)) return bad('Give the existingContactId create_client gave back.')
    return { ok: true, value: { ...none, existingContactId: args.existingContactId } }
  }
  const firstName = cleanText(args.firstName, 60)
  const lastName = cleanText(args.lastName, 60)
  if (!firstName || !lastName) return bad('Give a first and last name (up to 60 characters each).')
  if (hasSsn(`${firstName} ${lastName}`)) return bad(SSN_REFUSED)
  if (/[\r\n\t]|\d{3}/.test(firstName + lastName)) return bad('A name is words on one line, without numbers.')
  const email = checkEmail(args.email)
  if (!email.ok) return email
  const phone = checkPhone(args.phone)
  if (!phone.ok) return phone
  if (!email.value && !phone.value) return bad('Give an email or a phone number, as New Lead asks.')
  return { ok: true, value: { ...none, existingContactId: null, firstName, lastName, email: email.value, phone: phone.value?.phone ?? null, phone10: phone.value?.phone10 ?? null } }
}

// ---- Partners ----

export interface PartnerFields {
  kind?: PartnerKind
  name?: string
  company?: string
  email?: string
  phone?: string
  /** For the duplicate check. */
  phone10?: string
  licenseNumber?: string
  officeAddress?: string
}

/** add_partner (kind, name and an email or phone) or update_partner (partnerId and at least one field). Only given fields come back. */
export function checkPartner(args: Record<string, unknown>, mode: 'add' | 'update'): Checked<{ partnerId: string | null; fields: PartnerFields }> {
  const fields: PartnerFields = {}
  if (mode === 'update' && !isId(args.partnerId)) return bad('Give the partnerId from list_partners or get_file.')
  if (mode === 'add' || (args.kind != null && args.kind !== '')) {
    const kind = PARTNER_KINDS.find((k) => k === args.kind)
    if (!kind) return bad(`kind is one of: ${PARTNER_KINDS.join(', ')}.`)
    if (mode === 'update') return bad("A partner's kind can't be changed from Grok.")
    fields.kind = kind
  }
  if (mode === 'add' || (args.name != null && args.name !== '')) {
    const name = cleanText(args.name, 120)
    if (!name || /[\r\n\t]/.test(name)) return bad('Give the name on one line (up to 120 characters).')
    if (hasSsn(name)) return bad(SSN_REFUSED)
    fields.name = name
  }
  for (const [key, field, max] of [['company', 'company', 120], ['licenseNumber', 'licenseNumber', 40], ['officeAddress', 'officeAddress', 200]] as const) {
    const t = optionalText(args[key], field, max)
    if (!t.ok) return t
    if (t.value) fields[key] = t.value
  }
  const email = checkEmail(args.email)
  if (!email.ok) return email
  if (email.value) fields.email = email.value
  const phone = checkPhone(args.phone)
  if (!phone.ok) return phone
  if (phone.value) {
    fields.phone = phone.value.phone
    fields.phone10 = phone.value.phone10
  }
  if (mode === 'add' && !fields.email && !fields.phone) return bad('Give an email or a phone number for the partner.')
  if (mode === 'update' && Object.keys(fields).length === 0) return bad('Nothing to change: give the fields to update.')
  return { ok: true, value: { partnerId: mode === 'update' ? (args.partnerId as string) : null, fields } }
}

export function checkPartnerLink(args: Record<string, unknown>): Checked<{ loanId: string; partnerId: string; role: PartnerRole; replace: boolean }> {
  if (!isId(args.loanId)) return bad('Give the loanId from list_files.')
  if (!isId(args.partnerId)) return bad('Give the partnerId from list_partners.')
  const asked = typeof args.role === 'string' ? args.role.trim().toLowerCase().replace(/[\s'-]+/g, '_') : ''
  const role = (Object.keys(PARTNER_ROLES) as PartnerRole[]).find((r) => r === asked) ?? (Object.hasOwn(ROLE_ALIASES, asked) ? ROLE_ALIASES[asked] : undefined)
  if (!role) return bad(`role is one of: ${Object.keys(PARTNER_ROLES).join(', ')}.`)
  return { ok: true, value: { loanId: args.loanId, partnerId: args.partnerId, role, replace: args.replace === true } }
}

// ---- Milestones and dates ----

export interface StepUpdate {
  step: string
  /** The day it happened; null keeps the day already recorded, or today for a step not done yet. */
  doneOn: string | null
  /** true marks the partners told now, false clears that mark, null leaves it. */
  partnerNotified: boolean | null
}

export function checkMilestones(args: Record<string, unknown>, today: string): Checked<{ loanId: string; dates: Partial<Record<LoanDate, string>>; steps: StepUpdate[] }> {
  if (!isId(args.loanId)) return bad('Give the loanId from list_files.')
  const dates: Partial<Record<LoanDate, string>> = {}
  if (args.dates != null) {
    if (typeof args.dates !== 'object' || Array.isArray(args.dates)) return bad('Give dates as fields and YYYY-MM-DD values.')
    for (const [field, value] of Object.entries(args.dates as Record<string, unknown>)) {
      const key = LOAN_DATES.find((d) => d === field)
      if (!key) return bad(`${field} can't be set from Grok. Dates allowed: ${LOAN_DATES.join(', ')}.`)
      const d = checkDate(value, today, field)
      if (!d.ok) return d
      dates[key] = d.value
    }
  }
  const steps: StepUpdate[] = []
  if (args.steps != null) {
    if (!Array.isArray(args.steps) || args.steps.length > 20) return bad('Give steps as a list (up to 20).')
    for (const s of args.steps as unknown[]) {
      if (!s || typeof s !== 'object' || Array.isArray(s)) return bad('Each step is { step, doneOn, partnerNotified }.')
      const r = s as Record<string, unknown>
      if (typeof r.step !== 'string' || !/^[a-z0-9_]{1,40}$/.test(r.step)) return bad('Give each step by its key from get_file, e.g. appraisal_received.')
      if ((PERSON_ONLY_STEPS as readonly string[]).includes(r.step)) return bad(`${r.step} is marked by a person in MPS-HQ.`)
      if (steps.some((x) => x.step === r.step)) return bad(`${r.step} is listed twice.`)
      let doneOn: string | null = null
      if (r.doneOn != null && r.doneOn !== '') {
        const d = checkDate(r.doneOn, today, `${r.step} date`)
        if (!d.ok) return d
        if (d.value > today) return bad(`${r.step} can't be done on a day that hasn't come yet.`)
        doneOn = d.value
      }
      if (r.partnerNotified != null && typeof r.partnerNotified !== 'boolean') return bad('partnerNotified is true or false.')
      steps.push({ step: r.step, doneOn, partnerNotified: (r.partnerNotified as boolean | undefined) ?? null })
    }
  }
  if (Object.keys(dates).length === 0 && steps.length === 0) return bad('Nothing to change: give dates or steps.')
  return { ok: true, value: { loanId: args.loanId, dates, steps } }
}

// ---- Conditions ----

export interface ConditionFields {
  body?: string
  party?: ConditionParty
  status?: ConditionStatus
  dueOn?: string
  notes?: string
}

/** add_condition (loanId and body) or update_condition (conditionId and at least one field). */
export function checkCondition(args: Record<string, unknown>, mode: 'add' | 'update', today: string): Checked<{ id: string; fields: ConditionFields }> {
  const idKey = mode === 'add' ? 'loanId' : 'conditionId'
  if (!isId(args[idKey])) return bad(mode === 'add' ? 'Give the loanId from list_files.' : 'Give the conditionId from get_file.')
  const fields: ConditionFields = {}
  if (mode === 'add' || (args.body != null && args.body !== '')) {
    const body = cleanText(args.body, 1000)
    if (!body) return bad("Give the condition's words (up to 1,000 characters).")
    if (hasSsn(body)) return bad(SSN_REFUSED)
    fields.body = body
  }
  if (args.party != null && args.party !== '') {
    const party = CONDITION_PARTIES.find((p) => p === args.party)
    if (!party) return bad(`party is one of: ${CONDITION_PARTIES.join(', ')}.`)
    fields.party = party
  }
  if (mode === 'update' && args.status != null && args.status !== '') {
    const status = CONDITION_STATUSES.find((s) => s === args.status)
    if (!status) return bad(`status is one of: ${CONDITION_STATUSES.join(', ')}.`)
    fields.status = status
  }
  if (args.dueOn != null && args.dueOn !== '') {
    const d = checkDate(args.dueOn, today)
    if (!d.ok) return d
    fields.dueOn = d.value
  }
  const notes = optionalText(args.notes, 'notes', 2000)
  if (!notes.ok) return notes
  if (notes.value) fields.notes = notes.value
  if (mode === 'update' && Object.keys(fields).length === 0) return bad('Nothing to change: give the fields to update.')
  return { ok: true, value: { id: args[idKey] as string, fields } }
}

// ---- Uploads ----

/** The file's type from its first bytes (never from its name). */
export function sniffType(bytes: Uint8Array): { contentType: string; ext: string } | null {
  const at = (i: number, ...b: number[]) => b.every((x, j) => bytes[i + j] === x)
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return { contentType: 'application/pdf', ext: '.pdf' }
  if (at(0, 0xff, 0xd8, 0xff)) return { contentType: 'image/jpeg', ext: '.jpg' }
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { contentType: 'image/png', ext: '.png' }
  const brand = String.fromCharCode(...bytes.slice(8, 12))
  if (at(4, 0x66, 0x74, 0x79, 0x70) && ['heic', 'heix', 'mif1', 'msf1', 'heis'].includes(brand)) return { contentType: 'image/heic', ext: '.heic' }
  return null
}

/** Storage path, as the app makes it: <organization>/<loan>/<random>-<cleaned file name>. */
export function storagePathFor(organizationId: string, loanId: string, fileName: string, id: string): string {
  const clean = fileName.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(-80) || 'file'
  return `${organizationId}/${loanId}/${id}-${clean}`
}

export interface Upload {
  loanId: string
  fileName: string
  bytes: Uint8Array<ArrayBuffer>
  contentType: string
  kind: UploadKind
  conditionId: string | null
}

export function checkUpload(args: Record<string, unknown>): Checked<Upload> {
  if (!isId(args.loanId)) return bad('Give the loanId from list_files.')
  const name = cleanText(args.fileName, 150)
  if (!name) return bad('Give a file name (up to 150 characters).')
  if (/[\\/:*?"<>|\r\n\t]/.test(name)) return bad('A file name cannot have \\ / : * ? " < > |')
  if (hasSsn(name)) return bad(SSN_REFUSED)
  const kind = args.kind == null || args.kind === '' ? 'other' : UPLOAD_KINDS.find((k) => k === args.kind)
  if (!kind) return bad(`kind is one of: ${UPLOAD_KINDS.join(', ')}.`)
  let conditionId: string | null = null
  if (args.conditionId != null && args.conditionId !== '') {
    if (!isId(args.conditionId)) return bad('Give the conditionId from get_file.')
    conditionId = args.conditionId
  }
  if (typeof args.contentBase64 !== 'string') return bad('Send the file itself in contentBase64.')
  const b64 = args.contentBase64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '')
  if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 === 1) return bad('contentBase64 is not base64.')
  if (Math.floor((b64.length * 3) / 4) > MAX_UPLOAD_BYTES + 2) return bad('That file is over 10 MB.')
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))
  } catch {
    return bad('contentBase64 is not base64.')
  }
  if (bytes.length === 0) return bad('That file is empty.')
  if (bytes.length > MAX_UPLOAD_BYTES) return bad('That file is over 10 MB.')
  const type = sniffType(bytes)
  if (!type) return bad("That file isn't a PDF or photo (JPEG, PNG, HEIC).")
  // The name ends in the file's real type.
  const exts = type.ext === '.jpg' ? ['.jpg', '.jpeg'] : [type.ext]
  const fileName = exts.some((e) => name.toLowerCase().endsWith(e)) ? name : `${name.replace(/\.(pdf|jpe?g|png|heic)$/i, '')}${type.ext}`
  return { ok: true, value: { loanId: args.loanId, fileName, bytes, contentType: type.contentType, kind, conditionId } }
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
  "MPS-HQ is MPS Mortgage's loan-file system. You act for the loan officer who connected you and see only their files. Only the tools their switches allow are listed. You can add and change, never delete; you can't send anything to a borrower or partner, or store a Social Security number. Use list_files to find a file's loanId first, and before adding a client; get_file shows its team, dates, steps, conditions and documents."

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
  create_client: {
    firstName: 'Jane', lastName: 'Smith', email: 'jane@example.com', phone: '214-555-0100', purpose: 'purchase', loanType: 'conventional',
    purchasePrice: 425000, loanAmount: 403750, stage: 'pre_qualified', note: 'Emailed in from Zillow; wants to buy in spring.', referralSource: 'Realtor Pat Lee',
  },
  list_partners: { search: 'Keller', kind: 'realtor' },
  add_partner: { kind: 'realtor', name: 'Pat Lee', company: 'Keller Williams Frisco', email: 'pat@example.com', phone: '972-555-0100', licenseNumber: '0123456' },
  update_partner: { partnerId: EXAMPLE_LOAN, phone: '972-555-0199' },
  link_partner_to_file: { loanId: EXAMPLE_LOAN, partnerId: EXAMPLE_LOAN, role: 'buyer_agent' },
  update_milestones: {
    loanId: EXAMPLE_LOAN, dates: { contract_date: '2026-12-10', closing_date: '2027-01-15' },
    steps: [{ step: 'appraisal', doneOn: '2026-12-12' }, { step: 'approval', doneOn: '2026-12-16', partnerNotified: true }],
  },
  add_condition: { loanId: EXAMPLE_LOAN, body: 'Letter of explanation for the October deposit', party: 'borrower', dueOn: '2026-12-20' },
  update_condition: { conditionId: EXAMPLE_LOAN, status: 'received', notes: 'Borrower emailed it 12/17.' },
  clear_condition: { conditionId: EXAMPLE_LOAN },
  upload_document: { loanId: EXAMPLE_LOAN, fileName: 'LOE October deposit.pdf', contentBase64: 'JVBERi0xLjQK', kind: 'explanation_letter', conditionId: EXAMPLE_LOAN },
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
