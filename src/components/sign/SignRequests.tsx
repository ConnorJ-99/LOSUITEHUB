import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input, ToggleChip, confirmAction } from '@/components/shared'
import { useShareRecipients } from '@/lib/api/estimateShares'
import { openSignFile, useSignAction, useSignRequests, type SignRequest } from '@/lib/api/sign'
import type { LoanProfile } from '@/lib/api/types'
import { isMyHomeSigner, normEmail, type SignStatus } from '../../../supabase/functions/sign/rules'
import { SignLinkRow, type NewSignLink } from './SignLinks'

const STATUS: Record<SignStatus, { label: string; className: string }> = {
  sent: { label: 'Out for signature', className: 'bg-amber-100 text-amber-900' },
  completed: { label: 'Signed', className: 'bg-emerald-100 text-emerald-900' },
  declined: { label: 'Declined', className: 'bg-red-100 text-red-800' },
  voided: { label: 'Turned off', className: 'bg-muted text-muted-foreground' },
}
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** The file's documents out for signature: who's signed, new links, and the signed PDF. */
export function SignRequests({ loan }: { loan: LoanProfile }) {
  const list = useSignRequests(loan.id)
  if (list.isError) return <p className="mt-4 border-t pt-3 text-xs text-destructive">Signatures could not load: {list.error.message}</p>
  if (!list.data?.length) return null
  return (
    <section className="mt-4 border-t pt-3">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Signatures</h3>
      <ul className="divide-y">
        {list.data.map((r) => (
          <RequestRow key={r.id} r={r} loan={loan} />
        ))}
      </ul>
    </section>
  )
}

function RequestRow({ r, loan }: { r: SignRequest; loan: LoanProfile }) {
  const act = useSignAction(loan.id)
  const people = useShareRecipients(loan.id)
  const [editing, setEditing] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [fresh, setFresh] = useState<NewSignLink | null>(null)
  const fail = (e: Error) => toast.error(e.message)
  const allIn = r.signers.every((s) => s.signedAt)
  const s = STATUS[r.status]
  const newLink = (id: string, contactId: string | null, was: string) =>
    act.mutate(
      { action: 'new_link', signerId: id, name: name.trim(), email: normEmail(email) },
      {
        onSuccess: (b) => {
          setFresh({ name: name.trim(), email: normEmail(email), contactId: normEmail(email) === was ? contactId : null, token: b.token! })
          setEditing(null)
        },
        onError: fail,
      },
    )
  return (
    <li className="space-y-1.5 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium">{r.title}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.className}`}>{s.label}</span>
        <Button size="xs" variant="outline" onClick={() => void openSignFile(r.id).catch(fail)}>
          {r.status === 'completed' ? 'Open signed PDF' : 'Open'}
        </Button>
        {r.status === 'sent' && allIn && (
          <Button size="xs" disabled={act.isPending} onClick={() => act.mutate({ action: 'finish', requestId: r.id }, { onSuccess: () => toast.success('Signed PDF made'), onError: fail })}>
            Make the signed PDF
          </Button>
        )}
        {r.status === 'sent' && !allIn && r.signers.some((p) => p.contactId) && <ToggleChip label="In MyHome" pressed={r.showInMyhome} disabled={act.isPending} onChange={(on) => act.mutate({ action: 'show', requestId: r.id, on }, { onError: fail })} />}
        {r.status === 'sent' && !allIn && (
          <Button
            size="xs"
            variant="ghost"
            disabled={act.isPending}
            onClick={async () => (await confirmAction(`Turn off "${r.title}"? Every link stops working, and any signature already given isn't used.`, { confirmLabel: 'Turn off', destructive: true })) && act.mutate({ action: 'void', requestId: r.id }, { onError: fail })}
          >
            Turn off
          </Button>
        )}
      </div>
      {r.status === 'sent' && r.showInMyhome && people.data && !r.signers.some((p) => people.data.some((b) => b.contactId === p.contactId && isMyHomeSigner(b, p))) && <p className="text-xs text-amber-800">Nobody sees this in MyHome: no signer's name and email match a borrower on the file. Their links still work.</p>}
      <ul className="space-y-1">
        {r.signers.map((p) => (
          <li key={p.id} className="text-xs">
            <div className="flex flex-wrap items-center gap-x-2">
              <span className="font-medium">{p.name}</span>
              <span className="text-muted-foreground">
                {p.email} ·{' '}
                {p.signedAt ? `signed ${day(p.signedAt)}${p.signedVia === 'myhome' ? ' in MyHome' : ''}` : p.declinedAt ? `declined ${day(p.declinedAt)}${p.declineReason ? `: ${p.declineReason}` : ''}` : r.status !== 'sent' ? 'not signed' : Date.parse(p.expiresAt) <= Date.now() ? 'link expired' : p.viewedAt ? `opened ${day(p.viewedAt)}, not signed yet` : `not opened yet · link works until ${day(p.expiresAt)}`}
              </span>
              {r.status === 'sent' && !p.signedAt && (
                <button
                  type="button"
                  className="font-medium text-primary hover:underline"
                  onClick={() => {
                    setEditing(editing === p.id ? null : p.id)
                    setName(p.name)
                    setEmail(p.email)
                    setFresh(null)
                  }}
                >
                  New link / fix email
                </button>
              )}
            </div>
            {editing === p.id && (
              <div className="mt-1.5 grid gap-2 rounded-md border bg-muted/30 p-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <Input label="Name" value={name} onChange={setName} />
                <Input label="Email" type="email" value={email} onChange={setEmail} />
                <Button size="sm" disabled={act.isPending} onClick={() => newLink(p.id, p.contactId, p.email)}>
                  Make new link
                </Button>
                <p className="text-muted-foreground sm:col-span-3">Their old link stops working.</p>
              </div>
            )}
          </li>
        ))}
      </ul>
      {fresh && (
        <ul>
          <SignLinkRow key={fresh.token} loan={loan} title={r.title} link={fresh} people={people.data ?? []} />
        </ul>
      )}
    </li>
  )
}
