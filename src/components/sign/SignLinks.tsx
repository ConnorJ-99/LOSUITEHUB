import { useState } from 'react'
import { CheckIcon, CopyIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useDraftSignLink } from '@/lib/api/sign'
import type { ShareRecipient } from '@/lib/api/estimateShares'
import type { LoanProfile } from '@/lib/api/types'
import { normEmail, signUrl } from '../../../supabase/functions/sign/rules'
import { siteOrigin } from '@/lib/siteUrl'

export interface NewSignLink {
  name: string
  email: string
  contactId: string | null
  token: string
}

/** Someone's new link, shown once: copy it, or save a text or email draft (borrowers, at the email typed for them). */
export function SignLinkRow({ loan, title, link, people }: { loan: LoanProfile; title: string; link: NewSignLink; people: ShareRecipient[] }) {
  const draft = useDraftSignLink(loan.id)
  const [done, setDone] = useState<string[]>([])
  const url = signUrl(siteOrigin(), link.token)
  const person = people.find((p) => p.contactId === link.contactId)
  const save = (channel: 'text' | 'email') =>
    draft.mutate(
      { organizationId: loan.organizationId, loanId: loan.id, contactId: person!.contactId, firstName: person!.firstName, name: link.name, to: channel === 'text' ? person!.phone! : person!.email!, channel, loName: loan.assignedLo?.name ?? 'MPS Mortgage', title, url },
      {
        onSuccess: () => {
          setDone((d) => [...d, channel])
          toast.success('Draft saved to the Action Queue. Nothing is sent until you press Send there.')
        },
        onError: (e) => toast.error(e.message),
      },
    )
  return (
    <li className="space-y-1.5 rounded-md border p-2.5">
      <p className="text-sm font-medium">
        {link.name} <span className="font-normal text-muted-foreground">· {link.email}</span>
      </p>
      <p className="truncate rounded bg-muted px-2 py-1 font-mono text-xs">{url}</p>
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            void navigator.clipboard.writeText(url).then(
              () => (setDone((d) => [...d, 'copy']), toast.success('Link copied')),
              () => toast.error('Could not copy. Select the link and copy it.'),
            )
          }
        >
          {done.includes('copy') ? <CheckIcon /> : <CopyIcon />}
          Copy link
        </Button>
        {person?.phone && !person.smsOptedOutAt && (
          <Button size="xs" variant="outline" disabled={draft.isPending || done.includes('text')} onClick={() => save('text')}>
            {done.includes('text') ? 'Text drafted' : 'Draft text'}
          </Button>
        )}
        {person?.email && !person.emailOptedOutAt && normEmail(person.email) === link.email && (
          <Button size="xs" variant="outline" disabled={draft.isPending || done.includes('email')} onClick={() => save('email')}>
            {done.includes('email') ? 'Email drafted' : 'Draft email'}
          </Button>
        )}
      </div>
    </li>
  )
}
