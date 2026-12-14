// MyHome's switches and passcodes (Connor, 2026-12-14). Pure, with no imports,
// so the functions (Deno), the /myhome page, MPS-HQ and the tests share it.
// The database has the same list (myhome_module_list() in
// 20270324000000_myhome_v2.sql) and is what decides; a test keeps them equal.

export type MyHomeModule =
  | 'properties' | 'letters' | 'estimates'
  | 'progress' | 'uploads' | 'signing' | 'home_requests' | 'closing_documents' | 'home_value' | 'options' | 'readiness' | 'assets' | 'budget' | 'applications'

/** Every part of MyHome, in the order Settings lists them. `on` is the default until Connor changes it. */
export const MYHOME_MODULES: { id: MyHomeModule; label: string; what: string; on: boolean }[] = [
  { id: 'properties', label: 'Properties', what: 'The homes for their loan, with price and what you shared for each', on: true },
  { id: 'letters', label: 'Pre-approval letters', what: 'Letters you marked Share in MyHome', on: true },
  { id: 'estimates', label: 'Loan estimates', what: 'Fee worksheets and loan comparisons you marked Share in MyHome', on: true },
  { id: 'progress', label: 'Loan progress', what: 'Where an open loan stands', on: false },
  { id: 'uploads', label: 'Document uploads', what: 'Uploads and questions you asked them for', on: false },
  { id: 'signing', label: 'Signing', what: 'Documents to sign', on: false },
  { id: 'home_requests', label: 'Request numbers', what: 'Asking for a letter or estimate on a home', on: false },
  { id: 'closing_documents', label: 'Closing documents', what: 'Other documents you shared on a closed file', on: false },
  { id: 'home_value', label: 'Home value & payment', what: 'Value, balance and payment after closing', on: false },
  { id: 'options', label: 'Equity & refi checks', what: 'Options for their home after closing', on: false },
  { id: 'readiness', label: 'Goals & readiness plan', what: 'For files in Nurture', on: false },
  { id: 'assets', label: 'My assets', what: 'Accounts they keep up to date', on: false },
  { id: 'budget', label: 'My budget', what: 'Income, bills and a forecast', on: false },
  { id: 'applications', label: 'New applications', what: 'Starting or finishing an application', on: false },
]

/** The borrower's own choice, else the company's, else the default. */
export function moduleOn(id: MyHomeModule, company: Partial<Record<MyHomeModule, boolean>>, own: Partial<Record<MyHomeModule, boolean>> = {}): boolean {
  return own[id] ?? company[id] ?? MYHOME_MODULES.find((m) => m.id === id)?.on ?? false
}

/** Which modules allow an action (any one of them). An action not listed here is refused. */
export function modulesFor(action: string, kind?: unknown): MyHomeModule[] {
  switch (action) {
    case 'file':
      return ['progress', 'uploads', 'signing', 'home_requests']
    case 'pdf':
      return ['letters', 'estimates']
    case 'home_request':
      return ['home_requests']
    case 'upload_url':
    case 'uploaded':
    case 'answer':
      return ['uploads']
    case 'closed':
      return ['closing_documents', 'home_value', 'options', 'applications']
    case 'closed_pdf':
      return ['closing_documents']
    case 'extra_payment':
    case 'remove_payment':
      return ['home_value']
    case 'ask':
      return kind === 'value_check' ? ['home_value'] : ['options']
    case 'start_new':
      return ['applications']
    case 'nurture':
    case 'goal_update':
    case 'goal_follow':
    case 'home_add':
    case 'plan_pdf':
    case 'milestone_done':
      return ['readiness']
    case 'assets':
    case 'asset_save':
    case 'asset_remove':
      return ['assets']
    case 'budget':
    case 'budget_settings':
    case 'budget_item_save':
    case 'budget_item_remove':
    case 'budget_entry_save':
    case 'budget_entry_remove':
      return ['budget']
    default:
      return []
  }
}

