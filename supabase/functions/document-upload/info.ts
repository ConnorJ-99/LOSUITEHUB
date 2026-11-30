// Info requests (Connor, 2026-11-30; docs/plans/conditions-info-signing.md,
// Stage 2): a request item that asks the borrower to type answers instead of
// uploading. Pure, with no imports: the window that asks, the borrower's
// pages, both Edge Functions and the tests share it. No SSNs, and account
// numbers are last 4 only, in the questions and in the answers.

export type QuestionType = 'text' | 'money' | 'date' | 'yes_no' | 'choice' | 'phone' | 'state' | 'zip' | 'last4'

export interface InfoQuestion {
  id: string
  label: string
  type: QuestionType
  required: boolean
  /** Choice questions only. */
  options?: string[]
  /** The 1003 field a ready-made question is for ("debt.balance"); typed questions have none. */
  field?: string
}

/** What came back. `by` is the borrower who answered. */
export interface InfoAnswers {
  values: Record<string, string>
  by: string
  name: string
}

/** The types offered for a typed question. */
export const TYPED_QUESTIONS: { value: QuestionType; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'money', label: 'Dollar amount' },
  { value: 'date', label: 'Date' },
  { value: 'yes_no', label: 'Yes / No' },
  { value: 'choice', label: 'Pick from a list' },
  { value: 'phone', label: 'Phone number' },
  { value: 'last4', label: 'Last 4 of an account' },
]

export const MAX_QUESTIONS = 20
export const MAX_ANSWER = 2000

// ---------------------------------------------------------------------------
// Ready-made questions
// ---------------------------------------------------------------------------

export const INFO_TOPICS = ['current_address', 'former_address', 'current_job', 'previous_job', 'debt', 'rent', 'account'] as const
export type InfoTopic = (typeof INFO_TOPICS)[number]

type Ready = { label: string; title: string; questions: Omit<InfoQuestion, 'id'>[] }
const q = (field: string, label: string, type: QuestionType = 'text', required = true, options?: string[]): Omit<InfoQuestion, 'id'> => ({ field, label, type, required, ...(options ? { options } : {}) })

export const HOUSING_CHOICES = ['I rent', 'I own it', 'Neither (living rent free)']
export const DEBT_CHOICES = ['Credit card', 'Loan (car, student, personal)', 'Lease (car)', 'Other']
export const ACCOUNT_CHOICES = ['Checking', 'Savings', 'Money market', 'Retirement (401k, IRA)', 'Stocks', 'Other']

const address = (t: string): Omit<InfoQuestion, 'id'>[] => [q(`${t}.street`, 'Street address'), q(`${t}.unit`, 'Apartment or unit', 'text', false), q(`${t}.city`, 'City'), q(`${t}.state`, 'State', 'state'), q(`${t}.zip`, 'ZIP code', 'zip'), q(`${t}.movedIn`, 'Date you moved in', 'date')]

