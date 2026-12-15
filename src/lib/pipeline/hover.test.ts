import { describe, expect, it } from 'vitest'
import { ago, dueChip, hasMineDue, hasOverdue, initials } from './hover'

describe('pipeline hover preview', () => {
  it('words a task due date', () => {
    expect(dueChip(null, '2026-12-14')).toBeNull()
    expect(dueChip('2026-12-11', '2026-12-14')).toEqual({ label: 'Overdue 3d', late: true })
    expect(dueChip('2026-12-14', '2026-12-14')).toEqual({ label: 'Today', late: false })
    expect(dueChip('2026-12-15', '2026-12-14')).toEqual({ label: 'Tomorrow', late: false })
    expect(dueChip('2026-12-16', '2026-12-14')).toEqual({ label: 'Dec 16', late: false })
    expect(dueChip('2027-01-02', '2026-12-30')).toEqual({ label: 'Jan 2', late: false })
  })

  it('makes initials from a name or an email', () => {
    expect(initials('Connor Mann')).toBe('CM')
    expect(initials('Noemi')).toBe('NO')
    expect(initials('Mary Ann de la Cruz')).toBe('MC')
    expect(initials('info@mps.mortgage')).toBe('IN')
    expect(initials('jane.doe@example.com')).toBe('JD')
    expect(initials(null)).toBe('?')
  })

  it('says how long ago a note was written', () => {
    const now = new Date('2026-12-14T18:00:00Z')
    expect(ago('2026-12-14T17:30:00Z', now)).toBe('just now')
    expect(ago('2026-12-14T13:00:00Z', now)).toBe('5h ago')
    expect(ago('2026-12-06T18:00:00Z', now)).toBe('8d ago')
    expect(ago('2026-09-02T18:00:00Z', now)).toMatch(/^Sep \d+$/)
  })

  it('finds overdue tasks and my tasks due', () => {
    const me = { id: 'me' }
    const tasks = [
      { dueOn: '2026-12-14', assignedTo: me },
      { dueOn: '2026-12-10', assignedTo: { id: 'other' } },
      { dueOn: null, assignedTo: me },
    ]
    expect(hasOverdue(tasks, '2026-12-14')).toBe(true)
    expect(hasOverdue(tasks.slice(0, 1), '2026-12-14')).toBe(false)
    expect(hasOverdue(undefined, '2026-12-14')).toBe(false)
    expect(hasMineDue(tasks, 'me', '2026-12-14')).toBe(true)
    expect(hasMineDue(tasks, 'me', '2026-12-13')).toBe(false)
    expect(hasMineDue(tasks.slice(2), 'me', '2026-12-20')).toBe(false)
    expect(hasMineDue(tasks, 'other', '2026-12-14')).toBe(true)
  })
})
