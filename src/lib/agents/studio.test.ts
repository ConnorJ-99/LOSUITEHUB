import { describe, expect, it } from 'vitest'
import { agentColor, emptyStudio, type GrokAgent } from './model'
import { addMedia, approveMedia, filterMedia, finishTask, linkAsset, loadStudio, newFiles, officeAgents, rejectMedia, runningTasks, saveStudio, startTask, studioKey } from './studio'

const NOW = '2026-12-15T12:00:00.000Z'
const LATER = '2026-12-15T12:05:00.000Z'
const agent = (id: string, name: string, status = 'IDLE'): GrokAgent => ({ id, name, status, latestRunId: null, url: null, updatedAt: null })
const emily = agent('bc-emily', 'Emily')
const team = [agent('bc-captain', 'Captain'), emily, agent('bc-quincy', 'Quincy'), agent('bc-james', 'James')]

describe('the office', () => {
  it('is empty with no agents, and seats at most six', () => {
    expect(officeAgents(emptyStudio(), [])).toEqual([])
    const many = Array.from({ length: 8 }, (_, i) => agent(`bc-${i}`, `A${i}`))
    expect(officeAgents(emptyStudio(), many)).toHaveLength(6)
    expect(agentColor(many, 'bc-7')).toBe('#9CABB1')
    expect(agentColor(team, 'bc-emily')).toBe('#FFAF2C')
  })

  it('an agent busy in Grok shows as working', () => {
    expect(officeAgents(emptyStudio(), [agent('bc-1', 'Ava', 'ACTIVE')])[0]).toMatchObject({ status: 'working', task: 'Working in Grok.' })
  })
})

describe('a task through Grok', () => {
  const started = () => startTask(emptyStudio(), emily, ' Make a reel about closing costs ', 'run-1', NOW)

  it('is in progress while Grok runs it', () => {
    const s = started()
    expect(s.tasks[0]).toMatchObject({ title: 'Make a reel about closing costs', agentId: 'bc-emily', agentName: 'Emily', runId: 'run-1', status: 'in_progress' })
    expect(runningTasks(s)).toHaveLength(1)
    expect(officeAgents(s, team)[1]).toMatchObject({ status: 'working' })
    expect(startTask(emptyStudio(), emily, '  ', 'r').tasks).toHaveLength(0)
  })

  it('new pictures and videos land in Media, waiting', () => {
    const s0 = started()
    const files = [
      { path: 'artifacts/old.png', type: 'image' as const, updatedAt: '2026-12-14T00:00:00.000Z' },
      { path: 'artifacts/reel.mp4', type: 'video' as const, updatedAt: LATER },
      { path: 'artifacts/cover.png', type: 'image' as const, updatedAt: null },
    ]
    const s = finishTask(s0, s0.tasks[0].id, { ok: true, status: 'FINISHED', text: 'Here is the reel and a cover.' }, files, LATER)
    expect(s.media.map((m) => m.asset)).toEqual([
      { type: 'video', source: 'grok', agentId: 'bc-emily', path: 'artifacts/reel.mp4' },
      { type: 'image', source: 'grok', agentId: 'bc-emily', path: 'artifacts/cover.png' },
    ])
    expect(s.media[0]).toMatchObject({ kind: 'social', status: 'waiting', title: 'Make a reel about closing costs (1 of 2)', body: 'Here is the reel and a cover.' })
    expect(s.tasks[0].status).toBe('needs_approval')
    expect(s.messages[0]).toMatchObject({ by: 'bc-emily', action: true })
    expect(officeAgents(s, team)[1].status).toBe('waiting')
    // the same files aren't added twice
    expect(newFiles(s, s.tasks[0], files)).toEqual([])
    // the task is Done once both are approved
    const one = approveMedia(s, s.media[0].id, undefined, LATER)
    expect(one.tasks[0].status).toBe('needs_approval')
    expect(approveMedia(one, s.media[1].id, undefined, LATER).tasks[0].status).toBe('done')
  })

  it('a reply with no files is one text piece; nothing at all means Done', () => {
    const s0 = started()
    const s = finishTask(s0, s0.tasks[0].id, { ok: true, status: 'FINISHED', text: 'Caption: ...' }, [], LATER)
    expect(s.media).toHaveLength(1)
    expect(s.media[0].asset).toBeUndefined()
    const quiet = finishTask(s0, s0.tasks[0].id, { ok: true, status: 'FINISHED', text: '' }, [], LATER)
    expect(quiet.tasks[0].status).toBe('done')
    expect(quiet.messages[0].text).toBe('Finished.')
  })

  it('a failed run goes back to To do with a note', () => {
    const s0 = started()
    const s = finishTask(s0, s0.tasks[0].id, { ok: false, status: 'ERROR', text: '' }, [], LATER)
    expect(s.tasks[0].status).toBe('todo')
    expect(s.messages[0]).toMatchObject({ by: 'system' })
    expect(s.messages[0].text).toContain('ran into an error')
  })

  it('sending back puts the task back to To do', () => {
    const s0 = started()
    const s1 = finishTask(s0, s0.tasks[0].id, { ok: true, status: 'FINISHED', text: 'Draft' }, [], LATER)
    const s = rejectMedia(s1, s1.media[0].id, ' Shorter ', LATER)
    expect(s.media[0]).toMatchObject({ status: 'rejected', rejectReason: 'Shorter' })
    expect(s.tasks[0].status).toBe('todo')
  })
})

describe('media', () => {
  it('my own pieces, links and filters', () => {
    const video = linkAsset('https://example.com/a/reel.MP4?x=1')
    expect(video).toEqual({ type: 'video', source: 'link', url: 'https://example.com/a/reel.MP4?x=1' })
    expect(linkAsset('http://insecure.com/a.png')).toBeNull()
    const s = addMedia(emptyStudio(), { title: ' Reel ', body: '', asset: video! }, NOW)
    expect(s.media[0]).toMatchObject({ by: 'me', status: 'saved', title: 'Reel' })
    expect(filterMedia(s.media, 'all', 'me', '', 'video')).toHaveLength(1)
    expect(filterMedia(s.media, 'all', 'all', '', 'image')).toHaveLength(0)
    expect(filterMedia(s.media, 'all', 'all', '', 'text')).toHaveLength(0)
  })
})

describe('saving per login', () => {
  it('each login has its own', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
    expect(saveStudio('connor', startTask(emptyStudio(), emily, 'x', 'r'), storage)).toBe(true)
    expect(loadStudio('connor', storage).tasks).toHaveLength(1)
    expect(loadStudio('dave', storage)).toEqual(emptyStudio())
    store.set(studioKey('dave'), '{bad')
    expect(loadStudio('dave', storage)).toEqual(emptyStudio())
    expect(saveStudio('x', emptyStudio(), { setItem: () => { throw new Error('full') } })).toBe(false)
  })
})
