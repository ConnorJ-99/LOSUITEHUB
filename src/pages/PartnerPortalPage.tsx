// The realtor's Partner Center, /partner (Connor, 2026-12-16): sign in with the
// email and temporary passcode from their loan officer (or the PARTNER text),
// pick their own password, then:
//   - their clients' progress: only files they're the agent on with "Share
//     progress with agent" on, stage and dates only (never documents, figures
//     or notes);
//   - Add property / Request pre-approval on a pre-qualified or pre-approved
//     client: a starred task for the loan officer; they see Pending or Issued;
//   - their co-branded prequal link with Copy and a QR code to download;
//   - their profile, headshot and brokerage logo.
import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckIcon, CircleIcon, CopyIcon, DownloadIcon, EyeIcon, EyeOffIcon, ImageIcon, Loader2Icon, LogOutIcon, PlusIcon, UserRoundIcon } from 'lucide-react'
import QRCode from 'qrcode'
import logo from '@/assets/mps-logo.png'
import { formatIsoDate, todayIso } from '@/lib/dates'
import { formatCurrency } from '@/lib/format'
import { fetchMe, hasSession, saveImage, saveProfile, sendRequest, setPassword, signIn, signOut, type PortalMe } from '@/lib/partnerPortal/api'
import { isSupabaseConfigured } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { PASSWORD_MIN, REQUEST_STATUS_LABEL, checkRequest, emailLooksValid, passwordProblem, type PortalClient } from '../../supabase/functions/partner-portal/rules'

const field = 'mt-1 h-11 w-full rounded-lg border border-[#C9C6BE] bg-white px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20'
const label = 'block text-sm font-semibold'
const primaryButton = 'h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-white disabled:opacity-60'
const quietButton = 'inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#C9C6BE] bg-white px-3 text-sm font-semibold hover:bg-[#F1F4FA] disabled:opacity-60'

function Shell({ children, onSignOut }: { children: React.ReactNode; onSignOut?: () => void }) {
  return (
    <div className="flex min-h-svh flex-col bg-[#F1F4FA] text-[#1F2328]">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <img src={logo} alt="" className="size-9 rounded-lg border bg-white object-contain p-0.5" />
          <div className="leading-tight">
            <p className="font-bold">Partner Center</p>
            <p className="text-xs text-[#5F6368]">with MPS Mortgage</p>
          </div>
          {onSignOut && (
            <button type="button" onClick={onSignOut} className="ml-auto inline-flex items-center gap-1.5 text-sm font-semibold text-[#5F6368] hover:text-[#1F2328]">
              <LogOutIcon className="size-4" />
              Sign out
            </button>
          )}
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5">{children}</main>
      <p className="py-4 text-center text-xs text-[#5F6368]">MPS Mortgage LLC · NMLS #2501110 · Equal Housing Opportunity</p>
    </div>
  )
}

function Secret({ id, text, value, onChange, autoComplete, hint }: { id: string; text: string; value: string; onChange: (v: string) => void; autoComplete: string; hint?: string }) {
  const [show, setShow] = useState(false)
  return (
    <div>
      <label className={label} htmlFor={id}>
        {text}
      </label>
      <div className="relative">
        <input id={id} type={show ? 'text' : 'password'} autoComplete={autoComplete} autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={64} value={value} onChange={(e) => onChange(e.target.value)} className={`${field} pr-12`} />
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide' : 'Show'} className="absolute top-1/2 right-1 mt-0.5 -translate-y-1/2 p-3 text-[#5F6368]">
          {show ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
        </button>
      </div>
      {hint && <p className="mt-1 text-sm text-[#5F6368]">{hint}</p>}
    </div>
  )
}

function SignInBox({ note, onDone }: { note?: string; onDone: (mustChange: boolean) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!emailLooksValid(email.trim().toLowerCase())) return setError('Type your email address.')
    if (!password) return setError('Type your password or temporary passcode.')
    setBusy(true)
    setError(null)
    const r = await signIn(email.trim(), password)
    setBusy(false)
    if ('problem' in r) return setError(r.problem)
    onDone(r.mustChange)
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="mx-auto mt-6 max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-card">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Sign in</h1>
        <p className="mt-1 text-sm text-[#5F6368]">Your email and password. First time? Use the temporary passcode from your loan officer.</p>
      </div>
      {note && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{note}</p>}
      <div>
        <label className={label} htmlFor="pc-email">
          Email
        </label>
        <input id="pc-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
      </div>
      <Secret id="pc-password" text="Password or temporary passcode" value={password} onChange={setPw} autoComplete="current-password" />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} className={`${primaryButton} w-full`}>
        {busy ? 'One moment…' : 'Sign in'}
      </button>
      <p className="text-center text-sm text-[#5F6368]">Forgot your password? Your loan officer can give you a new passcode.</p>
    </form>
  )
}

