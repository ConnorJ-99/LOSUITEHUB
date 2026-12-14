import { describe, expect, it } from 'vitest'
import { annotationLines, drawnTicks, isScan, looksGarbled, type DrawOps } from './documentPages'

const frame = { width: 612, height: 792, toPage: (x: number, y: number) => [x, 792 - y] }
const rect = [61.2, 79.2, 122.4, 95.04]

describe('annotationLines', () => {
  it('reads filled boxes, checkboxes and typed notes', () => {
    const texts = annotationLines(
      [
        { subtype: 'Widget', fieldType: 'Tx', fieldValue: '455,000', rect },
        { subtype: 'Widget', fieldType: 'Tx', fieldValue: '', rect },
        { subtype: 'Widget', fieldType: 'Btn', checkBox: true, fieldValue: 'Yes', exportValue: 'Yes', rect },
        { subtype: 'Widget', fieldType: 'Btn', radioButton: true, fieldValue: 'seller', buttonValue: 'buyer', rect },
        { subtype: 'Widget', fieldType: 'Btn', rect },
        { subtype: 'FreeText', contentsObj: { str: 'Jan 15' }, rect },
        { subtype: 'Link', rect },
        { subtype: 'Widget', fieldType: 'Tx', fieldValue: 'hidden', hidden: true, rect },
      ],
      frame,
    )
    expect(texts.map((l) => l[0])).toEqual(['455,000', '[x]', '[ ]', 'Jan 15'])
    expect(texts[0].slice(1)).toEqual([0.1, 0.88, 0.1, 0.02])
  })
})

const ops: DrawOps = { save: 1, restore: 2, transform: 3, formBegin: 4, formEnd: 5, textMode: 6, showText: [7], images: [8], path: 9, fills: [10] }
const AREA = 612 * 792
const full = [612, 0, 0, 792, 0, 0]

describe('isScan', () => {
  it('a full-page picture with hidden text', () => expect(isScan([1, 3, 8, 2, 6, 7], [null, full, null, null, [3], null], AREA, 2000, ops)).toBe(true))
  it('a full-page picture painted over its text', () => expect(isScan([7, 1, 3, 8, 2], [null, null, full, null, null], AREA, 2000, ops)).toBe(true))
  it('a full-page picture with only a stamp on it', () => expect(isScan([1, 3, 8, 2, 7], [null, full, null, null, null], AREA, 60, ops)).toBe(true))
  it('real text over a full-page background', () => expect(isScan([1, 3, 8, 2, 7], [null, full, null, null, null], AREA, 2000, ops)).toBe(false))
  it('a logo beside real text', () => expect(isScan([1, 3, 8, 2, 7], [null, [100, 0, 0, 40, 0, 0], null, null, null], AREA, 60, ops)).toBe(false))
})

describe('drawnTicks', () => {
  const path = (steps: number, box: number[]) => [Array(steps).fill(0), [], box]
  it('finds the check inside a drawn box, and none in an empty one (sizes from a real e-signed contract)', () => {
    const ticked = [path(5, [312, 344, 325.3, 355.5]), path(21, [312, 344, 323.4, 355.5]), path(19, [314, 346, 324.3, 353.7])]
    const empty = [path(5, [367, 344, 378.5, 355.5]), path(10, [367, 344, 378.5, 355.5]), path(20, [367, 344, 378.5, 355.5])]
    const all = [...ticked, ...empty]
    const found = drawnTicks(all.flatMap(() => [9, 10]), all.flatMap((p) => [p, null]), frame, ops)
    expect(found).toHaveLength(1)
    expect(found[0][0]).toBe('✓')
    expect(found[0][1]).toBeCloseTo(312 / 612, 3)
  })
})

describe('looksGarbled', () => {
  it('spots letters that did not come through', () => {
    expect(looksGarbled([['�'.repeat(40), 0, 0, 1, 1]])).toBe(true)
    expect(looksGarbled([['Gross pay this period 3,341.98 and the year to date', 0, 0, 1, 1]])).toBe(false)
  })
})
