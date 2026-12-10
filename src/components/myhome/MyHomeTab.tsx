// A file's MyHome tab (Connor, 2026-11-24: "a tab on the side specifically for
// MyHome so we have more access to it, take it off the overview"). Everything
// about the primary borrower's MyHome in one place, on open, nurture and
// closed files: the account (status, Send code to GHL, Copy link, Draft
// text/email, New code, Turn off), what they asked for from MyHome (with Save
// value & mark done), and the extra payments they reported. The nurture goals,
// assets and budget (docs/plans/nurture-goals.md) are added here phase by phase.
// "See what they see" (Connor, 2026-11-24) opens this file as the primary
// borrower sees it in MyHome, read only, so it can be checked without their code.
// Since 2026-12-10 (Connor's mockup: "I can see what they see at all times") it
// sits on the left of the tab in a phone frame, always open, with Refresh.
import { lazy, Suspense, useState } from 'react'
import { RefreshCwIcon } from 'lucide-react'
import { Card, EmptyState } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { MyHomeCard } from '@/components/portal/PortalCard'
import { useMyHomeExtraPayments } from '@/lib/api/myhome'
import { useProperties } from '@/lib/api/properties'
import type { LoanProfile } from '@/lib/api/types'
import { formatIsoDate, relativeTime } from '@/lib/dates'
import { formatCurrency } from '@/lib/format'
import { AssetsCard } from './AssetsCard'
import { BudgetCard } from './BudgetCard'
import { GoalsCard } from './GoalsCard'

// The borrower's MyHome screens load with this tab only.
const MyHomePreview = lazy(() => import('@/pages/MyHomePage').then((m) => ({ default: m.MyHomePreview })))

export function MyHomeTab({ loan }: { loan: LoanProfile }) {
  const properties = useProperties(loan.id)
  const paid = useMyHomeExtraPayments(loan.id)
  const subject = (properties.data ?? []).find((p) => p.id === loan.details.subjectPropertyId) ?? null
  const person = loan.borrower
  // Refresh = load their MyHome again (after switching a condition on, publishing a letter…).
  const [round, setRound] = useState(0)

  if (!person)
    return (
      <Card>
        <EmptyState title="No borrower yet" description="Add the primary borrower to give them MyHome." />
      </Card>
    )

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      <section className="mx-auto w-full max-w-[400px] shrink-0 lg:sticky lg:top-2 lg:mx-0" aria-label={`What ${person.firstName} sees in MyHome`}>
        <div className="mb-1.5 flex items-center gap-2 px-1">
          <p className="mr-auto text-xs text-muted-foreground">What {person.firstName} sees · read only, they aren't told</p>
          <Button size="xs" variant="ghost" onClick={() => setRound((n) => n + 1)} title="Load their MyHome again">
            <RefreshCwIcon /> Refresh
          </Button>
        </div>
        <div className="rounded-[2.5rem] bg-navy p-3 shadow-soft">
          <div className="h-[min(780px,calc(100vh-10rem))] overflow-y-auto rounded-[2rem] bg-[#F4F7FB]">
            <Suspense fallback={<p className="py-16 text-center text-sm text-muted-foreground">Loading…</p>}>
              <MyHomePreview key={round} loanId={loan.id} />
            </Suspense>
          </div>
        </div>
      </section>
      <div className="min-w-0 flex-1 space-y-4">
      <MyHomeCard
        loan={loan}
        person={{ id: person.id, firstName: person.firstName, lastName: person.lastName, phone: person.phone, email: person.email }}
        home={subject ? { id: subject.id, estimatedValue: subject.estimatedValue, estimatedValueOn: null } : null}
      />
      <GoalsCard loan={loan} />
      <AssetsCard loan={loan} />
      <BudgetCard loan={loan} />
      {(paid.data?.length ?? 0) > 0 && (
        <Card title="Extra payments they reported" description="Logged in MyHome. The balance on the Overview's Mortgage today card counts them.">
          <ul className="divide-y text-sm">
            {paid.data!.map((p) => (
              <li key={p.id} className="flex justify-between gap-3 py-1.5">
                <span>{formatIsoDate(p.paidOn)}</span>
                <span className="font-semibold tabular-nums">{formatCurrency(p.amount)}</span>
                <span className="text-xs text-muted-foreground">logged {relativeTime(p.loggedAt)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      </div>
    </div>
  )
}