export const INFO_READY: Record<InfoTopic, Ready> = {
  current_address: { label: 'Current address', title: 'Current address', questions: [...address('current_address'), q('current_address.housing', 'Do you rent or own it?', 'choice', true, HOUSING_CHOICES), q('current_address.rent', 'Monthly rent, if you rent', 'money', false)] },
  former_address: { label: 'Previous address', title: 'Previous address', questions: [...address('former_address'), q('former_address.movedOut', 'Date you moved out', 'date'), q('former_address.housing', 'Did you rent or own it?', 'choice', true, ['I rented', 'I owned it', 'Neither (lived rent free)']), q('former_address.rent', 'Monthly rent, if you rented', 'money', false)] },
  current_job: { label: 'Current employer', title: 'Current employer', questions: [q('current_job.employer', 'Employer name'), q('current_job.title', 'Your job title'), q('current_job.start', 'Date you started', 'date'), q('current_job.phone', 'Employer phone number', 'phone', false)] },
  previous_job: { label: 'Previous employer', title: 'Previous employer', questions: [q('previous_job.employer', 'Employer name'), q('previous_job.title', 'Your job title'), q('previous_job.start', 'Date you started', 'date'), q('previous_job.end', 'Date you left', 'date'), q('previous_job.phone', 'Employer phone number', 'phone', false)] },
  debt: { label: 'Debt balance and payment', title: 'Debt details', questions: [q('debt.creditor', 'Who the debt is with'), q('debt.type', 'What kind of debt is it?', 'choice', true, DEBT_CHOICES), q('debt.balance', 'Balance owed today', 'money'), q('debt.payment', 'Monthly payment', 'money'), q('debt.last4', 'Last 4 digits of the account', 'last4', false)] },
  rent: { label: 'Rent', title: 'Rent details', questions: [q('rent.amount', 'Monthly rent', 'money'), q('rent.landlord', 'Landlord or company name', 'text', false), q('rent.phone', 'Landlord phone number', 'phone', false)] },
  account: { label: 'Account balance', title: 'Account balance', questions: [q('account.institution', 'Bank or company name'), q('account.type', 'What kind of account is it?', 'choice', true, ACCOUNT_CHOICES), q('account.balance', 'Balance today', 'money'), q('account.last4', 'Last 4 digits of the account', 'last4', false)] },
}

/** Info items' keys: letters only (nothing that reads like "1099"), no vowels so they never spell a document. */
export const newInfoKey = () => `info_${Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => 'bcdfghjkmnpqrsvx'[b % 16]).join('')}`
export const isInfoItem = (ruleKey: string) => ruleKey.startsWith('info_')

// ---------------------------------------------------------------------------
// The questions
// ---------------------------------------------------------------------------

const PRIVATE = /social\s*security\s*(number|no\b|#|card)|\bssn\b|\bitin\b|\btax\s*id|\bpasswords?\b|\bpin\s*(number|code)|\brouting\b|\bcard\s*number|\bcvv\b/i
const ACCOUNT_NUMBER = /\b(account|acct)\.?\s*(number|no\b|#)/i

/** Why this question can't be asked, or null. */
export function questionProblem(x: InfoQuestion): string | null {
  const text = [x.label, ...(x.options ?? [])].join(' ')
  if (!x.label.trim()) return 'Every question needs its words.'
  if (x.label.length > 200) return 'Keep each question under 200 characters.'
  if (PRIVATE.test(text)) return "MPS HQ doesn't ask for Social Security numbers, card or routing numbers, or passwords."
  if (ACCOUNT_NUMBER.test(text) && x.type !== 'last4') return 'For an account number, use "Last 4 of an account".'
  if (x.type === 'choice' && (x.options ?? []).filter((o) => o.trim()).length < 2) return `"${x.label}" needs at least two choices.`
  if (x.type === 'choice' && (x.options ?? []).some((o) => o.length > 100)) return 'Keep each choice under 100 characters.'
  return null
}

export function questionsProblem(list: InfoQuestion[]): string | null {
  if (!list.length) return 'Add at least one question.'
  if (list.length > MAX_QUESTIONS) return `Ask at most ${MAX_QUESTIONS} questions at once.`
  for (const x of list) {
    const p = questionProblem(x)
    if (p) return p
  }
  return list.some((x) => x.required) ? null : 'At least one question must be required.'
}

// ---------------------------------------------------------------------------
// The answers
// ---------------------------------------------------------------------------

/** Words that hold something like an SSN or a full account number. Phone numbers and dates are fine. */
export function looksPrivate(text: string): boolean {
  const t = text
    .replace(/(?<!\d)(\+?1[ .-]?)?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?!\d)/g, ' ')
    .replace(/(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/g, ' ')
    .replace(/(?<!\d)\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}(?!\d)/g, ' ')
  return /\d{8,}/.test(t) || /(?<!\d)\d{3}[ .-]?\d{2}[ .-]?\d{4}(?!\d)/.test(t) || /(?<!\d)\d{4}[ -]\d{4}[ -]\d{4}/.test(t)
}

const PRIVATE_ANSWER = 'Please leave out Social Security numbers and full account numbers (the last 4 digits are fine).'

function realDate(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  if (!m) return false
  const [y, mo, d] = m.slice(1).map(Number)
  const at = new Date(Date.UTC(y, mo - 1, d))
  return y >= 1900 && y <= 2100 && at.getUTCMonth() === mo - 1 && at.getUTCDate() === d
}

/** One answer, tidied up, or what's wrong with it. A blank is fine when it isn't required. */
export function cleanAnswer(x: InfoQuestion, raw: unknown): { value: string } | { problem: string } {
  const v = typeof raw === 'string' ? raw.trim() : ''
  if (!v) return x.required ? { problem: 'Please answer this one.' } : { value: '' }
  if (v.length > MAX_ANSWER) return { problem: 'That answer is too long.' }
  const digits = v.replace(/\D/g, '')
  if (x.type === 'money') {
    const n = v.replace(/[$,\s]/g, '')
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(n)) return { problem: 'Type a dollar amount, like 1,250.' }
    return { value: String(Number(n)) }
  }
  if (x.type === 'date') return realDate(v) ? { value: v } : { problem: 'Pick a date.' }
  if (x.type === 'yes_no') return v === 'yes' || v === 'no' ? { value: v } : { problem: 'Pick Yes or No.' }
  if (x.type === 'choice') return (x.options ?? []).includes(v) ? { value: v } : { problem: 'Pick one of the choices.' }
  if (x.type === 'phone') {
    const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
    return ten.length === 10 && /^[\d\s().+-]+$/.test(v) ? { value: ten } : { problem: 'Type a 10-digit phone number.' }
  }
  if (x.type === 'state') return /^[A-Za-z]{2}$/.test(v) ? { value: v.toUpperCase() } : { problem: 'Type the 2-letter state, like TX.' }
  if (x.type === 'zip') return /^\d{5}(-\d{4})?$/.test(v) ? { value: v } : { problem: 'Type the 5-digit ZIP code.' }
  if (x.type === 'last4') return /^\d{4}$/.test(v) ? { value: v } : { problem: 'Only the last 4 digits, please.' }
  return looksPrivate(v) ? { problem: PRIVATE_ANSWER } : { value: v }
}

