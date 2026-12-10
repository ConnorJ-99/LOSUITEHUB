import { describe, expect, it } from 'vitest'
import { closedPatch, createBody, inquiryFor, leadIdFrom, memberIdFor, phone10, problemFrom, type PushFacts } from './payload'

const facts: PushFacts = {
  firstName: 'Linda ',
  lastName: 'Garza',
  email: ' Linda@Example.com ',
  phone: '+1 (214) 555-0100',
  purpose: 'purchase',
  amount: 382500,
  closingDate: '2026-12-19',
  home: { addressLine: '1418 Willow Bend Dr', city: 'Frisco', state: 'TX', zip: '75034' },
  assignedTo: 'u-1',
}

describe('zuop payload', () => {
  it('sends a new lead quietly, with only contact facts', () => {
    expect(createBody('lead', facts)).toEqual({
      full_name: 'Linda Garza',
      email: 'linda@example.com',
      phone: '2145550100',
      inquiry: 'Purchase · $383K',
      lead_source: 'MPS-HQ',
      tags: ['MPS-HQ', 'Purchase'],
      run_intake: false,
      address: '1418 Willow Bend Dr',
      city: 'Frisco',
      state: 'TX',
      zip: '75034',
      assigned_to: 'u-1',
    })
  })

  it('sends a closed client as a past customer, never with run_intake', () => {
    const b = createBody('customer', facts)!
    expect(b.existing_customer).toBe(true)
    expect('run_intake' in b).toBe(false)
    expect(b.tags).toEqual(['MPS-HQ', 'Purchase', 'Closed loan'])
    expect(b.inquiry).toBe('Closed Dec 2026 · Purchase · $383K')
  })

  it('needs an email or phone, and leaves out a placeholder address', () => {
    expect(createBody('lead', { ...facts, email: 'nope', phone: '555' })).toBeNull()
    const b = createBody('lead', { ...facts, email: null, home: { addressLine: 'TBD', city: null, state: 'TX', zip: null }, assignedTo: null })!
    expect(b.address).toBeUndefined()
    expect(b.state).toBe('TX')
    expect(b.email).toBeUndefined()
    expect(b.assigned_to).toBeUndefined()
  })

  it('reads phones, inquiries and Zuop answers', () => {
    expect(phone10('12145550100')).toBe('2145550100')
    expect(phone10('555-0100')).toBeNull()
    expect(inquiryFor('lead', { purpose: 'heloc', amount: 1_250_000, closingDate: null })).toBe('HELOC · $1.3M')
    expect(inquiryFor('customer', { purpose: null, amount: null, closingDate: null })).toBe('Closed loan · Mortgage')
    expect(leadIdFrom({ success: true, data: { id: 'L1' } })).toBe('L1')
    expect(leadIdFrom({ success: false, error: 'Already a lead', details: { lead_id: 'L2', matched_on: 'email' } })).toBe('L2')
    expect(leadIdFrom({ success: false, error: 'bad' })).toBeNull()
    expect(memberIdFor({ data: [{ user_id: 'a', email: 'Connor@MPS.mortgage' }] }, 'connor@mps.mortgage')).toBe('a')
    expect(memberIdFor({ data: { members: [{ user_id: 'b', email: 'x@y.com' }] } }, 'x@y.com')).toBe('b')
    expect(memberIdFor({ data: [] }, 'x@y.com')).toBeNull()
    // Their Zuop login uses another email: found by full name instead.
    expect(memberIdFor({ data: [{ user_id: 'c', email: 'cp@gmail.com', full_name: 'Connor  Jacquart' }] }, 'connor@mps.mortgage', 'connor jacquart')).toBe('c')
    expect(memberIdFor({ data: [{ user_id: 'c', email: 'cp@gmail.com', full_name: 'Someone Else' }] }, 'connor@mps.mortgage', 'Connor Jacquart')).toBeNull()
    expect(problemFrom(400, { error: 'Unknown field foo' })).toBe('Zuop answered 400: Unknown field foo')
    expect(closedPatch('refinance_rate_term')).toEqual({ status: 'won', add_tags: ['MPS-HQ', 'Closed loan', 'Refinance'] })
  })
})
