import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { DocumentRequest } from '@/lib/api/documentRules'
import { fetchApplication, useApplication, useSaveRow } from '@/lib/api/urla'
import { todayIso } from '@/lib/dates'
import { planInfoAnswers, type InfoPlan } from '@/lib/urla/infoAnswers'
import { showAnswer } from '../../../supabase/functions/document-upload/info'

/**
 * Under an info request: what was asked, then the borrower's answers
 * (Borrower-reported, never checked). "Add to the 1003" shows what each
 * ready-made answer adds or replaces first, and writes only on the click.
 */
export function InfoAnswersBox({ request, loanId, organizationId }: { request: DocumentRequest; loanId: string; organizationId: string }) {
  const app = useApplication(loanId)
  const [reviewing, setReviewing] = useState(false)
  const questions = request.questions ?? []
  const a = request.answers
  if (!a)
    return (
      <p className="text-xs text-muted-foreground">
        Asks: {questions.map((x) => x.label).join(' · ')}
      </p>
    )
  const answeredOn = request.answeredAt ? todayIso(new Date(request.answeredAt)) : todayIso()
  const plan = app.data ? planInfoAnswers(app.data, questions, a, answeredOn) : null
  return (
    <div className="mt-1 rounded-md border bg-card p-2 text-xs">
      <p className="font-medium text-amber-800">
        Borrower-reported · {a.name || 'Borrower'} · {new Date(request.answeredAt ?? Date.now()).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
      </p>
      <dl className="mt-1 grid gap-x-4 gap-y-0.5 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        {questions.map((x) => (
          <div key={x.id} className="contents">
            <dt className="text-muted-foreground">{x.label}</dt>
            <dd className="font-medium break-words whitespace-pre-wrap">{showAnswer(x, a.values[x.id])}</dd>
          </div>
        ))}
      </dl>
      {plan && (plan.changes.length > 0 || plan.notes.length > 0 || plan.matches) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          {plan.changes.length > 0 ? (
            <Button size="xs" variant="outline" onClick={() => setReviewing(true)}>
              Add to the 1003…
            </Button>
          ) : (
            plan.matches && !plan.notes.length && <span className="text-emerald-700">The 1003 already shows this.</span>
          )}
          {plan.changes.length === 0 && plan.notes.map((n) => (
            <span key={n} className="text-muted-foreground">
              {n}
            </span>
          ))}
        </div>
      )}
      {reviewing && plan && <AddDialog loanId={loanId} organizationId={organizationId} who={a.by} name={a.name} plan={plan} rebuild={async () => planInfoAnswers(await fetchApplication(loanId), questions, a, answeredOn)} onClose={() => setReviewing(false)} />}
    </div>
  )
}

function AddDialog({ loanId, organizationId, who, name, plan, rebuild, onClose }: { loanId: string; organizationId: string; who: string; name: string; plan: InfoPlan; rebuild: () => Promise<InfoPlan>; onClose: () => void }) {
  // What was on screen when it opened; the live plan changes as rows save.
  const [shown, setShown] = useState(plan)
  const [busy, setBusy] = useState(false)
  const save = {
    contact_addresses: useSaveRow(loanId, organizationId, 'contact_addresses'),
    employments: useSaveRow(loanId, organizationId, 'employments'),
    assets: useSaveRow(loanId, organizationId, 'assets'),
    liabilities: useSaveRow(loanId, organizationId, 'liabilities'),
  }
  const add = async () => {
    setBusy(true)
    try {
      // The 1003 may have changed since this opened: never write over something not shown here.
      const now = await rebuild()
      if (JSON.stringify(now) !== JSON.stringify(shown)) {
        setShown(now)
        toast.info('The 1003 just changed. Check these again.')
        if (!now.changes.length) onClose()
        return
      }
      for (const c of shown.changes) await save[c.table].mutateAsync({ ...c.values, ...(c.id ? { id: c.id } : {}), ...(c.id ? {} : { contactId: who }) } as { id?: string; contactId: string })
      toast.success('Added to the 1003')
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add to the 1003</DialogTitle>
          <DialogDescription>What {name || 'the borrower'} typed, and what it replaces. Nothing is checked against a document.</DialogDescription>
        </DialogHeader>
        {shown.changes.map((c) => (
          <section key={`${c.topic}-${c.id}`}>
            <h3 className="text-sm font-semibold">{c.title}</h3>
            <table className="mt-1 w-full text-sm">
              <tbody>
                {c.lines.map((l) => (
                  <tr key={l.label} className="border-t">
                    <td className="py-1 pr-3 text-muted-foreground">{l.label}</td>
                    <td className="py-1 pr-3">{l.from ? <span className="text-muted-foreground line-through">{l.from}</span> : <span className="text-muted-foreground">blank</span>}</td>
                    <td className="py-1 font-medium">{l.to}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
        {shown.notes.map((n) => (
          <p key={n} className="text-xs text-amber-800">
            {n}
          </p>
        ))}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void add()} disabled={busy || !shown.changes.length}>
            {busy ? 'Saving…' : 'Add to the 1003'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