function SetPasswordBox({ onDone, onSignedOut }: { onDone: () => void; onSignedOut: () => void }) {
  const [pw, setPw] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const problem = passwordProblem(pw, again)
    if (problem) return setError(problem)
    setBusy(true)
    setError(null)
    const r = await setPassword(pw, again)
    setBusy(false)
    if (r.status === 200) return onDone()
    if (r.status === 401) return onSignedOut()
    setError(r.body.error ?? 'That did not save. Try again.')
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="mx-auto mt-6 max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-card">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Pick your password</h1>
        <p className="mt-1 text-sm text-[#5F6368]">You'll sign in with your email and this password from now on.</p>
      </div>
      <Secret id="pc-new" text="New password" value={pw} onChange={setPw} autoComplete="new-password" hint={`At least ${PASSWORD_MIN} characters.`} />
      <Secret id="pc-again" text="Type it again" value={again} onChange={setAgain} autoComplete="new-password" />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} className={`${primaryButton} w-full`}>
        {busy ? 'Saving…' : 'Save and continue'}
      </button>
    </form>
  )
}

// ---------------------------------------------------------------------------
// Signed in
// ---------------------------------------------------------------------------

function Tracker({ c }: { c: PortalClient }) {
  return (
    <ol className="grid grid-cols-4 gap-x-2 gap-y-2 sm:grid-cols-8">
      {c.tracker.map((s) => (
        <li key={s.key} className="min-w-0 text-xs leading-tight">
          <span className={cn('mb-1 flex size-5 items-center justify-center rounded-full', s.done ? 'bg-emerald-600 text-white' : s.planned ? 'border-2 border-primary text-primary' : 'border-2 border-[#C9C6BE] text-transparent')}>
            {s.done ? <CheckIcon className="size-3" /> : <CircleIcon className="size-2" />}
          </span>
          <span className={cn('block font-semibold', !s.done && !s.planned && 'text-[#5F6368]')}>{s.label}</span>
          <span className="block text-[#5F6368] tabular-nums">{s.on ? formatIsoDate(s.on) : s.done ? 'Done' : ''}</span>
        </li>
      ))}
    </ol>
  )
}

