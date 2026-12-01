// What a signer does with one document: confirm their email, read it, agree,
// sign or decline, and download the signed copy. Used by the private link
// (/sign/{token}) and MyHome; the sign function checks everything again.
import { useEffect, useState } from 'react'
import { CheckCircle2Icon, DownloadIcon, Loader2Icon } from 'lucide-react'
import type { SignReply } from '@/lib/api/sign'
import { CONSENT_AGREE, CONSENT_TEXT, CONSENT_VERSION, FIELD_LABEL, centralDate, type SignView } from '../../../supabase/functions/sign/rules'
import { PdfPages } from './PdfPages'
import { SignaturePad } from './SignaturePad'

export type SignCall = (body: Record<string, unknown>) => Promise<SignReply>

const primary = 'flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary text-base font-semibold text-white disabled:opacity-60'

/** Their email opens the document. `again` = in MyHome, where they're already signed in. */
export function EmailBox({ call, again, onOpen, onClosed }: { call: SignCall; again?: string; onOpen: (s: string) => void; onClosed: (r: SignReply) => void }) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const r = await call({ action: 'email', email })
    setBusy(false)
    if (r.status === 200 && r.body.session) return onOpen(r.body.session)
    if ([401, 404, 410].includes(r.status)) return onClosed(r)
    setError(r.body.error ?? "We couldn't verify that email.")
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="rounded-xl border bg-white p-6 shadow-soft">
      <h1 className="text-lg font-bold tracking-tight">{again ?? 'You have a document to sign'}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{again ? 'Before you open it, type your email address again to confirm it’s you.' : 'To keep it private, type the email address your loan officer has for you.'}</p>
      <label className="mt-4 block text-sm font-medium" htmlFor="sign-email">
        Email
      </label>
      <input id="sign-email" type="email" autoComplete={again ? 'off' : 'email'} value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!error} className="mt-1 h-12 w-full rounded-lg border border-input bg-white px-3.5 text-base outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20 aria-invalid:border-destructive" />
      {error && (
        <p role="alert" className="mt-1.5 text-sm text-destructive">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy || !email.trim()} className={`mt-4 ${primary}`}>
        {busy ? 'Checking…' : 'Open my document'}
      </button>
    </form>
  )
}

