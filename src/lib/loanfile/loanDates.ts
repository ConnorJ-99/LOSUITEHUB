// A file's dates in one list (Connor, 2026-12-01): the achievements reached so
// far with the day each happened, and the deadlines coming up. Dates come from
// where they already live (workflow steps, milestones, stage history, letters,
// the loan), so nothing is kept twice. Pure, tested.

import { closingDisclosureDue } from '@/lib/contract/followThrough'
import type { PipelineStage } from '@/lib/pipeline/stages'
import type { Milestone, StepResult } from './workflow'

const NOTABLE = new Set(['preapproval', 'contract', 'disclosures', 'disclosures_signed', 'appraisal', 'appraisal_received', 'title', 'submit', 'approval', 'conditions', 'ctc', 'cd', 'docs_out', 'closing', 'funded'])

/** The achievement's name. */
const REACHED: Record<string, string> = {
  preapproval: 'Pre-approved',
  contract: 'Under contract',
  disclosures: 'Disclosures sent',
  disclosures_signed: 'Disclosures signed',
  appraisal: 'Appraisal ordered',
  appraisal_received: 'Appraisal received',
  title: 'Title ordered',
  submit: 'Submitted to lender',
  approval: 'Conditionally approved',
  conditions: 'Conditions submitted',
  ctc: 'Clear to close',
  cd: 'Closing Disclosure sent',
  docs_out: 'Closing docs out',
  closing: 'Closed',
  funded: 'Funded',
}
/** The wins worth a highlight. */
const BIG = new Set(['preapproval', 'contract', 'submit', 'approval', 'ctc', 'closing', 'funded'])

const STAGES: PipelineStage[] = ['lead', 'contacted', 'pre_qualified', 'pre_approved', 'home_search', 'under_contract', 'processing', 'underwriting', 'clear_to_close', 'closed']
/** The stage a milestone moves a file to (mirrors milestone_stage() in the database). */
const MILESTONE_STAGE: Record<Milestone, PipelineStage> = {
  application: 'under_contract',
  disclosures_sent: 'under_contract',
  submitted: 'processing',
  in_underwriting: 'processing',
  approved_conditions: 'processing',
  conditions_submitted: 'processing',
  clear_to_close: 'clear_to_close',
  docs_out: 'clear_to_close',
  closed: 'closed',
  funded: 'closed',
}

/** The stage recording this milestone would move the file to, or null when it stays. */
export function movesTo(milestone: Milestone | null, stage: PipelineStage): PipelineStage | null {
  if (!milestone || stage === 'lost') return null
  const target = MILESTONE_STAGE[milestone]
  return STAGES.indexOf(stage) < STAGES.indexOf(target) ? target : null
}

/** Stages that show an achievement happened, when nobody recorded its date. */
const FROM_STAGE: Partial<Record<Milestone, PipelineStage>> = { application: 'under_contract', submitted: 'processing', clear_to_close: 'clear_to_close' }

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

export interface LoanDateFacts {
  stage: PipelineStage
  steps: StepResult[]
  milestones: { milestone: Milestone; reachedOn: string }[]
  /** Stage changes, each with its local day. */
  history: { toStage: string; on: string }[]
  /** The first pre-approval letter's date. */
  firstLetterOn: string | null
  closingDate: string | null
  fundingDate: string | null
}

export interface Achievement {
  step: StepResult
  label: string
  big: boolean
  reached: boolean
  /** Marked "not applicable" on this file. */
  skipped: boolean
  on: string | null
  /** recorded = typed or marked; stage = from a status change; letter = the first letter; loan = the closed file's own dates; none = no date. */
  source: 'recorded' | 'stage' | 'letter' | 'loan' | 'none'
  /** Something to look at, e.g. a date out of order. */
  warning: string | null
}

const isClosing = (s: StepResult) => s.key === 'closing' || s.milestone === 'closed'
const isFunding = (s: StepResult) => s.key === 'funded' || s.milestone === 'funded'
/** Closing and funding go through Mark as Closed and the closed file's own dates, never from this list. */
export const isLoanDate = (s: StepResult) => isClosing(s) || isFunding(s)

