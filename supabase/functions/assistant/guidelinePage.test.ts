import { describe, expect, it } from 'vitest'
import { PAGE_SCHEMA, normalizePageReading } from './guidelinePage'

describe('a scanned page read by the assistant', () => {
  it('turns thousandths of the page into fractions and tidies the words', () => {
    expect(normalizePageReading({ lines: [{ text: ' 720 |  80%  | 75% ', left: 100, top: 250, right: 900, bottom: 275 }] })).toEqual({ lines: [['720 | 80% | 75%', 0.1, 0.25, 0.8, 0.025]] })
  })
  it('a box that makes no sense widens to the page instead of pointing to the wrong words', () => {
    expect(normalizePageReading({ lines: [{ text: 'Reserves', left: 500, top: 100, right: 400, bottom: 120 }] })).toEqual({ lines: [['Reserves', 0, 0.1, 1, 0.02]] })
    expect(normalizePageReading({ lines: [{ text: 'Reserves', left: 100, top: 1200, right: 400, bottom: 1300 }] })).toEqual({ lines: [['Reserves', 0.1, 0, 0.3, 1]] })
  })
  it('empty lines are dropped; a page with no words has none; anything else is refused', () => {
    expect(normalizePageReading({ lines: [{ text: '  ', left: 0, top: 0, right: 1, bottom: 1 }] })).toEqual({ lines: [] })
    expect(normalizePageReading({ lines: 'no' })).toHaveProperty('error')
    expect(normalizePageReading(null)).toHaveProperty('error')
  })
  it('the form asks for every field it reads', () => {
    expect(PAGE_SCHEMA.properties.lines.items.required).toEqual(Object.keys(PAGE_SCHEMA.properties.lines.items.properties))
  })
})
