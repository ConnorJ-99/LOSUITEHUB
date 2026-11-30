// Info requests (Connor, 2026-11-30, Stage 2): a borrower's answers to the
// ready-made questions, as changes to the 1003. Pure: works out what each
// would add or replace; nothing is written until someone clicks "Add to the
// 1003". Typed questions have no field, so they're only read.

import type { Application } from '@/lib/api/urla'
import { INFO_READY, INFO_TOPICS, showAnswer, type InfoAnswers, type InfoQuestion, type InfoTopic } from '../../../supabase/functions/document-upload/info'
import type { AssetType, HousingKind, LiabilityType } from './options'

export interface InfoChange {
  topic: InfoTopic
  table: 'contact_addresses' | 'employments' | 'assets' | 'liabilities'
  /** The row it updates; null = a new one. */
  id: string | null
  title: string
  values: Record<string, string | number | boolean | null>
  /** Each figure it would write: what's there now and what it becomes. */
  lines: { label: string; from: string | null; to: string }[]
}

export interface InfoPlan {
  changes: InfoChange[]
  /** Why something can't go on the 1003 by itself. */
  notes: string[]
  /** Nothing to write: the 1003 already says this. */
  matches: boolean
}

const HOUSING: Record<string, HousingKind> = { 'I rent': 'rent', 'I own it': 'own', 'Neither (living rent free)': 'no_primary_expense', 'I rented': 'rent', 'I owned it': 'own', 'Neither (lived rent free)': 'no_primary_expense' }
const DEBT: Record<string, LiabilityType> = { 'Credit card': 'revolving', 'Loan (car, student, personal)': 'installment', 'Lease (car)': 'lease', Other: 'other' }
const ACCOUNT: Record<string, AssetType> = { Checking: 'checking', Savings: 'savings', 'Money market': 'money_market', 'Retirement (401k, IRA)': 'retirement', Stocks: 'stocks', Other: 'other_liquid' }

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/\b(inc|llc|corp|co|the|bank|na)\b/g, ' ').replace(/[^a-z0-9]+/g, '')

/** Whole months from one date to another, never negative. */
export function monthsBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number)
  const [y2, m2, d2] = to.split('-').map(Number)
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0))
}

/** The one row it could be: by last 4 when both have it, else the only one of that name. undefined = more than one fits. */
function sameAccount<T extends { accountLast4: string | null }>(rows: T[], last4: string | undefined): T | null | undefined {
  const exact = last4 ? rows.filter((r) => r.accountLast4 === last4) : []
  if (exact.length === 1) return exact[0]
  const open = last4 ? rows.filter((r) => !r.accountLast4) : rows
  if (exact.length > 1 || open.length > 1) return undefined
  return open[0] ?? null
}

