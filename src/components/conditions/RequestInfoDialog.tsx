import { useState } from 'react'
import { PlusIcon, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DateInput, Input, Select, TextArea, ToggleChip } from '@/components/shared'
import { useAskForInfo, type DocumentRequest } from '@/lib/api/documentRules'
import { useShareRecipients } from '@/lib/api/estimateShares'
import type { LoanProfile } from '@/lib/api/types'
import type { Condition } from '@/lib/loanfile/conditions'
import { INFO_READY, INFO_TOPICS, TYPED_QUESTIONS, questionsProblem, type InfoQuestion, type InfoTopic, type QuestionType } from '../../../supabase/functions/document-upload/info'
import { isConditionItem } from '../../../supabase/functions/myhome/items'

const EVERYONE = '__everyone__'
type Draft = InfoQuestion & { choices: string }
let made = 0
const newId = () => `q${++made}`
const readyQuestions = (t: InfoTopic): Draft[] => INFO_READY[t].questions.map((x) => ({ ...x, id: newId(), choices: '' }))

/**
 * Request info (Connor, 2026-11-30): the borrower types answers instead of
 * uploading. Ready-made questions (their answers can go on the 1003) or your
 * own. It goes under a condition (a new one when none is given), shows in
 * MyHome, and can go on an upload link. Nothing is sent from here.
 */
export function RequestInfoDialog({ loan, condition = null, requests = [], topic = null, contactId, onClose }: { loan: LoanProfile; condition?: Condition | null; requests?: DocumentRequest[]; topic?: InfoTopic | null; contactId: string | null; onClose: () => void }) {
  const people = useShareRecipients(loan.id)
  const ask = useAskForInfo(loan.id, loan.organizationId)
  const [label, setLabel] = useState(condition ? (condition.borrowerLabel ?? condition.body) : topic ? INFO_READY[topic].title : '')
  const [who, setWho] = useState<string | null>(contactId)
  const [how, setHow] = useState('')
  const [dueOn, setDueOn] = useState<string | null>(condition?.dueOn ?? null)
  const [list, setList] = useState<Draft[]>(() => (topic ? readyQuestions(topic) : []))
  const borrowers = people.data ?? []
  // One borrower: it's theirs. Two or more: both, unless one is picked.
  const person = who ?? (borrowers.length === 1 ? borrowers[0].contactId : null)
  const edit = (id: string, patch: Partial<Draft>) => setList((s) => s.map((x) => (x.id === id ? { ...x, ...patch } : x)))
  const has = (t: InfoTopic) => list.some((x) => x.field?.startsWith(`${t}.`))
  const toggle = (t: InfoTopic) => {
    if (has(t)) return setList((s) => s.filter((x) => !x.field?.startsWith(`${t}.`)))
    setList((s) => [...s, ...readyQuestions(t)])
    if (!label.trim()) setLabel(INFO_READY[t].title)
  }
  const questions: InfoQuestion[] = list.map(({ choices, ...x }) => ({ id: x.id, label: x.label.trim(), type: x.type, required: x.required, ...(x.type === 'choice' ? { options: x.field ? x.options : [...new Set(choices.split(',').map((o) => o.trim()).filter(Boolean))] } : {}), ...(x.field ? { field: x.field } : {}) }))
  const problem = !label.trim() ? 'Say what this is for.' : questionsProblem(questions)
  const replaces = requests.some((r) => isConditionItem(r.ruleKey) && r.status === 'requested')

  const submit = () =>
    ask.mutate(
      { contactId: person, conditionId: condition?.id ?? null, label: label.slice(0, 300), instructions: how, dueOn, questions },
      {
        onSuccess: () => {
          toast.success('Added to Docs & Conditions. It shows in MyHome; nothing was sent.')
          onClose()
        },
        onError: (e) => toast.error(e.message),
      },
    )

  return (
    <Dialog open onOpenChange={(o) => !o && !ask.isPending && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Request info</DialogTitle>
          <DialogDescription>The borrower types the answers instead of uploading. {condition ? 'It goes under this condition' : 'It gets its own condition'} and shows in MyHome right away. Nothing is sent: use Send upload link to text or email it.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="What the borrower sees" value={label} onChange={setLabel} placeholder="e.g. Current address" />
          <Select label="For" value={person ?? EVERYONE} onChange={(v) => setWho(v === EVERYONE ? null : v)} options={[...(borrowers.length === 1 ? [] : [{ value: EVERYONE, label: 'All borrowers (one answer completes it)' }]), ...borrowers.map((p) => ({ value: p.contactId, label: p.name }))]} />
          <TextArea label="Instructions (optional)" value={how} onChange={(v) => setHow(v.slice(0, 1000))} rows={2} />
          <DateInput label="Due date (optional)" value={dueOn} onChange={setDueOn} />
        </div>

        <div>
          <p className="text-sm font-medium">Ready-made questions</p>
          <p className="text-xs text-muted-foreground">Their answers can be added to the 1003 with a click.</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {INFO_TOPICS.map((t) => (
              <ToggleChip key={t} label={INFO_READY[t].label} pressed={has(t)} onChange={() => toggle(t)} />
            ))}
          </div>
        </div>

        <ol className="space-y-2">
          {list.map((x, i) => (
            <li key={x.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
              <span className="w-5 text-xs text-muted-foreground tabular-nums">{i + 1}.</span>
              {x.field ? (
                <span className="min-w-0 flex-1 text-sm">{x.label}</span>
              ) : (
                <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[minmax(0,1fr)_11rem]">
                  <Input label={`Question ${i + 1}`} hideLabel value={x.label} onChange={(v) => edit(x.id, { label: v.slice(0, 200) })} placeholder="Type your question" />
                  <select aria-label={`Type of question ${i + 1}`} value={x.type} onChange={(e) => edit(x.id, { type: e.target.value as QuestionType })} className="h-9 rounded-md border bg-card px-2 text-sm focus:border-ring focus:outline-none">
                    {TYPED_QUESTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  {x.type === 'choice' && <Input label={`Choices for question ${i + 1}`} hideLabel value={x.choices} onChange={(v) => edit(x.id, { choices: v })} placeholder="Choices, separated by commas" className="sm:col-span-2" />}
                </div>
              )}
              <ToggleChip label="Required" pressed={x.required} onChange={(on) => edit(x.id, { required: on })} />
              <Button size="icon-sm" variant="ghost" aria-label={`Remove question ${i + 1}`} onClick={() => setList((s) => s.filter((y) => y.id !== x.id))}>
                <XIcon />
              </Button>
            </li>
          ))}
        </ol>
        <div>
          <Button size="sm" variant="outline" onClick={() => setList((s) => [...s, { id: newId(), label: '', type: 'text', required: true, choices: '' }])}>
            <PlusIcon />
            Type your own question
          </Button>
        </div>

        {replaces && <p className="text-xs text-amber-800">This takes the place of the Upload button this condition shows now. Need a document too? Use Request docs.</p>}
        <DialogFooter className="items-center">
          {problem && list.length > 0 && <p className="mr-auto text-xs text-destructive">{problem}</p>}
          <Button variant="outline" onClick={onClose} disabled={ask.isPending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!!problem || ask.isPending || !people.data}>
            {ask.isPending ? 'Adding…' : 'Request info'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
