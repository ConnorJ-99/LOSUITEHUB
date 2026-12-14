import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SearchInput } from '@/components/shared'
import { useNewLead } from '@/components/leads/new-lead-context'
import { usePipeline } from '@/lib/api/loans'
import type { PipelineLoan } from '@/lib/api/types'
import { formatCurrency } from '@/lib/format'
import { formatPhone, fullName } from '@/lib/pipeline/helpers'
import { purposeLabel, stageLabel } from '@/lib/pipeline/stages'

interface Props {
  title: string
  description: string
  /** Why a file can't be picked (shown on it), or null when it can. */
  blocked?: (loan: PipelineLoan) => string | null
  /** The file it's already on, left out of the list. */
  exceptId?: string | null
  onPick: (loan: PipelineLoan) => Promise<void> | void
  onClose: () => void
}

const SHOWN = 40

/** Find a borrower's loan file by name, phone or email. Closed and lost files are left out. */
export function PickBorrowerDialog({ title, description, blocked, exceptId, onPick, onClose }: Props) {
  const pipeline = usePipeline()
  const { openNewLead } = useNewLead()
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const q = search.trim().toLowerCase()
  const digits = q.replace(/\D/g, '')
  const files = (pipeline.data ?? [])
    .filter((l) => l.borrower && l.stage !== 'closed' && l.stage !== 'lost' && l.id !== exceptId)
    .filter((l) => !q || `${fullName(l.borrower)} ${l.borrower!.email ?? ''}`.toLowerCase().includes(q) || (digits.length >= 3 && (l.borrower!.phone ?? '').replace(/\D/g, '').includes(digits)))
  const pick = async (l: PipelineLoan) => {
    setBusy(l.id)
    try {
      await onPick(l)
    } finally {
      setBusy(null)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <SearchInput label="Search borrowers" value={search} onChange={setSearch} placeholder="Name, email or phone…" />
        <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-lg border">
          {pipeline.isLoading && <li className="p-3 text-sm text-muted-foreground">Loading your files…</li>}
          {pipeline.isError && <li className="p-3 text-sm text-destructive">{pipeline.error.message}</li>}
          {files.slice(0, SHOWN).map((l) => {
            const why = blocked?.(l) ?? null
            return (
              <li key={l.id}>
                <button type="button" disabled={!!why || !!busy} onClick={() => void pick(l)} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{fullName(l.borrower)}</span>
                    <span className="block truncate text-xs text-muted-foreground">{why ?? [purposeLabel(l.purpose), stageLabel(l.stage), formatPhone(l.borrower!.phone)].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{busy === l.id ? 'Working…' : l.loanAmount ? formatCurrency(l.loanAmount) : ''}</span>
                </button>
              </li>
            )
          })}
          {pipeline.isSuccess && files.length === 0 && <li className="p-3 text-sm text-muted-foreground">No open file matches.</li>}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{files.length > SHOWN ? `Showing ${SHOWN} of ${files.length}. Type a name to narrow it.` : 'Not here yet? Add them as a new lead, then come back.'}</span>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => (onClose(), openNewLead())}>
            New lead
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
