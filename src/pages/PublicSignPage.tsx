// /sign/{token}: one person's signing link, no sign-in (signing, Stage 3).
// Their email opens it (24 hours on this device); they agree to sign
// electronically, read the document, sign or decline, and download the signed
// copy once everyone has. Everything is checked again by the sign function.
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { Loader2Icon, MailIcon, MessageSquareIcon } from 'lucide-react'
import logo from '@/assets/mps-logo.png'
import { EmailBox, SignDocument } from '@/components/sign/SignDocument'
import { callSign, saveSignSession, savedSignSession } from '@/lib/api/sign'
import { formatPhone } from '@/lib/pipeline/helpers'
import { isSupabaseConfigured } from '@/lib/supabase'
import type { SignView } from '../../supabase/functions/sign/rules'

type Screen = { kind: 'loading' } | { kind: 'closed'; title: string; text: string } | { kind: 'email'; from: SignView['from'] } | { kind: 'open'; view: SignView }

const TOKEN = /^[0-9a-f]{64}$/
const MISSING = { kind: 'closed', title: 'This link is not available', text: 'Check the link you were sent, or contact your loan officer.' } as const

export function PublicSignPage() {
  const token = (useParams().token ?? '').toLowerCase()
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' })
  const [session, setSession] = useState<string | null>(null)

  const call = (body: Record<string, unknown>) => callSign({ ...body, token })

  const askEmail = async () => {
    const r = await callSign({ action: 'open', token })
    if (r.status === 200) return setScreen({ kind: 'email', from: r.body.from! })
    if (r.status === 410) return setScreen({ kind: 'closed', title: r.body.state === 'expired' ? 'This link has expired' : 'This document is closed', text: r.body.error ?? '' })
    setScreen(r.status === 404 ? MISSING : { kind: 'closed', title: 'Something went wrong', text: r.body.error ?? 'Please reload this page.' })
  }
  const load = async (s: string, opened: boolean) => {
    const r = await callSign({ action: 'view', token, session: s, opened })
    if (r.status === 200) return setScreen({ kind: 'open', view: r.body as unknown as SignView })
    if (r.status === 401) {
      saveSignSession(token, null)
      setSession(null)
    }
    await askEmail()
  }
  useEffect(() => {
    document.title = 'Sign a document · MPS Mortgage'
    if (!isSupabaseConfigured || !TOKEN.test(token)) return setScreen(MISSING)
    const s = savedSignSession(token)
    setSession(s)
    void (s ? load(s, true) : askEmail())
    // Runs once per link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  const from = screen.kind === 'email' ? screen.from : screen.kind === 'open' ? screen.view.from : null
  return (
    <div className="min-h-screen bg-[#F4F7FB] text-foreground">
      <header className="bg-navy px-4 py-3">
        <div className="mx-auto flex max-w-3xl items-center gap-2.5">
          <img src={logo} alt="" className="size-8 rounded-md bg-white object-contain p-0.5" />
          <span className="text-[15px] font-bold text-white">MPS Mortgage</span>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-6">
        {screen.kind === 'loading' && (
          <p className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> Loading…
          </p>
        )}
        {screen.kind === 'closed' && (
          <div className="rounded-xl border bg-white p-6 text-center shadow-soft">
            <h1 className="text-lg font-bold tracking-tight">{screen.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{screen.text}</p>
          </div>
        )}
        {screen.kind === 'email' && (
          <EmailBox
            call={call}
            onOpen={(s) => {
              saveSignSession(token, s)
              setSession(s)
              void load(s, true)
            }}
            onClosed={() => void askEmail()}
          />
        )}
        {screen.kind === 'open' && session && <SignDocument view={screen.view} call={call} session={session} reload={() => load(session, false)} />}
        {from && <FromCard from={from} />}
      </main>
    </div>
  )
}

function FromCard({ from }: { from: SignView['from'] }) {
  const digits = from.phone?.replace(/\D/g, '') ?? ''
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-white p-4 shadow-soft">
      <div className="min-w-[12rem] flex-1">
        <p className="font-bold">{from.name}</p>
        <p className="text-sm text-muted-foreground">
          MPS Mortgage{from.nmls ? ` · NMLS #${from.nmls}` : ''}
          {from.phone ? ` · ${formatPhone(from.phone)}` : ''}
        </p>
        <p className="text-xs text-muted-foreground">MPS Mortgage LLC, NMLS #2501110. Equal Housing Opportunity.</p>
      </div>
      <div className="flex gap-2">
        {digits && (
          <a href={`sms:${digits}`} className="flex h-10 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium">
            <MessageSquareIcon className="size-4" /> Text me
          </a>
        )}
        {from.email && (
          <a href={`mailto:${from.email}`} className="flex h-10 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium">
            <MailIcon className="size-4" /> Email me
          </a>
        )}
      </div>
    </div>
  )
}
