import type { BotId } from '@/lib/agents/sample'
import { makerColor, makerName } from '@/lib/agents/display'

/** The bot's round color badge with its first letter. */
export function BotBadge({ id, size = 28 }: { id: BotId | 'me'; size?: number }) {
  const color = makerColor(id)
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold"
      style={{ width: size, height: size, fontSize: size * 0.42, background: color + '26', color, boxShadow: `inset 0 0 0 1.5px ${color}` }}
    >
      {makerName(id).slice(0, 1)}
    </span>
  )
}
