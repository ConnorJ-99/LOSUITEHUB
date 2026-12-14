// Deciding one Action Queue item: send, schedule, copy, approve a task or
// dismiss, with every check. Used by the file's queue (ActionEntry) and the
// dashboard's drawer, so both follow the same steps. Nothing sends without a
// click and a confirm.
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { confirmAction } from '@/components/shared'
import { keys } from '@/lib/api/client'
import { FEATURES } from '@/lib/features'
import { useGhlStatus } from '@/lib/api/ghl'
import { stillALead } from '@/lib/api/leadFollowups'
import { stillInNurture } from '@/lib/api/nurtureFollowups'
import { useScheduleMessage, useSendMessage } from '@/lib/api/messages'
import { useFileRoleOnly } from '@/lib/api/fileRole'
import { stillWaiting, useDecideAction, type FileInfo } from '@/lib/api/queue'
import { fillLink, missingLink, readLeadContext, readLinkToken } from '@/lib/leads/followups'
import { scheduleLabel } from '@/lib/messaging/schedule'
import { readNurtureContext } from '@/lib/nurture/followups'
import { draftContactId } from '@/lib/queue/drafts'
import { approvalNote, decisionFor, readDraft, readReviewLink, readTask, type ActionItem, type DraftMessage, type TaskSuggestion } from '@/lib/queue/today'
import { siteOrigin } from '@/lib/siteUrl'

/** The documents a drafted email carries (payload.documentIds). */
function draftDocumentIds(payload: unknown): string[] {
  const ids = (payload as { documentIds?: unknown } | null)?.documentIds
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : []
}

