// MyHome's login (MyHome v2, Connor 2026-12-14): email and passcode, with or
// without the personal link. The first login uses the temporary passcode from
// their loan officer and must set their own before anything else opens.
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { EyeIcon, EyeOffIcon } from 'lucide-react'
import logo from '@/assets/mps-logo.png'
import { setPasscode, signIn } from '@/lib/myhome/api'
import { PASSCODE_MAX, PASSCODE_MIN, passcodeProblem } from '../../supabase/functions/myhome/access'
import { INVITE_TOKEN, emailLooksValid } from '../../supabase/functions/myhome/rules'

const field =
  'mt-1 h-12 w-full rounded-lg border border-[#C9C6BE] bg-white px-3.5 text-base outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20 aria-invalid:border-destructive'
const primaryButton = 'h-12 w-full rounded-lg bg-primary text-base font-semibold text-white disabled:opacity-60'

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-[#FAFAF8] px-4 text-[#1F2328]">
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-8">
        <div className="mb-6 flex items-center gap-3">
          <img src={logo} alt="" className="size-11 rounded-lg border border-[#E6E4DF] bg-white object-contain p-1" />
          <div className="leading-tight">
            <p className="text-xl font-bold">MyHome</p>
            <p className="text-sm text-[#5F6368]">with MPS Mortgage</p>
          </div>
        </div>
        <div className="rounded-xl border border-[#E6E4DF] bg-white p-5">{children}</div>
      </main>
      <p className="py-5 text-center text-xs text-[#5F6368]">MPS Mortgage LLC · NMLS #2501110 · Equal Housing Opportunity</p>
    </div>
  )
}

function PasscodeField({ id, label, value, onChange, autoComplete, invalid, hint }: { id: string; label: string; value: string; onChange: (v: string) => void; autoComplete: string; invalid: boolean; hint?: string }) {
  const [show, setShow] = useState(false)
  return (
    <div>
      <label className="block text-sm font-semibold" htmlFor={id}>
        {label}
      </label>
      <div className="relative">
        <input id={id} type={show ? 'text' : 'password'} autoComplete={autoComplete} autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={PASSCODE_MAX} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} className={`${field} pr-12`} />
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide passcode' : 'Show passcode'} className="absolute top-1/2 right-1 mt-0.5 -translate-y-1/2 p-3 text-[#5F6368]">
          {show ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
        </button>
      </div>
      {hint && <p className="mt-1 text-sm text-[#5F6368]">{hint}</p>}
    </div>
  )
}

export function SignIn({ note, onSignedIn, onMustChange }: { note?: string; onSignedIn: () => void; onMustChange: () => void }) {
  const [params, setParams] = useSearchParams()
  const typed = (params.get('invite') ?? '').toLowerCase()
  const invite = INVITE_TOKEN.test(typed) ? typed : null
  const [email, setEmail] = useState('')
  const [passcode, setTyped] = useState('')
  const [forgot, setForgot] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!emailLooksValid(email)) return setError('Type your email address.')
    if (!passcode) return setError('Type your passcode.')
    setBusy(true)
    setError(null)
    const r = await signIn({ email: email.trim(), passcode, ...(invite && { invite }) })
    setBusy(false)
    if ('problem' in r) return setError(r.problem)
    // The link's token leaves the address bar once it has done its job.
    if (invite) setParams({}, { replace: true })
    if (r.mustChange) return onMustChange()
    onSignedIn()
  }

  return (
    <Frame>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{invite ? 'Welcome to MyHome' : 'Sign in'}</h1>
          <p className="mt-1 text-sm text-[#5F6368]">{invite ? 'Type your email and the passcode your loan officer sent you.' : 'Type your email and passcode.'}</p>
        </div>
        {note && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{note}</p>}
        <div>
          <label className="block text-sm font-semibold" htmlFor="myhome-email">
            Email
          </label>
          <input id="myhome-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!error} className={field} />
        </div>
        <PasscodeField id="myhome-passcode" label="Passcode" value={passcode} onChange={setTyped} autoComplete="current-password" invalid={!!error} />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? 'One moment…' : 'Sign in'}
        </button>
        <div className="text-center text-sm">
          <button type="button" onClick={() => setForgot(!forgot)} aria-expanded={forgot} className="min-h-11 font-semibold text-primary">
            Forgot passcode?
          </button>
          {forgot && <p className="text-[#5F6368]">Please contact your loan officer. They can give you a new passcode.</p>}
        </div>
      </form>
    </Frame>
  )
}

/** The first login: nothing else opens until they set their own passcode. */
export function SetPasscode({ onDone, onSignedOut }: { onDone: () => void; onSignedOut: () => void }) {
  const [passcode, setTyped] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const problem = passcodeProblem(passcode, again)
    if (problem) return setError(problem)
    setBusy(true)
    setError(null)
    const r = await setPasscode(passcode, again)
    setBusy(false)
    if (r.status === 200) return onDone()
    if (r.status === 401) return onSignedOut()
    setError(r.body.error ?? 'That did not save. Try again.')
  }

  return (
    <Frame>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Set your passcode</h1>
          <p className="mt-1 text-sm text-[#5F6368]">Pick your own passcode. You'll use it with your email from now on.</p>
        </div>
        <PasscodeField id="myhome-new" label="New passcode" value={passcode} onChange={setTyped} autoComplete="new-password" invalid={!!error} hint={`At least ${PASSCODE_MIN} characters.`} />
        <PasscodeField id="myhome-again" label="Type it again" value={again} onChange={setAgain} autoComplete="new-password" invalid={!!error} />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? 'Saving…' : 'Save and continue'}
        </button>
      </form>
    </Frame>
  )
}
