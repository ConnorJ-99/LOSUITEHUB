import { useState } from 'react'
import { HouseIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/shared'
import type { ConditionChanges } from '@/lib/api/conditions'
import type { DocumentRequest } from '@/lib/api/documentRules'
import type { ShareRecipient } from '@/lib/api/estimateShares'
import { parseCatalogKey } from '@/lib/conditions/catalog'
import type { Condition } from '@/lib/loanfile/conditions'
import { isConditionItem } from '../../../supabase/functions/myhome/items'

const EVERYONE = '__everyone__'

/**
 * Show this condition in the borrower's MyHome (Connor, 2026-11-30). Off until
 * switched on; switching on asks who it's for and the words they'll see, so
 * lender wording is checked first. Documents already asked for under it keep
 * their own names and person. Nothing is sent.
 */
export function MyHomeSwitch({ n, c, requests, people, busy, onChange }: { n: number; c: Condition; requests: DocumentRequest[]; people: ShareRecipient[]; busy: boolean; onChange: (changes: ConditionChanges, done?: () => void) => void }) {
  const [open, setOpen] = useState(false)
  // Its own item, or documents asked for by name (their wording and person are theirs).
  const named = requests.some((r) => r.status !== 'waived' && !isConditionItem(r.ruleKey))
  const asked = parseCatalogKey(c.sourceKey)?.contactId ?? null
  const start = c.contactId ?? (people.some((p) => p.contactId === asked) ? asked : null)
  const [who, setWho] = useState(start)
  const [words, setWords] = useState(c.borrowerLabel ?? c.body)
  if (c.showInMyHome === undefined || (c.party !== 'borrower' && !c.showInMyHome)) return null
  const on = c.showInMyHome

  const openEditor = () => {
    setWho(on ? (c.contactId ?? null) : start)
    setWords(c.borrowerLabel ?? c.body)
    setOpen(true)
  }
  const save = () => onChange({ ...(on ? {} : { showInMyHome: true }), ...(named ? {} : { borrowerLabel: words.trim() === c.body ? null : words, contactId: who }) }, () => setOpen(false))
  const whoLabel = people.length > 1 && !named ? ` · ${c.contactId ? (people.find((p) => p.contactId === c.contactId)?.firstName ?? 'someone no longer on the file') : 'all borrowers'}` : ''

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1.5 font-medium">
          <input
            type="checkbox"
            role="switch"
            aria-label={`Show condition ${n} in MyHome`}
            checked={on || open}
            disabled={busy}
            onChange={() => (on ? onChange({ showInMyHome: false }, () => setOpen(false)) : open ? setOpen(false) : named ? onChange({ showInMyHome: true }) : openEditor())}
            className="size-4 accent-primary"
          />
          <HouseIcon className={cn('size-3.5', on ? 'text-primary' : 'text-muted-foreground')} />
          Show in MyHome
        </label>
        {on && !named && (
          <>
            <span className="min-w-0 text-muted-foreground">
              “{c.borrowerLabel ?? c.body}”{whoLabel}
            </span>
            {!open && c.party === 'borrower' && (
              <button type="button" className="font-medium text-primary hover:underline" onClick={openEditor}>
                Edit
              </button>
            )}
          </>
        )}
      </div>
      {open && !named && (
        <div className="grid gap-2 rounded-md border bg-muted/30 p-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
          <Input label="What the borrower sees" value={words} onChange={(v) => setWords(v.slice(0, 500))} />
          <Select label="For" value={who ?? EVERYONE} onChange={(v) => setWho(v === EVERYONE ? null : v)} options={[{ value: EVERYONE, label: people.length > 1 ? 'All borrowers (one upload completes it)' : 'Borrower' }, ...(people.length > 1 || who ? people.map((p) => ({ value: p.contactId, label: p.name })) : [])]} />
          <div className="flex gap-1.5 sm:col-span-2">
            <Button size="xs" disabled={!words.trim() || busy} onClick={save}>
              {on ? 'Save' : 'Show it'}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
