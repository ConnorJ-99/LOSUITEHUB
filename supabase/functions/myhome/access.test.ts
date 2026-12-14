import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MYHOME_MODULES, TEMPORARY_ALPHABET, actionAllowed, downloadName, modulesFor, moduleOn, passcodeProblem, sessionIdOf, temporaryPasscode } from './access'

const sql = readFileSync('supabase/migrations/20270324000000_myhome_v2.sql', 'utf8')
const index = readFileSync('supabase/functions/myhome/index.ts', 'utf8')

describe('modules', () => {
  it('only properties, letters and estimates start on', () => {
    expect(MYHOME_MODULES.filter((m) => m.on).map((m) => m.id)).toEqual(['properties', 'letters', 'estimates'])
  })
  it('the database has the same list and the same defaults', () => {
    const list = /select array\[(.*?)\];/s.exec(sql)![1].match(/'(\w+)'/g)!.map((x) => x.slice(1, -1))
    expect(list).toEqual(MYHOME_MODULES.map((m) => m.id))
    expect(sql).toContain("p_module in ('properties', 'letters', 'estimates')")
  })
  it("a borrower's own choice wins, then the company's, then the default", () => {
    expect(moduleOn('budget', {})).toBe(false)
    expect(moduleOn('budget', { budget: true })).toBe(true)
    expect(moduleOn('budget', { budget: true }, { budget: false })).toBe(false)
    expect(moduleOn('letters', { letters: false }, { letters: true })).toBe(true)
  })
})

describe('actions', () => {
  const starting = ['properties', 'letters', 'estimates']
  it('every file, closed, nurture, assets and budget action belongs to a module', () => {
    const lists = [...index.matchAll(/const \w+_ACTIONS = \[(.*?)\]/g)].flatMap((m) => m[1].match(/'(\w+)'/g)!.map((x) => x.slice(1, -1)))
    expect(lists.length).toBeGreaterThan(20)
    for (const a of lists) expect(modulesFor(a), a).not.toEqual([])
  })
  it('with the defaults only opening a PDF is allowed', () => {
    for (const a of ['file', 'closed', 'closed_pdf', 'nurture', 'assets', 'budget', 'upload_url', 'answer', 'home_request', 'start_new', 'extra_payment']) expect(actionAllowed(starting, a), a).toBe(false)
    expect(actionAllowed(starting, 'pdf')).toBe(true)
    expect(actionAllowed(['properties'], 'pdf')).toBe(false)
    expect(actionAllowed(starting, 'something_new')).toBe(false)
  })
  it('a value check follows home value; refi and equity checks follow options', () => {
    expect(actionAllowed(['home_value'], 'ask', 'value_check')).toBe(true)
    expect(actionAllowed(['home_value'], 'ask', 'refi_check')).toBe(false)
    expect(actionAllowed(['options'], 'ask', 'equity_check')).toBe(true)
  })
})

describe('passcodes', () => {
  const bytes = (n: number) => crypto.getRandomValues(new Uint8Array(n))
  it('a temporary one is 8 characters with no look-alikes, and the database accepts it', () => {
    expect(TEMPORARY_ALPHABET).not.toMatch(/[01OIL]/)
    for (let i = 0; i < 200; i++) expect(temporaryPasscode(bytes)).toMatch(/^[A-HJKMNP-Z2-9]{8}$/)
  })
  it('skips bytes that would favor the first characters', () => {
    expect(temporaryPasscode((n) => Uint8Array.from({ length: n }, (_, i) => (i % 2 ? 0 : 255)))).toBe('AAAAAAAA')
  })
  it('their own: at least 6 characters, typed the same twice', () => {
    expect(passcodeProblem('12345', '12345')).toMatch(/at least 6/)
    expect(passcodeProblem('blue42', 'blue43')).toMatch(/don't match/)
    expect(passcodeProblem('blue42', 'blue42')).toBeNull()
    expect(passcodeProblem('x'.repeat(65), 'x'.repeat(65))).toMatch(/64/)
  })
})

describe('small helpers', () => {
  it('reads the session id, and nothing from a bad token', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
    expect(sessionIdOf(`h.${btoa(JSON.stringify({ session_id: id }))}.s`)).toBe(id)
    expect(sessionIdOf('nope')).toBeNull()
    expect(sessionIdOf(`h.${btoa('{}')}.s`)).toBeNull()
  })
  it('names a download', () => {
    expect(downloadName({ kind: 'preapproval_letter', address: '12 Oak St. #4' })).toBe('Pre-approval letter - 12 Oak St. 4.pdf')
    expect(downloadName({ kind: 'fee_worksheet', address: null })).toBe('Fee worksheet.pdf')
  })
})