function RequestForm({ client, onDone, onCancel }: { client: PortalClient; onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState({ address: '', city: '', state: 'TX', zip: '', purchasePrice: '', taxesYearly: '', hoaMonthly: '', targetClosingOn: '', notes: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((v) => ({ ...v, [k]: e.target.value }))
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const body = { loanId: client.loanId, ...f }
    const c = checkRequest(body, todayIso())
    if (!c.ok) return setError(c.error)
    setBusy(true)
    setError(null)
    const r = await sendRequest({ ...f, loanId: client.loanId, purchasePrice: c.value.request.purchasePrice, taxesYearly: c.value.request.taxesYearly, hoaMonthly: c.value.request.hoaMonthly })
    setBusy(false)
    if (r.status === 200) return onDone()
    setError(r.body.error ?? 'That did not go through. Try again.')
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="mt-3 space-y-3 rounded-xl border bg-[#FAFAF8] p-3" noValidate>
      <p className="text-sm font-semibold">Add property / request pre-approval for {client.borrower}</p>
      <div className="grid gap-2 sm:grid-cols-6">
        <div className="sm:col-span-3">
          <label className={label} htmlFor={`rq-a-${client.loanId}`}>
            Property address *
          </label>
          <input id={`rq-a-${client.loanId}`} value={f.address} onChange={set('address')} className={field} />
        </div>
        <div className="sm:col-span-1">
          <label className={label} htmlFor={`rq-c-${client.loanId}`}>
            City
          </label>
          <input id={`rq-c-${client.loanId}`} value={f.city} onChange={set('city')} className={field} />
        </div>
        <div className="sm:col-span-1">
          <label className={label} htmlFor={`rq-s-${client.loanId}`}>
            State
          </label>
          <input id={`rq-s-${client.loanId}`} maxLength={2} value={f.state} onChange={set('state')} className={field} />
        </div>
        <div className="sm:col-span-1">
          <label className={label} htmlFor={`rq-z-${client.loanId}`}>
            ZIP
          </label>
          <input id={`rq-z-${client.loanId}`} inputMode="numeric" maxLength={5} value={f.zip} onChange={set('zip')} className={field} />
        </div>
        <div className="sm:col-span-2">
          <label className={label} htmlFor={`rq-p-${client.loanId}`}>
            Purchase price *
          </label>
          <input id={`rq-p-${client.loanId}`} inputMode="numeric" placeholder="$425,000" value={f.purchasePrice} onChange={set('purchasePrice')} className={field} />
        </div>
        <div className="sm:col-span-1">
          <label className={label} htmlFor={`rq-t-${client.loanId}`}>
            Taxes / yr
          </label>
          <input id={`rq-t-${client.loanId}`} inputMode="numeric" value={f.taxesYearly} onChange={set('taxesYearly')} className={field} />
        </div>
        <div className="sm:col-span-1">
          <label className={label} htmlFor={`rq-h-${client.loanId}`}>
            HOA / mo
          </label>
          <input id={`rq-h-${client.loanId}`} inputMode="numeric" value={f.hoaMonthly} onChange={set('hoaMonthly')} className={field} />
        </div>
        <div className="sm:col-span-2">
          <label className={label} htmlFor={`rq-d-${client.loanId}`}>
            Target closing
          </label>
          <input id={`rq-d-${client.loanId}`} type="date" value={f.targetClosingOn} onChange={set('targetClosingOn')} className={field} />
        </div>
        <div className="sm:col-span-6">
          <label className={label} htmlFor={`rq-n-${client.loanId}`}>
            Note for the loan officer
          </label>
          <textarea id={`rq-n-${client.loanId}`} rows={2} maxLength={1000} value={f.notes} onChange={set('notes')} className={`${field} h-auto py-2`} />
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? 'Sending…' : 'Send to loan officer'}
        </button>
        <button type="button" onClick={onCancel} className={quietButton}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function ClientCard({ c, onChanged }: { c: PortalClient; onChanged: () => void }) {
  const [asking, setAsking] = useState(false)
  return (
    <div className="rounded-2xl bg-white p-4 shadow-card">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-base font-bold">{c.borrower}</p>
        <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-xs font-semibold text-primary">{c.stageLabel}</span>
        <span className="text-xs text-[#5F6368]">{c.role === 'listing_agent' ? 'You are the listing agent' : 'You are the buyer’s agent'}</span>
        {c.canRequest && !asking && (
          <button type="button" onClick={() => setAsking(true)} className={`${quietButton} ml-auto`}>
            <PlusIcon className="size-4" />
            Add property / Request pre-approval
          </button>
        )}
      </div>
      <Tracker c={c} />
      {c.requests.length > 0 && (
        <ul className="mt-3 divide-y border-t text-sm">
          {c.requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 py-1.5">
              <span className="min-w-0">
                {r.address}
                {r.city && `, ${r.city}`} · <span className="tabular-nums">{formatCurrency(r.purchasePrice)}</span>
              </span>
              <span className="text-xs text-[#5F6368]">asked {formatIsoDate(r.createdAt.slice(0, 10))}</span>
              <span className={cn('ml-auto rounded-md px-1.5 py-0.5 text-xs font-semibold', r.status === 'issued' ? 'bg-emerald-50 text-emerald-700' : r.status === 'declined' ? 'bg-amber-50 text-amber-800' : 'bg-primary/10 text-primary')}>
                {REQUEST_STATUS_LABEL[r.status]}
              </span>
            </li>
          ))}
        </ul>
      )}
      {asking && (
        <RequestForm
          client={c}
          onCancel={() => setAsking(false)}
          onDone={() => {
            setAsking(false)
            onChanged()
          }}
        />
      )}
    </div>
  )
}

function ShareHub({ me }: { me: PortalMe }) {
  const [qr, setQr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const url = me.partner.prequalUrl
  useEffect(() => {
    if (!url) return
    void QRCode.toDataURL(url, { width: 720, margin: 2, errorCorrectionLevel: 'M' }).then(setQr, () => setQr(null))
  }, [url])
  if (!url) return null
  return (
    <div className="rounded-2xl bg-white p-4 shadow-card">
      <p className="text-sm font-bold">Your co-branded prequal link</p>
      <p className="mt-0.5 text-xs text-[#5F6368]">Buyers who fill it out go to {me.lo.name ?? 'your loan officer'}, and they show up here for you.</p>
      <p className="mt-2 truncate rounded-lg border bg-[#FAFAF8] px-2.5 py-2 font-mono text-xs">{url}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          className={quietButton}
          onClick={() =>
            void navigator.clipboard.writeText(url).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 2000)
            })
          }
        >
          {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
          {copied ? 'Copied' : 'Copy link'}
        </button>
        {qr && (
          <a href={qr} download={`prequal-${me.partner.slug ?? 'link'}-qr.png`} className={quietButton}>
            <DownloadIcon className="size-4" />
            QR code
          </a>
        )}
        <a href={url} target="_blank" rel="noreferrer" className={quietButton}>
          Preview
        </a>
      </div>
      {qr && <img src={qr} alt="QR code for your prequal link" className="mt-3 size-32 rounded-lg border" />}
    </div>
  )
}

const fileToBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
    r.onerror = () => reject(new Error("Couldn't read that picture."))
    r.readAsDataURL(file)
  })

function PictureButton({ kind, url, onSaved }: { kind: 'headshot' | 'logo'; url: string | null; onSaved: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async (file: File | null) => {
    setBusy(true)
    setError(null)
    const r = await saveImage(kind, file ? await fileToBase64(file) : null)
    setBusy(false)
    if (r.status === 200) onSaved()
    else setError(r.body.error ?? 'That did not save.')
  }
  return (
    <div className="flex flex-col items-center gap-1 text-xs">
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className={cn('flex size-20 items-center justify-center overflow-hidden border bg-[#FAFAF8] text-[#5F6368] hover:bg-[#F1F4FA]', kind === 'headshot' ? 'rounded-full' : 'rounded-xl')}>
        {busy ? <Loader2Icon className="size-5 animate-spin" /> : url ? <img src={url} alt="" className={cn('size-full', kind === 'headshot' ? 'object-cover' : 'object-contain p-1')} /> : kind === 'headshot' ? <UserRoundIcon className="size-6" /> : <ImageIcon className="size-6" />}
      </button>
      <span className="font-semibold">{kind === 'headshot' ? 'Headshot' : 'Brokerage logo'}</span>
      {url && (
        <button type="button" disabled={busy} onClick={() => void save(null)} className="text-[#5F6368] underline-offset-2 hover:underline">
          Remove
        </button>
      )}
      {error && <span className="text-destructive">{error}</span>}
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null
          e.target.value = ''
          if (f) void save(f)
        }}
      />
    </div>
  )
}