/** The document: agree, sign or decline, then the signed copy. `place` = where to come back to. */
export function SignDocument({ view, call, session, reload, place = 'to this link' }: { view: SignView; call: SignCall; session: string; reload: () => Promise<void>; place?: string }) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null)
  const [agreed, setAgreed] = useState(view.consented)
  const [ticked, setTicked] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [sig, setSig] = useState<{ png: string; how: 'drawn' | 'typed' } | null>(null)
  const [ini, setIni] = useState<{ png: string; how: 'drawn' | 'typed' } | null>(null)
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const needsInitials = view.fields.some((f) => f.kind === 'initials')
  const url = view.state === 'open' || view.state === 'signed' ? view.documentUrl : null
  const showing = view.state === 'open'

  useEffect(() => {
    if (!url || !showing || bytes) return
    let gone = false
    fetch(url)
      .then(async (r) => {
        if (!r.ok) throw new Error()
        const b = new Uint8Array(await r.arrayBuffer())
        if (!gone) setBytes(b)
      })
      .catch(() => !gone && setError('The document could not be opened. Please reload this page.'))
    return () => {
      gone = true
    }
  }, [url, showing, bytes])

  const act = async (body: Record<string, unknown>, then: () => unknown) => {
    setBusy(true)
    setError(null)
    const r = await call({ session, ...body })
    if (r.status === 200) await then()
    else if ([401, 404, 410].includes(r.status)) await reload()
    else setError(r.body.error ?? 'That did not work. Please try again.')
    setBusy(false)
  }
  const today = centralDate(new Date().toISOString())
  const others = view.people.filter((p) => !p.you)

  if (view.state === 'completed' || view.state === 'signed')
    return (
      <section className="rounded-xl border bg-white p-6 text-center shadow-soft">
        <CheckCircle2Icon className="mx-auto size-10 text-emerald-600" />
        <h1 className="mt-2 text-lg font-bold tracking-tight">{view.state === 'completed' ? 'Everyone has signed' : 'Thank you. You signed it.'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {view.title}
          {view.state === 'signed' && (others.some((p) => !p.signed) ? ` · still waiting on ${others.filter((p) => !p.signed).map((p) => p.name).join(' and ')}. Come back ${place} for your signed copy.` : ` · your signed copy is being made. Come back ${place} in a few minutes.`)}
        </p>
        {view.signedUrl && (
          <a href={view.signedUrl} className={`mt-4 ${primary}`}>
            <DownloadIcon className="size-5" /> Download your signed copy
          </a>
        )}
        {view.signedUrl && (
          <button type="button" onClick={() => void reload()} className="mt-2 text-sm font-medium text-primary">
            Download not working? Get a new link
          </button>
        )}
        {view.state === 'signed' && (
          <button type="button" onClick={() => void reload()} className="mt-3 text-sm font-medium text-primary">
            Check again
          </button>
        )}
      </section>
    )

  return (
    <>
      <section className="rounded-xl border bg-white p-5 shadow-soft">
        <h1 className="text-xl font-bold tracking-tight">{view.title}</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          For {view.signerName} to sign.{others.length > 0 && ` Also signing: ${others.map((p) => `${p.name}${p.signed ? ' (signed)' : ''}`).join(', ')}.`}
        </p>
      </section>

      <section aria-label="The document" className="space-y-3">
        {!bytes && !error && (
          <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> Opening the document…
          </p>
        )}
        {bytes && (
          <PdfPages
            bytes={bytes}
            onLoaded={() => setLoaded(true)}
            overlay={(n) =>
              view.fields
                .filter((f) => f.page === n)
                .map((f, i) => {
                  const png = f.kind === 'signature' ? sig?.png : f.kind === 'initials' ? ini?.png : null
                  const words = f.kind === 'date' ? today : f.kind === 'name' ? view.signerName : null
                  return (
                    <div key={i} className={`absolute flex items-center overflow-hidden ${png || words ? '' : 'border-2 border-primary bg-primary/10'}`} style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }}>
                      {png ? <img src={png} alt={FIELD_LABEL[f.kind]} className="size-full object-contain object-left" /> : <span className="truncate px-0.5 text-[clamp(7px,1.6vw,12px)]">{words ?? (f.kind === 'signature' ? 'Sign here' : 'Initials')}</span>}
                    </div>
                  )
                })
            }
          />
        )}
      </section>

      {loaded && !agreed && !declining && (
        <section className="space-y-3 rounded-xl border bg-white p-5 shadow-soft">
          <h2 className="font-semibold">Before you sign</h2>
          {CONSENT_TEXT.map((t) => (
            <p key={t} className="text-sm text-muted-foreground">
              {t}
            </p>
          ))}
          <label className="flex items-start gap-2.5 text-sm font-medium">
            <input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-primary" />
            {CONSENT_AGREE}
          </label>
          <button type="button" disabled={!ticked || busy} className={primary} onClick={() => void act({ action: 'consent', version: CONSENT_VERSION }, () => setAgreed(true))}>
            Continue to sign
          </button>
        </section>
      )}

      {loaded && agreed && !declining && (
        <section className="space-y-4 rounded-xl border bg-white p-5 shadow-soft">
          <SignaturePad label="Your signature" suggested={view.signerName} onChange={setSig} />
          {needsInitials && <SignaturePad label="Your initials" suggested={view.signerName.trim().split(/\s+/).map((w) => w[0]).join('').toUpperCase()} onChange={setIni} />}
          <p className="text-xs text-muted-foreground">Your signature shows on the document above. Choosing Sign means you have read it and are signing it as {view.signerName}.</p>
          <button type="button" disabled={busy || !sig || (needsInitials && !ini)} className={primary} onClick={() => void act({ action: 'submit', signature: sig!.png, initials: needsInitials ? ini!.png : null, how: sig!.how }, reload)}>
            {busy && <Loader2Icon className="size-5 animate-spin" />}
            {busy ? 'Signing…' : 'Sign'}
          </button>
        </section>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      )}

      {declining ? (
        <section className="space-y-3 rounded-xl border bg-white p-5 shadow-soft">
          <h2 className="font-semibold">Decline to sign?</h2>
          <p className="text-sm text-muted-foreground">Your loan officer is told, and the document closes for everyone.</p>
          <textarea aria-label="Reason (optional)" placeholder="Reason (optional)" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-lg border border-input p-3 text-base outline-none focus-visible:border-primary" />
          <button type="button" disabled={busy} className="h-11 w-full rounded-lg bg-destructive font-semibold text-white disabled:opacity-60" onClick={() => void act({ action: 'decline', reason }, reload)}>
            Decline
          </button>
          <button type="button" className="w-full text-sm font-medium text-primary" onClick={() => setDeclining(false)}>
            Go back
          </button>
        </section>
      ) : (
        <button type="button" className="w-full text-sm text-muted-foreground underline" onClick={() => setDeclining(true)}>
          I don't want to sign this
        </button>
      )}
    </>
  )
}
