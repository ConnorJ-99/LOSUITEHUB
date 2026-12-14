// /myhome: MyHome with MPS, the borrower's lifelong account (Stage 1,
// docs/plans/myhome.md). Loaded by PublicApp, so a borrower's phone never
// loads the staff app. They sign in with their email and passcode
// (MyHomeSignIn.tsx), on MyHome's own Supabase client, and stay signed in on
// this device.
// MyHome v2 (Connor, 2026-12-14): borrowers see Properties, Pre-approval
// letters and Loan estimates (MyHomeShared.tsx). Every other part below is a
// module that is off until it's switched on in Settings → MyHome or for one
// borrower on their file. The server sends nothing for a module that is off;
// the page only leaves out its card. The parts: an open file (where the loan
// stands, uploads, signing, Request numbers), a Nurture file (goals and plan),
// a closed file (value, payment, documents, options), assets, budget and
// applications.
import { useEffect, useState } from 'react'
import { CheckIcon, ExternalLinkIcon, FileTextIcon, Loader2Icon, LogOutIcon } from 'lucide-react'
import logo from '@/assets/mps-logo.png'
import { amortization, loggedExtras, mortgageToday } from '@/lib/calc/amortization'
import { homeValue } from '@/lib/calc/homeValue'
import { todayIso } from '@/lib/dates'
import { formatCurrency } from '@/lib/format'
import { askLo, closedDocumentUrl, fetchClosed, fetchFile, fetchMe, fileCall, hasSession, putMyHomeUpload, recordExtraPayment, removeExtraPayment, setMyHomePreview, signOut, type MyHomeFileView } from '@/lib/myhome/api'
import { isSupabaseConfigured } from '@/lib/supabase'
import type { MyHomeSignItem } from '../../supabase/functions/sign/rules'
import type { MyHomeCore, MyHomeModule } from '../../supabase/functions/myhome/access'
import type { MyHomeClosed, MyHomeMe } from '../../supabase/functions/myhome/rules'
import { ItemCard, LoCard } from './PublicUploadPage'
import { InfoItemCard } from './InfoItemCard'
import { MyAssetsSection } from './MyHomeAssets'
import { SharedSections } from './MyHomeShared'
import { SignInMyHome } from './MyHomeSign'
import { SetPasscode, SignIn } from './MyHomeSignIn'
import { MyBudget } from './MyHomeBudget'
import { HomeOptions } from './MyHomeOptions'
import { NurtureFile } from './MyHomeGoals'
import { LettersAndHomes } from './PublicPortal'
import { PORTAL_STEPS, type PortalView } from '../../supabase/functions/document-upload/portal'
import { stillNeeded, type UploadItem } from '../../supabase/functions/document-upload/rules'

type Me = MyHomeMe & MyHomeCore
type Screen = { kind: 'loading' } | { kind: 'signed_out'; note?: string } | { kind: 'set_passcode' } | { kind: 'home'; me: Me }

/** The reply as the page uses it, or null when it isn't one. */
const meFrom = (b: Partial<Me>): Me | null =>
  b.modules && b.files ? { firstName: b.firstName ?? '', modules: b.modules, properties: b.properties ?? [], documents: b.documents ?? [], files: b.files, lo: b.lo ?? null, limited: b.limited, applicationOpen: b.applicationOpen } : null

export function MyHomePage() {
  const [screen, setScreen] = useState<Screen>(isSupabaseConfigured ? { kind: 'loading' } : { kind: 'signed_out', note: 'MyHome is not set up yet.' })

  const load = async () => {
    const r = await fetchMe()
    const me = r.status === 200 ? meFrom(r.body) : null
    if (me) return setScreen({ kind: 'home', me })
    if (r.status === 403 && r.body.state === 'must_change') return setScreen({ kind: 'set_passcode' })
    if (r.status === 401 || r.status === 403) await signOut()
    setScreen({ kind: 'signed_out', note: r.status === 401 ? undefined : (r.body.error ?? 'Your MyHome could not load. Try again.') })
  }

  useEffect(() => {
    document.title = 'MyHome · MPS Mortgage'
    if (!isSupabaseConfigured) return
    void hasSession().then((yes) => {
      if (!yes) return setScreen({ kind: 'signed_out' })
      // Already signed in on this phone: the link's token isn't needed in the address bar.
      if (window.location.search.includes('invite=')) window.history.replaceState(null, '', '/myhome')
      void load()
    })
    // Runs once.
  }, [])

  if (screen.kind === 'loading')
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 bg-[#FAFAF8] text-sm text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" /> Loading…
      </div>
    )
  if (screen.kind === 'home')
    return (
      <Home
        me={screen.me}
        onSignOut={() => {
          void signOut().then(() => setScreen({ kind: 'signed_out' }))
        }}
        onReload={() => void load()}
      />
    )
  if (screen.kind === 'set_passcode') return <SetPasscode onDone={() => void load()} onSignedOut={() => void signOut().then(() => setScreen({ kind: 'signed_out', note: 'Please sign in again.' }))} />
  return <SignIn note={screen.note} onSignedIn={() => void load()} onMustChange={() => setScreen({ kind: 'set_passcode' })} />
}