export function achievements(f: LoanDateFacts): Achievement[] {
  const milestone = (m: Milestone | null) => f.milestones.find((x) => x.milestone === m)?.reachedOn ?? null
  const rank = STAGES.indexOf(f.stage)
  const list = f.steps
    .filter((s) => NOTABLE.has(s.key) || s.milestone)
    .map((step): Achievement => {
      const base = { step, label: REACHED[step.key] ?? step.name, big: BIG.has(step.key), skipped: step.status === 'na', warning: null }
      const got = (on: string | null, source: Achievement['source']): Achievement => ({ ...base, skipped: false, reached: true, on, source })
      if (isLoanDate(step)) {
        // An open file's closing date is the plan, not an achievement.
        const on = f.stage !== 'closed' ? null : isClosing(step) ? f.closingDate : f.fundingDate
        if (on) return got(on, 'loan')
        const marked = step.doneOn ?? milestone(step.milestone)
        if (marked) return got(marked, 'recorded')
        return { ...base, reached: f.stage === 'closed' && isClosing(step), on: null, source: 'none' }
      }
      if (step.status === 'na') return { ...base, reached: false, on: null, source: 'none' }
      const recorded = step.doneOn ?? milestone(step.milestone)
      if (recorded) return got(recorded, 'recorded')
      if (step.key === 'preapproval' && f.firstLetterOn) return got(f.firstLetterOn, 'letter')
      const stage = step.milestone ? FROM_STAGE[step.milestone] : undefined
      if (stage && rank >= STAGES.indexOf(stage)) {
        const on = f.history.filter((h) => h.toStage === stage).map((h) => h.on).sort().at(-1) ?? null
        return got(on, on ? 'stage' : 'none')
      }
      return { ...base, reached: step.status === 'done', on: null, source: 'none' }
    })
  // Dated before a step that has to come first.
  for (const a of list) {
    const before = a.on ? list.find((b) => b.on && b.on > a.on! && a.step.requires.includes(b.step.key)) : null
    if (before) a.warning = `Dated before ${before.label}`
  }
  return list
}

export interface Highlights {
  /** The newest win, big ones first when two share a day. */
  latest: Achievement | null
  latestNote: string | null
  wins: Achievement[]
  reached: number
  total: number
  /** Short facts, e.g. "Submitted to approved in 4 days". */
  facts: string[]
}

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`

export function highlights(list: Achievement[], closingDate: string | null, today: string): Highlights {
  const counted = list.filter((a) => !a.skipped)
  const dated = counted.filter((a) => a.reached && a.on && a.on <= today)
  const latest = [...dated].sort((a, b) => b.on!.localeCompare(a.on!) || Number(b.big) - Number(a.big) || list.indexOf(b) - list.indexOf(a))[0] ?? null
  const on = (key: string) => dated.find((a) => a.step.key === key)?.on ?? null
  const span = (from: string | null, to: string | null, words: string) => (from && to && to > from ? [`${words} in ${days(daysBetween(from, to))}`] : [])
  const ago = latest ? daysBetween(latest.on!, today) : 0
  const ctc = on('ctc')
  return {
    latest,
    latestNote: latest ? (ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : `${days(ago)} ago`) : null,
    wins: counted.filter((a) => a.big && a.reached),
    reached: counted.filter((a) => a.reached).length,
    total: counted.length,
    facts: [
      ...span(on('submit'), on('approval'), 'Submitted to approved'),
      ...span(on('contract') ?? on('submit'), ctc, on('contract') ? 'Contract to clear to close' : 'Submitted to clear to close'),
      ...(ctc && closingDate && closingDate > ctc ? [`Clear to close ${days(daysBetween(ctc, closingDate))} before closing`] : []),
      ...span(on('contract'), on('funded'), 'Contract to funded'),
    ],
  }
}

export interface Deadline {
  key: string
  label: string
  on: string
  state: 'met' | 'overdue' | 'soon' | 'ahead' | 'passed'
  note: string
}

/** Deadlines from the contract and the closing date, soonest first. */
export function deadlines(v: { optionEndDate: string | null; surveyDeadline: string | null; financingDeadline: string | null; closingDate: string | null; closed: boolean; list: Achievement[]; today: string }): Deadline[] {
  const did = (key: string) => v.list.some((a) => a.step.key === key && a.reached)
  const rows: { key: string; label: string; on: string | null; met: boolean; /** Going by is normal: nothing to chase. */ passes?: boolean }[] = [
    { key: 'option', label: 'Option period ends', on: v.optionEndDate, met: false, passes: true },
    { key: 'survey', label: 'Survey deadline', on: v.surveyDeadline, met: false, passes: true },
    { key: 'financing', label: 'Financing approval deadline', on: v.financingDeadline, met: did('approval') || did('ctc') },
    { key: 'cd', label: 'Closing Disclosure received by', on: v.closingDate && closingDisclosureDue(v.closingDate), met: did('cd') },
    { key: 'closing', label: 'Closing date', on: v.closingDate, met: v.closed || did('closing') },
  ]
  return rows
    .filter((r): r is (typeof rows)[number] & { on: string } => !!r.on)
    .map((r): Deadline => {
      const left = daysBetween(v.today, r.on)
      const state = r.met ? 'met' : left < 0 ? (r.passes || v.closed ? 'passed' : 'overdue') : left <= 3 ? 'soon' : 'ahead'
      const note = state === 'met' ? 'Done' : state === 'passed' ? 'Passed' : state === 'overdue' ? `${days(-left)} overdue` : left === 0 ? 'Today' : left === 1 ? 'Tomorrow' : `In ${days(left)}`
      return { key: r.key, label: r.label, on: r.on, state, note }
    })
    .sort((a, b) => a.on.localeCompare(b.on))
}

/** Why this date can't be saved, or null. */
export function dateProblem(on: string | null, today: string): string | null {
  if (!on || !/^\d{4}-\d{2}-\d{2}$/.test(on)) return 'Pick the date it happened.'
  if (on > today) return "It can't be in the future."
  if (on < '2000-01-01') return 'Check the year.'
  return null
}
