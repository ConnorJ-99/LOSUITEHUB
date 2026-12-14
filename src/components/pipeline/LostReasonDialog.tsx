import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { TextArea, ToggleChip, ToggleChipGroup } from '@/components/shared'
import { keys } from '@/lib/api/client'
import { updateLostReason } from '@/lib/api/loans'
import { formatLostReason, LOST_OUTCOMES, lostReasonProblem, MIN_DETAILS, parseLostReason, type LostReason } from '@/lib/pipeline/lostReason'

/** Why a file was lost: withdrawn, denied or lost, the reasons, and what happened. Mount it fresh for each file. */
export function LostReasonDialog({ title, confirmLabel, name, start, busy, onSave, onClose }: { title: string; confirmLabel: string; name: string; /** The reason on the file now, when correcting it. */ start?: string | null; busy?: boolean; onSave: (reason: string) => void; onClose: () => void }) {
  const [r, setR] = useState<LostReason>(() => parseLostReason(start ?? null))
  const option = LOST_OUTCOMES.find((o) => o.value === r.outcome)
  const problem = lostReasonProblem(r)
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>What happened with {name}'s file? This is kept for audits.</DialogDescription>
        </DialogHeader>
        <ToggleChipGroup>
          {LOST_OUTCOMES.map((o) => (
            <ToggleChip key={o.value} label={o.label} pressed={r.outcome === o.value} onChange={() => setR({ ...r, outcome: o.value, reasons: r.reasons.filter((x) => o.reasons.includes(x)) })} />
          ))}
        </ToggleChipGroup>
        {option && (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">{option.hint}</p>
            <ToggleChipGroup>
              {option.reasons.map((x) => (
                <ToggleChip
                  key={x}
                  label={x}
                  pressed={r.reasons.includes(x)}
                  // Kept in list order, so the same reasons always read the same.
                  onChange={(on) => setR({ ...r, reasons: option.reasons.filter((y) => (y === x ? on : r.reasons.includes(y))) })}
                />
              ))}
            </ToggleChipGroup>
          </div>
        )}
        <TextArea
          label="What happened"
          value={r.details}
          onChange={(details) => setR({ ...r, details })}
          required
          rows={3}
          placeholder={r.outcome === 'denied' ? 'e.g. DTI came to 58% after the car loan; no co-borrower to add' : 'e.g. Signed with the builder’s lender for a $10,000 credit'}
        />
        <DialogFooter className="items-center">
          <p className="mr-auto text-xs text-muted-foreground">
            {!r.outcome ? 'Pick withdrawn, denied or lost.' : !r.reasons.length ? (r.outcome === 'denied' ? 'Pick at least one adverse reason.' : 'Pick at least one reason.') : problem ? `Say what happened in your own words (${MIN_DETAILS} letters or more).` : ''}
          </p>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => onSave(formatLostReason(r))} disabled={!!problem || busy}>
            {busy ? 'Saving…' : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Corrects the reason on a file that's already Lost. Its stage and the day it was lost don't change. */
export function EditLostReason({ loanId, name, reason, onClose }: { loanId: string; name: string; reason: string | null; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const save = async (next: string) => {
    setBusy(true)
    try {
      await updateLostReason(loanId, next)
      for (const queryKey of [keys.pipeline, keys.loan(loanId), ['loanChanges', loanId], ['contactLoans']]) void queryClient.invalidateQueries({ queryKey })
      toast.success('Lost reason saved')
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
      setBusy(false)
    }
  }
  return <LostReasonDialog title="Lost reason" confirmLabel="Save" name={name} start={reason} busy={busy} onSave={(next) => void save(next)} onClose={onClose} />
}
