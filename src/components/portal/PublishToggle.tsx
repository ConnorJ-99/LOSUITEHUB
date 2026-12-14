// "Share in MyHome" on a pre-approval letter or estimate PDF (Files and
// Letters; MyHome v2, Connor 2026-12-14), and on any document of a closed file
// while "Closing documents" is on. Only shared ones ever reach a borrower.
// With upload links on, it is also "Publish to borrower" for the old borrower
// portal. Sharing sends nothing.
import { GlobeIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { confirmAction } from '@/components/shared'
import { useMyHomeOn } from '@/lib/api/myhome'
import { isPublishable, usePublishDocument, usePublished } from '@/lib/api/portal'
import { useProfile } from '@/lib/api/settings'
import type { LoanProfile } from '@/lib/api/types'
import { useAuth } from '@/lib/auth/context'
import { FEATURES } from '@/lib/features'

type Props = { loan: LoanProfile; documentId: string; kind: string; className?: string }

/** Off when the borrower has no page to see it on. */
export function PublishToggle(props: Props) {
  return FEATURES.myHome || FEATURES.uploadLinks ? <PublishButton {...props} /> : null
}

function PublishButton({ loan, documentId, kind, className }: Props) {
  const published = usePublished(loan.id)
  const publish = usePublishDocument(loan.id)
  const { state } = useAuth()
  const me = state.status === 'signedIn' ? state.user.id : null
  const lo = useProfile(loan.assignedLo?.id ?? me)
  const on = useMyHomeOn(loan.borrower ? [loan.borrower.id] : [])
  if (!isPublishable(kind, loan.stage, on('closing_documents')) || !published.data?.ready) return null
  const myHome = FEATURES.myHome || loan.stage === 'closed'
  const at = published.data.at.get(documentId) ?? null

  const flip = async () => {
    const share = !at
    const question = myHome
      ? share
        ? 'Share this in MyHome? Borrowers on this file with a MyHome login can open and download the PDF as it is. Nothing is sent.'
        : 'Take this out of MyHome? Borrowers will no longer see it there.'
      : share
        ? 'Publish this to the borrower portal? The borrower can open and download it there.'
        : 'Take this out of the borrower portal? The borrower will no longer see it there.'
    if (!(await confirmAction(question, { confirmLabel: myHome ? (share ? 'Share' : 'Stop sharing') : share ? 'Publish' : 'Unpublish' }))) return
    publish.mutate(
      { documentId, publish: share, userId: me, loName: lo.data?.fullName ?? 'Your loan officer' },
      {
        onSuccess: (drafts) => toast.success(drafts ? 'Shared. "Your numbers are ready" is waiting in the Action Queue.' : `${share ? 'Shared in' : 'Taken out of'} ${myHome ? 'MyHome' : 'the borrower portal'}`),
        onError: (e) => toast.error(e.message),
      },
    )
  }

  return (
    <button
      type="button"
      onClick={() => void flip()}
      disabled={publish.isPending}
      aria-pressed={!!at}
      title={at ? `In ${myHome ? 'MyHome' : 'the borrower portal'} since ${new Date(at).toLocaleDateString('en-US')}. Click to take it out.` : myHome ? 'Show it in MyHome' : 'Show it in the borrower portal'}
      className={cn('inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs font-medium whitespace-nowrap disabled:opacity-60', at ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'bg-card text-muted-foreground hover:text-foreground', className)}
    >
      <GlobeIcon className="size-3" />
      {myHome ? (at ? 'Shared in MyHome' : 'Share in MyHome') : at ? 'Published to borrower' : 'Publish to borrower'}
    </button>
  )
}