/**
 * The MyHome tab's "See what they see" (Connor, 2026-11-24): this file the way
 * its primary borrower sees it in MyHome, on the team login, read only (the
 * function's preview action refuses every change and records nothing).
 * Opened in MPS-HQ, so it is loaded only when asked for.
 */
export function MyHomePreview({ loanId }: { loanId: string }) {
  const [screen, setScreen] = useState<{ kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'home'; me: Me }>({ kind: 'loading' })
  const load = async () => {
    const r = await fetchMe()
    const me = r.status === 200 ? meFrom(r.body) : null
    if (me) return setScreen({ kind: 'home', me })
    setScreen({ kind: 'error', message: r.body.error ?? 'The preview could not load. Try again.' })
  }
  useEffect(() => {
    setMyHomePreview(loanId)
    void load()
    return () => setMyHomePreview(null)
    // Once per file.
  }, [loanId])
  if (screen.kind === 'loading')
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" /> Loading their MyHome…
      </div>
    )
  if (screen.kind === 'error') return <p className="py-16 text-center text-sm text-muted-foreground">{screen.message}</p>
  return <Home me={screen.me} preview onSignOut={() => undefined} onReload={() => void load()} />
}

const Footer = () => <p className="px-4 py-6 text-center text-xs text-muted-foreground">MPS Mortgage LLC · NMLS #2501110 · Equal Housing Opportunity</p>

// ---------------------------------------------------------------------------
// An open file (Stage 2): the borrower portal's sections
// ---------------------------------------------------------------------------

type FileScreen = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'open'; view: MyHomeFileView }

/**
 * Where the loan stands, their documents (uploads go straight to the file),
 * published letters and estimates, Request numbers, and this loan's officer.
 * A file that is no longer open, or no longer theirs, sends them back to their
 * list of loans; a lost session signs them out.
 */
