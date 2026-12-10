// /apply: the borrower application anyone can open (Stage 5). No staff shell,
// like the other public pages. `?lo=<email>` assigns the new lead to that loan
// officer (unknown = the company owner).
//
// Account first (Connor, 2026-12-10): "Create your account" (name, email,
// phone, password) makes the lead at once and, for someone new, a MyHome
// account; the application then saves to that account, so it can be finished
// on any device and they land in MyHome after. "Sign in" takes the password
// or a MyHome code. Someone already in MPS-HQ gets no account from here: their
// loan officer sends their MyHome sign-in. Nothing is emailed or texted.
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { EyeIcon, EyeOffIcon, LockIcon } from 'lucide-react'
import logo from '@/assets/mps-logo.png'
import { db } from '@/lib/api/client'
import { hasSession, signIn, signInWithPassword, signOut } from '@/lib/myhome/api'
import { isSupabaseConfigured } from '@/lib/supabase'
import { cleanCode, CODE_LENGTH, emailLooksValid } from '../../supabase/functions/myhome/rules'
import { ApplicationWizard } from './ApplicationWizard'

const card = 'rounded-xl border bg-white p-4 shadow-soft'
const field = 'mt-1 h-11 w-full rounded-lg border border-input bg-white px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20'
const primaryButton = 'h-12 w-full rounded-lg bg-primary text-base font-semibold text-white disabled:opacity-60'
const MIN_PASSWORD = 8

type Screen = { kind: 'checking' } | { kind: 'account'; note?: string } | { kind: 'matched' } | { kind: 'apply' }

