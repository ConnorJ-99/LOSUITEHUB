// The pipeline card's hover preview (Connor's design, 2026-12-14: "Pipeline
// hover notes and tasks"): each open task's due chip, who it's on, how long ago
// a note was written, and the "My tasks due" and "Overdue" chips. Worked out
// from the file's tasks and notes; nothing is stored. Pure, tested.

const DAY = 86_400_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY)

export interface DueChip {
  label: string
  late: boolean
}

/** "Overdue 3d", "Today", "Tomorrow", "Dec 16", or null with no due date. */
export function dueChip(dueOn: string | null, today: string): DueChip | null {
  if (!dueOn) return null
  const d = dayDiff(today, dueOn)
  if (d < 0) return { label: `Overdue ${-d}d`, late: true }
  if (d === 0) return { label: 'Today', late: false }
  if (d === 1) return { label: 'Tomorrow', late: false }
  return { label: `${MONTHS[Number(dueOn.slice(5, 7)) - 1]} ${Number(dueOn.slice(8, 10))}`, late: false }
}

/** "CM" for Connor Mann, "NO" for Noemi, "IN" for info@mps.mortgage. */
export function initials(name: string | null | undefined): string {
  const words = (name ?? '').split('@')[0].trim().split(/[\s._-]+/).filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[words.length - 1][0]).toUpperCase()
}

/** "just now", "3h ago", "8d ago", "Nov 2" (older than 60 days). */
export function ago(at: string, now: Date): string {
  const ms = now.getTime() - Date.parse(at)
  if (ms < 3_600_000) return 'just now'
  if (ms < DAY) return `${Math.floor(ms / 3_600_000)}h ago`
  const days = Math.floor(ms / DAY)
  if (days <= 60) return `${days}d ago`
  const d = new Date(at)
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`
}

interface OpenTask {
  dueOn: string | null
  assignedTo: { id: string } | null
}

/** Any open task past its due date. */
export const hasOverdue = (tasks: readonly OpenTask[] | undefined, today: string) => !!tasks?.some((t) => !!t.dueOn && t.dueOn < today)

/** An open task assigned to this person, due today or before. */
export const hasMineDue = (tasks: readonly OpenTask[] | undefined, userId: string, today: string) => !!tasks?.some((t) => t.assignedTo?.id === userId && !!t.dueOn && t.dueOn <= today)
