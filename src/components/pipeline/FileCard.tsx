// The one pipeline card (Connor's design, 2026-12-14: "One card, two modes").
// Origination is the short card: name, type, amount, one status, one next
// action and days in stage. An active loan's card adds the loan officer and
// processor, the closing date and the stage's deadline. Clicking opens the
// file; the "…" menu has what the old card's labels did (star, move, status,
// loan type, time frame, step). Wording comes from src/lib/pipeline/views.ts.
import { useState } from 'react'
import type * as React from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { ArrowRightIcon, EllipsisIcon, StarIcon } from 'lucide-react'
import { cn } from 'cn'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useSetLeadType, useSetStep, useSetTimeline, type BoardFile } from '@/lib/api/board'
import { useUpdateCard } from '@/lib/api/loans'
import { useSetNextAction } from '@/lib/api/nextAction'
import { formatCurrency } from '@/lib/format'
import { isLeadStage, NEXT_ACTIONS } from '@/lib/leads/nextAction'
import { cardType, centralToday, readyChip, showsReady, stepInfo } from '@/lib/pipeline/card'
import { LEAD_TYPES } from '@/lib/pipeline/leadType'
import { STAGES, type PipelineStage } from '@/lib/pipeline/stages'
import { parseCustomReady, TIMELINE_OPTIONS } from '@/lib/pipeline/timeline'
import { amountOf, nextStep, shortDay, stageAge, statusOf, typeLine, type Tone } from '@/lib/pipeline/views'
import { CardCounts } from './FilePreview'
import { TypePill, TypeTag } from './TypeTag'

/** A file with what the pipeline shows around it. */
export interface PipelineFile extends BoardFile {
  openConditions: number
  processor: string | null
}

/** Keeps a click on the menu from opening the file or starting a drag. */
const stop = { onClick: (e: React.SyntheticEvent) => e.stopPropagation(), onPointerDown: (e: React.SyntheticEvent) => e.stopPropagation(), onKeyDown: (e: React.SyntheticEvent) => e.stopPropagation() }

const TONE: Record<Tone, string> = {
  amber: 'bg-[#FDF1DC] text-[#8A5300]',
  green: 'bg-[#E5F3EA] text-[#1E6B3A]',
  blue: 'bg-accent text-accent-foreground',
  grey: 'bg-muted text-foreground/80',
}

export const Tag = ({ tone, children }: { tone: Tone; children: React.ReactNode }) => <span className={cn('inline-block max-w-full truncate rounded-md px-2 py-[3px] text-[12px] font-medium', TONE[tone])}>{children}</span>

const firstName = (n: string | null | undefined) => (n ?? '').trim().split(/\s+/)[0] || null

export function Amount({ file }: { file: PipelineFile }) {
  const a = amountOf(file)
  if (a.value === null) return <span className="text-muted-foreground/60">—</span>
  return (
    <>
      {formatCurrency(Math.round(a.value))}
      {a.max && ' max'}
    </>
  )
}

export function FileCard({ file, now, full = false, showLo = false, dragging = false, onMove, className }: { file: PipelineFile; now: Date; full?: boolean; showLo?: boolean; dragging?: boolean; onMove?: (stage: PipelineStage) => void; className?: string }) {
  const navigate = useNavigate()
  const status = statusOf(file)
  const age = stageAge(file, now)
  const next = nextStep(file)
  const lo = firstName(file.loan.assignedLo?.name)
  const proc = firstName(file.processor)
  const open = () => navigate(`/loans/${file.id}`)
  return (
    <article
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) open()
      }}
      tabIndex={0}
      aria-label={`${file.name}, ${typeLine(file)}`}
      className={cn('group relative cursor-pointer rounded-[10px] border border-border bg-white px-3.5 py-3 text-foreground shadow-card transition-[border-color,box-shadow] outline-none hover:border-primary/40 hover:shadow-soft focus-visible:ring-2 focus-visible:ring-primary/50', dragging && 'opacity-40', className)}
    >
      <div className={cn('flex flex-wrap items-baseline justify-between gap-x-2', onMove && 'max-md:pr-7')}>
        {/* The name keeps its room: the type drops under it when both don't fit. */}
        <h3 className="flex max-w-full items-center gap-1 text-[14px] font-semibold" title={file.name}>
          <span className="truncate">{file.name}</span>
          {file.priority && <StarIcon className="size-3 shrink-0 fill-[#B7791F] text-[#B7791F]" aria-label="Priority" />}
        </h3>
        <span className={cn('shrink-0 text-[12px] text-muted-foreground', onMove && 'transition-opacity md:group-focus-within:opacity-0 md:group-hover:opacity-0 md:group-has-data-[state=open]:opacity-0')}>{full ? [lo && `LO: ${lo}`, proc && `Proc: ${proc}`].filter(Boolean).join(' · ') : <TypeTag file={file} />}</span>
      </div>
      {onMove && <CardMenu file={file} now={now} onMove={onMove} />}
      {full && (
        <p className="text-[13px] text-muted-foreground">
          <TypeTag file={file} />
        </p>
      )}
      <p className={cn('mt-0.5 font-bold tracking-tight tabular-nums', full ? 'text-[20px]' : 'text-[17px]')}>
        <Amount file={file} />
      </p>
      <div className="mt-1 flex min-w-0 items-center gap-2 text-[12px] text-muted-foreground">
        <Tag tone={status.tone}>{status.label}</Tag>
        {full ? <span className="truncate">Closing: {file.closingDate ? shortDay(file.closingDate) : 'not set'}</span> : showLo && lo && <span className="truncate">LO: {lo}</span>}
      </div>
      <div className="mt-2.5 border-t border-border/70 pt-2">
        {full ? (
          <>
            <p className="text-[12px] text-muted-foreground">Next action</p>
            <p className="truncate text-[14px] font-semibold" title={next}>{next}</p>
            <div className="mt-1 flex items-center justify-between gap-2 text-[12px]">
              <p className={cn(age.over ? 'font-semibold text-urgent' : 'text-muted-foreground/80')}>
                {age.days} {age.days === 1 ? 'day' : 'days'} in stage{age.over && ` · over ${age.limit}-day limit`}
              </p>
              <CardCounts file={file} />
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-2 text-[12.5px] text-foreground/80">
            <span className="flex min-w-0 items-center gap-1" title={next}>
              <ArrowRightIcon className="size-3 shrink-0" />
              <span className="truncate">{next}</span>
            </span>
            <span className="flex-1" />
            <CardCounts file={file} />
            <span className={cn('shrink-0 tabular-nums', age.over ? 'font-semibold text-urgent' : 'text-muted-foreground/80')} title={age.limit ? `${age.days} days in stage; the deadline is ${age.limit}` : `${age.days} days in stage`}>
              {age.days}d
            </span>
          </div>
        )}
      </div>
    </article>
  )
}

