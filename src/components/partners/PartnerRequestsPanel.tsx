// Pre-approval requests from realtors' portals (Connor, 2026-12-16): on top of
// the Partner Center while any wait. Each made a starred task due today and a
// notification for the file's loan officer. Issued or Declined is what the
// realtor then sees, and finishes the task. Write the letter on the file's
// Letters tab as usual: nothing here makes or sends one.
import { useState } from 'react'
import { Link } from 'react-router'
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/shared'
import { useDecidePartnerRequest, usePartnerRequests, type PartnerRequest } from '@/lib/api/partnerCenter'
import { formatIsoDate } from '@/lib/dates'
import { formatCurrency } from '@/lib/format'
import { REQUEST_STATUS } from '@/lib/partners/portal'

function Line({ r, canDecide }: { r: PartnerRequest; canDecide: boolean }) {
  const decide = useDecidePartnerRequest()
  const set = (status: PartnerRequest['status']) =>
    decide.mutate({ id: r.id, status }, { onSuccess: () => toast.success(`${r.partnerName} sees: ${REQUEST_STATUS[status]}`), onError: (e) => toast.error(e.message) })
  const extras = [
    r.taxesYearly !== null && `taxes ${formatCurrency(r.taxesYearly)}/yr`,
    r.hoaMonthly !== null && `HOA ${formatCurrency(r.hoaMonthly)}/mo`,
    r.targetClosingOn && `close by ${formatIsoDate(r.targetClosingOn)}`,
  ].filter(Boolean)
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm">
      <Link to={`/loans/${r.loanId}?tab=letters`} className="font-medium text-primary underline-offset-2 hover:underline">
        {r.borrowerName}
      </Link>
      <span className="min-w-0">
        {r.address}
        {r.city && `, ${r.city}`}
        {r.state && ` ${r.state}`} · <span className="font-semibold tabular-nums">{formatCurrency(r.purchasePrice)}</span>
        {extras.length > 0 && <span className="text-xs text-muted-foreground"> · {extras.join(' · ')}</span>}
      </span>
      <span className="text-xs text-muted-foreground">
        {r.partnerName} · {formatIsoDate(r.createdAt.slice(0, 10))}
      </span>
      {r.notes && <span className="w-full text-xs text-muted-foreground italic">“{r.notes}”</span>}
      <span className="ml-auto flex items-center gap-1.5">
        {r.status !== 'pending' && <span className="text-xs font-medium text-muted-foreground">{REQUEST_STATUS[r.status]}</span>}
        {canDecide && r.status === 'pending' && (
          <>
            <Button size="xs" disabled={decide.isPending} onClick={() => set('issued')} title="The letter is done: the realtor sees Issued">
              <CheckIcon />
              Issued
            </Button>
            <Button size="xs" variant="outline" disabled={decide.isPending} onClick={() => set('declined')}>
              <XIcon />
              Decline
            </Button>
          </>
        )}
        {canDecide && r.status !== 'pending' && (
          <Button size="xs" variant="ghost" disabled={decide.isPending} onClick={() => set('pending')}>
            Undo
          </Button>
        )}
      </span>
    </li>
  )
}

export function PartnerRequestsPanel({ canDecide }: { canDecide: boolean }) {
  const requests = usePartnerRequests()
  const [showDone, setShowDone] = useState(false)
  const all = requests.data ?? []
  const pending = all.filter((r) => r.status === 'pending')
  const done = all.filter((r) => r.status !== 'pending')
  if (!all.length) return null
  return (
    <Card className="mb-3">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Pre-approval requests from realtors · {pending.length} waiting</p>
      {pending.length > 0 ? (
        <ul className="divide-y">
          {pending.map((r) => (
            <Line key={r.id} r={r} canDecide={canDecide} />
          ))}
        </ul>
      ) : (
        <p className="py-1.5 text-sm text-muted-foreground">None waiting.</p>
      )}
      {done.length > 0 && (
        <>
          <button type="button" onClick={() => setShowDone((s) => !s)} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase hover:text-foreground">
            {showDone ? <ChevronDownIcon className="size-3.5" /> : <ChevronRightIcon className="size-3.5" />}
            Answered · {done.length}
          </button>
          {showDone && (
            <ul className="divide-y">
              {done.map((r) => (
                <Line key={r.id} r={r} canDecide={canDecide} />
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  )
}
