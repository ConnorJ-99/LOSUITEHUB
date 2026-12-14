import { useMemo, useSyncExternalStore } from 'react'
import { ExternalLinkIcon } from 'lucide-react'
import { toast } from 'sonner'
import { DocumentViewer, type ViewerTarget } from '@/components/documents/DocumentViewer'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { fetchGuidePage, guidePdf, useGuide } from '@/lib/api/guidelinePages'
import { openGuidelinePdf } from '@/lib/api/products'
import { formatIsoDate, todayIso } from '@/lib/dates'
import { guideState } from '@/lib/products/guideVersions'
import { closeGuide, currentGuide, openGuide, subscribeGuide, type GuideRequest } from './openGuide'

/** Shows the guide asked for with openGuide(). */
export function GuideViewerHost() {
  const request = useSyncExternalStore(subscribeGuide, currentGuide)
  return request && <GuideViewer request={request} onClose={closeGuide} />
}

/** A lender guide inside MPS HQ: the original PDF at the cited page with the words highlighted, its version and dates. */
export function GuideViewer({ request, onClose }: { request: GuideRequest; onClose: () => void }) {
  const { storagePath } = request
  const guide = useGuide(storagePath)
  const g = guide.data
  const target = useMemo<ViewerTarget | null>(() => (request.page || request.quote ? { page: request.page ?? null, quote: request.quote ?? '', value: null, nonce: 0 } : null), [request])
  const state = g && guideState(g, todayIso())

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[94svh] max-h-[94svh] w-[98vw] max-w-[98vw] flex-col gap-2 p-3 sm:max-w-[min(1200px,98vw)]">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-1 pr-10">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-base font-semibold">{g?.title ?? 'Lender guide'}</DialogTitle>
            <DialogDescription className="text-xs">
              {g && [g.lenderName, g.versionLabel, g.effectiveDate && `effective ${formatIsoDate(g.effectiveDate)}`, g.pageCount && `${g.pageCount} page${g.pageCount === 1 ? '' : 's'}`, g.programs.slice(0, 3).join(', ') + (g.programs.length > 3 ? ` +${g.programs.length - 3}` : '')].filter(Boolean).join(' · ')}
            </DialogDescription>
          </div>
          <Button size="xs" variant="outline" onClick={() => openGuidelinePdf(storagePath, request.page ?? null).catch((e: Error) => toast.error(e.message))}>
            <ExternalLinkIcon />
            New tab
          </Button>
        </div>
        {g && state === 'superseded' && (
          <div className="flex flex-wrap items-center gap-2 rounded-md bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
            <span className="flex-1">
              <b>Superseded.</b> This is an older version{g.supersededAt && `, replaced ${new Date(g.supersededAt).toLocaleDateString('en-US')}`}
              {g.replacement && ` by "${g.replacement.title}"`}. Don't use it for a new scenario.
            </span>
            {g.replacement?.storagePath && (
              <Button size="xs" variant="outline" onClick={() => openGuide({ storagePath: g.replacement!.storagePath! })}>
                Open the newer one
              </Button>
            )}
          </div>
        )}
        {g && state === 'waiting' && (
          <p className="rounded-md bg-accent px-3 py-1.5 text-xs text-accent-foreground">
            <b>Takes effect {formatIsoDate(g.effectiveDate)}.</b> Searches and answers use the version before it until then.
          </p>
        )}
        {guide.error && <p className="p-6 text-center text-sm text-destructive">{guide.error.message}</p>}
        {g && (
          <div className="min-h-0 flex-1">
            <DocumentViewer key={g.id} doc={{ id: g.id, storagePath, contentType: 'application/pdf', fileName: g.title }} target={target} load={() => guidePdf(storagePath)} savedPage={(page) => fetchGuidePage(g.id, page)} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
