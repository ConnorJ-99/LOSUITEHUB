// One info request on the borrower's pages (MyHome and /u/{token}): boxes to
// fill in instead of an upload button. Checked here and again on the server
// (document-upload/info.ts). Answers can be changed until they're accepted.
import { useState } from 'react'
import { CheckCircle2Icon, Loader2Icon } from 'lucide-react'
import { portalGone, type PortalCall } from '@/lib/api/documentUpload'
import { cleanAnswers, showAnswer, type InfoQuestion } from '../../supabase/functions/document-upload/info'
import { borrowerDocStatus } from '../../supabase/functions/document-upload/portal'
import type { UploadItem } from '../../supabase/functions/document-upload/rules'

const box = 'mt-1 h-11 w-full rounded-lg border border-input bg-white px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20 aria-invalid:border-destructive'
const PLACEHOLDER: Partial<Record<InfoQuestion['type'], string>> = { money: '$', phone: '(817) 555-0100', state: 'TX', zip: '75010', last4: '1234' }

export function InfoItemCard({ call, item, onChanged, onExpired }: { call: PortalCall; item: UploadItem; onChanged: () => void; onExpired: () => void }) {
  const questions = item.questions ?? []
  const answered = item.status === 'received' || item.status === 'reviewed'
  const [values, setValues] = useState<Record<string, string>>(item.answers ?? {})
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const open = !answered || editing
  const set = (id: string, v: string) => {
    setValues((s) => ({ ...s, [id]: v }))
    setProblems(({ [id]: _, ...rest }) => rest)
  }

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    const check = cleanAnswers(questions, values)
    if (!check.ok) {
      setProblems(check.problems)
      return setError('Check the answers marked above.')
    }
    setBusy(true)
    const r = await call({ action: 'answer', itemId: item.id, answers: check.values })
    setBusy(false)
    if (portalGone(r.status)) return onExpired()
    if (r.status !== 200) {
      setProblems(r.body.problems ?? {})
      return setError(r.body.error ?? 'Your answers could not be saved. Try again.')
    }
    setEditing(false)
    onChanged()
  }

  const field = (x: InfoQuestion) => {
    const id = `${item.id}-${x.id}`
    const bad = problems[x.id]
    const v = values[x.id] ?? ''
    const choices = x.type === 'yes_no' ? [{ v: 'yes', l: 'Yes' }, { v: 'no', l: 'No' }] : null
    return (
      <div key={x.id}>
        <label htmlFor={choices ? undefined : id} id={`${id}-l`} className="block text-sm font-medium">
          {x.label}
          {!x.required && <span className="font-normal text-muted-foreground"> (optional)</span>}
        </label>
        {choices ? (
          <div role="group" aria-labelledby={`${id}-l`} className="mt-1 flex gap-2">
            {choices.map((c) => (
              <button key={c.v} type="button" aria-pressed={v === c.v} onClick={() => set(x.id, v === c.v && !x.required ? '' : c.v)} className={`h-11 flex-1 rounded-lg border text-sm font-medium ${v === c.v ? 'border-primary bg-primary text-white' : 'bg-white'}`}>
                {c.l}
              </button>
            ))}
          </div>
        ) : x.type === 'choice' ? (
          <select id={id} value={v} aria-invalid={!!bad} onChange={(e) => set(x.id, e.target.value)} className={box}>
            <option value="">Pick one</option>
            {(x.options ?? []).map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        ) : x.type === 'text' && !x.field ? (
          <textarea id={id} rows={2} value={v} maxLength={2000} aria-invalid={!!bad} onChange={(e) => set(x.id, e.target.value)} className={`${box} field-sizing-content h-auto min-h-11 py-2.5`} />
        ) : (
          <input
            id={id}
            type={x.type === 'date' ? 'date' : x.type === 'phone' ? 'tel' : 'text'}
            inputMode={x.type === 'money' ? 'decimal' : x.type === 'zip' || x.type === 'last4' ? 'numeric' : undefined}
            maxLength={x.type === 'last4' ? 4 : x.type === 'state' ? 2 : x.type === 'zip' ? 10 : 300}
            placeholder={PLACEHOLDER[x.type]}
            value={v}
            aria-invalid={!!bad}
            onChange={(e) => set(x.id, e.target.value)}
            className={box}
          />
        )}
        {bad && <p className="mt-1 text-sm text-destructive">{bad}</p>}
      </div>
    )
  }

  const attention = item.status === 'rejected'
  return (
    <article className={`rounded-xl border-2 bg-white p-4 shadow-soft ${attention ? 'border-red-300' : answered ? 'border-emerald-200' : 'border-transparent ring-1 ring-border'}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{item.label}</h2>
          {item.instructions && <p className="mt-0.5 text-sm text-muted-foreground">{item.instructions}</p>}
          {item.dueOn && !answered && <p className="mt-0.5 text-xs text-muted-foreground">Needed by {new Date(`${item.dueOn}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</p>}
        </div>
        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${answered ? 'bg-emerald-50 text-emerald-700' : attention ? 'bg-red-50 text-red-700' : 'bg-muted text-muted-foreground'}`}>
          {answered && <CheckCircle2Icon className="size-3.5" />}
          {borrowerDocStatus(item.status)}
        </span>
      </div>
      {attention && item.rejectReason && <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{item.rejectReason}</p>}
      {open ? (
        <form onSubmit={(e) => void send(e)} noValidate className="mt-3 space-y-3">
          {questions.map(field)}
          <p className="text-xs text-muted-foreground">Please don't include Social Security numbers or full account numbers.</p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <button type="submit" disabled={busy} className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary text-sm font-semibold text-white disabled:opacity-60">
            {busy && <Loader2Icon className="size-4 animate-spin" />}
            {busy ? 'Saving…' : answered || attention ? 'Save my answers' : 'Send my answers'}
          </button>
          {editing && (
            <button type="button" className="w-full text-sm font-medium text-primary" onClick={() => (setEditing(false), setValues(item.answers ?? {}), setProblems({}), setError(null))}>
              Cancel
            </button>
          )}
        </form>
      ) : item.answers ? (
        <>
          <dl className="mt-2 space-y-1 text-sm">
            {questions.filter((x) => item.answers![x.id]).map((x) => (
              <div key={x.id} className="flex flex-wrap justify-between gap-x-4">
                <dt className="text-muted-foreground">{x.label}</dt>
                <dd className="font-medium break-words">{showAnswer(x, item.answers![x.id])}</dd>
              </div>
            ))}
          </dl>
          {item.status === 'received' && (
            <button type="button" onClick={() => (setValues(item.answers ?? {}), setEditing(true))} className="mt-3 h-11 w-full rounded-lg border bg-white text-sm font-semibold">
              Change my answers
            </button>
          )}
        </>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">Already answered. Nothing more is needed here.</p>
      )}
    </article>
  )
}