/** What these answers would add to or replace on the 1003. answeredOn = the day they were typed. */
export function planInfoAnswers(app: Application, questions: InfoQuestion[], answers: InfoAnswers, answeredOn: string): InfoPlan {
  const changes: InfoChange[] = []
  const notes: string[] = []
  let seen = false
  const who = app.borrowers.find((b) => b.contactId === answers.by)
  for (const topic of INFO_TOPICS) {
    const asked = questions.filter((x) => x.field?.startsWith(`${topic}.`) && answers.values[x.id])
    if (!asked.length) continue
    seen = true
    if (!who) {
      notes.push(`${answers.name || 'The person who answered'} isn't a borrower on this file any more.`)
      continue
    }
    const at = (f: string) => asked.find((x) => x.field === `${topic}.${f}`)
    const val = (f: string) => {
      const x = at(f)
      return x ? answers.values[x.id] : undefined
    }
    const shown = (f: string) => {
      const x = at(f)
      return x ? showAnswer(x, answers.values[x.id]) : ''
    }
    const money = (f: string) => {
      const v = val(f)
      return v === undefined ? undefined : Number(v)
    }
    const add = (table: InfoChange['table'], row: object | null, name: string, put: [column: string, value: string | number | undefined, label: string, shows: string][], base: InfoChange['values']) => {
      const have = row as Record<string, unknown> | null
      const changed = put.filter(([col, v]) => v !== undefined && v !== '' && (!have || String(have[col] ?? '').trim().toLowerCase() !== String(v).trim().toLowerCase()))
      if (!changed.length) return
      const money$ = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('en-US') : String(v).replace(/_/g, ' '))
      changes.push({
        topic,
        table,
        id: (have?.id as string | undefined) ?? null,
        title: `${have ? 'Update' : 'Add'} ${name}`,
        values: { ...(have ? {} : base), ...Object.fromEntries(changed.map(([col, v]) => [col, v as string | number])) },
        lines: changed.map(([col, , label, shows]) => ({ label, from: have && have[col] !== null && have[col] !== undefined && have[col] !== '' ? money$(have[col]) : null, to: shows })),
      })
    }

    if (topic === 'current_address' || topic === 'former_address') {
      const street = val('street')
      if (!street) {
        notes.push(`${INFO_READY[topic].label}: no street address was given.`)
        continue
      }
      const kind = topic === 'current_address' ? 'current' : 'former'
      const row = kind === 'current' ? who.addresses.find((a) => a.kind === 'current') : who.addresses.find((a) => a.kind === 'former' && norm(a.addressLine) === norm(street))
      const moved = val('movedIn')
      const until = kind === 'current' ? answeredOn : val('movedOut')
      const months = moved && until ? monthsBetween(moved, until) : undefined
      const housing = val('housing') ? HOUSING[val('housing')!] : undefined
      // A different current address: the old one isn't moved to former by itself.
      if (kind === 'current' && row && norm(row.addressLine) !== norm(street)) notes.push(`This replaces ${row.addressLine} as the current address. Add that one as a former address if they lived there in the last 2 years.`)
      const other = kind === 'current' && !!row && norm(row.addressLine) !== norm(street)
      add('contact_addresses', row ?? null, kind === 'current' ? 'the current address' : 'a former address', [
        ['addressLine', street, 'Street', street],
        ['unit', val('unit'), 'Unit', shown('unit')],
        ['city', val('city'), 'City', shown('city')],
        ['state', val('state'), 'State', shown('state')],
        ['zip', val('zip'), 'ZIP', shown('zip')],
        ['housing', housing, 'Housing', shown('housing')],
        ['monthlyRent', housing === 'rent' ? money('rent') : undefined, 'Monthly rent', shown('rent')],
        ['monthsAtAddress', months, 'Months there', months === undefined ? '' : String(months)],
      ], { kind, country: 'US' })
      // The old address's unit and rent never carry over to the new one.
      const last = changes[changes.length - 1]
      if (last && last.topic === topic && row) {
        if (other && !val('unit') && row.unit) (last.values.unit = null), last.lines.push({ label: 'Unit', from: row.unit, to: 'none' })
        if (row.monthlyRent && ((housing && housing !== 'rent') || (other && money('rent') === undefined))) (last.values.monthlyRent = null), last.lines.push({ label: 'Monthly rent', from: row.monthlyRent.toLocaleString('en-US'), to: 'none' })
      }
    } else if (topic === 'current_job' || topic === 'previous_job') {
      const employer = val('employer')
      if (!employer) {
        notes.push(`${INFO_READY[topic].label}: no employer name was given.`)
        continue
      }
      const status = topic === 'current_job' ? 'current' : 'previous'
      const same = who.employments.filter((e) => e.status === status && norm(e.employerName) === norm(employer))
      if (same.length > 1) {
        notes.push(`More than one ${status} job at ${employer} is on the 1003. Update it there.`)
        continue
      }
      const start = val('start')
      const end = val('end')
      if (start && end && end < start) {
        notes.push(`${employer}: the date they left is before the date they started.`)
        continue
      }
      if (topic === 'previous_job' && !same.length && who.employments.some((e) => e.status === 'current' && norm(e.employerName) === norm(employer))) notes.push(`${employer} is on the 1003 as a current job. Change that one to previous there instead.`)
      else
        add('employments', same[0] ?? null, `the ${status} job at ${employer}`, [
          ...(same[0] ? [] : ([['employerName', employer, 'Employer', employer]] as [string, string, string, string][])),
          ['positionTitle', val('title'), 'Job title', shown('title')],
          ['startDate', start, 'Started', shown('start')],
          ['endDate', end, 'Left', shown('end')],
          ['employerPhone', val('phone'), 'Phone', shown('phone')],
        ], { status, sortOrder: who.employments.length })
    } else if (topic === 'debt') {
      const creditor = val('creditor')
      const mine = app.liabilities.filter((l) => (l.contactId === who.contactId || l.isJoint) && norm(l.creditorName) === norm(creditor))
      const row = sameAccount(mine, val('last4'))
      if (!creditor || row === undefined) {
        notes.push(creditor ? `More than one debt with ${creditor} is on the 1003. Update the right one there.` : 'Debt: no creditor name was given.')
        continue
      }
      const type = val('type') ? DEBT[val('type')!] : undefined
      add('liabilities', row, `the ${creditor} debt`, [
        ...(row ? [] : ([['creditorName', creditor, 'Creditor', creditor], ['liabilityType', type ?? 'other', 'Type', shown('type') || 'Other']] as [string, string, string, string][])),
        ['unpaidBalance', money('balance'), 'Balance', shown('balance')],
        ['monthlyPayment', money('payment'), 'Monthly payment', shown('payment')],
        ['accountLast4', val('last4'), 'Account', shown('last4')],
      ], {})
    } else if (topic === 'account') {
      const bank = val('institution')
      const type = val('type') ? ACCOUNT[val('type')!] : undefined
      const mine = app.assets.filter((a) => (a.contactId === who.contactId || a.isJoint) && norm(a.institutionName) === norm(bank) && (!type || a.assetType === type))
      const row = sameAccount(mine, val('last4'))
      if (!bank || row === undefined) {
        notes.push(bank ? `More than one account like this at ${bank} is on the 1003. Update the right one there.` : 'Account: no bank name was given.')
        continue
      }
      if (!row && money('balance') === undefined) {
        notes.push('Account: no balance was given.')
        continue
      }
      add('assets', row, `the ${bank} account`, [
        ...(row ? [] : ([['institutionName', bank, 'Bank', bank], ['assetType', type ?? 'other_liquid', 'Type', shown('type') || 'Other']] as [string, string, string, string][])),
        ['amount', money('balance'), 'Balance', shown('balance')],
        ['accountLast4', val('last4'), 'Account', shown('last4')],
      ], {})
    } else if (topic === 'rent') {
      const now = who.addresses.find((a) => a.kind === 'current')
      if (!now) {
        notes.push('Rent goes on the current address, and there isn’t one on the 1003 yet. Add the address first.')
        continue
      }
      add('contact_addresses', now, 'the rent on the current address', [
        ['housing', 'rent', 'Housing', 'Rent'],
        ['monthlyRent', money('amount'), 'Monthly rent', shown('amount')],
      ], {})
      if (val('landlord') || val('phone')) notes.push('The 1003 has no place for the landlord, so those answers stay here.')
    }
  }
  return { changes, notes, matches: seen && !changes.length }
}