export const actionAllowed = (on: readonly string[], action: string, kind?: unknown) => modulesFor(action, kind).some((m) => on.includes(m))

/** The modules that show something about one file, by the kind of file it is. With none on, no file list is sent. */
export function fileModules(view: 'active' | 'nurture' | 'closed'): MyHomeModule[] {
  return modulesFor(view === 'active' ? 'file' : view)
}

// ---------------------------------------------------------------------------
// What the database returns (myhome_my_view())
// ---------------------------------------------------------------------------

export interface MyHomeProperty {
  id: string
  loanId: string
  address: string
  city: string | null
  state: string | null
  zip: string | null
  price: number | null
  status: string
  isSubject: boolean
}

export interface MyHomeDocument {
  id: string
  loanId: string
  kind: 'preapproval_letter' | 'fee_worksheet' | 'loan_comparison'
  propertyId: string | null
  address: string | null
  city: string | null
  sharedAt: string
  /** Letters: the day it expires and its price. */
  expiresOn: string | null
  price: number | null
}

export interface MyHomeCore {
  firstName: string | null
  modules: MyHomeModule[]
  properties: MyHomeProperty[]
  documents: MyHomeDocument[]
}

export const DOCUMENT_TITLE: Record<MyHomeDocument['kind'], string> = { preapproval_letter: 'Pre-approval letter', fee_worksheet: 'Fee worksheet', loan_comparison: 'Loan options compared' }

/** The name a downloaded PDF gets: "Pre-approval letter - 12 Oak St.pdf". */
export function downloadName(d: Pick<MyHomeDocument, 'kind' | 'address'>): string {
  const home = d.address?.replace(/[^\w\s.-]/g, '').trim().slice(0, 60)
  return `${DOCUMENT_TITLE[d.kind]}${home ? ` - ${home}` : ''}.pdf`
}

// ---------------------------------------------------------------------------
// Passcodes
// ---------------------------------------------------------------------------

/** Capitals and digits with no look-alikes (no 0 O 1 I L). */
export const TEMPORARY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const TEMPORARY_LENGTH = 8
export const TEMPORARY_DAYS = 7
export const PASSCODE_MIN = 6
export const PASSCODE_MAX = 64

/** A temporary passcode from random bytes; bytes past the last full run of the alphabet are skipped, so every character is equally likely. */
export function temporaryPasscode(randomBytes: (n: number) => Uint8Array): string {
  const top = 256 - (256 % TEMPORARY_ALPHABET.length)
  let out = ''
  while (out.length < TEMPORARY_LENGTH) for (const b of randomBytes(16)) if (b < top && out.length < TEMPORARY_LENGTH) out += TEMPORARY_ALPHABET[b % TEMPORARY_ALPHABET.length]
  return out
}

/** What's wrong with the passcode they picked, or null. */
export function passcodeProblem(passcode: string, again: string): string | null {
  if (passcode.length < PASSCODE_MIN) return `Use at least ${PASSCODE_MIN} characters.`
  if (passcode.length > PASSCODE_MAX) return `Use ${PASSCODE_MAX} characters or fewer.`
  if (passcode !== again) return "The two passcodes don't match."
  return null
}

/** The session id inside a sign-in token (the token itself is checked by Supabase first). */
export function sessionIdOf(jwt: string): string | null {
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const id = (JSON.parse(atob(part)) as { session_id?: unknown }).session_id
    return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null
  } catch {
    return null
  }
}

export const NO_MATCH = "That didn't match. Check your email and passcode, or contact your loan officer."
export const LOCKED = 'Too many tries. Please wait 15 minutes and try again, or contact your loan officer.'
export const EXPIRED = 'Your temporary passcode has expired. Ask your loan officer for a new one.'
export const LINK_GONE = 'This MyHome link is no longer active. Ask your loan officer for a new one.'
export const MODULE_OFF = "That isn't available in your MyHome."
