// A realtor's co-branded prequal page, /prequal/<name> (Connor, 2026-12-16):
// the realtor's branding (headshot, name, license, brokerage and logo) next to
// the loan officer's (name, NMLS, phone, email, MPS logo). A buyer's answers
// become a lead for that loan officer, with the realtor as buyer's agent and
// progress shared with them. No sign-in, no Social Security number, no
// documents. Nothing is sent to the buyer; the loan officer follows up.
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { CheckCircle2Icon, Loader2Icon, MailIcon, PhoneIcon } from 'lucide-react'
import logo from '@/assets/mps-logo.png'
import { fetchPrequalPage, submitPrequal, type PrequalPage } from '@/lib/partnerPortal/api'
import { CREDIT_RANGES, TIMELINES, checkPrequal } from '../../supabase/functions/partner-portal/rules'

const field = 'mt-1 h-11 w-full rounded-lg border border-[#C9C6BE] bg-white px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20'
const label = 'block text-sm font-semibold'
const phoneText = (p: string | null) => {
  const d = (p ?? '').replace(/\D/g, '').slice(-10)
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-[#F1F4FA] px-4 text-[#1F2328]">
      <main className="mx-auto w-full max-w-2xl flex-1 py-6">{children}</main>
      <footer className="mx-auto max-w-2xl space-y-1 py-5 text-center text-xs text-[#5F6368]">
        <p>MPS Mortgage LLC · NMLS #2501110 · Equal Housing Opportunity</p>
        <p>This is not a commitment to lend or an approval. Your loan officer will review your information and contact you. We never ask for your Social Security number on this page.</p>
      </footer>
    </div>
  )
}

function Brand({ page }: { page: PrequalPage }) {
  const p = page.partner
  const lo = page.lo
  return (
    <div className="grid gap-3 rounded-2xl bg-white p-4 shadow-card sm:grid-cols-2">
      <div className="flex items-center gap-3">
        {p.headshotUrl ? <img src={p.headshotUrl} alt="" className="size-16 shrink-0 rounded-full border object-cover" /> : <div className="flex size-16 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xl font-bold text-primary">{p.name.slice(0, 1)}</div>}
        <div className="min-w-0 text-sm leading-snug">
          <p className="text-base font-bold">{p.name}</p>
          <p className="text-[#5F6368]">{[p.brokerage, p.licenseNumber && `License #${p.licenseNumber}`].filter(Boolean).join(' · ') || 'Real estate agent'}</p>
          {p.phone && (
            <a href={`tel:${p.phone}`} className="inline-flex items-center gap-1 text-primary">
              <PhoneIcon className="size-3.5" />
              {phoneText(p.phone)}
            </a>
          )}
        </div>
        {p.logoUrl && <img src={p.logoUrl} alt="" className="ml-auto h-12 max-w-24 shrink-0 object-contain" />}
      </div>
      <div className="flex items-center gap-3 border-t pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4">
        <img src={logo} alt="MPS Mortgage" className="size-14 shrink-0 rounded-lg border bg-white object-contain p-1" />
        <div className="min-w-0 text-sm leading-snug">
          <p className="text-base font-bold">{lo.name ?? 'MPS Mortgage'}</p>
          <p className="text-[#5F6368]">Loan officer{lo.nmls ? ` · NMLS #${lo.nmls}` : ''}</p>
          <p className="flex flex-wrap gap-x-3">
            {lo.phone && (
              <a href={`tel:${lo.phone}`} className="inline-flex items-center gap-1 text-primary">
                <PhoneIcon className="size-3.5" />
                {phoneText(lo.phone)}
              </a>
            )}
            {lo.email && (
              <a href={`mailto:${lo.email}`} className="inline-flex min-w-0 items-center gap-1 break-all text-primary">
                <MailIcon className="size-3.5 shrink-0" />
                {lo.email}
              </a>
            )}
          </p>
          <p className="text-xs text-[#5F6368]">{page.company.name ?? 'MPS Mortgage LLC'} · NMLS #{page.company.nmls ?? '2501110'}</p>
        </div>
      </div>
    </div>
  )
}

function YesNo({ id, text, value, onChange }: { id: string; text: string; value: boolean | null; onChange: (v: boolean | null) => void }) {
  return (
    <div>
      <p className={label} id={id}>
        {text}
      </p>
      <div className="mt-1 flex gap-2" role="group" aria-labelledby={id}>
        {([true, false] as const).map((v) => (
          <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => onChange(value === v ? null : v)} className={`h-10 flex-1 rounded-lg border text-sm font-semibold ${value === v ? 'border-primary bg-primary text-white' : 'border-[#C9C6BE] bg-white'}`}>
            {v ? 'Yes' : 'No'}
          </button>
        ))}
      </div>
    </div>
  )
}

