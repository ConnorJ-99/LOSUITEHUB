// The three parts of MyHome borrowers see by default (Connor, 2026-12-14):
// Properties, Pre-approval letters and Loan estimates. Read only: each letter
// or estimate opens or downloads as a PDF through a one-minute link.
import { useState } from 'react'
import { DownloadIcon, FileTextIcon, HomeIcon } from 'lucide-react'
import { todayIso } from '@/lib/dates'
import { formatCurrency } from '@/lib/format'
import { documentUrl } from '@/lib/myhome/api'
import { cityLine, documentsFor, isExpired, propertyStatus } from '@/lib/myhome/view'
import { DOCUMENT_TITLE, type MyHomeCore, type MyHomeDocument } from '../../supabase/functions/myhome/access'

const card = 'rounded-xl border border-[#E6E4DF] bg-white'
const muted = 'text-[#5F6368]'
const shortDate = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/** Opens or downloads a PDF. `onGone` = signed out, or it isn't shared anymore. */
function useDocument(onGone: () => void) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const open = async (d: MyHomeDocument, download: boolean) => {
    // The tab opens with the tap (phones block one opened later), then gets its address.
    const tab = download ? null : window.open('', '_blank')
    if (tab) tab.opener = null
    setBusy(d.id)
    setError(null)
    const r = await documentUrl(d.id, download)
    setBusy(null)
    if (r.status === 200 && r.body.url) {
      if (tab) tab.location.href = r.body.url
      else window.location.assign(r.body.url)
      return
    }
    tab?.close()
    if (r.status === 401 || r.status === 403 || r.status === 404) return onGone()
    setError(r.body.error ?? 'The PDF could not open. Try again.')
  }
  return { busy, error, open }
}

export function SharedSections({ core, onGone }: { core: MyHomeCore; onGone: () => void }) {
  const on = (m: MyHomeCore['modules'][number]) => core.modules.includes(m)
  const letters = core.documents.filter((d) => d.kind === 'preapproval_letter')
  const estimates = core.documents.filter((d) => d.kind !== 'preapproval_letter')
  const docs = useDocument(onGone)
  return (
    <>
      {docs.error && (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {docs.error}
        </p>
      )}
      {on('properties') && (
        <Section id="properties" title="Properties" empty={core.properties.length === 0 && 'The homes for your loan will show here.'}>
          {core.properties.map((p) => {
            const tied = documentsFor(p, core.documents)
            return (
              <li key={p.id} className={`${card} p-4`}>
                <div className="flex items-start gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[#F1F0EC] text-[#3C4043]">
                    <HomeIcon className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold break-words">{p.address}</p>
                    {cityLine(p) && <p className={`text-sm ${muted}`}>{cityLine(p)}</p>}
                  </div>
                  <span className="shrink-0 rounded-full bg-[#F1F0EC] px-2.5 py-1 text-xs font-semibold text-[#3C4043]">{propertyStatus(p)}</span>
                </div>
                {p.price != null && <p className="mt-3 text-2xl font-bold tracking-tight tabular-nums">{formatCurrency(p.price)}</p>}
                {tied.length > 0 && (
                  <ul className="mt-3 divide-y divide-[#EFEEEA] border-t border-[#EFEEEA]">
                    {tied.map((d) => (
                      <li key={d.id}>
                        <button type="button" disabled={docs.busy != null} onClick={() => void docs.open(d, false)} className="flex min-h-11 w-full items-center gap-2 py-2 text-left text-sm font-medium text-primary disabled:opacity-60">
                          <FileTextIcon className="size-4 shrink-0" />
                          <span className="min-w-0 flex-1">{DOCUMENT_TITLE[d.kind]}</span>
                          <Expiry d={d} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </Section>
      )}
      {on('letters') && (
        <Section id="letters" title="Pre-approval letters" empty={letters.length === 0 && 'Your pre-approval letters will show here.'}>
          {letters.map((d) => (
            <DocumentRow key={d.id} d={d} busy={docs.busy === d.id} disabled={docs.busy != null} onOpen={docs.open} />
          ))}
        </Section>
      )}
      {on('estimates') && (
        <Section id="estimates" title="Loan estimates" empty={estimates.length === 0 && 'Estimates your loan officer shares will show here.'}>
          {estimates.map((d) => (
            <DocumentRow key={d.id} d={d} busy={docs.busy === d.id} disabled={docs.busy != null} onOpen={docs.open} />
          ))}
        </Section>
      )}
    </>
  )
}

function Section({ id, title, empty, children }: { id: string; title: string; empty: string | false; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`myhome-${id}`} className="space-y-2">
      <h2 id={`myhome-${id}`} className="text-lg font-bold tracking-tight">
        {title}
      </h2>
      {empty ? <p className={`${card} p-4 text-sm ${muted}`}>{empty}</p> : <ul className="space-y-2">{children}</ul>}
    </section>
  )
}

function Expiry({ d }: { d: MyHomeDocument }) {
  if (!d.expiresOn) return null
  return isExpired(d, todayIso()) ? (
    <span className="shrink-0 rounded-full bg-[#FCEBEA] px-2 py-0.5 text-xs font-semibold text-[#C2362F]">Expired</span>
  ) : (
    <span className={`shrink-0 text-xs ${muted}`}>Good through {shortDate(d.expiresOn)}</span>
  )
}

function DocumentRow({ d, busy, disabled, onOpen }: { d: MyHomeDocument; busy: boolean; disabled: boolean; onOpen: (d: MyHomeDocument, download: boolean) => Promise<void> }) {
  const home = [d.address, d.city].filter(Boolean).join(', ')
  return (
    <li className={`${card} p-4`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="font-semibold">{DOCUMENT_TITLE[d.kind]}</p>
        <Expiry d={d} />
      </div>
      <p className={`mt-0.5 text-sm break-words ${muted}`}>{[home, d.price != null && `Up to ${formatCurrency(d.price)}`, `Shared ${shortDate(d.sharedAt)}`].filter(Boolean).join(' · ')}</p>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={disabled} onClick={() => void onOpen(d, false)} className="h-11 flex-1 rounded-lg bg-primary text-sm font-semibold text-white disabled:opacity-60">
          {busy ? 'Opening…' : 'View PDF'}
        </button>
        <button type="button" disabled={disabled} onClick={() => void onOpen(d, true)} className="flex h-11 items-center gap-1.5 rounded-lg border border-[#E6E4DF] px-4 text-sm font-semibold disabled:opacity-60">
          <DownloadIcon className="size-4" />
          Download
        </button>
      </div>
    </li>
  )
}