export function PublicApplyPage() {
  const [params] = useSearchParams()
  const [screen, setScreen] = useState<Screen>({ kind: 'checking' })
  useEffect(() => {
    document.title = 'Mortgage application · MPS Mortgage'
    if (!isSupabaseConfigured) return
    void hasSession().then((yes) => setScreen(yes ? { kind: 'apply' } : { kind: 'account' }))
  }, [])

  return (
    <div className="min-h-screen bg-[#F4F7FB] text-foreground">
      <header className="bg-navy px-4 py-3">
        <div className="mx-auto flex max-w-xl items-center gap-2.5">
          <img src={logo} alt="" className="size-8 rounded-md bg-white object-contain p-0.5" />
          <span className="flex-1 text-[15px] font-bold text-white">MPS Mortgage</span>
          {screen.kind === 'apply' && (
            <button type="button" onClick={() => void signOut().then(() => setScreen({ kind: 'account' }))} className="text-sm text-white/80 hover:text-white">
              Sign out
            </button>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-xl px-4 py-6">
        {!isSupabaseConfigured ? (
          <p className="text-sm text-muted-foreground">This page is not available.</p>
        ) : screen.kind === 'checking' ? null : screen.kind === 'apply' ? (
          <ApplicationWizard mode={{ kind: 'account' }} onExpired={() => void signOut().then(() => setScreen({ kind: 'account', note: 'Please sign in again to keep going. Your answers are saved.' }))} />
        ) : screen.kind === 'matched' ? (
          <div className={`${card} space-y-2 text-center`}>
            <h1 className="text-xl font-bold tracking-tight">Welcome back!</h1>
            <p className="text-sm text-muted-foreground">It looks like you've worked with us before, so your loan officer already has your file. They'll send you your MyHome sign-in so you can finish your application there. Thank you!</p>
          </div>
        ) : (
          <AccountGate lo={params.get('lo')} note={screen.note} onReady={() => setScreen({ kind: 'apply' })} onMatched={() => setScreen({ kind: 'matched' })} />
        )}
        <p className="mt-6 text-center text-[11px] text-muted-foreground">MPS Mortgage LLC · NMLS #2501110 · Equal Housing Opportunity</p>
      </main>
    </div>
  )
}

/** "Create your account" or "Sign in", before the application. */
function AccountGate({ lo, note, onReady, onMatched }: { lo: string | null; note?: string; onReady: () => void; onMatched: () => void }) {
  const [tab, setTab] = useState<'create' | 'sign_in'>(note ? 'sign_in' : 'create')
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [way, setWay] = useState<'password' | 'code'>('password')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(note ?? null)

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!first.trim() || !last.trim()) return setError('Type your first and last name.')
    if (!emailLooksValid(email)) return setError('Type your email address.')
    const digits = phone.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
    if (phone.trim() && digits.length !== 10) return setError('Type a 10-digit phone number, or leave it blank.')
    if (password.length < MIN_PASSWORD) return setError(`Pick a password of at least ${MIN_PASSWORD} characters.`)
    setBusy(true)
    setError(null)
    const { data, error: fail } = await db().functions.invoke('apply', { body: { action: 'create_account', firstName: first, lastName: last, email, phone: digits, password, lo } })
    let body = (data ?? {}) as { ok?: boolean; matched?: boolean; error?: string; state?: string }
    if (fail) {
      const ctx = (fail as { context?: Response }).context
      body = ctx && typeof ctx.json === 'function' ? ((await ctx.json().catch(() => null)) ?? {}) : { error: 'Could not connect. Check your connection and try again.' }
    }
    if (body.matched) {
      setBusy(false)
      return onMatched()
    }
    if (body.state === 'has_account') {
      setBusy(false)
      setTab('sign_in')
      setInfo(body.error ?? 'There is already an account with this email. Sign in instead.')
      return setError(null)
    }
    if (!body.ok) {
      setBusy(false)
      return setError(body.error ?? 'Your account could not be made. Try again.')
    }
    const problem = await signInWithPassword(email, password)
    setBusy(false)
    if (problem) return setError(problem)
    onReady()
  }

  const signInNow = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!emailLooksValid(email)) return setError('Type your email address.')
    setBusy(true)
    setError(null)
    let problem: string | null
    if (way === 'password') {
      if (!password) {
        setBusy(false)
        return setError('Type your password.')
      }
      problem = await signInWithPassword(email, password)
    } else {
      const c = cleanCode(code)
      if (!c) {
        setBusy(false)
        return setError(`Type the ${CODE_LENGTH}-digit MyHome code from your loan officer.`)
      }
      problem = await signIn({ email: email.trim(), code: c })
    }
    setBusy(false)
    if (problem) return setError(problem)
    onReady()
  }

  const switchTab = (t: 'create' | 'sign_in') => {
    setTab(t)
    setError(null)
    setInfo(null)
  }

  return (
    <div className={`${card} space-y-4`}>
      <div>
        <h1 className="text-xl font-bold tracking-tight">{tab === 'create' ? 'Create your account' : 'Sign in to continue'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {tab === 'create' ? 'Your application saves to your account as you go, so you can finish it on any device. About 10 minutes, and we never ask for your Social Security number here.' : 'Pick up your application where you left off.'}
        </p>
      </div>
      <div role="tablist" aria-label="Account" className="flex gap-1 rounded-lg bg-[#e9edf2] p-1 text-sm">
        {(['create', 'sign_in'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => switchTab(t)} className={`flex-1 rounded-md py-2 font-semibold ${tab === t ? 'bg-white shadow-sm' : 'text-muted-foreground'}`}>
            {t === 'create' ? 'Create account' : 'I have an account'}
          </button>
        ))}
      </div>
      {info && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{info}</p>}

      {tab === 'create' ? (
        <form onSubmit={(e) => void create(e)} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="First name" id="apply-first" value={first} onChange={setFirst} autoComplete="given-name" />
            <Field label="Last name" id="apply-last" value={last} onChange={setLast} autoComplete="family-name" />
          </div>
          <Field label="Email" id="apply-email" type="email" value={email} onChange={setEmail} autoComplete="email" />
          <Field label="Cell phone (optional)" id="apply-phone" type="tel" value={phone} onChange={setPhone} autoComplete="tel" />
          <PasswordField value={password} onChange={setPassword} show={show} onShow={setShow} autoComplete="new-password" hint={`At least ${MIN_PASSWORD} characters.`} />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy ? 'One moment…' : 'Create account and start'}
          </button>
        </form>
      ) : (
        <form onSubmit={(e) => void signInNow(e)} className="space-y-3">
          <Field label="Email" id="apply-signin-email" type="email" value={email} onChange={setEmail} autoComplete="email" />
          {way === 'password' ? (
            <PasswordField value={password} onChange={setPassword} show={show} onShow={setShow} autoComplete="current-password" />
          ) : (
            <Field label="MyHome code" id="apply-code" value={code} onChange={setCode} autoComplete="one-time-code" inputMode="numeric" />
          )}
          <button type="button" onClick={() => (setWay(way === 'password' ? 'code' : 'password'), setError(null))} className="text-sm font-semibold text-primary">
            {way === 'password' ? 'Sign in with a MyHome code instead' : 'Sign in with my password instead'}
          </button>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy ? 'One moment…' : 'Sign in'}
          </button>
          <p className="text-sm text-muted-foreground">Forgot your password? Ask your loan officer for your MyHome code and sign in with that.</p>
        </form>
      )}
      <div className="flex gap-3 rounded-lg bg-[#F4F7FB] p-3 text-sm text-muted-foreground">
        <LockIcon className="mt-0.5 size-4 shrink-0 text-primary" />
        <p>This is also your MyHome account: track your loan, send documents, and after closing keep an eye on your home's value.</p>
      </div>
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

function PasswordField({ value, onChange, show, onShow, autoComplete, hint }: { value: string; onChange: (v: string) => void; show: boolean; onShow: (v: boolean) => void; autoComplete: string; hint?: string }) {
  return (
    <div>
      <label htmlFor="apply-password" className="block text-sm font-semibold">
        Password
      </label>
      <div className="relative">
        <input id="apply-password" type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} className={`${field} pr-11`} />
        <button type="button" onClick={() => onShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute top-1/2 right-2 mt-0.5 -translate-y-1/2 p-1.5 text-muted-foreground">
          {show ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
        </button>
      </div>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}
