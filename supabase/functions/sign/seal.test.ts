import * as lib from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { makeLetter } from '../../../src/lib/sign/letter'
import { pngOf, signersProblem } from './rules'
import { corner, plain, sealPdf, wrap, type SealInput } from './seal'

const PNG = pngOf('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABQAAAAKCAYAAAC0VX7mAAAAFklEQVR42mNkYPj/n4GKgHHUwFEDqQAABuMKAfGmFx4AAAAASUVORK5CYII=')!
const input = (over: Partial<SealInput> = {}): SealInput => ({
  title: 'Letter – “TEST”',
  requestId: 'r1',
  sourceSha256: 'a'.repeat(64),
  company: 'MPS Mortgage LLC',
  completedOn: 'today',
  events: ['Sent'],
  signers: [{ name: 'José Núñez 李', email: 'j@example.com', signature: PNG, initials: PNG, how: 'typed', signedDate: '11/30/2026', lines: ['Signed today'], fields: (['signature', 'initials', 'date', 'name'] as const).map((kind, i) => ({ kind, page: 1, x: 0.1, y: 0.1 + i * 0.1, w: 0.3, h: 0.05 })) }],
  ...over,
})

describe('corner: a box as shown, in the PDF’s own coordinates', () => {
  const page = { x: 10, y: 20, width: 100, height: 200 }
  const f = { x: 0.25, y: 0.1, h: 0.1 }
  it('follows the page when it is turned, and a cropped page', () => {
    expect(corner(f, page, 0)).toEqual({ x: 35, y: 180 })
    expect(corner(f, page, 90)).toEqual({ x: 30, y: 70 })
    expect(corner(f, page, 180)).toEqual({ x: 85, y: 60 })
    expect(corner(f, page, 270)).toEqual({ x: 90, y: 170 })
    expect(corner(f, page, -90)).toEqual(corner(f, page, 270))
  })
})

describe('words the PDF fonts can write', () => {
  it('keeps accents, spells the rest plainly, never throws', () => {
    expect(plain('José’s “note” – ok…')).toBe('José\'s "note" - ok...')
    expect(plain('Łukasz 李 \u0000')).toMatch(/^\?ukasz \? \?$/)
  })
  it('wraps long lines and cuts a word that never fits', () => {
    const font = { widthOfTextAtSize: (t: string) => t.length }
    expect(wrap('aaa bbb ccc', font, 1, 7)).toEqual(['aaa bbb', 'ccc'])
    expect(wrap('abcdefghij', font, 1, 4)).toEqual(['abcd', 'efgh', 'ij'])
    expect(wrap('', font, 1, 4)).toEqual([''])
  })
})

describe('the signed PDF', () => {
  it('keeps every page and adds a certificate, at any rotation', async () => {
    for (const turn of [0, 90, 180, 270]) {
      const src = await lib.PDFDocument.create()
      src.addPage([612, 792]).setRotation(lib.degrees(turn))
      const out = await lib.PDFDocument.load(await sealPdf(lib, await src.save(), input()))
      expect(out.getPageCount()).toBe(2)
      expect(out.getPage(0).getRotation().angle).toBe(turn)
    }
  })
  it('many signers and events run onto more certificate pages', async () => {
    const src = await lib.PDFDocument.create()
    src.addPage()
    const one = input().signers[0]
    const out = await lib.PDFDocument.load(await sealPdf(lib, await src.save(), input({ signers: Array.from({ length: 6 }, () => one), events: Array.from({ length: 120 }, (_, i) => `Event ${i}`) })))
    expect(out.getPageCount()).toBeGreaterThan(3)
  })
  it('a fillable form can no longer be typed over', async () => {
    const src = await lib.PDFDocument.create()
    const page = src.addPage()
    const field = src.getForm().createTextField('amount')
    field.setText('100')
    field.addToPage(page)
    const out = await lib.PDFDocument.load(await sealPdf(lib, await src.save(), input()))
    expect(out.getForm().getFields()).toHaveLength(0)
  })
})

describe('a typed letter', () => {
  it('gives every signer a line and a date on a real page, even a long one', async () => {
    for (const body of ['Short.', 'A long sentence about the deposit. '.repeat(400)]) {
      const l = await makeLetter({ date: 'November 30, 2026', title: 'Letter', re: 'Deposit', body, signers: ['Pat TEST', 'Sam TEST', 'Al TEST'] })
      const pages = (await lib.PDFDocument.load(l.bytes)).getPageCount()
      expect(l.boxes).toHaveLength(3)
      expect(signersProblem(l.boxes.map((fields, i) => ({ name: `P ${i}`, email: `p${i}@example.com`, contactId: null, fields })), pages)).toBeNull()
      await sealPdf(lib, l.bytes, input({ signers: [{ ...input().signers[0], fields: l.boxes.flat() }] }))
    }
  })
})
