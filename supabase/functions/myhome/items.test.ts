import { describe, expect, it } from 'vitest'
import { myHomeItems, type ItemCondition, type MyHomeItem } from './items'

const cond = (over: Partial<ItemCondition> = {}): ItemCondition => ({ show_in_myhome: true, contact_id: null, status: 'outstanding', ...over })
const item = (over: Partial<MyHomeItem> = {}): MyHomeItem => ({ contact_id: null, condition_id: 'c1', rule_key: 'condition_c1', status: 'requested', condition: cond(), ...over })
const sees = (i: MyHomeItem, who = 'pat') => myHomeItems([i], who).length === 1

describe('what a borrower sees in MyHome', () => {
  it('a switched-on condition for everyone shows to each borrower', () => {
    expect(sees(item())).toBe(true)
    expect(sees(item(), 'sam')).toBe(true)
  })
  it('a condition that is off never shows, even with their own item', () => {
    expect(sees(item({ condition: cond({ show_in_myhome: false }) }))).toBe(false)
    expect(sees(item({ contact_id: 'pat', rule_key: 'paystubs', condition: cond({ show_in_myhome: false }) }))).toBe(false)
  })
  it("one person's condition or item doesn't show to the other", () => {
    expect(sees(item({ contact_id: 'sam', condition: cond({ contact_id: 'sam' }) }))).toBe(false)
    expect(sees(item({ condition: cond({ contact_id: 'sam' }) }))).toBe(false)
    expect(sees(item({ condition: cond({ contact_id: 'pat' }) }))).toBe(true)
  })
  it('an item with no condition shows only to its own person', () => {
    expect(sees(item({ contact_id: 'pat', condition_id: null, condition: null, rule_key: 'w2s' }))).toBe(true)
    expect(sees(item({ condition_id: null, condition: null, rule_key: 'leases' }))).toBe(false)
  })
  it('a missing condition row hides the item', () => {
    expect(sees(item({ contact_id: 'pat', condition: null }))).toBe(false)
  })
  it('waived items, and conditions already handed in, are not asked for; what came in still shows', () => {
    expect(sees(item({ status: 'waived' }))).toBe(false)
    for (const status of ['submitted', 'cleared', 'waived']) expect(sees(item({ condition: cond({ status }) }))).toBe(false)
    expect(sees(item({ status: 'reviewed', condition: cond({ status: 'cleared' }) }))).toBe(true)
    expect(sees(item({ contact_id: 'pat', rule_key: 'paystubs', condition: cond({ status: 'submitted' }) }))).toBe(true)
  })
  it("the shared item gives way to the person's own copy", () => {
    const rows = [item(), item({ contact_id: 'sam' })]
    expect(myHomeItems(rows, 'sam')).toEqual([rows[1]])
    expect(myHomeItems(rows, 'pat')).toEqual([rows[0]])
  })
  it('an info request follows its condition: hidden when off, not asked once it is cleared', () => {
    const info = (over: Partial<MyHomeItem> = {}) => item({ rule_key: 'info_bcd', ask: 'info', ...over })
    expect(sees(info())).toBe(true)
    expect(sees(info({ condition: cond({ show_in_myhome: false }) }))).toBe(false)
    expect(sees(info({ condition: cond({ contact_id: 'sam' }) }))).toBe(false)
    expect(sees(info({ contact_id: 'pat', condition: cond({ status: 'cleared' }) }))).toBe(false)
    expect(sees(info({ contact_id: 'pat', status: 'received', condition: cond({ status: 'cleared' }) }))).toBe(true)
  })
})