/** Every answer checked: the tidy values to save, or the problem under each question. Anything not asked is dropped. */
export function cleanAnswers(list: InfoQuestion[], raw: unknown): { ok: true; values: Record<string, string> } | { ok: false; problems: Record<string, string> } {
  const given = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const values: Record<string, string> = {}
  const problems: Record<string, string> = {}
  for (const x of list) {
    const r = cleanAnswer(x, given[x.id])
    if ('problem' in r) problems[x.id] = r.problem
    else if (r.value) values[x.id] = r.value
  }
  if (Object.keys(problems).length) return { ok: false, problems }
  if (!Object.keys(values).length) return { ok: false, problems: list[0] ? { [list[0].id]: 'Please answer this one.' } : {} }
  return { ok: true, values }
}

/** An answer as people read it: "$1,250", "Yes", "Mar 1, 2024", "(817) 555-0100". */
export function showAnswer(x: InfoQuestion, value: string | undefined): string {
  if (!value) return '—'
  if (x.type === 'money') {
    const n = Number(value)
    return `$${n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`
  }
  if (x.type === 'date' && realDate(value)) return new Date(`${value}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
  if (x.type === 'yes_no') return value === 'yes' ? 'Yes' : 'No'
  if (x.type === 'phone') return `(${value.slice(0, 3)}) ${value.slice(3, 6)}-${value.slice(6)}`
  if (x.type === 'last4') return `••••${value}`
  return value
}

/** What the borrower's page gets for an info item: the answers only go back to whoever typed them. */
export const infoFor = (item: { ask: string | null; questions: InfoQuestion[] | null; answers: InfoAnswers | null }, contactId: string): { questions?: InfoQuestion[]; answers?: Record<string, string> } =>
  item.ask !== 'info' ? {} : { questions: item.questions ?? [], ...(item.answers && item.answers.by === contactId ? { answers: item.answers.values } : {}) }
