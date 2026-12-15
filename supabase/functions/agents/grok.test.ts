import { describe, expect, it } from 'vitest'
import { checkKey, checkTask, grokError, mediaTypeFor, readAgents, readFiles, readRun, safeAgentId, safePath } from './grok'

describe('reading Grok', () => {
  it('lists agents, leaving out archived ones', () => {
    const json = {
      items: [
        { id: 'bc-1', name: 'Emily', status: 'ACTIVE', latestRunId: 'r1', url: 'https://grok.com/agents/bc-1', updatedAt: '2026-12-15' },
        { id: 'bc-2', name: 'Old', status: 'ARCHIVED' },
        { id: 'bc-3', name: ' ', status: 'IDLE', url: 'javascript:alert(1)' },
        { name: 'no id' },
      ],
      nextCursor: 'x',
    }
    expect(readAgents(json)).toEqual([
      { id: 'bc-1', name: 'Emily', status: 'ACTIVE', latestRunId: 'r1', url: 'https://grok.com/agents/bc-1', updatedAt: '2026-12-15' },
      { id: 'bc-3', name: 'Agent', status: 'IDLE', latestRunId: null, url: null, updatedAt: null },
    ])
    expect(readAgents(null)).toEqual([])
  })

  it('reads a run, finished or not', () => {
    expect(readRun({ id: 'r', status: 'FINISHED', result: 'Here is the post.' })).toEqual({ status: 'FINISHED', done: true, ok: true, text: 'Here is the post.' })
    expect(readRun({ run: { status: 'RUNNING' } })).toMatchObject({ done: false, ok: false, text: '' })
    expect(readRun({ status: 'ERROR', result: { text: 'failed' } })).toMatchObject({ done: true, ok: false, text: 'failed' })
  })

  it('keeps only pictures and videos under artifacts/', () => {
    const json = { items: [{ path: 'artifacts/post.png', sizeBytes: 10 }, { path: 'artifacts/reel.MP4' }, { path: 'artifacts/notes.md' }, { path: '../secret.png' }] }
    expect(readFiles(json)).toEqual([
      { path: 'artifacts/post.png', type: 'image', sizeBytes: 10, updatedAt: null },
      { path: 'artifacts/reel.MP4', type: 'video', sizeBytes: null, updatedAt: null },
    ])
    expect(mediaTypeFor('a.webp')).toBe('image')
    expect(mediaTypeFor('a.pdf')).toBeNull()
  })
})

describe('checks', () => {
  it('keys, tasks, ids and paths', () => {
    expect(checkKey('  "grok-abcdefghijklmnop1234"  ')).toEqual({ key: 'grok-abcdefghijklmnop1234', last4: '1234' })
    expect('error' in checkKey('has space in it')).toBe(true)
    expect('error' in checkKey('')).toBe(true)
    expect(checkTask(' Make a reel ')).toEqual({ text: 'Make a reel' })
    expect('error' in checkTask('SSN 123-45-6789')).toBe(true)
    expect(safeAgentId('bc-0000-aaaa')).toBe(true)
    expect(safeAgentId('../x')).toBe(false)
    expect(safePath('artifacts/a.png')).toBe(true)
    expect(safePath('artifacts/../../a.png')).toBe(false)
  })

  it('explains errors plainly', () => {
    expect(grokError(401, { error: 'Unauthorized' }).code).toBe('bad_key')
    expect(grokError(409, { error: { code: 'agent_busy' } }).code).toBe('agent_busy')
    expect(grokError(403, { error: { code: 'feature_unavailable' } }).code).toBe('feature_unavailable')
    expect(grokError(429, null).code).toBe('busy')
    expect(grokError(500, null).status).toBe(502)
  })
})