function Profile({ me, onSaved }: { me: PortalMe; onSaved: () => void }) {
  const p = me.partner
  const [f, setF] = useState({ name: p.name, phone: p.phone ?? '', licenseNumber: p.licenseNumber ?? '', brokerage: p.brokerage ?? '' })
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((v) => ({ ...v, [k]: e.target.value }))
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const r = await saveProfile(f)
    setBusy(false)
    setSaid(r.status === 200 ? 'Saved.' : (r.body.error ?? 'That did not save.'))
    if (r.status === 200) onSaved()
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="rounded-2xl bg-white p-4 shadow-card">
      <p className="text-sm font-bold">Your profile</p>
      <p className="mt-0.5 text-xs text-[#5F6368]">Shown on your prequal page. To change your email ({p.email}), ask your loan officer.</p>
      <div className="mt-3 flex justify-center gap-6">
        <PictureButton kind="headshot" url={p.headshotUrl} onSaved={onSaved} />
        <PictureButton kind="logo" url={p.logoUrl} onSaved={onSaved} />
      </div>
      <div className="mt-3 grid gap-2">
        {(
          [
            ['name', 'Full name', 'name'],
            ['phone', 'Phone', 'tel'],
            ['licenseNumber', 'Real estate license #', 'off'],
            ['brokerage', 'Brokerage', 'organization'],
          ] as const
        ).map(([k, text, ac]) => (
          <div key={k}>
            <label className={label} htmlFor={`pf-${k}`}>
              {text}
            </label>
            <input id={`pf-${k}`} autoComplete={ac} value={f[k]} onChange={set(k)} className={field} />
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        {said && <span className="text-sm text-[#5F6368]">{said}</span>}
      </div>
    </form>
  )
}

type Screen = { kind: 'loading' } | { kind: 'signed_out'; note?: string } | { kind: 'must_change' } | { kind: 'portal'; me: PortalMe }

export function PartnerPortalPage() {
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' })

  const load = useCallback(async () => {
    if (!(await hasSession())) return setScreen({ kind: 'signed_out' })
    const r = await fetchMe()
    if (r.status === 200 && r.body.partner) return setScreen({ kind: 'portal', me: r.body as PortalMe })
    if (r.body.state === 'must_change') return setScreen({ kind: 'must_change' })
    if (r.status === 401 || r.status === 403) await signOut()
    setScreen({ kind: 'signed_out', note: r.status === 401 ? undefined : r.body.error })
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const out = () => void signOut().then(() => setScreen({ kind: 'signed_out' }))

  if (!isSupabaseConfigured) return <Shell>The Partner Center is not set up yet.</Shell>
  if (screen.kind === 'loading')
    return (
      <Shell>
        <div className="flex justify-center py-16 text-[#5F6368]">
          <Loader2Icon className="size-6 animate-spin" />
        </div>
      </Shell>
    )
  if (screen.kind === 'signed_out')
    return (
      <Shell>
        <SignInBox note={screen.note} onDone={(mustChange) => (mustChange ? setScreen({ kind: 'must_change' }) : void load())} />
      </Shell>
    )
  if (screen.kind === 'must_change')
    return (
      <Shell onSignOut={out}>
        <SetPasswordBox onDone={() => void load()} onSignedOut={() => void signOut().then(() => setScreen({ kind: 'signed_out', note: 'Please sign in again.' }))} />
      </Shell>
    )

  const { me } = screen
  const active = me.clients.filter((c) => c.stageLabel !== 'Closed')
  const closed = me.clients.filter((c) => c.stageLabel === 'Closed')
  return (
    <Shell onSignOut={out}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Hi {me.partner.name.split(/\s+/)[0]}</h1>
          <p className="text-sm text-[#5F6368]">
            {active.length} {active.length === 1 ? 'client' : 'clients'} in progress
            {closed.length ? ` · ${closed.length} closed recently` : ''}
          </p>
        </div>
        {me.lo.name && (
          <p className="text-right text-sm">
            <span className="font-semibold">{me.lo.name}</span>
            {me.lo.nmls && <span className="text-[#5F6368]"> · NMLS #{me.lo.nmls}</span>}
            <br />
            {me.lo.phone && (
              <a className="text-primary" href={`tel:${me.lo.phone}`}>
                {me.lo.phone}
              </a>
            )}
            {me.lo.phone && me.lo.email && ' · '}
            {me.lo.email && (
              <a className="text-primary" href={`mailto:${me.lo.email}`}>
                {me.lo.email}
              </a>
            )}
          </p>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <section className="min-w-0 space-y-3">
          {me.clients.length === 0 ? (
            <div className="rounded-2xl bg-white p-6 text-center text-sm text-[#5F6368] shadow-card">
              No clients to show yet. Buyers who use your prequal link appear here, and so do clients your loan officer shares with you.
            </div>
          ) : (
            [...active, ...closed].map((c) => <ClientCard key={c.loanId} c={c} onChanged={() => void load()} />)
          )}
          <p className="text-xs text-[#5F6368]">You see stage and dates only. For anything about a client's documents or numbers, call your loan officer.</p>
        </section>
        <aside className="space-y-3">
          <ShareHub me={me} />
          <Profile me={me} onSaved={() => void load()} />
        </aside>
      </div>
    </Shell>
  )
}