/** Quick changes without opening the file. */
export function CardMenu({ file, now, onMove, inline = false }: { file: PipelineFile; now: Date; onMove: (stage: PipelineStage) => void; inline?: boolean }) {
  const card = useUpdateCard()
  const setType = useSetLeadType()
  const setStep = useSetStep()
  const setTimeline = useSetTimeline()
  const setNext = useSetNextAction()
  const [typing, setTyping] = useState('')
  const fail = { onError: (e: Error) => toast.error(e.message) }
  const step = stepInfo(file)
  const today = centralToday(now)
  const ready = readyChip(file, today)
  const saveReady = () => {
    const parsed = parseCustomReady(typing, today)
    if (!parsed) return toast.error('Type a date like 03/15 or 03/2027')
    setTimeline.mutate({ id: file.id, ...parsed }, fail)
    setTyping('')
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild {...stop}>
        <button
          type="button"
          aria-label={`Change ${file.name}'s file`}
          className={cn('rounded-md bg-white text-muted-foreground hover:bg-muted hover:text-foreground', inline ? 'p-1' : 'absolute top-2 right-2 p-1 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100 md:data-[state=open]:opacity-100')}
        >
          <EllipsisIcon className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52" {...stop}>
        <DropdownMenuItem onSelect={() => card.mutate({ loanId: file.id, changes: { priority: !file.priority } }, fail)}>{file.priority ? 'Remove the priority star' : 'Mark as priority'}</DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {STAGES.map((s) => (
              <DropdownMenuItem key={s.value} disabled={s.value === file.stage} onSelect={() => onMove(s.value)}>
                {s.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {step && step.n < step.total && <DropdownMenuItem onSelect={() => setStep.mutate({ id: file.id, step: step.n + 1 }, fail)}>Mark “{step.name}” done</DropdownMenuItem>}
        {isLeadStage(file.stage) && file.nextAction !== undefined && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Status</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {NEXT_ACTIONS.map((a) => (
                <DropdownMenuItem key={a.id} title={a.hint} onSelect={() => setNext.mutate({ id: file.id, nextAction: a.id }, fail)}>
                  {a.label}
                  {file.nextAction === a.id && <span className="ml-auto pl-3 text-xs text-muted-foreground">{file.nextActionManual ? 'set' : 'now'}</span>}
                </DropdownMenuItem>
              ))}
              {file.nextActionManual && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setNext.mutate({ id: file.id, nextAction: null }, fail)}>Automatic (from the file)</DropdownMenuItem>
                </>
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Loan type</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {LEAD_TYPES.map((t) => (
              <DropdownMenuItem key={t.id} onSelect={() => setType.mutate({ id: file.id, leadType: t.id }, fail)}>
                <TypePill label={t.label} color={t.color} />
                {cardType(file) === t.id && <span className="ml-auto pl-3 text-xs text-muted-foreground">{file.leadType ? 'set' : 'now'}</span>}
              </DropdownMenuItem>
            ))}
            {file.leadType && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setType.mutate({ id: file.id, leadType: null }, fail)}>Automatic (from the file)</DropdownMenuItem>
              </>
            )}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {showsReady(file) && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{ready ? ready.label : 'Time frame'}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {TIMELINE_OPTIONS.map((t) => (
                <DropdownMenuItem key={t} onSelect={() => setTimeline.mutate({ id: file.id, timeline: t }, fail)}>
                  {t}
                  {file.timeline === t && <span className="ml-auto pl-3 text-xs text-muted-foreground">now</span>}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <div className="flex items-center gap-1 p-1" onKeyDown={(e) => e.stopPropagation()}>
                <input value={typing} onChange={(e) => setTyping(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveReady()} placeholder="mm/dd or mm/yyyy" aria-label="Ready date" className="h-7 w-32 rounded border border-input bg-card px-1.5 text-xs focus:ring-1 focus:ring-ring focus:outline-none" />
                <button type="button" onClick={saveReady} className="rounded bg-primary px-2 py-1 text-xs font-semibold text-primary-foreground">Set</button>
              </div>
              {file.timeline && <DropdownMenuItem onSelect={() => setTimeline.mutate({ id: file.id, timeline: null }, fail)}>Clear</DropdownMenuItem>}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
