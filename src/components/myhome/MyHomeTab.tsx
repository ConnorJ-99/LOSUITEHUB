// A file's MyHome tab (Connor, 2026-11-24: "a tab on the side specifically for
// MyHome"), on open, nurture and closed files. Each borrower's access (status,
// Invite to MyHome, Reset passcode, Turn off access, what they see; MyHome v2,
// 2026-12-14), what they asked for from MyHome, and, only while their part of
// MyHome is on, the goals, assets, budget and extra payments they reported.
// "See what they see" (Connor, 2026-11-24) opens this file as the primary
// borrower sees it in MyHome, read only, so it can be checked without their code.
// Since 2026-12-10 (Connor's mockup: "I can see what they see at all times") it
// sits on the left of the tab in a phone frame, always open, with Refresh.
import { lazy, Suspense, useState } from 'react'
import { RefreshCwIcon } from 'lucide-react'
import { Card, EmptyState } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { MyHomeCard } from '@/components/portal/PortalCard'
import { useMyHomeChoices, useMyHomeExtraPayments, useMyHomeOn } from '@/lib/api/myhome'
import { useProperties } from '@/lib/api/properties'
import type { LoanProfile } from '@/lib/api/types'
import { useApplication } from '@/lib/api/urla'
import { formatIsoDate, relativeTime } from '@/lib/dates'
import { formatCurrency } from '@/lib/format'
import { MYHOME_MODULES } from '../../../supabase/functions/myhome/access'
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
  const app = useApplication(loan.id)
  const on = useMyHomeOn(person ? [person.id] : [])
  const choices = useMyHomeChoices(person ? [person.id] : [])
  // Changing what they see loads the preview again by itself.
  const shown = MYHOME_MODULES.filter((m) => on(m.id)).map((m) => m.id).join()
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
          <div className="h-[min(780px,calc(100vh-10rem))] overflow-y-auto rounded-[2rem] bg-[#FAFAF8]">
            <Suspense fallback={<p className="py-16 text-center text-sm text-muted-foreground">Loading…</p>}>
              {!choices.isLoading && <MyHomePreview key={`${round}:${shown}`} loanId={loan.id} />}
            </Suspense>
          </div>
        </div>
      </section>
      <div className="min-w-0 flex-1 space-y-4">
      <MyHomeCard
        loan={loan}
        people={
          app.data?.borrowers.length
            ? app.data.borrowers.map((b) => ({ contactId: b.contactId, firstName: b.person.firstName, lastName: b.person.lastName, email: b.person.email }))
            : [{ contactId: person.id, firstName: person.firstName, lastName: person.lastName, email: person.email }]
        }
        home={subject ? { id: subject.id, estimatedValue: subject.estimatedValue, estimatedValueOn: null } : null}
      />
      {on('readiness') && <GoalsCard loan={loan} />}
      {on('assets') && <AssetsCard loan={loan} />}
      {on('budget') && <BudgetCard loan={loan} />}
      {on('home_value') && (paid.data?.length ?? 0) > 0 && (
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
