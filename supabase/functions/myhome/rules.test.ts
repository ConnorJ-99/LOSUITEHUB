import { describe, expect, it } from 'vitest'
import { INVITE_TOKEN, areaForCounty, assetProblem, countyName, emailLooksValid, fileLabel, loanLine, orderFiles, pickAccount, trimClosed, viewFor, zillowUrl, type MyHomeClosed, type MyHomeFile } from './rules'

describe('emails and links', () => {
  it('the link token is 64 lowercase hex characters', () => {
    expect(INVITE_TOKEN.test('a'.repeat(64))).toBe(true)
    expect(INVITE_TOKEN.test('A'.repeat(64))).toBe(false)
    expect(INVITE_TOKEN.test('a'.repeat(63))).toBe(false)
  })
  it('checks the email loosely', () => {
    expect(emailLooksValid('maya@test.com')).toBe(true)
    expect(emailLooksValid('maya @test.com')).toBe(false)
    expect(emailLooksValid('maya@test')).toBe(false)
  })
})

describe('pickAccount', () => {
  const maya = { accountId: 'a1', status: 'active' as const, contactEmail: 'Maya.Test@Example.com' }
  it('finds the account by email, any case and spaces', () => {
    expect(pickAccount([maya], '  maya.test@example.com ')).toEqual({ accountId: 'a1' })
  })
  it('an invited account counts; a turned-off one does not', () => {
    expect(pickAccount([{ ...maya, status: 'invited' }], 'maya.test@example.com')).toEqual({ accountId: 'a1' })
    expect(pickAccount([{ ...maya, status: 'off' }], 'maya.test@example.com')).toEqual({ problem: 'none' })
  })
  it('two people with one email: nobody signs in', () => {
    expect(pickAccount([maya, { ...maya, accountId: 'a2' }], 'maya.test@example.com')).toEqual({ problem: 'shared' })
  })
  it('a different email: none', () => {
    expect(pickAccount([maya], 'other@example.com')).toEqual({ problem: 'none' })
    expect(pickAccount([maya], '')).toEqual({ problem: 'none' })
  })
})

describe('files', () => {
  it('picks the view from the stage', () => {
    expect(viewFor('processing')).toBe('active')
    expect(viewFor('underwriting')).toBe('active')
    expect(viewFor('lead')).toBe('active')
    expect(viewFor('nurture')).toBe('nurture')
    expect(viewFor('closed')).toBe('closed')
    expect(viewFor('lost')).toBeNull()
  })
  it('labels the chips', () => {
    expect(fileLabel({ view: 'active', purpose: 'purchase', address: '1420 Oak Ridge Dr, Frisco' })).toBe('Purchase · 1420 Oak Ridge Dr')
    expect(fileLabel({ view: 'active', purpose: 'refinance_rate_term', address: null })).toBe('Refinance')
    expect(fileLabel({ view: 'closed', purpose: 'purchase', address: '88 Willow Bend Ct' })).toBe('88 Willow Bend Ct · Closed')
    expect(fileLabel({ view: 'closed', purpose: 'heloc', address: null })).toBe('Home equity line · Closed')
    expect(fileLabel({ view: 'nurture', purpose: 'purchase', address: null })).toBe('Getting ready to buy')
  })
  it('orders open, then getting ready, then closed by latest closing', () => {
    const f = (loanId: string, view: MyHomeFile['view'], closingDate: string | null, createdAt: string) => ({ loanId, view, closingDate, createdAt })
    const out = orderFiles([f('c-old', 'closed', '2021-03-19', '2021-01-01'), f('n', 'nurture', null, '2026-08-01'), f('c-new', 'closed', '2024-05-01', '2024-01-01'), f('a-old', 'active', null, '2026-01-01'), f('a-new', 'active', null, '2026-10-01')])
    expect(out.map((x) => x.loanId)).toEqual(['a-new', 'a-old', 'n', 'c-new', 'c-old'])
  })
})

describe('closed view', () => {
  const line = (purpose: string, mortgageType: string | null, termMonths: number | null, programName: string | null = null) => loanLine({ purpose, mortgageType, termMonths, programName })
  it('says the loan in a few words', () => {
    expect(line('purchase', 'conventional', 360)).toBe('Conventional 30-year')
    expect(line('refinance_rate_term', 'fha', 180)).toBe('FHA 15-year')
    expect(line('purchase', 'usda_rural', 360)).toBe('USDA 30-year')
    expect(line('purchase', 'other', 360, 'DSCR')).toBe('DSCR 30-year')
    expect(line('heloc', null, 360)).toBe('Home equity line')
    expect(line('heloan', null, 120)).toBe('Home equity loan 10-year')
    expect(line('purchase', null, 84)).toBe('7-year loan')
    expect(line('purchase', null, 90)).toBe('90-month loan')
    expect(line('purchase', null, null)).toBeNull()
  })
  it('reads the county however it was typed', () => {
    expect(countyName('Collin County')).toBe('Collin')
    expect(countyName(' collin ')).toBe('Collin')
    expect(countyName('TARRANT CO.')).toBe('Tarrant')
    expect(countyName('Hood')).toBe('Hood')
    expect(countyName('Travis')).toBeNull()
    expect(countyName(null)).toBeNull()
  })
  it('opens Zillow on the address', () => {
    expect(zillowUrl({ line: '88 Willow Bend Ct', city: 'McKinney', state: 'TX', zip: '75071' })).toBe('https://www.zillow.com/homes/88%20Willow%20Bend%20Ct%2C%20McKinney%2C%20TX%2075071_rb/')
    expect(zillowUrl({ line: '88 Willow Bend Ct', city: null, state: null, zip: null })).toBe('https://www.zillow.com/homes/88%20Willow%20Bend%20Ct_rb/')
  })
})

