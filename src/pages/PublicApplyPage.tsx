// /apply: the borrower application anyone can open (Stage 5). No staff shell,
// like the other public pages. `?lo=<email>` assigns the new lead to that loan
// officer (unknown = the company owner).
//
// Their name, email and phone come first (Connor, 2026-12-10): the lead is made
// at once, and the application saves to this device by a resume code. Since
// MyHome v2 (2026-12-14) it makes no login: MyHome accounts come only from
// "Invite to MyHome" on the file. Nothing is emailed or texted.
//
// While the public page is switched off (src/lib/features.ts), `members` lets
// a signed-in MyHome borrower with "New applications" on open it from MyHome;
// the server checks both.
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import logo from '@/assets/mps-logo.png'
import { db } from '@/lib/api/client'
import { readResume, writeResume } from '@/lib/applicationResume'
import { hasSession } from '@/lib/myhome/api'
import { isSupabaseConfigured } from '@/lib/supabase'
import { emailLooksValid } from '../../supabase/functions/myhome/rules'
import { ApplicationWizard, type WizardMode } from './ApplicationWizard'

const card = 'rounded-xl border bg-white p-4 shadow-soft'
const field = 'mt-1 h-11 w-full rounded-lg border border-input bg-white px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20'
const primaryButton = 'h-12 w-full rounded-lg bg-primary text-base font-semibold text-white disabled:opacity-60'

type Screen = { kind: 'checking' } | { kind: 'start' } | { kind: 'matched' } | { kind: 'apply'; mode: WizardMode }

export function PublicApplyPage({ members }: { members?: boolean }) {
  const [params] = useSearchParams()
  const lo = params.get('lo')
  const standalone: WizardMode = { kind: 'standalone', lo, members }
  const [screen, setScreen] = useState<Screen>({ kind: 'checking' })
  useEffect(() => {
    document.title = 'Mortgage application · MPS Mortgage'
    if (!isSupabaseConfigured) return
    void hasSession().then((yes) => {
      if (readResume() && (yes || !members)) return setScreen({ kind: 'apply', mode: standalone })
      if (yes) return setScreen({ kind: 'apply', mode: { kind: 'account' } })
      if (members) return window.location.replace('/myhome')
      setScreen({ kind: 'start' })
    })
    // Runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="min-h-screen bg-[#F4F7FB] text-foreground">
      <header className="bg-navy px-4 py-3">
        <div className="mx-auto flex max-w-xl items-center gap-2.5">
          <img src={logo} alt="" className="size-8 rounded-md bg-white object-contain p-0.5" />
          <span className="flex-1 text-[15px] font-bold text-white">MPS Mortgage</span>
        </div>
      </header>
      <main className="mx-auto max-w-xl px-4 py-6">
        {!isSupabaseConfigured ? (
          <p className="text-sm text-muted-foreground">This page is not available.</p>
        ) : screen.kind === 'checking' ? null : screen.kind === 'apply' ? (
          <ApplicationWizard mode={screen.mode} onExpired={() => window.location.replace('/myhome')} />
        ) : screen.kind === 'matched' ? (
          <div className={`${card} space-y-2 text-center`}>
            <h1 className="text-xl font-bold tracking-tight">Welcome back!</h1>
            <p className="text-sm text-muted-foreground">It looks like you've worked with us before, so your loan officer already has your file. They'll be in touch about your next steps. Thank you!</p>
          </div>
        ) : (
          <StartForm lo={lo} onReady={() => setScreen({ kind: 'apply', mode: standalone })} onMatched={() => setScreen({ kind: 'matched' })} />
        )}
        <p className="mt-6 text-center text-[11px] text-muted-foreground">MPS Mortgage LLC · NMLS #2501110 · Equal Housing Opportunity</p>
      </main>
    </div>
  )
}

/** Who they are, before the application: makes the lead and a resume code for this device. */
function StartForm({ lo, onReady, onMatched }: { lo: string | null; onReady: () => void; onMatched: () => void }) {
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const start = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!first.trim() || !last.trim()) return setError('Type your first and last name.')
    if (!emailLooksValid(email)) return setError('Type your email address.')
    const digits = phone.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
    if (phone.trim() && digits.length !== 10) return setError('Type a 10-digit phone number, or leave it blank.')
    setBusy(true)
    setError(null)
    const { data, error: fail } = await db().functions.invoke('apply', { body: { action: 'create_account', firstName: first, lastName: last, email, phone: digits, lo } })
    let body = (data ?? {}) as { resume?: string; matched?: boolean; error?: string }
    if (fail) {
      const ctx = (fail as { context?: Response }).context
      body = ctx && typeof ctx.json === 'function' ? ((await ctx.json().catch(() => null)) ?? {}) : { error: 'Could not connect. Check your connection and try again.' }
    }
    setBusy(false)
    if (body.matched) return onMatched()
    if (!body.resume) return setError(body.error ?? 'Your application could not start. Try again.')
    if (!writeResume(body.resume)) return setError('Your browser blocked saving your place. Turn off private browsing and try again.')
    onReady()
  }

  return (
    <div className={`${card} space-y-4`}>
      <div>
        <h1 className="text-xl font-bold tracking-tight">Start your mortgage application</h1>
        <p className="mt-1 text-sm text-muted-foreground">About 10 minutes. Your answers save as you go on this device, and we never ask for your Social Security number here.</p>
      </div>
      <form onSubmit={(e) => void start(e)} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="First name" id="apply-first" value={first} onChange={setFirst} autoComplete="given-name" />
          <Field label="Last name" id="apply-last" value={last} onChange={setLast} autoComplete="family-name" />
        </div>
        <Field label="Email" id="apply-email" type="email" value={email} onChange={setEmail} autoComplete="email" />
        <Field label="Cell phone (optional)" id="apply-phone" type="tel" value={phone} onChange={setPhone} autoComplete="tel" />
        {error && <p className="text-sm text-destructive">{error}</p>}
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? 'One moment…' : 'Start my application'}
        </button>
      </form>
    </div>
  )
}

function Field({ label, id, value, onChange, type = 'text', autoComplete, inputMode }: { label: string; id: string; value: string; onChange: (v: string) => void; type?: string; autoComplete?: string; inputMode?: 'numeric' }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} inputMode={inputMode} className={field} />
    </div>
  )
}
