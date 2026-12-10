// The dashboard's right-side drawers (Connor, 2026-12-01): a website lead's
// whole submission, and a drafted message with everything needed to decide it.
import type * as React from 'react'
import { useState } from 'react'
import { Link } from 'react-router'
import { AlarmClockIcon, CalendarClockIcon, CheckIcon, CopyIcon, ExternalLinkIcon, MailIcon, MessageSquareIcon, PhoneIcon, SendIcon, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { confirmAction, DateInput, FormGrid, Input, TextArea } from '@/components/shared'
import { SideDrawer } from '@/components/shared/SideDrawer'
import { LeadContextBlock } from '@/components/leads/LeadFollowupParts'
import { ScheduleDialog } from '@/components/messages/ScheduleDialog'
import { FEATURES } from '@/lib/features'
import { NurtureContextBlock } from '@/components/nurture/NurtureFollowupParts'
import { AnswerGroups, OutcomeChip } from '@/components/profile/WebFormAnswers'
import { ActionEntry } from '@/components/queue/ActionEntry'
import { useActionDecision } from '@/components/queue/useActionDecision'
import { EditDialog } from '@/components/urla/parts'
import { useSnoozeFollowup } from '@/lib/api/leadFollowups'
import { useThread } from '@/lib/api/messages'
import type { FileInfo } from '@/lib/api/queue'
import type { PipelineLoan } from '@/lib/api/types'
import { answersView, formTitle, type OpenWebForm, type SubmissionOutcome } from '@/lib/api/webForms'
import { addDays } from '@/lib/closed/keyDates'
import { formatIsoDate, relativeTime, todayIso } from '@/lib/dates'
import { formatCurrency } from '@/lib/format'
import { formatPhone, phoneDigits } from '@/lib/pipeline/helpers'
import { cardAmount, stageLabelFor } from '@/lib/pipeline/pipelines'
import { purposeLabel, stageLabel } from '@/lib/pipeline/stages'
import type { DraftMessage } from '@/lib/queue/today'
import type { QueueItemForRow } from '@/lib/today/actionCenter'

const OUTCOME: Record<SubmissionOutcome, string> = {
  new_lead: 'New lead',
  existing_open_loan: 'Added to an open file',
  new_loan_existing_person: 'Returning client',
  partner_inquiry: 'Partner inquiry',
  form_update: 'More answers, same form',
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-1.5 text-xs font-semibold text-muted-foreground">{children}</h3>
}

function Facts({ facts }: { facts: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-card p-3">
      {facts.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-medium break-words">{value || '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function LeadDrawer({ form, loan, contactLabel, busy, onDone, onClose }: { form: OpenWebForm; loan: PipelineLoan | null; contactLabel: string; busy: boolean; onDone: () => void; onClose: () => void }) {
  const a = form.answers
  const partner = form.kind === 'partner'
  const raw = answersView(a, form.tracking)
  // The website sends some answers under several names: each is shown once.
  const view = { ...raw, sections: raw.sections.map((s) => ({ ...s, fields: s.fields.filter((f, i) => s.fields.findIndex((g) => g.label === f.label && g.value === f.value) === i) })) }
  const phone = phoneDigits(text(a.phone ?? a.phone_number ?? a.phoneNumber) || loan?.borrower?.phone || '')
  const email = text(a.email ?? a.email_address ?? a.emailAddress) || loan?.borrower?.email || ''
  return (
    <SideDrawer
      title={form.name}
      subtitle={`${formTitle(form.formType)} · ${relativeTime(form.receivedAt)}`}
      onClose={onClose}
      footer={
        <>
          {phone && (
            <Button asChild>
              <a href={`tel:${phone}`}>
                <PhoneIcon />
                Call
              </a>
            </Button>
          )}
          {partner && email && (
            <Button variant="outline" asChild>
              <a href={`mailto:${email}`}>
                <MailIcon />
                Email
              </a>
            </Button>
          )}
          {form.loanId && (
            <Button variant="outline" asChild>
              <Link to={`/loans/${form.loanId}?tab=messages`}>
                <MessageSquareIcon />
                Message
              </Link>
            </Button>
          )}
          {form.loanId && (
            <Button variant="outline" asChild>
              <Link to={`/loans/${form.loanId}`}>
                <ExternalLinkIcon />
                Open file
              </Link>
            </Button>
          )}
          {partner && (
            <Button variant="outline" asChild title="Website partner forms are saved as partners on their own">
              <Link to={`/partners?q=${encodeURIComponent(email || form.name)}`}>View partner</Link>
            </Button>
          )}
          <Button variant="ghost" className="ml-auto" disabled={busy} onClick={onDone}>
            <CheckIcon />
            Done
          </Button>
        </>
      }
    >
      <OutcomeChip outcome={form.outcome} label={OUTCOME[form.outcome]} />
      <Facts
        facts={[
          ['Phone', phone ? formatPhone(phone) : null],
          ['Email', email],
          ...(partner
            ? ([
                ['Company', text(a.brokerage ?? a.company ?? a.company_name ?? a.companyName)],
                ['Role', text(a.contact_type ?? a.partner_type ?? a.contactType)],
              ] as [string, string][])
            : ([
                ['Contact', contactLabel],
                ['OK to text (from the form)', view.smsOk ? 'Yes' : 'Not checked'],
                ['Purpose', loan ? purposeLabel(loan.purpose) : null],
                ['Loan officer', loan?.assignedLo?.name ?? 'Not assigned'],
              ] as [string, string | null][])),
        ]}
      />
      <AnswerGroups view={view} />
      {view.origin.length > 0 && (
        <div>
          <Heading>Where they came from</Heading>
          <Facts facts={view.origin.map((o) => [o.label, o.value])} />
        </div>
      )}
    </SideDrawer>
  )
}

/** The last few messages with this person, newest first. Reading them here doesn't mark them read. */
function History({ contactId, loanId }: { contactId: string | null; loanId: string }) {
  const thread = useThread(contactId ? [contactId] : [])
  const last = (thread.data ?? []).slice(-6).reverse()
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <Heading>Recent messages</Heading>
        <Link to={`/loans/${loanId}?tab=messages`} className="text-xs font-medium text-primary hover:underline">
          See all
        </Link>
      </div>
      {thread.isError ? (
        <p className="text-destructive">{thread.error.message}</p>
      ) : thread.isLoading ? (
        <p className="text-muted-foreground">Loading…</p>
      ) : last.length === 0 ? (
        <p className="text-muted-foreground">No texts or emails yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {last.map((m) => (
            <li key={m.id} className="px-3 py-2">
              <p className="flex justify-between gap-2 text-xs text-muted-foreground">
                <span className={cn('font-medium', m.direction === 'inbound' && 'text-primary')}>
                  {m.direction === 'inbound' ? 'They wrote' : 'We wrote'} ({m.channel === 'text' ? 'SMS' : 'email'})
                </span>
                <span>{relativeTime(m.sentAt)}</span>
              </p>
              {m.subject && <p className="font-medium">{m.subject}</p>}
              <p className="line-clamp-3 break-words whitespace-pre-line">{m.body}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function SnoozeDialog({ itemId, onDone, onClose }: { itemId: string; onDone: () => void; onClose: () => void }) {
  const snooze = useSnoozeFollowup()
  const [until, setUntil] = useState<string | null>(() => addDays(todayIso(), 1))
  const save = () => {
    if (!until || until <= todayIso()) return toast.error('Pick a day after today.')
    snooze.mutate(
      { id: itemId, until },
      {
        onSuccess: () => {
          toast.success(`Snoozed until ${formatIsoDate(until)}`)
          onDone()
        },
        onError: (e) => toast.error(e.message),
      },
    )
  }
  return (
    <EditDialog title="Snooze this" open onOpenChange={(o) => !o && onClose()} onSubmit={save} saving={snooze.isPending} submitLabel="Snooze">
      <FormGrid>
        <DateInput label="Show it again on" value={until} onChange={setUntil} span={3} />
      </FormGrid>
    </EditDialog>
  )
}

export function ItemDrawer({ item, file, loan, onClose }: { item: QueueItemForRow; file: FileInfo; loan: PipelineLoan | null; onClose: () => void }) {
  const d = useActionDecision(item, file, onClose)
  const [edited, setEdited] = useState<DraftMessage | null>(d.draft)
  const [scheduling, setScheduling] = useState(false)
  const [snoozing, setSnoozing] = useState(false)
  // Between the click and the answer (the checks before a send count too).
  const [working, setWorking] = useState(false)
  const busy = working || d.decide.isPending || d.send.isPending || d.schedule.isPending
  const dirty = !!d.draft && JSON.stringify(edited) !== JSON.stringify(d.draft)
  const close = async () => {
    // Closing midway would leave a sent message still waiting in the list.
    if (busy) return
    if (dirty && !(await confirmAction('Close without keeping your edits? The draft stays as it was.', { confirmLabel: 'Close' }))) return
    onClose()
  }
  const run = async (what: () => Promise<unknown>) => {
    setWorking(true)
    try {
      await what()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setWorking(false)
    }
  }
  const snoozeButton = (
    <Button variant="outline" disabled={busy} onClick={() => setSnoozing(true)}>
      <AlarmClockIcon />
      Snooze
    </Button>
  )
  const viewButton = (
    <Button variant="outline" asChild>
      <Link to={`/loans/${item.loanId}`}>
        <ExternalLinkIcon />
        View lead
      </Link>
    </Button>
  )
  const snoozeDialog = snoozing && <SnoozeDialog itemId={item.id} onDone={onClose} onClose={() => setSnoozing(false)} />
  const facts = loan && (
    <Facts
      facts={[
        ['Stage', stageLabelFor(loan.stage, loan.purpose, stageLabel(loan.stage))],
        ['Purpose', purposeLabel(loan.purpose)],
        ['Amount', cardAmount(loan) !== null ? formatCurrency(cardAmount(loan)) : null],
        ['Loan officer', loan.assignedLo?.name ?? 'Not assigned'],
        ['Phone', loan.borrower?.phone ? formatPhone(loan.borrower.phone) : null],
        ['Email', loan.borrower?.email],
      ]}
    />
  )
  const due = item.dueOn ? `Due ${formatIsoDate(item.dueOn)}` : `Drafted ${relativeTime(item.createdAt)}`

  // A suggested task or a review: its usual card, buttons and all.
  if (!d.draft || !edited)
    return (
      <SideDrawer title={item.borrowerName} subtitle={due} onClose={() => void close()} footer={<>{snoozeButton}{viewButton}</>}>
        <ActionEntry item={item} file={file} onDecided={onClose} />
        {facts}
        {snoozeDialog}
      </SideDrawer>
    )

  const email = edited.channel === 'email'
  const empty = !edited.body.trim()
  return (
    <SideDrawer
      wide
      title={item.borrowerName}
      subtitle={`${email ? 'Email' : 'SMS'} · ${due}`}
      onClose={() => void close()}
      footer={
        d.waiting ? (
          <>
            <p className="w-full text-xs text-muted-foreground">Waiting for the loan officer to approve.</p>
            {viewButton}
          </>
        ) : (
          <>
            {d.canSend ? (
              <>
                <Button disabled={busy || d.roleLoading || empty} onClick={() => void run(() => d.sendDraft(edited))}>
                  <SendIcon />
                  {d.send.isPending ? 'Sending…' : email ? 'Send email' : 'Send text'}
                </Button>
                <Button variant="outline" disabled={busy || d.roleLoading || empty} onClick={() => setScheduling(true)} title="Approve it now and send it at a time you pick">
                  <CalendarClockIcon />
                  Schedule
                </Button>
              </>
            ) : (
              <Button disabled={busy || d.roleLoading || empty} onClick={() => void run(() => d.approveDraft(edited))} title="Copies it to send from your phone or email">
                <CopyIcon />
                Approve and copy
              </Button>
            )}
            {snoozeButton}
            <Button variant="outline" disabled={busy} onClick={d.dismiss}>
              <XIcon />
              Dismiss
            </Button>
            {viewButton}
            {d.canSend && (
              <Button variant="ghost" disabled={busy || empty} onClick={() => void run(() => d.approveDraft(edited))} title="Copy it to send from your phone or email instead">
                <CopyIcon />
                Copy instead
              </Button>
            )}
          </>
        )
      }
    >
      <div>
        <Heading>Why this was drafted</Heading>
        {d.lead ? <LeadContextBlock itemId={item.id} lead={d.lead} /> : d.nurture ? <NurtureContextBlock itemId={item.id} nurture={d.nurture} /> : <p>{item.title}</p>}
        {item.sources.map((s, i) => (
          <p key={i} className="text-xs text-muted-foreground">
            {s.label}: "{s.quote}"
          </p>
        ))}
      </div>
      <div className="space-y-2">
        <Heading>Message</Heading>
        <fieldset disabled={d.waiting || busy} className="space-y-2">
          <Input label="To" value={edited.to} onChange={(to) => setEdited({ ...edited, to })} />
          {email && <Input label="Subject" value={edited.subject ?? ''} onChange={(subject) => setEdited({ ...edited, subject })} />}
          <TextArea label={email ? 'Email' : 'Text'} value={edited.body} onChange={(body) => setEdited({ ...edited, body })} rows={email ? 12 : 5} />
        </fieldset>
        {(item.payload as { template?: unknown }).template === true && <p className="text-xs text-amber-800">Started from a template, not finished. Write the rest before you send.</p>}
        {!d.canSend && !d.waiting && <p className="text-xs text-muted-foreground">{!FEATURES.ghl ? "Copy it and send it from your CRM. MPS-HQ doesn't send messages." : d.sendTo ? 'GoHighLevel is not ready, so copy it to send yourself.' : "This draft isn't tied to a contact, so copy it to send yourself."}</p>}
      </div>
      {facts}
      <History contactId={d.sendTo ?? file.contactId} loanId={item.loanId} />
      {scheduling && <ScheduleDialog what={email ? 'this email' : 'this text'} busy={busy} onClose={() => setScheduling(false)} onSchedule={(at) => void run(() => d.scheduleDraft(edited, at))} />}
      {snoozeDialog}
    </SideDrawer>
  )
}
