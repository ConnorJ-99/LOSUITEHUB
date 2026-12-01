import { describe, expect, it } from 'vitest'
import { FIELD_SIZE, MAX_SIGN_BYTES, isMyHomeSigner, linkState, pdfProblem, pngOf, signMessages, signUrl, signersProblem, centralDate, type SignBox, type SignerInput } from './rules'

const box = (over: Partial<SignBox> = {}): SignBox => ({ kind: 'signature', page: 1, x: 0.1, y: 0.1, ...FIELD_SIZE.signature, ...over })
const pat = (over: Partial<SignerInput> = {}): SignerInput => ({ name: 'Pat TEST', email: 'pat@example.com', contactId: null, fields: [box()], ...over })
export const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABQAAAAKCAYAAAC0VX7mAAAAFklEQVR42mNkYPj/n4GKgHHUwFEDqQAABuMKAfGmFx4AAAAASUVORK5CYII='

describe('who signs and where', () => {
  it('a name, an email and a place to sign, for each person', () => {
    expect(signersProblem([pat()], 1)).toBeNull()
    expect(signersProblem([], 1)).toBeTruthy()
    expect(signersProblem([pat({ name: ' ' })], 1)).toMatch(/name/)
    expect(signersProblem([pat({ email: 'pat' })], 1)).toMatch(/email/)
    expect(signersProblem([pat({ fields: [box({ kind: 'date' })] })], 1)).toMatch(/place to sign/)
    expect(signersProblem([pat(), pat({ name: 'pat test', email: 'PAT@example.com ' })], 1)).toMatch(/twice/)
    expect(signersProblem([pat(), pat({ name: 'Sam TEST' })], 1)).toBeNull()
    expect(signersProblem(Array.from({ length: 7 }, (_, i) => pat({ name: `P ${i}` })), 1)).toMatch(/up to 6/)
  })
  it('every box on a real page', () => {
    for (const bad of [{ page: 2 }, { page: 0 }, { x: -0.1 }, { x: 0.9 }, { y: 0.99 }, { w: 0 }, { h: NaN }, { kind: 'x' as never }]) expect(signersProblem([pat({ fields: [box(), box(bad)] })], 1), JSON.stringify(bad)).toBeTruthy()
  })
})

describe('the file', () => {
  const bytes = (s: string) => new TextEncoder().encode(s)
  it('a PDF, not too big, not already digitally signed', () => {
    expect(pdfProblem(bytes('%PDF-1.7 hello'))).toBeNull()
    expect(pdfProblem(bytes('<html>'))).toMatch(/Only PDFs/)
    expect(pdfProblem(bytes(`%PDF-1.7 ${' '.repeat(40000)}/ByteRange [0 1]`))).toMatch(/already/)
    // Across the edge of a chunk.
    expect(pdfProblem(bytes(`%PDF-1.7${' '.repeat(29_987)}/ByteRange`))).toMatch(/already/)
    expect(pdfProblem(new Uint8Array(MAX_SIGN_BYTES + 1))).toMatch(/5 MB/)
  })
})

describe('signature pictures', () => {
  it('only a small real PNG', () => {
    expect(pngOf(PNG)).toBeInstanceOf(Uint8Array)
    for (const bad of [null, '', 'data:image/svg+xml;base64,AAAA', PNG.replace('png', 'jpeg'), 'data:image/png;base64,AAAAAAAA', `${PNG}<script>`, `data:image/png;base64,${'A'.repeat(200_000)}`]) expect(pngOf(bad), String(bad).slice(0, 30)).toBeNull()
    // Says it's huge.
    const big = Uint8Array.from(atob(PNG.slice(22)), (c) => c.charCodeAt(0))
    big[17] = 255
    expect(pngOf(`data:image/png;base64,${btoa(String.fromCharCode(...big))}`)).toBeNull()
  })
})

describe('a link', () => {
  const now = new Date('2026-12-01T00:00:00Z')
  const s = (over = {}) => linkState({ status: 'sent', expiresAt: '2026-12-10T00:00:00Z', signedAt: null, ...over }, now)
  it('where it stands', () => {
    expect(s()).toBe('open')
    expect(s({ signedAt: '2026-11-30T00:00:00Z' })).toBe('signed')
    expect(s({ status: 'completed', signedAt: 'x' })).toBe('completed')
    expect(s({ status: 'voided' })).toBe('voided')
    expect(s({ status: 'declined' })).toBe('declined')
    expect(s({ expiresAt: '2026-11-30T00:00:00Z' })).toBe('expired')
    expect(s({ status: 'completed', expiresAt: '2026-11-30T00:00:00Z' })).toBe('expired')
  })
  it('its own address and messages', () => {
    expect(signUrl('https://app.mps.mortgage/', 'ab')).toBe('https://app.mps.mortgage/sign/ab')
    const m = signMessages({ firstName: 'Pat', loName: 'Lo Officer', title: 'Letter', url: 'https://x/sign/ab' })
    for (const t of [m.text, m.email]) expect(t.split('https://x/sign/ab')).toHaveLength(2)
  })
  it('dates are Central', () => expect(centralDate('2026-12-01T03:00:00Z')).toBe('11/30/2026'))
})

describe('whose document it is in MyHome', () => {
  const pat = { name: 'José Núñez', email: 'Pat@Example.com ' }
  it('the same email and their name, however it was typed', () => {
    expect(isMyHomeSigner(pat, { name: 'JOSE A. NUNEZ Jr.', email: 'pat@example.com' })).toBe(true)
    expect(isMyHomeSigner({ name: 'Mary Ann Lee', email: 'm@e.co' }, { name: 'Lee, Mary Ann', email: 'm@e.co' })).toBe(true)
  })
  it('not another email, and not someone else who shares it', () => {
    expect(isMyHomeSigner(pat, { name: 'José Núñez', email: 'other@example.com' })).toBe(false)
    expect(isMyHomeSigner(pat, { name: 'Ana Núñez', email: 'pat@example.com' })).toBe(false)
    expect(isMyHomeSigner({ ...pat, email: null }, { name: 'José Núñez', email: '' })).toBe(false)
    expect(isMyHomeSigner({ name: ' ', email: 'a@b.co' }, { name: 'Ana', email: 'a@b.co' })).toBe(false)
  })
})