/** Copies text to the clipboard; false if the browser blocks it. */
async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** `onDone` runs once the item is decided (or turned out to be decided already). */
export function useActionDecision(item: ActionItem, file: FileInfo, onDone: () => void) {
  const queryClient = useQueryClient()
  const decide = useDecideAction()
  // Lead follow-ups (Connor, 2026-11-16) carry the file's context and "{link}" for the borrower's portal link.
  const lead = readLeadContext(item.payload)
  // Nurture check-ins (Connor, 2026-11-16) carry the plan's milestone.
  const nurture = readNurtureContext(item.payload)
  const read = item.kind === 'draft_message' ? readDraft(item.payload) : null
  const draft = read && lead ? { ...read, body: fillLink(read.body, readLinkToken(item.payload), siteOrigin()) } : read
  const task = item.kind === 'task_suggestion' ? readTask(item.payload) : null
  const review = readReviewLink(item.kind, item.payload)
  const ghl = useGhlStatus()
  const send = useSendMessage()
  const schedule = useScheduleMessage()
  // One key per draft: a double click or retry reuses it, so it can't go twice.
  const [sendKey, setSendKey] = useState(() => `queue:${item.id}`)

  const approveDraft = async (final: DraftMessage) => {
    const text = final.channel === 'email' && final.subject ? `Subject: ${final.subject}\n\n${final.body}` : final.body
    const copied = await copy(text)
    decide.mutate(
      { item, file, status: decisionFor(draft, final), payload: final, note: { kind: final.channel, body: approvalNote(final) } },
      {
        onSuccess: () => {
          toast.success(copied ? FEATURES.ghl ? 'Copied. Paste it into your phone or email to send.' : 'Copied. Paste it into your CRM to send.' : 'Approved and saved to notes (copy it from the note).')
          onDone()
        },
        onError: (e) => toast.error(e.message),
      },
    )
  }
  // Drafts that know who they're for can go out through GHL, with every server check (consent, hours, test mode, the LO's number).
  const sendTo = draft ? draftContactId(item.payload) : null
  // A processor's email draft can carry documents (Connor, 2026-11-16); they go with it, by email only.
  const draftDocs = draft?.channel === 'email' ? draftDocumentIds(item.payload) : []
  // A file's processor sees its drafts but the loan officer approves them (Connor, 2026-11-16).
  const myRole = useFileRoleOnly(file.loanId)
  const waiting = item.kind === 'draft_message' && (myRole.data === 'processor' || myRole.data === 'loa')
  // GHL is off (LOS cleanup, 2026-12-10): every draft is Approve and copy; Connor sends it from his CRM.
  const canSend = FEATURES.ghl && !!sendTo && ghl.data?.ready === true
  const gone = async () => {
    try {
      if (await stillWaiting(item.id)) return false
    } catch (e) {
      toast.error((e as Error).message)
      return true
    }
    toast.error('This draft was already handled, so nothing was sent.')
    queryClient.invalidateQueries({ queryKey: keys.today })
    queryClient.invalidateQueries({ queryKey: keys.queue(file.loanId) })
    onDone()
    return true
  }
  const sendDraft = async (final: DraftMessage) => {
    if (!sendTo) return
    if (final.channel === 'email' && !final.subject?.trim()) return toast.error('An email needs a subject. Edit it first.')
    if (lead) {
      if (missingLink(final.body)) return toast.error('The portal link is missing. Edit the message first.')
      // Re-checked before it goes: a file that is no longer a lead gets no lead follow-up.
      if (!(await stillALead(file.loanId))) {
        decide.mutate({ item, file, status: 'dismissed' }, { onSuccess: onDone })
        return toast.error('This file is no longer a lead, so the follow-up was dismissed.')
      }
    }
    if (nurture && !(await stillInNurture(file.loanId))) {
      decide.mutate({ item, file, status: 'dismissed' }, { onSuccess: onDone })
      return toast.error('This file is no longer in Nurture, so the check-in was dismissed.')
    }
    const what = final.channel === 'text' ? 'this text' : 'this email'
    if (!(await confirmAction(`Send ${what} to ${final.to || file.borrowerName}? It goes out through GHL.`, { confirmLabel: final.channel === 'text' ? 'Send text' : 'Send email' }))) return
    if (await gone()) return
    send.mutate(
      { contactId: sendTo, loanId: file.loanId, channel: final.channel, body: final.body, subject: final.channel === 'email' ? final.subject : null, idempotencyKey: sendKey, documentIds: draftDocs },
      {
        onSuccess: (r) => {
          if (r.alreadySent && r.error) return toast.error(`That message already failed: ${r.error}`)
          decide.mutate(
            { item, file, status: decisionFor(draft, final), payload: final },
            { onSuccess: onDone, onError: (e) => toast.error(e.message) },
          )
          toast.success(r.alreadySent ? 'That message was already sent.' : `${final.channel === 'text' ? 'Text' : 'Email'} sent`)
        },
        // GHL refused it, so another try needs a new key; a blocked send (consent, hours) keeps the draft waiting.
        onError: (e) => {
          toast.error(e.message)
          if (/GHL didn't send it/.test(e.message)) setSendKey(crypto.randomUUID())
        },
      },
    )
  }
  // Schedule: approve it now (in your name), the timer sends it then; the draft leaves the queue and shows under Scheduled.
  const scheduleDraft = async (final: DraftMessage, sendAt: Date) => {
    if (!sendTo) return
    if (final.channel === 'email' && !final.subject?.trim()) return toast.error('An email needs a subject. Edit it first.')
    if (await gone()) return
    schedule.mutate(
      { contactId: sendTo, loanId: file.loanId, channel: final.channel, body: final.body, subject: final.channel === 'email' ? final.subject : null, idempotencyKey: `${sendKey}:at:${sendAt.toISOString()}`, sendAt, documentIds: draftDocs },
      {
        onSuccess: () => {
          decide.mutate({ item, file, status: decisionFor(draft, final), payload: final }, { onError: (e) => toast.error(e.message) })
          toast.success(`Scheduled for ${scheduleLabel(sendAt)}`)
          onDone()
        },
        onError: (e) => toast.error(e.message),
      },
    )
  }
  const approveTask = (final: TaskSuggestion) =>
    decide.mutate(
      { item, file, status: decisionFor(task, final), payload: final, task: final },
      {
        onSuccess: () => {
          toast.success('Task added')
          onDone()
        },
        onError: (e) => toast.error(e.message),
      },
    )
  const dismiss = () => decide.mutate({ item, file, status: 'dismissed' }, { onSuccess: () => (toast.success('Dismissed'), onDone()), onError: (e) => toast.error(e.message) })

  return { decide, send, schedule, lead, nurture, draft, task, review, sendTo, canSend, waiting, roleLoading: item.kind === 'draft_message' && myRole.isLoading, approveDraft, sendDraft, scheduleDraft, approveTask, dismiss }
}
