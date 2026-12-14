import { describe, expect, it } from 'vitest'
import { findQuote, locatePieces, locateQuote } from './findQuote'

// A pay stub's text items as pdfjs gives them (one per cell, sometimes split).
const items = ['Regular Pay', '38.680000', '$850.96', '$33,419.76', 'Period End Date', '10/24/2026', 'Pay Rate', '$22.0000']

describe('finding a quote on the page', () => {
  it('ignores case, spaces, $ and commas', () => {
    expect(findQuote(items, 'regular pay 38.680000')).toEqual({ first: 0, last: 1, by: 'quote' })
    expect(findQuote(items, 'Period End Date 10/24/2026')).toEqual({ first: 4, last: 5, by: 'quote' })
  })
  it('a quote split across items is found', () => {
    expect(findQuote(['YTD Gr', 'oss 41,250', '.00'], 'YTD Gross 41,250.00')).toEqual({ first: 0, last: 2, by: 'quote' })
  })
  it('falls back to the value when the quote is not on the page', () => {
    expect(findQuote(items, 'YTD regular 33,419.76', 33419.76)).toEqual({ first: 3, last: 3, by: 'value' })
    expect(findQuote(items, 'Rate 22', 22)).toEqual({ first: 6, last: 7, by: 'quote' })
    expect(findQuote(items, 'Hourly 22', 22)).toEqual({ first: 7, last: 7, by: 'value' })
  })
  it('a long quote mended across a line break, or with other dashes and quotation marks, is still found', () => {
    const lines = ['Loans held by indi-', 'viduals – or an “LLC” – are eligible.']
    expect(locateQuote(lines, 'held by individuals - or an "LLC" - are eligible')).toMatchObject({ first: 0, last: 1 })
    // A short one must match as printed: 1.5 is not 15.
    expect(locateQuote(['DSCR 1.5'], 'DSCR 15')).toBeNull()
  })
  it('says how far into its first and last item a quote starts and ends', () => {
    expect(locateQuote(['aaaaabbbbb', 'cccccddddd'], 'bbbbbccccc')).toEqual({ first: 0, last: 1, from: 0.5, to: 0.5 })
  })
  it('a long passage broken up by other words is found in pieces, but never from a stray one', () => {
    const page = ['Two months of reserves are required for', 'every financed property the borrower owns', 'CONFIDENTIAL 2026', 'including the subject property and any', 'second home that has a mortgage on it.']
    const passage = page.filter((l) => !l.startsWith('CONF')).join(' ')
    expect(locateQuote(page, passage)).toBeNull()
    expect(locatePieces(page, passage).length).toBeGreaterThan(2)
    expect(locatePieces(page, 'Two months of reserves are required for a condo in a project that the lender has not reviewed or approved yet this year')).toEqual([])
  })
  it('nothing found (a scan, or a quote that is not there)', () => {
    expect(findQuote([], 'Regular Pay')).toBeNull()
    expect(findQuote(items, 'Overtime 500', 500)).toBeNull()
  })
})
