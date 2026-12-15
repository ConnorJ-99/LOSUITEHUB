import type { CardFile } from '@/lib/pipeline/card'
import { typeTag } from '@/lib/pipeline/views'

/** "Purchase · [FHA]": the loan type as a pill in its own color (LEAD_TYPES in src/lib/pipeline/leadType.ts). */
export function TypeTag({ file }: { file: CardFile }) {
  const t = typeTag(file)
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      {t.purpose && <span className="truncate">{t.purpose}</span>}
      <TypePill label={t.label} color={t.color} />
    </span>
  )
}

export const TypePill = ({ label, color }: { label: string; color: string }) => (
  <span className="shrink-0 rounded px-1.5 py-px text-[10.5px] leading-[15px] font-bold tracking-[0.02em]" style={{ color, backgroundColor: `${color}1A` }}>
    {label}
  </span>
)
