import { useEffect, useRef } from 'react'
import { cn } from 'cn'
import { ContractTab } from '@/components/contract/ContractTab'
import { IncomeTab } from '@/components/income/IncomeTab'
import type { LoanProfile } from '@/lib/api/types'

export type AiPart = 'income' | 'contract'
const LABEL: Record<AiPart, string> = { income: 'Income', contract: 'Contract' }

/**
 * AI Assistant: the income and contract readers on one page (Connor,
 * 2026-12-14). Contract is on open purchase files only. `scrollTo` is the part
 * an older ?tab=income or ?tab=contract link asked for.
 */
export function AiAssistantTab({ loan, contract, scrollTo }: { loan: LoanProfile; contract: boolean; scrollTo: AiPart | null }) {
  const page = useRef<HTMLDivElement>(null)
  const parts: AiPart[] = contract ? ['income', 'contract'] : ['income']
  const jump = (part: AiPart, behavior: ScrollBehavior) => page.current?.querySelector(`#ai-${part}`)?.scrollIntoView({ behavior, block: 'start' })

  // Income loads after the page opens and pushes Contract down, so hold the place for a moment.
  useEffect(() => {
    if (scrollTo !== 'contract' || !page.current) return
    const hold = new ResizeObserver(() => jump('contract', 'auto'))
    hold.observe(page.current)
    const stop = () => hold.disconnect()
    const timer = setTimeout(stop, 2000)
    window.addEventListener('wheel', stop, { once: true })
    window.addEventListener('touchmove', stop, { once: true })
    return () => {
      stop()
      clearTimeout(timer)
      window.removeEventListener('wheel', stop)
      window.removeEventListener('touchmove', stop)
    }
  }, [scrollTo])

  return (
    <div ref={page} className="space-y-5">
      {parts.length > 1 && (
        <div className="flex gap-2">
          {parts.map((p) => (
            <button key={p} type="button" onClick={() => jump(p, 'smooth')} className="rounded-full border bg-card px-3 py-1 text-sm font-medium hover:border-primary/40 hover:text-primary">
              {LABEL[p]}
            </button>
          ))}
        </div>
      )}
      {parts.map((p) => (
        <section key={p} id={`ai-${p}`} aria-labelledby={`ai-${p}-title`} className={cn('scroll-mt-28 space-y-3', p === 'contract' && 'border-t pt-4')}>
          <h2 id={`ai-${p}-title`} className="text-base font-semibold">
            {LABEL[p]}
          </h2>
          {p === 'income' ? <IncomeTab loan={loan} /> : <ContractTab loan={loan} />}
        </section>
      ))}
    </div>
  )
}
