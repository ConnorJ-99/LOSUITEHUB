// LOS cleanup (Connor, 2026-12-10): MPS-HQ is the LOS/POS, and a separate CRM
// handles leads, nurture and client-relationship messages. Drafts made by a
// switched-off feature stay in the database untouched; they just aren't listed
// on the Pipeline's Tasks or a file's Action Queue. With messageDrafts off
// (2026-12-13) no drafted message shows at all, only suggested tasks, stage
// requests and things to review. With it on, loan-work drafts (upload links, condition
// reminders, sign requests, contract and call-notes reviews, the application
// link, processor drafts) always show. Pure, tested in hidden.test.ts.
import { FEATURES } from '@/lib/features'

export interface DraftOrigin {
  /** action_items.source_key: what made it, e.g. "keydate:…", "review:…", "application:…:text". */
  sourceKey: string | null
  /** action_items.source: "reply", "lead_followup", "nurture_milestone", "processor_draft"… */
  source: string | null
  title: string
  /** action_items.kind: "draft_message", "task_suggestion" or "field_update". */
  kind?: string
}

type Switches = Record<'inbox' | 'clientDrafts' | 'nurtureAutomation' | 'reviewRequests' | 'applicationThanks' | 'pages' | 'webLeads' | 'messageDrafts' | 'intakeInterview', boolean>

const starts = (key: string | null, ...prefixes: string[]) => !!key && prefixes.some((p) => key.startsWith(p))

/** True when the feature that made this queue item is switched off. */
export function hiddenDraft(o: DraftOrigin, f: Switches = FEATURES): boolean {
  // Any message written for someone, from any feature.
  if (!f.messageDrafts && o.kind === 'draft_message') return true
  // "Intake ready", which opens the intake interview.
  if (!f.intakeInterview && o.source === 'intake') return true
  // Reply drafts to client texts (the Inbox).
  if (!f.inbox && (o.source === 'reply' || starts(o.sourceKey, 'reply:'))) return true
  // Closed-client key dates, lead follow-ups and the follow-up agent ("Follow-up text to Jane").
  if (!f.clientDrafts && (starts(o.sourceKey, 'keydate:', 'lead-followup:') || o.source === 'lead_followup' || (!o.sourceKey && /^Follow-up (text|email) to /.test(o.title)))) return true
  if (!f.nurtureAutomation && (o.source === 'nurture_milestone' || starts(o.sourceKey, 'nurture:'))) return true
  if (!f.reviewRequests && starts(o.sourceKey, 'review:', 'review-followup:')) return true
  // The "thank you for applying" text and email (apply function: application:<id>:<channel>).
  if (!f.applicationThanks && !!o.sourceKey && /^application:[^:]+:(text|email)$/.test(o.sourceKey)) return true
  // Page follow-ups, open-house thank-yous and "Draft an email with it" form links.
  if (!f.pages && starts(o.sourceKey, 'page:', 'openhouse-thanks:', 'page-link:')) return true
  // First texts and emails to website leads. The repo's lead-intake stopped making them on 2026-11-16, but the live one
  // deployed before that still does ("First text to Jane (new web lead)"), so they're hidden by title.
  if (!f.webLeads && /^First (text|email) to .+ \(new web lead\)$/.test(o.title)) return true
  return false
}
