import { describe, expect, it } from 'vitest'
import { SSN_REMOVED, textOfDocuments, pageText, quoteFinder, redactLines, redactText, textProblem, type TextLine } from './documentText'

describe('redactText', () => {
  it.each([
    ['SSN 123-45-6789', `SSN ${SSN_REMOVED}`],
    ['123-45-6789', SSN_REMOVED],
    ['123 – 45 – 6789', SSN_REMOVED],
    ['Jordan Test | 123 45 6789 | TX', `Jordan Test | ${SSN_REMOVED} | TX`],
    ['1 2 3 4 5 6 7 8 9', SSN_REMOVED],
    ['a 123456789 b', `a ${SSN_REMOVED} b`],
    ['XXX-XX-6789', SSN_REMOVED],
    ['***-**-6789', SSN_REMOVED],
    ["Employee's social security number 123-45-6789 OMB", `Employee's social security number ${SSN_REMOVED} OMB`],
    ['Social Security Number: ending 6789', `Social Security Number: ending ${SSN_REMOVED}`],
  ])('takes out %s', (from, to) => expect(redactText(from)).toBe(to))

  it.each([
    ['Account number: 1234567890', 'Account number: x7890'],
    ['Acct 0012 3456 7890', 'Acct x7890'],
    ['4111111111111111', 'x1111'],
  ])('keeps only the last 4 of %s', (from, to) => expect(redactText(from)).toBe(to))

  it.each([
    'Gross 3,341.98 33,419.76',
    'EIN 12-3456789',
    'Phone 214-555-0100',
    '(214) 555-0100',
    '2145550100',
    'Pay date 12/05/2026',
    '2026-12-05',
    'Dallas, TX 75201-4321',
    'Sales Price $455,000.00',
    'Wages 100.00 20.00 2026.00',
    'SSN tax withheld',
    'Social security wages 81,250.00',
    'DocuSign Envelope ID: 3F2504E0-4F89-11D3-9A0C-0305E82C3301',
  ])('leaves %s alone', (t) => expect(redactText(t)).toBe(t))
})

const at = (text: string, x: number, y: number): TextLine => [text, x, y, 0.1, 0.01]

describe('redactLines', () => {
  it('takes out a number split over three boxes on one row', () => {
    expect(redactLines([at('123', 0.5, 0.1), at('45', 0.6, 0.1), at('6789', 0.7, 0.1), at('Jordan', 0.1, 0.1)]).map((l) => l[0])).toEqual([SSN_REMOVED, 'Jordan'])
  })
  it("leaves figures on different rows alone", () => {
    expect(redactLines([at('123', 0.5, 0.1), at('45', 0.5, 0.2), at('6789', 0.5, 0.3)])).toHaveLength(3)
  })
})

describe('pageText', () => {
  it('puts a label and its figures on one line when the PDF lists columns one after the other', () => {
    const lines = [at('Regular', 0.1, 0.1), at('Overtime', 0.1, 0.13), at('3,200.00', 0.4, 0.101), at('141.98', 0.4, 0.131), at('32,000.00', 0.6, 0.1), at('1,419.76', 0.6, 0.13)]
    expect(pageText(lines)).toBe('Regular | 3,200.00 | 32,000.00\nOvertime | 141.98 | 1,419.76')
  })
})

describe('ticked boxes', () => {
  const line = (t: string, x: number, w: number): TextLine => [t, x, 0.1, w, 0.01]
  it('go beside the box they sit on (measured from a real Texas contract)', () => {
    expect(pageText([line('A. TITLE POLICY: Seller shall furnish to Buyer at \u0089 Seller’s \u0089 Buyer’s expense an owner policy of', 0.1018, 0.8183), line('X', 0.5109, 0.0089)])).toBe('A. TITLE POLICY: Seller shall furnish to Buyer at [x] Seller’s [ ] Buyer’s expense an owner policy of')
    expect(pageText([line('\u0089 \u0003(1) Buyer accepts the Property As Is.', 0.0963, 0.3294), line('8', 0.1001, 0.0105)]).trim()).toBe('[x] (1) Buyer accepts the Property As Is.')
  })
  it('are never guessed', () => {
    expect(pageText([line('Seller is is not occupying', 0.07, 0.4), line('X', 0.16, 0.01)])).toBe('Seller is is not occupying | X')
    expect(pageText([line('\u0003 Yes, as agreed here \u0003 No', 0.1, 0.4), line('X', 0.2, 0.01)])).toContain('[?]')
  })
  it('leave an 8 that is a figure alone', () => expect(pageText([line('Months', 0.1, 0.1), line('8', 0.5, 0.01)])).toBe('Months | 8'))
})

describe('textOfDocuments', () => {
  it('counts pages on from one document to the next', () => {
    const text = textOfDocuments([
      { fileName: 'contract.pdf', pages: [{ page: 2, source: 'blank', lines: [] }, { page: 1, source: 'pdf', lines: [at('Sales price', 0, 0)] }] },
      { fileName: 'addendum.pdf', pages: [{ page: 1, source: 'scan', lines: [at('Financing', 0, 0)] }] },
    ])
    expect(text).toBe('=== contract.pdf ===\n--- Page 1 ---\nSales price\n--- Page 2 ---\n(blank page)\n\n=== addendum.pdf ===\n--- Page 3 (copied from a scan) ---\nFinancing')
  })
})

describe('textProblem', () => {
  it('waits for every page', () => {
    expect(textProblem([])).toMatch(/hasn't been saved/)
    expect(textProblem([{ page: 1, source: 'unread', lines: [] }])).toMatch(/1 scanned page hasn't/)
    expect(textProblem([{ page: 1, source: 'blank', lines: [] }])).toMatch(/No words/)
    expect(textProblem([{ page: 1, source: 'pdf', lines: [at('x', 0, 0)] }])).toBeNull()
  })
})

describe('quoteFinder', () => {
  const has = quoteFinder('Regular | 3,200.00 | 32,000.00\nOn or before: January 15, 2027')
  it('ignores spacing and punctuation, and finds nothing that is not there', () => {
    expect(has('Regular 3,200.00')).toBe(true)
    expect(has('on or before January 15 2027')).toBe(true)
    expect(has('January 16, 2027')).toBe(false)
    expect(has('')).toBe(false)
  })
})
