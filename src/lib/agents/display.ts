import { botById, type BotId } from './sample'

/** "5m ago", "3h ago", "2d ago", then the date. */
export function timeAgo(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d ago`
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export const makerName = (id: BotId | 'me') => (id === 'me' ? 'You' : (botById(id)?.name ?? id))
export const makerColor = (id: BotId | 'me') => (id === 'me' ? '#1670BE' : (botById(id)?.color ?? '#9CABB1'))
