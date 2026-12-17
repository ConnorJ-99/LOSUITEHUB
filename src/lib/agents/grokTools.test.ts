import { describe, expect, it } from 'vitest'
import { PERMISSIONS } from '../../../supabase/functions/grok-tools/rules'
import { GROK_PERMISSIONS, grokToolsAddress, readGrokToolsStatus } from './grokTools'

describe('Settings → Grok', () => {
  it('has the same switches as the function', () => {
    expect(GROK_PERMISSIONS.map((p) => p.key)).toEqual([...PERMISSIONS])
  })
  it('reads the status, everything off when unsure', () => {
    const off = readGrokToolsStatus(null)
    expect(off.connected).toBe(false)
    expect(Object.values(off.permissions).every((v) => v === false)).toBe(true)
    const on = readGrokToolsStatus({ connected: true, last4: 'ab12', madeAt: '2026-12-15T10:00:00Z', lastUsedAt: null, read: true, notes: 'yes' })
    expect(on).toMatchObject({ connected: true, last4: 'ab12', lastUsedAt: null })
    expect(on.permissions).toEqual({ read: true, tasks: false, notes: false, stage: false, loanDetails: false, documents: false, clients: false, partners: false, milestones: false, conditions: false, upload: false })
  })
  it('builds the address from the project URL', () => {
    expect(grokToolsAddress('https://abc.supabase.co/')).toBe('https://abc.supabase.co/functions/v1/grok-tools')
    expect(grokToolsAddress(undefined)).toBeNull()
    expect(grokToolsAddress('http://localhost:54321')).toBeNull()
  })
})
