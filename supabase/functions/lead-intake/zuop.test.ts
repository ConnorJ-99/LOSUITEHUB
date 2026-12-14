import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { normalizeLead } from './normalize.ts'
import { isZuop, memberEmail, readZuop, zuopSignatureOk } from './zuop.ts'

const lead = { id: 'z-1', workspace_id: 'w', full_name: 'Jane TEST', email: 'Jane@Example.com', phone: '+12145550123', source: 'facebook', status: 'new', assigned_to: null, inquiry: 'Refinance my home', tags: [], custom_fields: { purchase_price: '$450k' } }
const clean = (body: unknown, event: string | null = 'lead.created') => {
  const z = readZuop(body, event)
  const n = normalizeLead(z.fields, 'lead')
  if ('error' in n) throw new Error(n.error)
  return { z, n }
}

describe('leads from Zuop', () => {
  it('reads the standard webhook, wrapped in any of the usual ways', () => {
    for (const body of [{ event: 'lead.created', lead }, { event: 'lead.created', data: { lead } }, { event: 'lead.created', data: lead }, { payload: { lead } }, lead]) {
      const { z, n } = clean(body)
      expect(z.skip).toBeNull()
      expect(n).toMatchObject({ firstName: 'Jane', lastName: 'TEST', email: 'jane@example.com', phone: '2145550123', purpose: 'refinance_rate_term', purchasePrice: 450000, source: 'Zuop · facebook', externalId: 'zuop:z-1', formLeadId: null, assignedToEmail: null })
    }
  })

  it('finds the loan officer email wherever it is put', () => {
    const lo = 'LO@company.test'
    const bodies = [
      { assigned_lo_email: lo, lead },
      { data: { lead, loan_officer_email: lo } },
      { lead: { ...lead, assigned_to: { id: 'u1', email: lo } } },
      { lead: { ...lead, assigned_to: lo } },
      { lead: { ...lead, custom_fields: { 'Assigned LO Email': lo } } },
      { lead: { ...lead, custom_fields: [{ key: 'assigned_to_email', value: lo }] } },
      { lead: { ...lead, raw_payload: { form_type: 'x', payload: { assigned_to_email: lo, lead_id: 'step-9' } } } },
    ]
    for (const b of bodies) {
      const { z, n } = clean(b)
      expect(n.assignedToEmail).toBe('lo@company.test')
      expect(n.formLeadId).toBeNull()
      expect(z.loUserId).toBeNull()
    }
  })

  it('a Zuop user id is looked up among the members', () => {
    const { z } = clean({ lead: { ...lead, assigned_to: 'u2' } })
    expect(z.loUserId).toBe('u2')
    expect(memberEmail({ data: [{ user_id: 'u1', email: 'a@b.test' }, { user_id: 'u2', email: 'C@d.test' }] }, 'u2')).toBe('c@d.test')
    expect(memberEmail({ data: { members: [{ id: 'u2', email: 'c@d.test' }] } }, 'u2')).toBe('c@d.test')
    expect(memberEmail(null, 'u2')).toBeNull()
  })

  it('skips other events, tests and our own leads coming back', () => {
    expect(readZuop({ lead }, 'lead.updated').skip).toContain('lead.updated')
    expect(readZuop({ event: 'message.received', data: {} }, null).skip).toContain('message.received')
    expect(readZuop({ test: true, lead }, 'lead.created').skip).toBe('Test received.')
    expect(readZuop({ lead: { ...lead, source: 'MPS-HQ' } }, 'lead.created').skip).toContain('MPS-HQ')
    expect(readZuop({ lead: { ...lead, tags: ['MPS-HQ', 'Purchase'] } }, 'lead.created').skip).toContain('MPS-HQ')
  })

  it('never keeps a Social Security number', () => {
    const { n } = clean({ lead: { ...lead, custom_fields: { ssn: '123-45-6789', note: 'mine is 123-45-6789' } } })
    expect(JSON.stringify(n)).not.toContain('6789')
  })

  it('tells Zuop from the website', () => {
    expect(isZuop('/lead-intake', 'lead.created', {})).toBe(true)
    expect(isZuop('/lead-intake/zuop', null, {})).toBe(true)
    expect(isZuop('/lead-intake', null, { event: 'lead.created', lead })).toBe(true)
    expect(isZuop('/lead-intake', null, { form_type: 'homepage_quote', payload: { email: 'a@b.test' } })).toBe(false)
  })

  it('checks the signature over the raw body', async () => {
    const secret = 'a-long-enough-test-secret'
    const raw = JSON.stringify({ lead })
    const sig = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`
    expect(await zuopSignatureOk(raw, sig, secret)).toBe(true)
    expect(await zuopSignatureOk(`${raw} `, sig, secret)).toBe(false)
    expect(await zuopSignatureOk(raw, sig, undefined)).toBe(false)
    expect(await zuopSignatureOk(raw, null, secret)).toBe(false)
  })
})
