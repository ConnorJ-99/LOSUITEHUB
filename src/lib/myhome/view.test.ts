import { describe, expect, it } from 'vitest'
import { cityLine, documentsFor, isExpired, propertyStatus } from './view'
import type { MyHomeDocument } from '../../../supabase/functions/myhome/access'

const doc = (id: string, propertyId: string | null, sharedAt: string): MyHomeDocument => ({ id, loanId: 'l', kind: 'preapproval_letter', propertyId, address: null, city: null, sharedAt, expiresOn: null, price: null })

describe('MyHome sections', () => {
  it('ties letters and estimates to their own home only, newest first', () => {
    const docs = [doc('old', 'a', '2026-12-01'), doc('new', 'a', '2026-12-10'), doc('other', 'b', '2026-12-11'), doc('none', null, '2026-12-12')]
    expect(documentsFor({ id: 'a' }, docs).map((d) => d.id)).toEqual(['new', 'old'])
  })
  it('a letter is good through its last day', () => {
    expect(isExpired({ expiresOn: '2026-12-14' }, '2026-12-14')).toBe(false)
    expect(isExpired({ expiresOn: '2026-12-13' }, '2026-12-14')).toBe(true)
    expect(isExpired({ expiresOn: null }, '2026-12-14')).toBe(false)
  })
  it('names where a home stands', () => {
    expect(propertyStatus({ status: 'under_contract' })).toBe('Under contract')
    expect(propertyStatus({ status: 'current_home' })).toBe('This loan')
  })
  it('builds the city line from what is there', () => {
    expect(cityLine({ city: 'Azle', state: 'TX', zip: null })).toBe('Azle, TX')
    expect(cityLine({ city: null, state: null, zip: null })).toBe('')
  })
})
