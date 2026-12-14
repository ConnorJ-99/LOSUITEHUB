import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { keys } from '@/lib/api/client'
import { readScannedPages, rereadGuide } from '@/lib/api/guidelinePages'
import type { LenderDocument } from '@/lib/api/lenders'
import { useAuth } from '@/lib/auth/context'

/**
 * Above a lender's documents, when there's something to do: save where the
 * words sit in guides uploaded before that was kept (no AI), and have the
 * assistant read the scanned pages, once each.
 */
export function GuideReading({ lenderId, documents, aiReady }: { lenderId: string; documents: LenderDocument[]; aiReady: boolean }) {
  const { state } = useAuth()
  const orgId = state.status === 'signedIn' ? state.user.organizationId : null
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)
  const stored = documents.filter((d) => d.storagePath)
  const unread = stored.filter((d) => d.readStatus === 'not_read')
  const scans = stored.filter((d) => d.readStatus === 'needs_scan')
  if (!orgId || (!unread.length && !scans.length)) return null

  const each = async (docs: LenderDocument[], work: (d: LenderDocument, label: string) => Promise<unknown>) => {
    let done = 0
    for (const [i, d] of docs.entries()) {
      const label = docs.length > 1 ? `${i + 1} of ${docs.length}: ${d.title}` : d.title
      setBusy(label)
      try {
        await work(d, label)
        done++
      } catch (e) {
        toast.error(`${d.title}: ${(e as Error).message}`)
      }
    }
    setBusy(null)
    queryClient.invalidateQueries({ queryKey: keys.lenderDocuments(lenderId) })
    queryClient.invalidateQueries({ queryKey: ['programGuidelines'] })
    return done
  }

  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
      <span className="min-w-0 flex-1 truncate">
        {busy
          ? `Reading ${busy}…`
          : [unread.length > 0 && `${unread.length} guide${unread.length === 1 ? '' : 's'} uploaded before page positions were saved.`, scans.length > 0 && `${scans.length} with scanned pages to read.`].filter(Boolean).join(' ')}
      </span>
      {unread.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy !== null}
          title="Saves each page's text and where it sits, from the PDFs already stored. No AI. Keep this page open while it runs."
          onClick={async () => {
            const n = await each(unread, (d) => rereadGuide(orgId, d))
            if (n) toast.success(`Saved the pages of ${n} guide${n === 1 ? '' : 's'}`)
          }}
        >
          Re-read {unread.length === 1 ? 'it' : `all ${unread.length}`} (no AI)
        </Button>
      )}
      {scans.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy !== null || !aiReady}
          title={aiReady ? 'The assistant reads each scanned page once, about 4 cents a page. Keep this page open while it runs.' : 'Turns on once the AI assistant is set up (the Anthropic key in Supabase)'}
          onClick={async () => {
            let pages = 0
            await each(scans, async (d, label) => {
              pages += await readScannedPages(orgId, d, (n, total) => setBusy(`${label}, scanned page ${n} of ${total}`))
            })
            if (pages) toast.success(`Read ${pages} scanned page${pages === 1 ? '' : 's'}`)
          }}
        >
          Read scanned pages
        </Button>
      )}
    </div>
  )
}
