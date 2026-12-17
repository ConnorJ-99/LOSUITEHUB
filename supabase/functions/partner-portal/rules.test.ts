import { describe, expect, it } from 'vitest'
import {
  checkImage,
  checkPrequal,
  checkProfile,
  checkRequest,
  checkSmsSignup,
  hasSsn,
  intakePayload,
  loginEmailFor,
  passwordProblem,
  portalClient,
  portalUrl,
  prequalUrl,
  sniffImage,
  temporaryPasscode,
  trackerFor,
  type PortalClientRow,
} from './rules'

const ID = '00000000-0000-4000-8000-000000000001'

describe('links and logins', () => {
  it('builds the portal and prequal links', () => {
    expect(portalUrl('https://x.app/')).toBe('https://x.app/partner')
    expect(prequalUrl('https://x.app', 'pat-lee')).toBe('https://x.app/prequal/pat-lee')
    expect(loginEmailFor(ID)).toBe(`partner-${ID}@portal.mps.mortgage`)
  })
  it('makes 8-character temporary passcodes without look-alikes', () => {
    let i = 0
    const p = temporaryPasscode((n) => Uint8Array.from({ length: n }, () => i++ % 256))
    expect(p).toMatch(/^[A-HJKMNP-Z2-9]{8}$/)
  })
  it('asks for an 8+ character password typed twice', () => {
    expect(passwordProblem('short', 'short')).toMatch(/at least 8/)
    expect(passwordProblem('long enough', 'long enougH')).toMatch(/match/)
    expect(passwordProblem('long enough', 'long enough')).toBeNull()
  })
})

describe('checkSmsSignup (Zuop PARTNER)', () => {
  it('takes flat or nested fields and needs an email', () => {
    expect(checkSmsSignup({ first_name: ' Pat ', last_name: 'Lee', phone: '+1 (214) 555-0102', email: 'PAT@X.com', assigned_lo: 'Connor@MPS.mortgage' })).toEqual({
      ok: true,
      value: { first_name: 'Pat', last_name: 'Lee', phone: '2145550102', email: 'pat@x.com', assigned_lo: 'connor@mps.mortgage' },
    })
    const nested = checkSmsSignup({ contact: { firstName: 'Pat', email: 'p@x.com', phone: '12' }, assigned_lo: 'nope' })
    expect(nested).toEqual({ ok: true, value: { first_name: 'Pat', last_name: '', phone: null, email: 'p@x.com', assigned_lo: null } })
    expect(checkSmsSignup({ first_name: 'Pat', phone: '2145550102' }).ok).toBe(false)
    expect(checkSmsSignup({ email: 'p@x.com' }).ok).toBe(false)
    expect(checkSmsSignup([]).ok).toBe(false)
  })
})

describe('checkPrequal', () => {
  const good = { firstName: 'Tess', lastName: 'Buyer', email: 'T@x.com', phone: '', purchasePrice: '$425,000', downPayment: '20000', creditRange: '720-759', timeline: 'In 1–3 months', firstTimeBuyer: true, textsOk: true }
  it('cleans the answers and builds a purchase lead for the realtor\'s loan officer', () => {
    const c = checkPrequal(good)
    expect(c.ok).toBe(true)
    if (!c.ok) return
    expect(c.value).toMatchObject({ email: 't@x.com', phone: null, purchasePrice: 425000, downPayment: 20000, firstTimeBuyer: true, vaEligible: null })
    const lead = intakePayload(c.value, { name: 'Pat Lee', slug: 'pat-lee' }, 'connor@mps.mortgage')
    expect(lead).toMatchObject({ kind: 'lead', purpose: 'purchase', credit_score: 720, sms_consent: 'true', form_type: 'partner_prequal', assigned_to_email: 'connor@mps.mortgage', source: 'Partner link: Pat Lee' })
    expect(lead.answers.partner_link).toBe('pat-lee')
  })
  it('refuses robots, missing contact, bad choices and SSNs', () => {
    expect(checkPrequal({ ...good, website: 'spam' }).ok).toBe(false)
    expect(checkPrequal({ ...good, email: '', phone: '' })).toEqual({ ok: false, error: 'Give an email or a phone number so we can reach you.' })
    expect(checkPrequal({ ...good, phone: '555' }).ok).toBe(false)
    expect(checkPrequal({ ...good, creditRange: '900' }).ok).toBe(false)
    expect(checkPrequal({ ...good, timeline: 'soon' }).ok).toBe(false)
    expect(checkPrequal({ ...good, purchasePrice: '5' }).ok).toBe(false)
    expect(checkPrequal({ ...good, note: 'my ssn 123-45-6789' }).ok).toBe(false)
    expect(checkPrequal({ ...good, lastName: '' }).ok).toBe(false)
  })
  it('spots SSN-shaped numbers', () => {
    expect(hasSsn('123 45 6789')).toBe(true)
    expect(hasSsn('123456789')).toBe(true)
    expect(hasSsn('call 214-555-0102')).toBe(false)
  })
})

