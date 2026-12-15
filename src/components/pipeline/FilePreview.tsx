// The pipeline card's hover preview (Connor's design, 2026-12-14: "Pipeline
// hover notes and tasks"). Resting the mouse on a card opens a panel beside it
// with the file's open tasks (tick one off), its latest notes, and a box to add
// a quick note or task without opening the file. The card itself shows how
// many notes and open tasks the file has. Only on screens with a mouse; on a
// phone the card opens the file as before. Wording in src/lib/pipeline/hover.ts.
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type * as React from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { FileTextIcon, SquareCheckIcon } from 'lucide-react'
import { cn } from 'cn'
import { useAddQuickNote, type FileNotes } from '@/lib/api/pipelineNotes'
import { useAddTask, useToggleTask } from '@/lib/api/tasks'
import type { Task } from '@/lib/api/types'
import { ago, dueChip, hasOverdue, initials } from '@/lib/pipeline/hover'
import { columnInfo, columnOf } from '@/lib/pipeline/views'
import { TypeTag } from './TypeTag'
import type { PipelineFile } from './FileCard'

export interface PreviewData {
  tasks: Map<string, Task[]> | undefined
  notes: Map<string, FileNotes> | undefined
  today: string
  now: Date
  organizationId: string
}

const PreviewContext = createContext<PreviewData | null>(null)
export const PreviewProvider = PreviewContext.Provider

/** Keeps clicks and typing in the panel from opening the file or starting a drag. */
const stop = { onClick: (e: React.SyntheticEvent) => e.stopPropagation(), onPointerDown: (e: React.SyntheticEvent) => e.stopPropagation(), onKeyDown: (e: React.SyntheticEvent) => e.stopPropagation() }

const OPEN_AFTER = 250
const CLOSE_AFTER = 150
const PANEL_WIDTH = 360

/** The note and open-task counts on a card. */
export function CardCounts({ file }: { file: PipelineFile }) {
  const data = useContext(PreviewContext)
  if (!data) return null
  const tasks = data.tasks?.get(file.id) ?? []
  const notes = data.notes?.get(file.id)?.count ?? 0
  const late = hasOverdue(tasks, data.today)
  return (
    <span className="flex shrink-0 items-center gap-2 text-muted-foreground">
      <span className="flex items-center gap-0.5" title={`${notes} ${notes === 1 ? 'note' : 'notes'}`} aria-label={`${notes} notes`}>
        <FileTextIcon className="size-3.5" aria-hidden />
        {notes}
      </span>
      <span className={cn('flex items-center gap-0.5', late && 'font-semibold text-urgent')} title={`${tasks.length} open ${tasks.length === 1 ? 'task' : 'tasks'}${late ? ', one or more overdue' : ''}`} aria-label={`${tasks.length} open tasks${late ? ', overdue' : ''}`}>
        <SquareCheckIcon className="size-3.5" aria-hidden />
        {tasks.length}
      </span>
    </span>
  )
}

const canHover = () => typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches

/** Wraps a card: rest the mouse on it and the preview opens beside it. */
export function HoverPreview({ file, disabled = false, children }: { file: PipelineFile; disabled?: boolean; children: React.ReactNode }) {
  const data = useContext(PreviewContext)
  const box = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const [side, setSide] = useState<'right' | 'left' | null>(null)
  const [typing, setTyping] = useState(false)

  useEffect(() => () => window.clearTimeout(timer.current), [])
  // A drag hides the panel; it comes back on the next hover.
  const shown = disabled ? null : side

  if (!data) return <>{children}</>
  const enter = () => {
    window.clearTimeout(timer.current)
    if (disabled || shown || !canHover()) return
    timer.current = window.setTimeout(() => {
      const r = box.current?.getBoundingClientRect()
      setSide(r && r.right + PANEL_WIDTH + 24 > window.innerWidth && r.left > PANEL_WIDTH + 24 ? 'left' : 'right')
    }, OPEN_AFTER)
  }
  const leave = () => {
    window.clearTimeout(timer.current)
    // Something typed in the box keeps the panel open until it's saved or cleared.
    if (typing) return
    timer.current = window.setTimeout(() => setSide(null), CLOSE_AFTER)
  }
  return (
    <div ref={box} onMouseEnter={enter} onMouseLeave={leave} className={cn('relative', shown && 'z-30')}>
      <div className={cn(shown && 'rounded-[10px] ring-2 ring-primary/40')}>{children}</div>
      {shown && <PreviewPanel file={file} data={data} side={shown} onTyping={setTyping} onClose={() => setSide(null)} />}
    </div>
  )
}

