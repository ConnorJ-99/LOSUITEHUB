import { describe, expect, it } from 'vitest'
import type { Address, Application, Asset, Employment, Liability } from '@/lib/api/urla'
import { INFO_READY, type InfoQuestion, type InfoTopic } from '../../../supabase/functions/document-upload/info'
import { monthsBetween, planInfoAnswers } from './infoAnswers'

const app = (v: { addresses?: Partial<Address>[]; employments?: Partial<Employment>[]; assets?: Partial<Asset>[]; liabilities?: Partial<Liability>[] } = {}) =>
  ({ borrowers: [{ contactId: 'pat', addresses: v.addresses ?? [], employments: v.employments ?? [] }], assets: v.assets ?? [], liabilities: v.liabilities ?? [] }) as unknown as Application
const plan = (a: Application, topic: InfoTopic, given: Record<string, string>, by = 'pat') => {
  const questions: InfoQuestion[] = INFO_READY[topic].questions.map((x, i) => ({ ...x, id: `q${i}` }))
  const values = Object.fromEntries(questions.filter((x) => given[x.field!.split('.')[1]]).map((x) => [x.id, given[x.field!.split('.')[1]]]))
  return planInfoAnswers(a, questions, { values, by, name: 'Pat' }, '2026-11-30')
}
const HOME = { street: '12 Oak St', city: 'Azle', state: 'TX', zip: '76020', movedIn: '2024-11-15', housing: 'I rent', rent: '1500' }

