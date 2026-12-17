import { describe, expect, it } from 'vitest'
import { loginLine, partnerInviteMessage } from './portal'

const fmt = (iso: string) => iso

describe('partner invite', () => {
  it('has the portal, the email, the passcode and the prequal link', () => {
    const m = partnerInviteMessage({ name: 'Pat Lee', loName: 'Connor Smith', email: 'pat@x.com', portalUrl: 'https://s.app/partner', prequalUrl: 'https://s.app/prequal/pat-lee', passcode: 'ABCD2345' })
    expect(m).toMatch(/^Hi Pat, it's Connor with MPS Mortgage\./)
    expect(m).toContain('https://s.app/partner')
    expect(m).toContain('Sign in with pat@x.com and the temporary passcode ABCD2345')
    expect(m).toContain('https://s.app/prequal/pat-lee')
  })
})

describe('loginLine', () => {
  const base = { status: 'invited' as const, mustChange: true, temporaryExpiresAt: '2026-12-20T00:00:00Z', invitedAt: '2026-12-13', activatedAt: null, lastSignedInAt: null }
  it('says where the realtor is', () => {
    expect(loginLine('contact', undefined, '2026-12-16', fmt)).toMatch(/Deal contact/)
    expect(loginLine('partner_center', undefined, '2026-12-16', fmt)).toBe('In the Partner Center, no login yet')
    expect(loginLine('partner_center', base, '2026-12-16', fmt)).toBe('Invited, waiting for first sign-in (passcode good until 2026-12-20)')
    expect(loginLine('partner_center', base, '2026-12-21', fmt)).toBe('Passcode expired before first sign-in')
    expect(loginLine('partner_center', { ...base, status: 'active', mustChange: false, lastSignedInAt: '2026-12-15T10:00:00Z' }, '2026-12-16', fmt)).toBe('Active · last signed in 2026-12-15')
    expect(loginLine('partner_center', { ...base, status: 'off' }, '2026-12-16', fmt)).toBe('Login turned off')
  })
})