function PreviewPanel({ file, data, side, onTyping, onClose }: { file: PipelineFile; data: PreviewData; side: 'right' | 'left'; onTyping: (on: boolean) => void; onClose: () => void }) {
  const tasks = data.tasks?.get(file.id) ?? []
  const notes = data.notes?.get(file.id) ?? { count: 0, latest: [] }
  const column = columnOf(file, data.now)
  const lo = file.loan.assignedLo?.name.split(/\s+/)[0]
  return (
    <div
      role="dialog"
      aria-label={`${file.name}: tasks and notes`}
      {...stop}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onClose()
      }}
      style={{ width: PANEL_WIDTH }}
      className={cn('absolute top-0 flex cursor-default flex-col rounded-xl border border-border bg-white text-[13px] text-foreground shadow-[0_12px_32px_rgba(28,27,25,0.16)]', side === 'right' ? 'left-[calc(100%+12px)]' : 'right-[calc(100%+12px)]')}
    >
      <div className="flex items-start justify-between gap-3 border-b border-border/70 px-4 pt-3.5 pb-3">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold">{file.name}</p>
          <p className="flex min-w-0 items-center gap-1 text-muted-foreground">
            {column && <span className="shrink-0">{columnInfo(column).label} ·</span>}
            <TypeTag file={file} />
            {lo && <span className="truncate">· LO {lo}</span>}
          </p>
        </div>
        <Link to={`/loans/${file.id}`} className="shrink-0 rounded-lg border border-border px-2.5 py-1 text-[12px] font-semibold hover:border-primary/40">
          Open file
        </Link>
      </div>

      <section className="flex max-h-[220px] flex-col gap-2 overflow-y-auto px-4 py-3">
        <h3 className="text-[11px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">Open tasks · {tasks.length}</h3>
        {tasks.length === 0 && <p className="text-muted-foreground/80">No open tasks.</p>}
        {tasks.map((t) => (
          <TaskRow key={t.id} task={t} loanId={file.id} today={data.today} />
        ))}
      </section>

      <section className="flex max-h-[240px] flex-col gap-2.5 overflow-y-auto border-t border-border/70 px-4 py-3">
        <h3 className="text-[11px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
          {notes.count > notes.latest.length ? `Latest notes · ${notes.latest.length} of ${notes.count}` : `Latest notes · ${notes.count}`}
        </h3>
        {notes.count === 0 && <p className="text-muted-foreground/80">No notes on this file yet.</p>}
        {notes.latest.map((n) => (
          <div key={n.id} className="flex gap-2.5">
            <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-bold">{initials(n.author)}</span>
            <div className="min-w-0">
              <p className="text-[12px] text-muted-foreground">
                <b className="font-semibold text-foreground">{n.author?.split(/\s+/)[0].split('@')[0] ?? 'Someone'}</b>
                {n.kind !== 'note' && ` · ${n.kind}`} · {ago(n.createdAt, data.now)}
              </p>
              <p className="line-clamp-2 leading-[1.45] break-words" title={n.body}>
                {n.body}
              </p>
            </div>
          </div>
        ))}
      </section>

      <QuickAdd file={file} data={data} onTyping={onTyping} />
    </div>
  )
}

function TaskRow({ task, loanId, today }: { task: Task; loanId: string; today: string }) {
  const toggle = useToggleTask(loanId)
  const due = dueChip(task.dueOn, today)
  const done = () =>
    toggle.mutate(
      { id: task.id, done: true },
      {
        onSuccess: () => toast.success(`Done: ${task.title}`, { action: { label: 'Undo', onClick: () => toggle.mutate({ id: task.id, done: false }) } }),
        onError: (e) => toast.error(e.message),
      },
    )
  return (
    <div className="flex items-start gap-2.5">
      <button type="button" disabled={toggle.isPending} onClick={done} aria-label={`Mark done: ${task.title}`} title="Mark this task done" className="mt-px size-[18px] shrink-0 rounded-[5px] border-[1.5px] border-muted-foreground/50 bg-white hover:border-primary hover:bg-accent" />
      <span className="min-w-0 flex-1 leading-[1.4] break-words">{task.title}</span>
      {due && <span className={cn('rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap', due.late ? 'bg-[#FDE7E4] text-urgent' : 'bg-muted text-foreground/80')}>{due.label}</span>}
      {task.assignedTo && (
        <span title={task.assignedTo.name} className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-accent text-[10px] font-bold text-primary">
          {initials(task.assignedTo.name)}
        </span>
      )}
    </div>
  )
}

/** A quick note (Enter) or a task due today (+ Task), from the words in the box. */
function QuickAdd({ file, data, onTyping }: { file: PipelineFile; data: PreviewData; onTyping: (on: boolean) => void }) {
  const [text, setText] = useState('')
  const note = useAddQuickNote()
  const task = useAddTask(file.id, data.organizationId)
  const contactId = file.loan.borrower?.id
  const busy = note.isPending || task.isPending
  const change = (v: string) => {
    setText(v)
    onTyping(!!v.trim())
  }
  const saved = (what: string) => {
    change('')
    toast.success(`${what} added to ${file.name}`)
  }
  const addNote = () => {
    if (!text.trim() || busy) return
    if (!contactId) return toast.error('This file has no borrower to keep the note on.')
    note.mutate({ organizationId: data.organizationId, contactId, loanId: file.id, body: text }, { onSuccess: () => saved('Note'), onError: (e) => toast.error(e.message) })
  }
  const addTask = () => {
    if (busy) return
    if (!text.trim()) return toast.info('Type the task in the box first.')
    task.mutate({ title: text, dueOn: data.today }, { onSuccess: () => saved('Task (due today)'), onError: (e) => toast.error(e.message) })
  }
  return (
    <div className="flex gap-2 rounded-b-xl border-t border-border/70 bg-muted/50 px-3 py-2.5">
      <input
        value={text}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') addNote()
        }}
        maxLength={2000}
        disabled={busy}
        placeholder="Add a quick note…"
        aria-label={`Quick note on ${file.name}`}
        title="Enter saves it as a note. + Task saves it as a task due today."
        className="min-w-0 flex-1 rounded-lg border border-border bg-white px-2.5 py-2 text-[13px] outline-none focus:border-primary"
      />
      <button type="button" disabled={busy} onClick={addTask} title="Save the words in the box as a task due today" className="shrink-0 rounded-lg bg-foreground px-3 py-2 text-[13px] font-semibold text-white hover:bg-black disabled:opacity-60">
        + Task
      </button>
    </div>
  )
}