describe('answers as 1003 changes', () => {
  it('counts whole months', () => {
    expect(monthsBetween('2024-11-15', '2026-11-30')).toBe(24)
    expect(monthsBetween('2024-11-30', '2026-11-15')).toBe(23)
    expect(monthsBetween('2027-01-01', '2026-11-15')).toBe(0)
  })
  it('adds a first current address', () => {
    const c = plan(app(), 'current_address', HOME).changes[0]
    expect(c).toMatchObject({ id: null, table: 'contact_addresses', values: { kind: 'current', addressLine: '12 Oak St', housing: 'rent', monthlyRent: 1500, monthsAtAddress: 24 } })
  })
  it('replaces a different one, showing what goes, never carrying over its unit or rent', () => {
    const p = plan(app({ addresses: [{ id: 'a1', kind: 'current', addressLine: '9 Elm', unit: '4B', city: 'Azle', state: 'TX', zip: '76020', housing: 'rent', monthlyRent: 900, monthsAtAddress: 30 }] }), 'current_address', { ...HOME, housing: 'I own it', rent: '' })
    expect(p.changes[0]).toMatchObject({ id: 'a1', values: { addressLine: '12 Oak St', unit: null, monthlyRent: null, housing: 'own' } })
    expect(p.changes[0].values).not.toHaveProperty('city')
    expect(p.changes[0].values).not.toHaveProperty('kind')
    expect(p.changes[0].lines.find((l) => l.label === 'Street')).toEqual({ label: 'Street', from: '9 Elm', to: '12 Oak St' })
    expect(p.notes[0]).toMatch(/replaces 9 Elm/)
  })
  it('says when the 1003 already matches', () => {
    const p = plan(app({ addresses: [{ id: 'a1', kind: 'current', addressLine: '12 Oak St', city: 'Azle', state: 'TX', zip: '76020', housing: 'rent', monthlyRent: 1500, monthsAtAddress: 24, unit: null }] }), 'current_address', HOME)
    expect(p).toEqual({ changes: [], notes: [], matches: true })
  })
  it('a former address is its own row', () => {
    expect(plan(app({ addresses: [{ id: 'a1', kind: 'current', addressLine: '9 Elm' }] }), 'former_address', { street: '1 Old Rd', city: 'Azle', state: 'TX', zip: '76020', movedIn: '2020-01-01', movedOut: '2024-01-01', housing: 'I rented' }).changes[0]).toMatchObject({ id: null, values: { kind: 'former', monthsAtAddress: 48, housing: 'rent' } })
  })
  it('updates a debt by name, ignoring Bank / Inc', () => {
    const c = plan(app({ liabilities: [{ id: 'l1', contactId: 'pat', creditorName: 'Chase Bank', accountLast4: null, unpaidBalance: 900, monthlyPayment: 35 }] }), 'debt', { creditor: 'Chase', type: 'Credit card', balance: '0', payment: '35' }).changes[0]
    expect(c).toMatchObject({ id: 'l1', values: { unpaidBalance: 0 }, lines: [{ label: 'Balance', from: '900', to: '$0' }] })
  })
  it('picks the one with the same last 4, and never guesses between two', () => {
    const two = app({ liabilities: [{ id: 'l1', contactId: 'pat', creditorName: 'Chase', accountLast4: '1111', unpaidBalance: 5, monthlyPayment: 1 }, { id: 'l2', contactId: 'pat', creditorName: 'Chase', accountLast4: '2222', unpaidBalance: 5, monthlyPayment: 1 }] })
    expect(plan(two, 'debt', { creditor: 'Chase', balance: '50', payment: '1', last4: '2222' }).changes[0].id).toBe('l2')
    expect(plan(two, 'debt', { creditor: 'Chase', balance: '50', payment: '1' })).toMatchObject({ changes: [], notes: [expect.stringMatching(/More than one/)] })
    expect(plan(two, 'debt', { creditor: 'Chase', balance: '50', payment: '1', last4: '3333' }).changes[0].id).toBeNull()
  })
  it("never touches another borrower's own debt", () => {
    expect(plan(app({ liabilities: [{ id: 'l1', contactId: 'sam', isJoint: false, creditorName: 'Chase', accountLast4: null }] }), 'debt', { creditor: 'Chase', type: 'Credit card', balance: '50', payment: '5' }).changes[0]).toMatchObject({ id: null, values: { liabilityType: 'revolving', monthlyPayment: 5 } })
  })
  it('a checking answer does not update the savings at the same bank', () => {
    expect(plan(app({ assets: [{ id: 's1', contactId: 'pat', assetType: 'savings', institutionName: 'Chase', accountLast4: null, amount: 10 }] }), 'account', { institution: 'Chase', type: 'Checking', balance: '500' }).changes[0]).toMatchObject({ id: null, values: { assetType: 'checking', amount: 500 } })
  })
  it('jobs: updates the same employer, adds another, refuses backwards dates', () => {
    const a = app({ employments: [{ id: 'e1', status: 'current', employerName: 'Acme, Inc.', positionTitle: 'Clerk', startDate: null, employerPhone: null }] })
    expect(plan(a, 'current_job', { employer: 'ACME', title: 'Manager', start: '2020-01-01' }).changes[0]).toMatchObject({ id: 'e1', values: { positionTitle: 'Manager', startDate: '2020-01-01' } })
    expect(plan(a, 'current_job', { employer: 'Other Co', title: 'X', start: '2020-01-01' }).changes[0]).toMatchObject({ id: null, values: { status: 'current', employerName: 'Other Co' } })
    expect(plan(a, 'previous_job', { employer: 'Old', title: 'X', start: '2020-01-01', end: '2019-01-01' }).changes).toEqual([])
    expect(plan(a, 'previous_job', { employer: 'Acme', title: 'X', start: '2019-01-01', end: '2020-01-01' })).toMatchObject({ changes: [], notes: [expect.stringMatching(/current job/)] })
  })
  it('rent needs the current address first', () => {
    expect(plan(app(), 'rent', { amount: '1500' }).notes[0]).toMatch(/Add the address first/)
    expect(plan(app({ addresses: [{ id: 'a1', kind: 'current', addressLine: 'x', housing: null, monthlyRent: null }] }), 'rent', { amount: '1500', landlord: 'Joe' })).toMatchObject({ changes: [{ id: 'a1', values: { housing: 'rent', monthlyRent: 1500 } }], notes: [expect.stringMatching(/landlord/)] })
  })
  it('typed questions write nothing, nor does someone off the file', () => {
    expect(planInfoAnswers(app(), [{ id: 'a', label: 'Why?', type: 'text', required: true }], { values: { a: 'because' }, by: 'pat', name: 'Pat' }, '2026-11-30')).toEqual({ changes: [], notes: [], matches: false })
    expect(plan(app(), 'debt', { creditor: 'Chase', balance: '1', payment: '1' }, 'gone')).toMatchObject({ changes: [], notes: [expect.stringMatching(/isn't a borrower/)] })
  })
})
