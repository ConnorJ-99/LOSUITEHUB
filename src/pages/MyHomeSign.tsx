// Signing in MyHome (docs/plans/myhome-signing.md): the documents Connor
// switched on for this borrower. Opening one asks for their email again, kept
// only while it's open; the sign function checks everything again.
import { useState } from 'react'
import { ArrowLeftIcon, CheckIcon, PenLineIcon } from 'lucide-react'
import { EmailBox, SignDocument } from '@/components/sign/SignDocument'
import type { SignReply } from '@/lib/api/sign'
import { signCall } from '@/lib/myhome/api'
import type { MyHomeSignItem, SignView } from '../../supabase/functions/sign/rules'

const SAYS: Record<MyHomeSignItem['state'], string> = { open: 'Ready for you to sign', signed: 'You signed it. Waiting for the finished copy.', completed: 'Signed by everyone' }
const ACTION: Record<MyHomeSignItem['state'], string> = { open: 'Review and sign', signed: 'Open', completed: 'Get your copy' }

export function DocumentsToSign({ items, onOpen }: { items: MyHomeSignItem[]; onOpen: (i: MyHomeSignItem) => void }) {
  if (!items.length) return null
  return (
    <section className="rounded-xl border bg-white p-5 shadow-soft">
      <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight">
        <PenLineIcon className="size-5 text-primary" /> Documents to sign
      </h2>
      <ul className="mt-2 divide-y">
        {items.map((i) => (
          <li key={i.signerId} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-[10rem] flex-1">
              <p className="font-medium break-words">{i.title}</p>
              <p className="flex items-center gap-1 text-sm text-muted-foreground">
                {i.state !== 'open' && <CheckIcon className="size-4 shrink-0 text-emerald-600" />}
                {SAYS[i.state]}
              </p>
            </div>
            <button type="button" aria-label={`${ACTION[i.state]}: ${i.title}`} onClick={() => onOpen(i)} className={`h-11 rounded-lg px-4 text-sm font-semibold ${i.state === 'open' ? 'bg-primary text-white' : 'border'}`}>
              {ACTION[i.state]}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function SignInMyHome({ item, onBack, onSignedOut }: { item: MyHomeSignItem; onBack: () => void; onSignedOut: () => void }) {
  const [session, setSession] = useState<string | null>(null)
  const [view, setView] = useState<SignView | null>(null)
  const [closed, setClosed] = useState<string | null>(null)
  const call = signCall(item.signerId)

  const ended = (r: SignReply) => {
    if (r.body.state === 'signed_out') return onSignedOut()
    setView(null)
    setSession(null)
    // 401 = the 24 hours are up or it was opened somewhere else: their email again.
    if (r.status !== 401) setClosed(r.body.error ?? 'This document is not available. Please try again.')
  }
  const load = async (s: string, opened: boolean) => {
    const r = await call({ action: 'view', session: s, opened })
    if (r.status === 200) return setView(r.body as unknown as SignView)
    ended(r)
  }
  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="flex h-10 items-center gap-1.5 rounded-lg border bg-white px-3 text-sm font-medium shadow-soft">
        <ArrowLeftIcon className="size-4" /> Back to my loan
      </button>
      {closed ? (
        <p role="alert" className="rounded-xl border bg-white p-6 text-center shadow-soft">
          {closed}
        </p>
      ) : view && session ? (
        <SignDocument view={view} call={call} session={session} reload={() => load(session, false)} place="here" />
      ) : (
        <EmailBox
          call={call}
          again={item.title}
          onOpen={(s) => {
            setSession(s)
            void load(s, true)
          }}
          onClosed={ended}
        />
      )}
    </div>
  )
}