function OpenFile({ loanId, on, onGone, onSignedOut }: { loanId: string; on: (m: MyHomeModule) => boolean; onGone: () => void; onSignedOut: () => void }) {
  const [screen, setScreen] = useState<FileScreen>({ kind: 'loading' })
  const [signing, setSigning] = useState<MyHomeSignItem | null>(null)
  const call = fileCall(loanId)

  const load = async (opened: boolean) => {
    const r = await fetchFile(loanId, opened)
    if (r.status === 200 && r.body.items && r.body.portal && r.body.lo) return setScreen({ kind: 'open', view: { items: r.body.items, portal: r.body.portal, lo: r.body.lo, sign: r.body.sign ?? [] } })
    if (r.status === 401) return onSignedOut()
    if (r.status === 403 || r.status === 404 || r.status === 409) return onGone()
    setScreen({ kind: 'error', message: r.body.error ?? 'Your loan could not load. Try again.' })
  }

  useEffect(() => {
    void load(true)
    // Once per loan (the parent remounts this for another loan).
  }, [])

  const gone = () => {
    // Signed out → sign in again; anything else (the loan closed or moved) → reload the list.
    void fetchFile(loanId, false).then((r) => (r.status === 401 ? onSignedOut() : onGone()))
  }

  if (screen.kind === 'loading')
    return (
      <p className="flex items-center justify-center gap-2 rounded-xl border bg-white py-12 text-sm text-muted-foreground shadow-soft">
        <Loader2Icon className="size-4 animate-spin" /> Loading your loan…
      </p>
    )
  if (screen.kind === 'error')
    return (
      <section className="rounded-xl border bg-white p-5 text-center shadow-soft">
        <p className="text-sm text-muted-foreground">{screen.message}</p>
        <button type="button" onClick={() => void load(false)} className="mt-3 h-10 rounded-lg border px-4 text-sm font-medium">
          Try again
        </button>
      </section>
    )
  const { view } = screen
  if (signing)
    return (
      <SignInMyHome
        item={signing}
        onBack={() => {
          setSigning(null)
          void load(false)
        }}
        onSignedOut={onSignedOut}
      />
    )
  // Connor's mockup (2026-12-10): progress bar, a To do list (sign and upload, one button each), what's done, Shared with you.
  const reload = () => void load(false)
  const row = (i: UploadItem) =>
    i.questions ? <InfoItemCard key={i.id} call={call} item={i} onChanged={reload} onExpired={gone} /> : <ItemCard key={i.id} call={call} put={putMyHomeUpload} item={i} onChanged={reload} onExpired={gone} compact />
  const todoSigns = view.sign.filter((x) => x.state === 'open')
  const doneSigns = view.sign.filter((x) => x.state !== 'open')
  const todo = view.items.filter((i) => stillNeeded(i.status))
  const done = view.items.filter((i) => !stillNeeded(i.status))
  return (
    <>
      {on('progress') && <LoanProgress view={view.portal} />}
      {(on('uploads') || on('signing')) && (
        <section className="space-y-2" aria-labelledby="myhome-todo">
          <h2 id="myhome-todo" className={eyebrow}>To do</h2>
          {todoSigns.length + todo.length === 0 && <p className={`${card} text-sm text-muted-foreground`}>Nothing is needed from you right now. We'll put it here when something is.</p>}
          {todoSigns.map((x) => <SignRow key={x.signerId} item={x} onOpen={setSigning} />)}
          {todo.map(row)}
        </section>
      )}
      {doneSigns.length + done.length > 0 && (
        <section className="space-y-2" aria-labelledby="myhome-done">
          <h2 id="myhome-done" className={eyebrow}>Sent in</h2>
          {doneSigns.map((x) => <SignRow key={x.signerId} item={x} onOpen={setSigning} />)}
          {done.map(row)}
        </section>
      )}
      {on('home_requests') && <LettersAndHomes view={view.portal} call={call} onChanged={reload} onExpired={gone} shared />}
    </>
  )
}

const eyebrow = 'text-sm font-semibold tracking-wide text-muted-foreground uppercase'

/** "Loan progress · Conditions" with a bar (where the loan stands, one line). */
function LoanProgress({ view }: { view: PortalView }) {
  const at = Math.max(0, PORTAL_STEPS.findIndex((x) => x.id === view.step))
  const pct = Math.round(((at + 1) / PORTAL_STEPS.length) * 100)
  return (
    <section className="rounded-xl border bg-white p-4 shadow-soft" aria-labelledby="myhome-progress">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="myhome-progress" className="font-semibold">Loan progress</h2>
        <span className="text-sm font-semibold">{PORTAL_STEPS[at].label}</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Step ${at + 1} of ${PORTAL_STEPS.length}`}>
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
      </div>
      {view.stepMessage && <p className="mt-2 text-sm text-muted-foreground">{view.stepMessage}</p>}
    </section>
  )
}

/** A document to sign: yellow with Sign while it waits, white once signed. */
function SignRow({ item, onOpen }: { item: MyHomeSignItem; onOpen: (i: MyHomeSignItem) => void }) {
  const open = item.state === 'open'
  const label = open ? 'Sign' : item.state === 'signed' ? 'Open' : 'Get copy'
  return (
    <article className={`flex items-center gap-3 rounded-xl border p-4 ${open ? 'border-amber-300 bg-amber-50' : 'bg-white'}`}>
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold break-words">{item.title}</h3>
        {!open && <p className="flex items-center gap-1 text-sm text-emerald-700"><CheckIcon className="size-3.5" />{item.state === 'signed' ? 'You signed it. Waiting for the finished copy.' : 'Signed by everyone'}</p>}
      </div>
      <button type="button" aria-label={`${label}: ${item.title}`} onClick={() => onOpen(item)} className={`h-10 shrink-0 rounded-full px-4 text-sm font-semibold ${open ? 'bg-primary text-white' : 'border bg-white'}`}>
        {label}
      </button>
    </article>
  )
}

// ---------------------------------------------------------------------------
// A closed file (closed view, Step A)
// ---------------------------------------------------------------------------

type ClosedScreen = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'open'; view: MyHomeClosed }

const card = 'rounded-xl border bg-white p-5 shadow-soft'
const shortDate = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const monthDay = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/**
 * Their home and loan after closing: the value Connor has on file (or a way to
 * ask for one), Zillow and the county appraisal district, the loan's payment
 * and key dates, the documents he published, and that loan's officer. The
 * automatic index estimate (Step B) and the equity card (Step C) come next.
 */
function ClosedFile({ loanId, on, onGone, onSignedOut }: { loanId: string; on: (m: MyHomeModule) => boolean; onGone: () => void; onSignedOut: () => void }) {
  const [screen, setScreen] = useState<ClosedScreen>({ kind: 'loading' })

  const load = async (opened: boolean) => {
    const r = await fetchClosed(loanId, opened)
    if (r.status === 200 && r.body.lo && r.body.links) return setScreen({ kind: 'open', view: r.body as MyHomeClosed })
    if (r.status === 401) return onSignedOut()
    if (r.status === 403 || r.status === 404 || r.status === 409) return onGone()
    setScreen({ kind: 'error', message: r.body.error ?? 'Your home could not load. Try again.' })
  }

  useEffect(() => {
    void load(true)
    // Once per loan (the parent remounts this for another loan).
  }, [])

  if (screen.kind === 'loading')
    return (
      <p className="flex items-center justify-center gap-2 rounded-xl border bg-white py-12 text-sm text-muted-foreground shadow-soft">
        <Loader2Icon className="size-4 animate-spin" /> Loading your home…
      </p>
    )
  if (screen.kind === 'error')
    return (
      <section className={`${card} text-center`}>
        <p className="text-sm text-muted-foreground">{screen.message}</p>
        <button type="button" onClick={() => void load(false)} className="mt-3 h-10 rounded-lg border px-4 text-sm font-medium">
          Try again
        </button>
      </section>
    )
  const v = screen.view
  const loFirst = v.lo.name.split(/\s+/)[0] || 'your loan officer'
  return (
    <>
      {on('home_value') && <HomeValue loanId={loanId} view={v} loFirst={loFirst} onAsked={(at) => setScreen({ kind: 'open', view: { ...v, asked: { ...v.asked, value_check: at } } })} onGone={onGone} />}
      {(on('home_value') || on('closing_documents')) && <MyLoan loanId={loanId} view={v} onGone={onGone} />}
      {(on('options') || on('applications')) && <HomeOptions loanId={loanId} view={v} loFirst={loFirst} onAsked={(kind, at) => setScreen({ kind: 'open', view: { ...v, asked: { ...v.asked, [kind]: at } } })} onGone={onGone} />}
      {v.balance && <LoanSchedule loanId={loanId} balance={v.balance} extraPaid={v.extraPaid ?? []} onChanged={() => void load(false)} />}
    </>
  )
}

function HomeValue({ loanId, view, loFirst, onAsked, onGone }: { loanId: string; view: MyHomeClosed; loFirst: string; onAsked: (at: string) => void; onGone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const asked = view.asked.value_check ?? null
  const askNow = async () => {
    setBusy(true)
    setError(null)
    const r = await askLo(loanId, 'value_check')
    setBusy(false)
    if (r.status === 200 && r.body.askedAt) return onAsked(r.body.askedAt)
    if (r.status === 401 || r.status === 404 || r.status === 409) return onGone()
    setError(r.body.error ?? 'That did not go through. Try again.')
  }
  // The value: Connor's figure when it's as new as the index, else the FHFA estimate (src/lib/calc/homeValue.ts).
  const ix = view.index
  const value = homeValue(view.value, ix ? { base: ix.base, baseIndex: ix.baseIndex, latestIndex: ix.latestIndex, loadedOn: ix.loadedOn } : null)
  // The estimated balance today from the loan's own terms, and the equity (src/lib/calc/amortization.ts).
  // Counting the extra payments they logged.
  const today = view.balance ? mortgageToday(view.balance, todayIso(), value?.amount ?? null, view.extraPaid?.length ? loggedExtras(view.balance.firstPaymentDate ?? amortization(view.balance)?.firstPaymentDate ?? todayIso(), view.extraPaid) : undefined) : null
  const balance = today?.balance ?? null
  const equity = today?.equity ?? null
  const since = ix?.baseKind === 'appraised' ? 'since your appraisal' : 'since you bought'
  return (
    <section className={card} aria-labelledby="myhome-value">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="myhome-value" className="text-lg font-bold tracking-tight">
          My home's value
        </h2>
        {value?.by === 'index' && <span className="text-sm text-muted-foreground">Updated {ix!.latestQuarter}</span>}
      </div>
      {value ? (
        <>
          <p className="mt-2 text-4xl font-extrabold tracking-tight">{formatCurrency(value.amount)}</p>
          {value.by === 'index' ? (
            <p className={`mt-1 text-sm font-semibold ${value.gain > 0 ? 'text-emerald-700' : 'text-muted-foreground'}`}>
              Estimated{value.gain !== 0 ? ` · ${value.gain > 0 ? '+' : '−'}${formatCurrency(Math.abs(value.gain))} ${since}` : ''}
            </p>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">
              {loFirst}'s estimate{value.on ? ` · ${monthYear(value.on)}` : ''}
            </p>
          )}
          {balance != null && equity != null && (
            <div className="mt-4">
              <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={`Loan balance about ${formatCurrency(balance)}, equity about ${formatCurrency(equity)}`}>
                <div className="bg-slate-400" style={{ width: `${Math.min(100, Math.max(0, (balance / value.amount) * 100))}%` }} />
                <div className="flex-1 bg-emerald-600" />
              </div>
              <div className="mt-1.5 flex justify-between gap-2 text-sm">
                <span className="text-muted-foreground">
                  Loan balance ≈ <strong className="text-foreground">{formatCurrency(Math.round(balance / 100) * 100)}</strong>
                </span>
                <span className="text-muted-foreground">
                  Equity ≈ <strong className={equity > 0 ? 'text-emerald-700' : 'text-foreground'}>{formatCurrency(Math.round(equity / 100) * 100)}</strong>
                </span>
              </div>
            </div>
          )}
        </>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">Want to know what your home is worth today? {loFirst} can take a look for you.</p>
      )}
      {view.links.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {view.links.map((l) => (
            <a key={l.label} href={l.url} target="_blank" rel="noopener noreferrer" className="flex h-10 items-center gap-1 rounded-lg border px-3 text-sm font-semibold text-primary">
              {l.label}
              <ExternalLinkIcon className="size-3.5" />
            </a>
          ))}
        </div>
      )}
      {asked ? (
        <p className="mt-4 flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          <CheckIcon className="size-4 shrink-0" />
          Asked {shortDate(asked)}. {loFirst} will get back to you.
        </p>
      ) : (
        <button type="button" onClick={() => void askNow()} disabled={busy} className="mt-4 h-12 w-full rounded-lg border-2 border-primary text-base font-semibold text-primary disabled:opacity-60">
          {busy ? 'Sending…' : `Ask ${loFirst} to check my value`}
        </button>
      )}
      {error && <p className="mt-1.5 text-sm text-destructive">{error}</p>}
      <p className="mt-3 text-xs text-muted-foreground">
        {value?.by === 'index'
          ? `Estimate from the FHFA ${ix!.area} home price index${ix!.nearest ? ' (the nearest area index for your county)' : ''}, updated quarterly. The loan balance assumes on-time payments. Not an appraisal.`
          : 'Estimates only. Not an appraisal.'}
      </p>
    </section>
  )
}

function MyLoan({ loanId, view, onGone }: { loanId: string; view: MyHomeClosed; onGone: () => void }) {
  const [opening, setOpening] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const open = async (id: string) => {
    setOpening(id)
    setError(null)
    // Open the tab first (phones block pop-ups that open after a wait), then point it at the file.
    const tab = window.open('', '_blank')
    const r = await closedDocumentUrl(loanId, id)
    setOpening(null)
    if (r.status !== 200 || !r.body.url) {
      tab?.close()
      if (r.status === 401 || r.status === 409) return onGone()
      return setError(r.body.error ?? 'The document could not open. Try again.')
    }
    if (tab) tab.location.href = r.body.url
    else window.location.href = r.body.url
  }
  const facts: [string, string][] = [
    ['Monthly payment', view.monthlyPayment != null ? formatCurrency(view.monthlyPayment) : '—'],
    ['Insurance renews', view.insuranceRenewsOn ? shortDate(view.insuranceRenewsOn) : '—'],
    ['Homestead filed', view.homesteadFiled == null ? '—' : view.homesteadFiled ? 'Yes' : 'Not yet'],
    ['Home anniversary', view.closedOn ? monthDay(view.closedOn) : '—'],
  ]
  return (
    <section className={card} aria-labelledby="myhome-loan">
      <h2 id="myhome-loan" className="text-lg font-bold tracking-tight">
        My loan
      </h2>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className={`text-lg font-bold ${value === 'Yes' ? 'text-emerald-700' : ''}`}>{value}</dd>
          </div>
        ))}
      </dl>
      <PaymentBreakdown view={view} />
      {view.documents.length > 0 && (
        <div className="mt-4 border-t pt-3">
          <h3 className="text-sm font-semibold">My closing documents</h3>
          <ul className="mt-1 divide-y">
            {view.documents.map((d) => (
              <li key={d.id}>
                <button type="button" onClick={() => void open(d.id)} disabled={opening != null} className="flex w-full items-center gap-3 py-2.5 text-left disabled:opacity-60">
                  {opening === d.id ? <Loader2Icon className="size-5 shrink-0 animate-spin text-primary" /> : <FileTextIcon className="size-5 shrink-0 text-primary" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{d.name}</span>
                    <span className="block text-xs text-muted-foreground">Shared {shortDate(d.publishedAt)}</span>
                  </span>
                  <span className="text-sm font-medium text-primary">Open</span>
                </button>
              </li>
            ))}
          </ul>
          {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
        </div>
      )}
    </section>
  )
}

/**
 * What's in their monthly payment (Connor, 2026-11-23): principal and
 * interest from the loan's own terms, taxes and insurance from the home (the
 * Closing Disclosure fills them), and whatever else is in the total they pay
 * (mortgage insurance, usually). Nothing when there's no payment to split.
 */
function PaymentBreakdown({ view }: { view: MyHomeClosed }) {
  const pi = view.balance ? (amortization(view.balance)?.monthlyPayment ?? null) : null
  const taxes = view.annualTaxes ? view.annualTaxes / 12 : 0
  const insurance = view.annualInsurance ? view.annualInsurance / 12 : 0
  if (pi == null && !taxes && !insurance) return null
  const parts = (pi ?? 0) + taxes + insurance
  const total = view.monthlyPayment && view.monthlyPayment >= parts ? view.monthlyPayment : parts
  const other = total - parts
  const lines: [string, number][] = [
    ...(pi != null ? [['Principal & interest', pi] as [string, number]] : []),
    ...(taxes ? [['Property taxes', taxes] as [string, number]] : []),
    ...(insurance ? [["Homeowner's insurance", insurance] as [string, number]] : []),
    ...(other >= 1 ? [['Mortgage insurance & other', other] as [string, number]] : []),
  ]
  return (
    <div className="mt-4 border-t pt-3">
      <h3 className="text-sm font-semibold">What's in my payment</h3>
      <dl className="mt-1 divide-y text-sm">
        {lines.map(([label, amount]) => (
          <div key={label} className="flex justify-between py-1.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums">{formatCurrency(Math.round(amount * 100) / 100)}</dd>
          </div>
        ))}
        <div className="flex justify-between py-1.5 font-bold">
          <dt>Total each month</dt>
          <dd className="tabular-nums">{formatCurrency(Math.round(total * 100) / 100)}</dd>
        </div>
      </dl>
      {(taxes > 0 || insurance > 0) && <p className="mt-1 text-xs text-muted-foreground">Taxes and insurance can change each year with your escrow.</p>}
    </div>
  )
}

const yearsMonths = (months: number) => {
  const y = Math.floor(months / 12)
  const m = months % 12
  return [y && `${y} year${y === 1 ? '' : 's'}`, m && `${m} month${m === 1 ? '' : 's'}`].filter(Boolean).join(' and ') || 'no time'
}

/** Typed dollars in a plain input ("$1,250" → 1250), or 0. */
const dollars = (s: string) => {
  const n = Number(s.replace(/[^0-9.]/g, ''))
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** The due date of payment number n (0 = the first), from the first payment date. */
const dueDate = (first: string, n: number) => {
  const [y, m, d] = first.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + n, d)).toISOString().slice(0, 10)
}

/**
 * Their amortization table by year and two kinds of extra payment (Connor,
 * 2026-11-23):
 * - Estimate: "what if" an extra amount each month and/or one time, from the
 *   next payment: the new payoff date, how much sooner, the interest saved.
 *   Nothing is saved.
 * - I made an extra payment: logs it (date and amount; a note goes on the
 *   file and Connor sees it on the closed file), and the balance, equity and
 *   schedule count it from then on. A mistake can be removed.
 * Payments are counted as made on each due date from the first payment date.
 * Math in src/lib/calc/amortization.ts.
 */
function LoanSchedule({ loanId, balance, extraPaid, onChanged }: { loanId: string; balance: NonNullable<MyHomeClosed['balance']>; extraPaid: MyHomeClosed['extraPaid']; onChanged: () => void }) {
  const [mode, setMode] = useState<'estimate' | 'log'>('estimate')
  const [monthlyText, setMonthlyText] = useState('')
  const [oneTimeText, setOneTimeText] = useState('')
  const [showAll, setShowAll] = useState(false)
  const today = todayIso()
  const logged = loggedExtras(balance.firstPaymentDate ?? amortization(balance)?.firstPaymentDate ?? today, extraPaid)
  const now = mortgageToday(balance, today, null, logged)
  const monthly = mode === 'estimate' ? dollars(monthlyText) : 0
  const oneTime = mode === 'estimate' ? dollars(oneTimeText) : 0
  const hasWhatIf = monthly > 0 || oneTime > 0
  const base = amortization(balance, logged)
  const whatIf = amortization(balance, { monthly: monthly ? { amount: monthly, from: today } : null, oneTime: [...(logged.oneTime ?? []), ...(oneTime ? [{ date: today, amount: oneTime }] : [])] })
  if (!now || !base || !whatIf) return null
  const schedule = hasWhatIf ? whatIf : base
  const interestSaved = Math.round((base.totalInterest - whatIf.totalInterest) / 100) * 100
  const monthsSaved = base.months - whatIf.months
  const lastDue = now.paymentsMade > 0 ? dueDate(base.firstPaymentDate, now.paymentsMade - 1) : null
  const nextDue = now.paymentsMade < base.months ? dueDate(base.firstPaymentDate, now.paymentsMade) : null
  const thisYear = Number(today.slice(0, 4))
  const rows = showAll ? schedule.years : schedule.years.filter((y) => y.year >= thisYear - 1).slice(0, 6)
  const input = 'h-11 w-full rounded-lg border border-input bg-white pr-3 pl-7 text-base outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20'
  const tab = (m: typeof mode, label: string) => (
    <button type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={`flex-1 rounded-md px-3 py-2 text-sm font-semibold ${mode === m ? 'bg-white text-foreground shadow-sm' : 'text-muted-foreground'}`}>
      {label}
    </button>
  )
  return (
    <section className={card} aria-labelledby="myhome-schedule">
      <h2 id="myhome-schedule" className="text-lg font-bold tracking-tight">
        My loan schedule
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {now.paymentsMade} of {balance.termMonths} payments made{lastDue ? ` (through ${shortDate(lastDue)})` : ''} · about {formatCurrency(Math.round(now.balance / 100) * 100)} left · paid off {monthYear(base.payoffDate)}
      </p>
      {nextDue && <p className="text-sm text-muted-foreground">Next payment due {shortDate(nextDue)}.</p>}

      <div className="mt-4 rounded-xl bg-[#F4F7FB] p-4">
        <h3 className="font-semibold">Extra payments</h3>
        <div className="mt-2 flex gap-1 rounded-lg bg-muted p-1" role="tablist" aria-label="Extra payments">
          {tab('estimate', 'Estimate')}
          {tab('log', 'I made an extra payment')}
        </div>
        {mode === 'estimate' ? (
          <>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <label className="block text-sm font-medium">
                Extra each month
                <span className="relative mt-1 block">
                  <span className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground">$</span>
                  <input className={input} inputMode="decimal" placeholder="0" value={monthlyText} onChange={(e) => setMonthlyText(e.target.value)} />
                </span>
              </label>
              <label className="block text-sm font-medium">
                One time, now
                <span className="relative mt-1 block">
                  <span className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground">$</span>
                  <input className={input} inputMode="decimal" placeholder="0" value={oneTimeText} onChange={(e) => setOneTimeText(e.target.value)} />
                </span>
              </label>
            </div>
            {hasWhatIf ? (
              <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">
                Paid off <strong>{monthYear(whatIf.payoffDate)}</strong> instead of {monthYear(base.payoffDate)}: <strong>{yearsMonths(monthsSaved)} sooner</strong>, saving about <strong>{formatCurrency(interestSaved)}</strong> in interest.
              </p>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">An estimate only: type an amount to see how much sooner you'd pay it off and the interest you'd save. Nothing is saved.</p>
            )}
          </>
        ) : (
          <LogExtraPayment loanId={loanId} extraPaid={extraPaid} today={today} onChanged={onChanged} />
        )}
      </div>

      <div className="mt-4 overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="border-b text-[11px] tracking-wide text-muted-foreground uppercase">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Year</th>
              <th className="px-3 py-2 text-right font-medium">Principal</th>
              <th className="px-3 py-2 text-right font-medium">Interest</th>
              <th className="px-3 py-2 text-right font-medium">Balance</th>
            </tr>
          </thead>
          <tbody className="divide-y tabular-nums">
            {rows.map((y) => (
              <tr key={y.year} className={y.year === thisYear ? 'bg-primary/5 font-semibold' : ''}>
                <td className="px-3 py-1.5">{y.year}</td>
                <td className="px-3 py-1.5 text-right">{formatCurrency(Math.round(y.principal))}</td>
                <td className="px-3 py-1.5 text-right">{formatCurrency(Math.round(y.interest))}</td>
                <td className="px-3 py-1.5 text-right">{formatCurrency(Math.round(y.endingBalance))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">
          {hasWhatIf ? 'With the estimate above. ' : extraPaid.length ? 'Counting the extra payments you logged. ' : ''}Total interest: {formatCurrency(Math.round(schedule.totalInterest))} ·{' '}
          <button type="button" className="font-medium text-primary" onClick={() => setShowAll((s) => !s)}>
            {showAll ? 'Show fewer years' : `Show all ${schedule.years.length} years`}
          </button>
        </p>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Estimated from your loan's amount, rate and term, paid on time on each due date. Your lender's statement shows the official balance. Ask your lender how to send extra payments to principal.</p>
    </section>
  )
}

/** "I made an extra payment": the date and amount, logged; the list of logged ones with Remove. */
function LogExtraPayment({ loanId, extraPaid, today, onChanged }: { loanId: string; extraPaid: MyHomeClosed['extraPaid']; today: string; onChanged: () => void }) {
  const [paidOn, setPaidOn] = useState(today)
  const [amountText, setAmountText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const amount = dollars(amountText)
  const input = 'mt-1 h-11 w-full rounded-lg border border-input bg-white px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20'
  const save = async () => {
    if (!amount) return setError('Enter the amount you paid.')
    setBusy(true)
    setError(null)
    const r = await recordExtraPayment(loanId, paidOn, amount)
    setBusy(false)
    if (r.status !== 200) return setError(r.body.error ?? 'That did not save. Try again.')
    setSaved(`Logged ${formatCurrency(amount)} paid ${shortDate(paidOn)}. Your balance and schedule now count it.`)
    setAmountText('')
    onChanged()
  }
  const remove = async (id: string) => {
    setBusy(true)
    setError(null)
    const r = await removeExtraPayment(loanId, id)
    setBusy(false)
    setRemoving(null)
    if (r.status !== 200) return setError(r.body.error ?? 'That did not go through. Try again.')
    onChanged()
  }
  return (
    <div className="mt-3 space-y-3">
      <p className="text-sm text-muted-foreground">Paid extra toward your principal? Log it here and your balance, equity and payoff date update. Your loan officer sees it too.</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm font-medium">
          Date paid
          <input type="date" className={input} max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </label>
        <label className="block text-sm font-medium">
          Extra amount
          <span className="relative mt-1 block">
            <span className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground">$</span>
            <input className={`${input} mt-0 pl-7`} inputMode="decimal" placeholder="0" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
          </span>
        </label>
      </div>
      <button type="button" disabled={busy || !amount || !paidOn} onClick={() => void save()} className="h-12 w-full rounded-lg bg-primary text-base font-semibold text-white disabled:opacity-60">
        {busy ? 'Saving…' : 'Log this payment'}
      </button>
      {saved && <p className="rounded-lg bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">{saved}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {extraPaid.length > 0 && (
        <div>
          <h4 className="text-sm font-semibold">Extra payments you logged</h4>
          <ul className="mt-1 divide-y rounded-lg border bg-white text-sm">
            {extraPaid.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                <span className="flex-1">
                  {shortDate(p.paidOn)} · <strong className="tabular-nums">{formatCurrency(p.amount)}</strong>
                </span>
                {removing === p.id ? (
                  <span className="flex items-center gap-2 text-xs">
                    Remove it?
                    <button type="button" disabled={busy} onClick={() => void remove(p.id)} className="font-semibold text-destructive">
                      Yes
                    </button>
                    <button type="button" onClick={() => setRemoving(null)} className="text-muted-foreground">
                      No
                    </button>
                  </span>
                ) : (
                  <button type="button" onClick={() => setRemoving(p.id)} className="text-xs text-muted-foreground underline">
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Signed in
// ---------------------------------------------------------------------------

const HEADLINE = { active: "Here's where your loan stands.", nurture: "You're getting ready.", closed: 'Welcome home.' } as const

/** "connor" → "Connor" (names are sometimes typed in lower case). */
const firstNameOf = (name: string) => (name ? name.charAt(0).toUpperCase() + name.slice(1) : '')

/** "Closing Dec 19 · 1418 Willow Bend Dr" (an open loan's header), or '' with neither. */
const openLine = (closingDate: string | null, address: string | null) =>
  [closingDate && `Closing ${new Date(`${closingDate.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`, address].filter(Boolean).join(' · ')

/** "March 2021" from "2021-03-19". */
const monthYear = (iso: string | null) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : null)

function Home({ me, preview, onSignOut, onReload }: { me: Me; preview?: boolean; onSignOut: () => void; onReload: () => void }) {
  const [picked, setPicked] = useState(me.files[0]?.loanId ?? null)
  const file = me.files.find((f) => f.loanId === picked) ?? me.files[0] ?? null
  const first = firstNameOf(me.firstName ?? '')
  const on = (m: MyHomeModule) => me.modules.includes(m)
  const line = !file
    ? 'Everything your loan officer has shared with you.'
    : file.view === 'active'
      ? openLine(file.closingDate, file.address) || HEADLINE.active
      : file.view === 'closed'
        ? [file.address, monthYear(file.closingDate) && `Closed ${monthYear(file.closingDate)}`, file.loanLine].filter(Boolean).join(' · ') || HEADLINE.closed
        : HEADLINE.nurture
  return (
    <div className={`${preview ? '' : 'min-h-screen '}bg-[#FAFAF8] text-[#1F2328]`}>
      <header className="border-b border-[#E6E4DF] bg-white px-4">
        <div className="mx-auto flex h-14 max-w-2xl items-center gap-2.5">
          <img src={logo} alt="" className="size-8 object-contain" />
          <span className="flex-1 font-bold">MyHome</span>
          {!preview && (
            <button type="button" onClick={onSignOut} className="flex h-11 items-center gap-1.5 px-1 text-sm font-medium text-[#5F6368]">
              <LogOutIcon className="size-4" />
              Sign out
            </button>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-2xl space-y-6 px-4 pt-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{first ? `Hi ${first}` : 'Hi'}</h1>
          <p className="mt-0.5 text-sm text-[#5F6368]">{line}</p>
        </div>
        {me.applicationOpen && (
          <a href="/apply" className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
            <span className="min-w-0 flex-1">
              <span className="block font-bold">Finish your mortgage application</span>
              <span className="block text-sm text-[#5F6368]">Your answers are saved. Pick up where you left off.</span>
            </span>
            <span className="shrink-0 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white">Continue</span>
          </a>
        )}
        <SharedSections core={me} onGone={onReload} />
        {/* Every part below is a module that is off until it's switched on; with them off, no files are sent at all. */}
        {file && (
          <div className="space-y-4">
            {me.files.length > 1 && (
              <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Your loans">
                {me.files.map((f) => (
                  <button
                    key={f.loanId}
                    type="button"
                    role="tab"
                    aria-selected={f.loanId === file.loanId}
                    onClick={() => setPicked(f.loanId)}
                    className={`h-11 shrink-0 rounded-lg border px-4 text-sm font-semibold whitespace-nowrap ${f.loanId === file.loanId ? 'border-primary bg-primary text-white' : 'border-[#E6E4DF] bg-white'}`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
            {/* key: picking another loan starts its view fresh. */}
            {file.view === 'active' ? (
              <OpenFile key={file.loanId} loanId={file.loanId} on={on} onGone={onReload} onSignedOut={onSignOut} />
            ) : file.view === 'closed' ? (
              <ClosedFile key={file.loanId} loanId={file.loanId} on={on} onGone={onReload} onSignedOut={onSignOut} />
            ) : (
              <NurtureFile key={file.loanId} loanId={file.loanId} on={on} onGone={onReload} onSignedOut={onSignOut} />
            )}
          </div>
        )}
        {/* My assets and budget are the person's, on every file (a Nurture file shows them with its goals). */}
        {file?.view !== 'nurture' && !me.limited && on('assets') && <MyAssetsSection />}
        {file?.view !== 'nurture' && !me.limited && on('budget') && <MyBudget />}
        {me.lo && <LoCard lo={me.lo} />}
      </main>
      <Footer />
    </div>
  )
}
