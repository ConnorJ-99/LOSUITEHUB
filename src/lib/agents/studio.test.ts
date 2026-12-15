import { describe, expect, it } from 'vitest'
import { buildSample } from './sample'
import { addMedia, agentStatus, approveMedia, assignTask, filterMedia, loadStudio, officeAgents, rejectMedia, routeTask, saveStudio, STUDIO_STORAGE_KEY } from './studio'

const NOW = '2026-12-15T12:00:00.000Z'
const sample = () => buildSample(Date.parse(NOW))

describe('office agents', () => {
  it('seats the four bots in color order and works out each one’s status', () => {
    const agents = officeAgents(sample())
    expect(agents.map((a) => a.id)).toEqual(['james', 'captain', 'quincy', 'emily'])
    expect(agents.find((a) => a.id === 'emily')).toMatchObject({ status: 'working', task: 'Build January content calendar' })
    expect(agents.find((a) => a.id === 'quincy')).toMatchObject({ status: 'waiting', task: '1 waiting on your approval in Media.' })
  })

  it('is idle with nothing open', () => {
    const s = sample()
    s.tasks = s.tasks.filter((t) => t.owner !== 'quincy')
    expect(agentStatus(s, 'quincy').status).toBe('idle')
  })
})

describe('media decisions', () => {
  it('approve marks it approved with the edits and moves its task to Done', () => {
    const s = approveMedia(sample(), 'md1', { body: 'New words' }, NOW)
    expect(s.media.find((m) => m.id === 'md1')).toMatchObject({ status: 'approved', body: 'New words', decidedAt: NOW })
    expect(s.tasks.find((t) => t.id === 't4')?.status).toBe('done')
  })

  it('send back keeps the reason and puts the task back to To do', () => {
    const s = rejectMedia(sample(), 'md2', '  Add the logo  ', NOW)
    expect(s.media.find((m) => m.id === 'md2')).toMatchObject({ status: 'rejected', rejectReason: 'Add the logo' })
    expect(s.tasks.find((t) => t.id === 't5')?.status).toBe('todo')
  })

  it('a quiet bot becomes idle once its piece is approved', () => {
    expect(agentStatus(approveMedia(sample(), 'md2'), 'quincy').status).toBe('idle')
  })

  it('filters by status, maker and words, newest first', () => {
    const items = sample().media
    expect(filterMedia(items, 'waiting', 'all', '').map((m) => m.id)).toEqual(['md3', 'md1', 'md2'])
    expect(filterMedia(items, 'all', 'me', '').every((m) => m.botId === 'me')).toBe(true)
    expect(filterMedia(items, 'all', 'all', 'mcKINNEY').map((m) => m.id)).toEqual(['md4'])
  })

  it('my own media is saved, not waiting', () => {
    const s = addMedia(sample(), { title: ' Rate tip ', body: 'Words', channel: '' }, NOW)
    expect(s.media[0]).toMatchObject({ botId: 'me', status: 'saved', title: 'Rate tip', channel: undefined })
  })
})

describe('assigning work', () => {
  it('routes by keywords like Bot Studio', () => {
    expect(routeTask('Call the Ortiz buyers')).toBe('james')
    expect(routeTask('Write an Instagram post about closing costs')).toBe('emily')
    expect(routeTask('Check the flyer for compliance')).toBe('quincy')
    expect(routeTask('Plan next week')).toBe('captain')
  })

  it('adds a To do task and a reply', () => {
    const s = assignTask(sample(), 'Plan next week', undefined, NOW)
    expect(s.tasks[0]).toMatchObject({ title: 'Plan next week', owner: 'captain', status: 'todo' })
    expect(s.messages[0].botId).toBe('captain')
    expect(assignTask(sample(), '   ')).toEqual(sample())
  })
})

describe('saving in the browser', () => {
  it('round-trips and falls back to the sample on bad data', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
    const s = approveMedia(sample(), 'md1')
    expect(saveStudio(s, storage)).toBe(true)
    expect(loadStudio(storage)).toEqual(s)
    store.set(STUDIO_STORAGE_KEY, '{not json')
    expect(loadStudio(storage).media.length).toBe(sample().media.length)
  })

  it('says so when storage is full', () => {
    expect(saveStudio(sample(), { setItem: () => { throw new Error('full') } })).toBe(false)
  })
})
