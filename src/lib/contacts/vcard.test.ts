import { describe, expect, it } from 'vitest'
import { cleanPhone, fromPicker, readVCards } from './vcard'

const IPHONE = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'PRODID:-//Apple Inc.//iPhone OS 18.0//EN',
  'N:Garza;Linda;;;',
  'FN:Linda Garza',
  'item1.TEL;type=pref:+1 (214) 555-0100',
  'TEL;type=CELL;type=VOICE:(817) 555-0199',
  'EMAIL;type=INTERNET;type=HOME;type=pref:Linda.Garza@Example.com',
  'END:VCARD',
].join('\r\n')

describe('readVCards', () => {
  it('reads an iPhone contact card', () => {
    expect(readVCards(IPHONE)).toEqual([{ firstName: 'Linda', lastName: 'Garza', phone: '2145550100', email: 'linda.garza@example.com' }])
  })

  it('takes the cell when none is preferred, the full name when there is no N line, and several cards', () => {
    const two = `BEGIN:VCARD\nFN:Tom A Garza\nTEL;TYPE=WORK:972-555-0101\nTEL;TYPE=CELL:972-555-0102\nEND:VCARD\nBEGIN:VCARD\nN:Lee;Amy\nEND:VCARD`
    expect(readVCards(two)).toEqual([
      { firstName: 'Tom', lastName: 'A Garza', phone: '9725550102', email: '' },
      { firstName: 'Amy', lastName: 'Lee', phone: '', email: '' },
    ])
  })

  it('joins folded lines and undoes escapes, and skips empty cards', () => {
    expect(readVCards('BEGIN:VCARD\nN:O\\,Brien;Pat\nEMAIL:pat@\n example.com\nEND:VCARD\nBEGIN:VCARD\nEND:VCARD')).toEqual([{ firstName: 'Pat', lastName: 'O,Brien', phone: '', email: 'pat@example.com' }])
  })
})

describe('phone numbers and the picker', () => {
  it('keeps 10 US digits, else as typed', () => {
    expect(cleanPhone('+1 214.555.0100')).toBe('2145550100')
    expect(cleanPhone('+44 20 7946 0000')).toBe('+44 20 7946 0000')
  })
  it('reads the contact picker', () => {
    expect(fromPicker({ name: ['Linda Garza'], tel: ['(214) 555-0100'], email: [' L@x.com '] })).toEqual({ firstName: 'Linda', lastName: 'Garza', phone: '2145550100', email: 'l@x.com' })
  })
})
