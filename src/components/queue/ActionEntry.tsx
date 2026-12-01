import { useState } from 'react'
import { useNavigate } from 'react-router'
import { CalendarClockIcon, CopyIcon, MailIcon, MessageSquareIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DateInput, FormGrid, Input, QueueItem, TextArea } from '@/components/shared'
import { EditDialog } from '@/components/urla/parts'
import { ScheduleDialog } from '@/components/messages/ScheduleDialog'
import type { FileInfo } from '@/lib/api/queue'
import { formatIsoDate } from '@/lib/dates'
import { LeadContextBlock, LeadFollowupButtons } from '@/components/leads/LeadFollowupParts'
import { NurtureContextBlock } from '@/components/nurture/NurtureFollowupParts'
import type { ActionItem, DraftMessage, TaskSuggestion } from '@/lib/queue/today'
import { useActionDecision } from './useActionDecision'

/**
 * One Action Queue item with its decision buttons. Approving a drafted
 * message copies it (for pasting into a text or email) and saves a note;
 * approving a suggested task adds the task. Nothing is ever sent from here.
 */
export function ActionEntry({ item, file, showFile, onDecided }: { item: ActionItem; file: FileInfo; showFile?: boolean; onDecided?: () => void }) {
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [scheduling, setScheduling] = useState(false)
  const { decide, send, schedule, lead, nurture, draft, task, review, sendTo, canSend, waiting, approveDraft, sendDraft, scheduleDraft, approveTask, dismiss } = useActionDecision(item, file, () => {
    setEditing(false)
    setScheduling(false)
    onDecided?.()
  })
  const [editDraft, setEditDraft] = useState<DraftMessage | null>(draft)
  const [editTask, setEditTask] = useState<TaskSuggestion | null>(task)

  const context = showFile ? file.borrowerName : item.dueOn ? `Due ${formatIsoDate(item.dueOn)}` : undefined
  const common = { title: item.title, context, confidence: item.confidence, sources: item.sources, onDismiss: dismiss, busy: decide.isPending }

  if (draft) {
    const Icon = draft.channel === 'text' ? MessageSquareIcon : MailIcon
    return (
      <>
        <QueueItem
          {...common}
          busy={common.busy || send.isPending}
          approveLabel={canSend ? (draft.channel === 'text' ? 'Send text' : 'Send email') : 'Approve and copy'}
          onApprove={() => (canSend ? sendDraft(draft) : approveDraft(draft))}
          approveDisabledReason={waiting ? 'Waiting for the loan officer to approve' : undefined}
          onDismiss={waiting ? undefined : common.onDismiss}
          onEdit={waiting ? undefined : () => setEditing(true)}
          extra={
            !waiting && (canSend || lead || nurture) && (
              <>
                {lead && <LeadFollowupButtons itemId={item.id} loanId={file.loanId} disabled={common.busy || send.isPending} />}
                {nurture && <LeadFollowupButtons itemId={item.id} loanId={file.loanId} disabled={common.busy || send.isPending} viewLabel="View file" />}
                {canSend && (
                <>
                <Button size="sm" variant="outline" onClick={() => setScheduling(true)} disabled={common.busy || send.isPending || schedule.isPending} title="Approve it now and send it at a time you pick">
                  <CalendarClockIcon />
                  Schedule…
                </Button>
                <Button size="sm" variant="outline" onClick={() => approveDraft(draft)} disabled={common.busy || send.isPending} title="Copy it to send from your phone or email instead">
                  <CopyIcon />
                  Copy instead
                </Button>
                </>
                )}
              </>
            )
          }
        >
          {lead && <LeadContextBlock itemId={item.id} lead={lead} />}
          {nurture && <NurtureContextBlock itemId={item.id} nurture={nurture} />}
          <div className="space-y-1 rounded-md bg-muted/50 p-2.5 text-sm">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Icon className="size-3.5" />
              {draft.channel === 'text' ? 'Text' : 'Email'}
              {draft.to && ` to ${draft.to}`}
            </p>
            {draft.subject && <p className="font-medium">{draft.subject}</p>}
            <p className="whitespace-pre-wrap">{draft.body}</p>
            {(item.payload as { template?: unknown }).template === true && (
              <p className="text-xs text-amber-800">Started from a template, not finished. Click Edit to write the rest before you send.</p>
            )}
          </div>
        </QueueItem>
        {scheduling && sendTo && (
          <ScheduleDialog
            what={draft.channel === 'text' ? 'this text' : 'this email'}
            busy={schedule.isPending || decide.isPending}
            onClose={() => setScheduling(false)}
            onSchedule={(sendAt) => scheduleDraft(draft, sendAt)}
          />
        )}
        {editing && editDraft && (
          <EditDialog
            title="Edit the draft"
            open
            onOpenChange={setEditing}
            onSubmit={() => (canSend ? sendDraft(editDraft) : approveDraft(editDraft))}
            saving={decide.isPending || send.isPending}
            submitLabel={canSend ? (editDraft.channel === 'text' ? 'Send text' : 'Send email') : 'Approve and copy'}
          >
            <FormGrid>
              <Input label="To" value={editDraft.to} onChange={(to) => setEditDraft({ ...editDraft, to })} span={6} />
              {editDraft.channel === 'email' && <Input label="Subject" value={editDraft.subject ?? ''} onChange={(subject) => setEditDraft({ ...editDraft, subject })} span={6} />}
              <TextArea label="Message" value={editDraft.body} onChange={(body) => setEditDraft({ ...editDraft, body })} rows={editDraft.channel === 'text' ? 4 : 10} span={6} />
            </FormGrid>
          </EditDialog>
        )}
      </>
    )
  }

  // "Intake ready" (LO Assistant step 4, Connor 2026-11-17): Review opens the intake.
  const intakeId = item.payload && typeof item.payload === 'object' ? (item.payload as { intakeId?: unknown }).intakeId : undefined
  if (task && typeof intakeId === 'string') {
    return <QueueItem {...common} approveLabel="Review intake" onApprove={() => navigate(`/loans/${file.loanId}/intake`)} />
  }

  if (task) {
    return (
      <>
        <QueueItem {...common} approveLabel="Add task" onApprove={() => approveTask(task)} onEdit={() => setEditing(true)} extra={lead && <LeadFollowupButtons itemId={item.id} loanId={file.loanId} disabled={common.busy} />}>
          {lead && <LeadContextBlock itemId={item.id} lead={lead} />}
          <p className="text-sm">
            {task.title}
            {task.dueOn && <span className="text-muted-foreground"> · due {formatIsoDate(task.dueOn)}</span>}
          </p>
        </QueueItem>
        {editing && editTask && (
          <EditDialog title="Edit the task" open onOpenChange={setEditing} onSubmit={() => approveTask(editTask)} saving={decide.isPending} submitLabel="Add task">
            <FormGrid>
              <Input label="Task" value={editTask.title} onChange={(title) => setEditTask({ ...editTask, title })} span={4} />
              <DateInput label="Due" value={editTask.dueOn} onChange={(dueOn) => setEditTask({ ...editTask, dueOn })} span={2} />
            </FormGrid>
          </EditDialog>
        )}
      </>
    )
  }

  if (review) {
    // Decided on the review screen (apply or set aside), so there's no Dismiss here.
    return <QueueItem {...common} onDismiss={undefined} approveLabel="Review" onApprove={() => navigate(`/loans/${file.loanId}?tab=${review.section}`)} />
  }

  // Other field updates arrive with call notes → pre-qual; until then they can only be dismissed.
  return <QueueItem {...common} approveDisabledReason={item.kind === 'field_update' ? 'Field updates arrive in a later phase' : "This item couldn't be read"} />
}
