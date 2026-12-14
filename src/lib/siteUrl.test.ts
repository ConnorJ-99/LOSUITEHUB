import { describe, expect, it } from 'vitest'
import { PUBLIC_SITE, publicOrigin } from './siteUrl'

describe('publicOrigin', () => {
  it('uses the public address from every vercel.app address', () => {
    for (const host of ['losuitehub', 'losuitehub-qovh', 'losuitehub-connorj-99s-projects', 'losuitehub-abc123-qovh-connorj-99s-projects']) {
      expect(publicOrigin(`https://${host}.vercel.app`)).toBe(PUBLIC_SITE)
    }
  })
  it('keeps our own domain and a local computer', () => {
    expect(publicOrigin('https://app.mps.mortgage')).toBe('https://app.mps.mortgage')
    expect(publicOrigin('http://localhost:5173')).toBe('http://localhost:5173')
  })
  it('falls back to the public address', () => {
    expect(publicOrigin('null')).toBe(PUBLIC_SITE)
  })
})