describe('home value area', () => {
  it('maps counties to the FHFA areas, Hood to Fort Worth as the nearest', () => {
    expect(areaForCounty('Collin')).toEqual({ series: '19124', area: 'Dallas', nearest: false })
    expect(areaForCounty('Tarrant')).toEqual({ series: '23104', area: 'Fort Worth', nearest: false })
    expect(areaForCounty('Hood')).toEqual({ series: '23104', area: 'Fort Worth', nearest: true })
    expect(areaForCounty('Grayson')).toBeNull()
    expect(areaForCounty(null)).toBeNull()
  })
})

describe('assetProblem (My assets)', () => {
  const ok = { nickname: 'Chase savings', institution: 'Chase', category: 'savings' as const, balance: 1500, balanceOn: '2026-11-20', notes: null }
  it('takes a plain account', () => expect(assetProblem(ok, '2026-11-24')).toBeNull())
  it('needs a name', () => expect(assetProblem({ ...ok, nickname: '  ' }, '2026-11-24')).toMatch(/name/))
  it('refuses account numbers anywhere, but last 4 is fine', () => {
    expect(assetProblem({ ...ok, nickname: 'Chase 123456789' }, '2026-11-24')).toMatch(/account numbers/)
    expect(assetProblem({ ...ok, notes: 'acct 44001' }, '2026-11-24')).toMatch(/account numbers/)
    expect(assetProblem({ ...ok, nickname: 'Chase 1234' }, '2026-11-24')).toBeNull()
  })
  it('needs a balance of zero or more and a past date', () => {
    expect(assetProblem({ ...ok, balance: -1 }, '2026-11-24')).toMatch(/balance/)
    expect(assetProblem({ ...ok, balance: 0 }, '2026-11-24')).toBeNull()
    expect(assetProblem({ ...ok, balanceOn: '2026-11-25' }, '2026-11-24')).toMatch(/earlier date/)
  })
  it('needs a known kind', () => expect(assetProblem({ ...ok, category: 'crypto' as never }, '2026-11-24')).toMatch(/kind/))
})

describe('trimClosed', () => {
  const full: MyHomeClosed = {
    home: null, closedOn: '2026-01-05', loanLine: 'FHA 30-year', monthlyPayment: 2100, annualTaxes: 6000, annualInsurance: 2400, insuranceRenewsOn: '2027-01-05', homesteadFiled: true,
    value: { amount: 400000, on: null }, index: null, balance: { loanAmount: 300000, ratePct: 6, termMonths: 360, firstPaymentDate: null, closingDate: null },
    links: [{ label: 'Zillow', url: 'https://x' }], extraPaid: [{ id: 'p', paidOn: '2026-03-01', amount: 100 }], documents: [{ id: 'd', name: 'Deed.pdf', publishedAt: '2026-01-06' }],
    asked: { value_check: 'a', refi_check: 'b', equity_check: 'c' }, options: { refiCard: true, equityCard: true, startNew: true, refiMonthly: 180 },
    lo: { name: 'LO', nmls: null, phone: null, email: null, photoUrl: null },
  }
  it('with only closing documents on, no figure, ask or option leaves', () => {
    const t = trimClosed(full, ['closing_documents'])
    expect(t.documents).toHaveLength(1)
    expect([t.monthlyPayment, t.annualTaxes, t.value, t.balance, t.homesteadFiled]).toEqual([null, null, null, null, null])
    expect([t.links, t.extraPaid, t.asked]).toEqual([[], [], {}])
    expect(t.options).toEqual({ refiCard: false, equityCard: false, startNew: false, refiMonthly: null })
  })
  it('with everything on, nothing changes', () => {
    expect(trimClosed(full, ['closing_documents', 'home_value', 'options', 'applications'])).toEqual(full)
  })
  it('home value alone hides the papers and the options', () => {
    const t = trimClosed(full, ['home_value'])
    expect(t.monthlyPayment).toBe(2100)
    expect(t.documents).toEqual([])
    expect(t.asked).toEqual({ value_check: 'a' })
  })
})
