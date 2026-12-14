import { describe, expect, it } from 'vitest'
import { hiddenDraft, type DraftOrigin } from './hidden'

const off = { inbox: false, clientDrafts: false, nurtureAutomation: false, reviewRequests: false, applicationThanks: false, pages: false, webLeads: false, messageDrafts: true, intakeInterview: true }
const on = { inbox: true, clientDrafts: true, nurtureAutomation: true, reviewRequests: true, applicationThanks: true, pages: true, webLeads: true, messageDrafts: true, intakeInterview: true }
const d = (sourceKey: string | null, source: string | null = null, title = 'A draft'): DraftOrigin => ({ sourceKey, source, title })

describe('hiddenDraft (LOS cleanup)', () => {
  it('hides CRM drafts when their switches are off', () => {
    expect(hiddenDraft(d('reply:abc:1', 'reply'), off)).toBe(true)
    expect(hiddenDraft(d('keydate:birthday:x:2026'), off)).toBe(true)
    expect(hiddenDraft(d('lead-followup:l:new:2026-12-10', 'lead_followup'), off)).toBe(true)
    expect(hiddenDraft(d(null, null, 'Follow-up text to Jane'), off)).toBe(true)
    expect(hiddenDraft(d('nurture:m1:check_in', 'nurture_milestone'), off)).toBe(true)
    expect(hiddenDraft(d('review:loan1'), off)).toBe(true)
    expect(hiddenDraft(d('review-followup:loan1'), off)).toBe(true)
    expect(hiddenDraft(d('application:app1:text'), off)).toBe(true)
    expect(hiddenDraft(d('page:sub1:email'), off)).toBe(true)
    expect(hiddenDraft(d('openhouse-thanks:sub1'), off)).toBe(true)
    expect(hiddenDraft(d('page-link:link1'), off)).toBe(true)
    expect(hiddenDraft(d(null, null, 'First text to Jane (new web lead)'), off)).toBe(true)
    expect(hiddenDraft(d(null, null, 'First email to Marie Clairy (new web lead)'), off)).toBe(true)
  })

  it('always keeps loan-work drafts', () => {
    expect(hiddenDraft(d('conditions:loan1:2026-12-10'), off)).toBe(false)
    expect(hiddenDraft(d('portal-ready:req1:text'), off)).toBe(false)
    expect(hiddenDraft(d(null, null, 'Document request: Jane Garza'), off)).toBe(false)
    expect(hiddenDraft(d(null, null, 'Please sign: Jane Garza'), off)).toBe(false)
    expect(hiddenDraft(d(null, null, 'Application link: Jane Garza'), off)).toBe(false)
    expect(hiddenDraft(d(null, 'processor_draft', 'Sam drafted a text to Jane'), off)).toBe(false)
  })

  it('hides every drafted message, but not tasks or reviews, when message drafts are off', () => {
    const quiet = { ...on, messageDrafts: false }
    expect(hiddenDraft({ ...d('conditions:loan1:2026-12-10'), kind: 'draft_message' }, quiet)).toBe(true)
    expect(hiddenDraft({ ...d(null, 'processor_draft'), kind: 'draft_message' }, quiet)).toBe(true)
    expect(hiddenDraft({ ...d('stage-request:l:processing:2026-12-13', 'stage_request'), kind: 'task_suggestion' }, quiet)).toBe(false)
    expect(hiddenDraft({ ...d('loa-lead:l', 'loa_lead'), kind: 'task_suggestion' }, quiet)).toBe(false)
    expect(hiddenDraft({ ...d(null), kind: 'field_update' }, quiet)).toBe(false)
  })

  it('hides "Intake ready" when the intake interview is off', () => {
    const ready = { ...d('intake:i:1', 'intake'), kind: 'task_suggestion' }
    expect(hiddenDraft(ready, { ...on, intakeInterview: false })).toBe(true)
    expect(hiddenDraft(ready, on)).toBe(false)
  })

  it('shows everything when the switches are on', () => {
    for (const x of [d('reply:a', 'reply'), d('keydate:x'), d('nurture:m:due'), d('review:l'), d('application:a:email'), d('page:s:text')]) expect(hiddenDraft(x, on)).toBe(false)
  })
})