export function PublicPrequalPage() {
  const { slug = '' } = useParams()
  const [page, setPage] = useState<PrequalPage | null>(null)
  const [gone, setGone] = useState<string | null>(null)
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', phone: '', purchasePrice: '', downPayment: '', creditRange: '', timeline: '', note: '', website: '' })
  const [firstTimeBuyer, setFirstTime] = useState<boolean | null>(null)
  const [vaEligible, setVa] = useState<boolean | null>(null)
  const [textsOk, setTextsOk] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    let live = true
    void fetchPrequalPage(slug).then((r) => {
      if (!live) return
      if (r.status === 200 && r.body.partner && r.body.lo && r.body.company) setPage(r.body as PrequalPage)
      else setGone(r.body.error ?? 'This link is no longer active.')
    })
    return () => {
      live = false
    }
  }, [slug])

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const answers = { ...form, firstTimeBuyer, vaEligible, textsOk }
    const c = checkPrequal(answers)
    if (!c.ok) return setError(c.error)
    setBusy(true)
    setError(null)
    const r = await submitPrequal(slug, answers)
    setBusy(false)
    if (r.status === 200) return setDone(true)
    setError(r.body.error ?? 'That did not go through. Please try again.')
  }

  if (gone) {
    return (
      <Frame>
        <p className="rounded-2xl bg-white p-6 text-center text-sm shadow-card">{gone}</p>
      </Frame>
    )
  }
  if (!page) {
    return (
      <Frame>
        <div className="flex justify-center py-16 text-[#5F6368]">
          <Loader2Icon className="size-6 animate-spin" />
        </div>
      </Frame>
    )
  }

  const agentFirst = page.partner.name.split(/\s+/)[0]
  const loFirst = (page.lo.name ?? 'your loan officer').split(/\s+/)[0]

  return (
    <Frame>
      <Brand page={page} />
      {done ? (
        <div className="mt-4 rounded-2xl bg-white p-6 text-center shadow-card">
          <CheckCircle2Icon className="mx-auto size-10 text-emerald-600" />
          <h1 className="mt-2 text-xl font-bold">Thanks, {form.firstName.trim()}!</h1>
          <p className="mt-1 text-sm text-[#5F6368]">
            {loFirst} will reach out soon to talk through your numbers. {agentFirst} will be kept up to date as you go.
          </p>
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-4 rounded-2xl bg-white p-5 shadow-card" noValidate>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Get prequalified</h1>
            <p className="mt-1 text-sm text-[#5F6368]">
              A few questions, about 2 minutes. {loFirst} will review them and follow up. No credit check and no Social Security number here.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor="pq-first">
                First name *
              </label>
              <input id="pq-first" autoComplete="given-name" value={form.firstName} onChange={set('firstName')} className={field} />
            </div>
            <div>
              <label className={label} htmlFor="pq-last">
                Last name *
              </label>
              <input id="pq-last" autoComplete="family-name" value={form.lastName} onChange={set('lastName')} className={field} />
            </div>
            <div>
              <label className={label} htmlFor="pq-email">
                Email
              </label>
              <input id="pq-email" type="email" autoComplete="email" value={form.email} onChange={set('email')} className={field} />
            </div>
            <div>
              <label className={label} htmlFor="pq-phone">
                Mobile phone
              </label>
              <input id="pq-phone" type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} className={field} />
            </div>
            <div>
              <label className={label} htmlFor="pq-price">
                Price range you're shopping
              </label>
              <input id="pq-price" inputMode="numeric" placeholder="$400,000" value={form.purchasePrice} onChange={set('purchasePrice')} className={field} />
            </div>
            <div>
              <label className={label} htmlFor="pq-down">
                Down payment you have
              </label>
              <input id="pq-down" inputMode="numeric" placeholder="$20,000" value={form.downPayment} onChange={set('downPayment')} className={field} />
            </div>
            <div>
              <label className={label} htmlFor="pq-credit">
                Credit score, about
              </label>
              <select id="pq-credit" value={form.creditRange} onChange={set('creditRange')} className={field}>
                <option value="">Pick one</option>
                {CREDIT_RANGES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={label} htmlFor="pq-when">
                When do you want to buy?
              </label>
              <select id="pq-when" value={form.timeline} onChange={set('timeline')} className={field}>
                <option value="">Pick one</option>
                {TIMELINES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <YesNo id="pq-first-time" text="First-time home buyer?" value={firstTimeBuyer} onChange={setFirstTime} />
            <YesNo id="pq-va" text="Served in the military (VA)?" value={vaEligible} onChange={setVa} />
          </div>
          <div>
            <label className={label} htmlFor="pq-note">
              Anything else we should know?
            </label>
            <textarea id="pq-note" rows={3} maxLength={1000} value={form.note} onChange={set('note')} className={`${field} h-auto py-2`} />
          </div>
          {/* Only robots fill this in. */}
          <input tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={set('website')} className="absolute -left-[9999px] h-0 w-0 opacity-0" name="website" />
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={textsOk} onChange={(e) => setTextsOk(e.target.checked)} className="mt-1 size-4" />
            <span className="text-[#5F6368]">You may text me about my home loan at the number above. Message and data rates may apply. Reply STOP to opt out.</span>
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className="h-12 w-full rounded-lg bg-primary text-base font-semibold text-white disabled:opacity-60">
            {busy ? 'Sending…' : 'Send to ' + loFirst}
          </button>
          <p className="text-xs text-[#5F6368]">
            By sending this, you agree that {page.company.name ?? 'MPS Mortgage LLC'} may contact you about a home loan and share your loan's progress with {page.partner.name}.
          </p>
        </form>
      )}
    </Frame>
  )
}
