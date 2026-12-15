import type { LucideIcon } from 'lucide-react'

/** A page that isn't ready yet (Connor, 2026-12-15: Agent Studio and Media). */
export function ComingSoonPage({ title, icon: Icon, text }: { title: string; icon: LucideIcon; text: string }) {
  return (
    <div className="flex min-h-[calc(100svh-2rem)] items-center justify-center">
      <div className="max-w-md text-center">
        <span className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <Icon className="size-7" />
        </span>
        <p className="eyebrow mb-1.5 justify-center">Coming soon</p>
        <h1 className="text-[28px] leading-tight">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{text}</p>
      </div>
    </div>
  )
}