describe('checkRequest and checkProfile', () => {
  it('takes a property and price for a client', () => {
    const c = checkRequest({ loanId: ID, address: ' 123  Oak St ', city: 'Frisco', state: 'tx', zip: '75034', purchasePrice: '425,000', taxesYearly: '9000', hoaMonthly: '', targetClosingOn: '2027-02-01', notes: 'Offer Friday' }, '2026-12-16')
    expect(c).toEqual({ ok: true, value: { loanId: ID, request: { address: '123 Oak St', city: 'Frisco', state: 'TX', zip: '75034', purchasePrice: 425000, taxesYearly: 9000, hoaMonthly: null, targetClosingOn: '2027-02-01', notes: 'Offer Friday' } } })
  })
  it('refuses a missing price, bad state or ZIP, a past date or no client', () => {
    const base = { loanId: ID, address: '123 Oak St', purchasePrice: 400000 }
    expect(checkRequest({ ...base, purchasePrice: '' }, '2026-12-16').ok).toBe(false)
    expect(checkRequest({ ...base, state: 'Texas' }, '2026-12-16').ok).toBe(false)
    expect(checkRequest({ ...base, zip: '7503' }, '2026-12-16').ok).toBe(false)
    expect(checkRequest({ ...base, targetClosingOn: '2026-12-01' }, '2026-12-16').ok).toBe(false)
    expect(checkRequest({ ...base, loanId: 'x' }, '2026-12-16').ok).toBe(false)
  })
  it('changes only the profile fields sent, never the email', () => {
    expect(checkProfile({ name: ' Pat Lee ', phone: '2145550102', licenseNumber: '0654321', email: 'x@y.z' })).toEqual({ ok: true, value: { name: 'Pat Lee', phone: '(214) 555-0102', licenseNumber: '0654321' } })
    expect(checkProfile({ brokerage: '' })).toEqual({ ok: true, value: { brokerage: null } })
    expect(checkProfile({ email: 'x@y.z' }).ok).toBe(false)
    expect(checkProfile({ name: '' }).ok).toBe(false)
    expect(checkProfile({ licenseNumber: 'has spaces !' }).ok).toBe(false)
  })
})

describe('checkImage', () => {
  const png = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0))
  it('reads the type from the first bytes', () => {
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.type).toBe('image/jpeg')
    expect(sniffImage(new TextEncoder().encode('%PDF-1.4'))).toBeNull()
    const c = checkImage({ kind: 'logo', contentBase64: `data:image/png;base64,${png}` })
    expect(c.ok && c.value.ext).toBe('png')
  })
  it('refuses other files, other kinds and big pictures; remove needs no picture', () => {
    expect(checkImage({ kind: 'logo', contentBase64: btoa('%PDF-1.4 hello') }).ok).toBe(false)
    expect(checkImage({ kind: 'banner', contentBase64: png }).ok).toBe(false)
    expect(checkImage({ kind: 'headshot', contentBase64: 'A'.repeat(3_000_000) }).ok).toBe(false)
    expect(checkImage({ kind: 'headshot', remove: true })).toEqual({ ok: true, value: { kind: 'headshot', bytes: null, ext: '', type: '' } })
  })
})

describe('the tracker a realtor sees', () => {
  const row = (over: Partial<PortalClientRow>): PortalClientRow => ({
    loanId: ID, borrower: 'Tess Buyer', role: 'buyer_agent', purpose: 'purchase', stage: 'pre_approved', createdOn: '2026-11-01',
    contractDate: null, closingDate: null, stageDates: {}, milestones: {}, steps: {}, requests: [], ...over,
  })
  it('marks steps reached by stage, with the dates known', () => {
    const t = trackerFor(row({ stage: 'processing', stageDates: { pre_qualified: '2026-11-02', under_contract: '2026-12-01' }, contractDate: '2026-11-30', steps: { appraisal: '2026-12-03' }, closingDate: '2027-01-10' }))
    expect(t.map((s) => [s.key, s.done, s.on])).toEqual([
      ['pre_qualified', true, '2026-11-02'],
      ['pre_approved', true, null],
      ['under_contract', true, '2026-11-30'],
      ['appraisal_ordered', true, '2026-12-03'],
      ['appraisal_received', false, null],
      ['underwriting', false, null],
      ['clear_to_close', false, null],
      ['closing', false, '2027-01-10'],
    ])
    expect(t.at(-1)?.planned).toBe(true)
  })
  it('uses the milestones for underwriting and clear to close, and shows Closed', () => {
    const t = trackerFor(row({ stage: 'closed', milestones: { submitted: '2026-12-05', in_underwriting: '2026-12-04', clear_to_close: '2026-12-20' }, closingDate: '2026-12-28' }))
    expect(t.find((s) => s.key === 'underwriting')?.on).toBe('2026-12-04')
    expect(t.find((s) => s.key === 'clear_to_close')).toMatchObject({ done: true, on: '2026-12-20' })
    expect(t.at(-1)).toMatchObject({ label: 'Closed', done: true, planned: false })
  })
  it('says what the realtor can do, in their words', () => {
    expect(portalClient(row({ stage: 'lead', borrower: ' ' }))).toMatchObject({ borrower: 'Your client', stageLabel: 'Getting started', canRequest: false })
    expect(portalClient(row({ stage: 'home_search' })).canRequest).toBe(true)
    expect(portalClient(row({ stage: 'under_contract' })).canRequest).toBe(false)
  })
})
