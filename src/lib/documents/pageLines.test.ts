import { describe, expect, it } from 'vitest'
import { linesFromItems, pageSource, type PageLine, type RawItem } from './pageLines'

// A letter page, 600 by 800 points, with y measured from the bottom as PDFs do.
const frame = { width: 600, height: 800, toPage: (x: number, y: number) => [x, 800 - y] }
const item = (str: string, x: number, y: number, width: number, more: Partial<RawItem> = {}): RawItem => ({ str, hasEOL: false, transform: [10, 0, 0, 10, x, y], width, height: 10, ...more })

describe('lines of text with their places', () => {
  it('joins the pieces on one baseline and boxes them from the top left', () => {
    expect(linesFromItems([item('Minimum', 60, 700, 60), item(' score 700', 120, 700, 90, { hasEOL: true }), item('Max LTV 80%', 60, 680, 120)], frame)).toEqual([
      ['Minimum score 700', 0.1, 0.1125, 0.25, 0.0125],
      ['Max LTV 80%', 0.1, 0.1375, 0.2, 0.0125],
    ])
  })
  it('a new baseline starts a new line even when the PDF marks no line end; blanks are dropped', () => {
    expect(linesFromItems([item('A', 0, 700, 6), item(' ', 0, 690, 3), item('B', 0, 680, 6)], frame).map((l) => l[0])).toEqual(['A', 'B'])
  })
  it('text turned on its side is boxed tall, not wide', () => {
    const [[, , , w, h]] = linesFromItems([item('Sideways', 300, 400, 80, { transform: [0, 10, -10, 0, 300, 400] })], frame)
    expect(w * 600).toBeCloseTo(10, 1)
    expect(h * 800).toBeCloseTo(80, 1)
  })
  it('never leaves the page', () => {
    const [[, x, , w]] = linesFromItems([item('Wide', -60, 700, 900)], frame)
    expect([x, w]).toEqual([0, 1])
  })
})

describe('is a page text, a scan or blank', () => {
  const line = (t: string): PageLine[] => [[t, 0, 0, 1, 0.1]]
  const never = () => {
    throw new Error('should not be drawn')
  }
  it('a page of text is never drawn or sent to the AI', () => {
    expect(pageSource(line('The borrower must have a credit score of 700 or more.'), true, never)).toBe('pdf')
    expect(pageSource(line('Appendix A'), false, never)).toBe('pdf')
  })
  it('a picture with only a page number on it is a scan', () => {
    expect(pageSource(line('Page 3'), true, () => true)).toBe('unread')
    expect(pageSource([], true, () => true)).toBe('unread')
  })
  it('an empty page is blank', async () => {
    expect(pageSource([], false, () => false)).toBe('blank')
    expect(await pageSource([], true, async () => false)).toBe('blank')
  })
})
