// Who can get into MyHome, on a file's MyHome tab (MyHome v2, Connor
// 2026-12-14): each borrower's status, Invite to MyHome, Reset passcode, Turn
// off access, and what they can see. MPS-HQ sends nothing: the invite window
// has the message, the link and the passcode to copy. The passcode is shown
// only there; the database keeps a one-way hash of it.
import { useState } from 'react'
import { KeyRoundIcon, LinkIcon, PowerOffIcon, SlidersHorizontalIcon, UserPlusIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { confirmAction, CopyButton, Select } from '@/components/shared'
import {
  useInviteToMyHome,
  useLinkMyHomeAccount,
  useMyHomeChoices,
  useSetMyHomeOverride,
  useTurnOffMyHome,
  type MyHomeAccount,
  type MyHomeStatus,
} from '@/lib/api/myhome'
import { formatIsoDate, relativeTime } from '@/lib/dates'
import { inviteMessage, inviteUrl } from '@/lib/portal/messages'
import { siteOrigin } from '@/lib/siteUrl'
import { MYHOME_MODULES, moduleOn } from '../../../supabase/functions/myhome/access'

export interface MyHomePerson {
  contactId: string
  firstName: string
  lastName: string | null
  email: string | null
}

const STATE: Record<MyHomeStatus['state'], { label: string; tone: string }> = {
  not_invited: { label: 'Not invited', tone: 'bg-muted text-muted-foreground' },
  invited: { label: 'Invited', tone: 'bg-amber-50 text-amber-800' },
  expired: { label: 'Passcode expired', tone: 'bg-red-50 text-urgent' },
  active: { label: 'Active', tone: 'bg-emerald-50 text-emerald-700' },
  off: { label: 'Access off', tone: 'bg-muted text-muted-foreground' },
}

/** The line beside the status: what it's waiting for, or the last login. */
function detail(s: MyHomeStatus | null): string {
  if (s?.state === 'invited') return `Waiting for first login${s.expiresAt ? ` · passcode works until ${formatIsoDate(s.expiresAt.slice(0, 10))}` : ''}`
  if (s?.state === 'expired') return 'They never used it. Reset the passcode to send a new one.'
  if (s?.state === 'active') return s.lastSignedInAt ? `Last login ${relativeTime(s.lastSignedInAt)}` : 'Passcode set'
  return ''
}

export function MyHomePersonRow({ organizationId, person, status, account, loName, readOnly }: { organizationId: string; person: MyHomePerson; status: MyHomeStatus | null; account: MyHomeAccount | null; loName: string; readOnly: boolean }) {
  const invite = useInviteToMyHome()
  const off = useTurnOffMyHome()
  const link = useLinkMyHomeAccount()
  const [shown, setShown] = useState<{ token: string; passcode: string; reset: boolean } | null>(null)
  const [choosing, setChoosing] = useState(false)
  const name = `${person.firstName} ${person.lastName ?? ''}`.trim()
  const state = status?.state ?? 'not_invited'
  const hasAccess = state === 'invited' || state === 'expired' || state === 'active'
  const email = person.email?.trim() || null

  const run = (reset: boolean) =>
    invite.mutate(person.contactId, {
      onSuccess: (r) => setShown({ ...r, reset }),
      onError: (e) => toast.error(e.message),
    })
  const reset = async () => {
    if (!(await confirmAction(`Reset ${name}'s passcode? Their passcode and link stop working right away, they are signed out, and you get a new passcode to send.`, { confirmLabel: 'Reset passcode' }))) return
    run(true)
  }
  const turnOff = async () => {
    if (!status || !(await confirmAction(`Turn off ${name}'s MyHome? They are signed out right away and can't get back in until you invite them again.`, { confirmLabel: 'Turn off access', destructive: true }))) return
    off.mutate(status.accountId, { onSuccess: () => toast.success(`${name}'s MyHome is off`), onError: (e) => toast.error(e.message) })
  }
  const linkAll = async () => {
    if (!account || !(await confirmAction(`Show ${name} every file they're on? They made this account themselves and the email wasn't checked, so only do this when you know it's really them.`, { confirmLabel: 'Link all their files' }))) return
    link.mutate(account.id, { onSuccess: () => toast.success(`${name}'s MyHome now shows all their files`), onError: (e) => toast.error(e.message) })
  }

  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <div className="mr-auto min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            {name}
            <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', STATE[state].tone)}>{STATE[state].label}</span>
          </p>
          <p className="text-xs text-muted-foreground">{[email ?? 'No email on file', detail(status), account?.limited && hasAccess && 'Sees only this file'].filter(Boolean).join(' · ')}</p>
        </div>
        {!readOnly && (
          <>
            {hasAccess ? (
              <Button size="sm" variant="outline" disabled={invite.isPending || !email} title={email ? undefined : 'Add their email first: it is how they sign in'} onClick={() => void reset()}>
                <KeyRoundIcon />
                Reset passcode
              </Button>
            ) : (
              <Button size="sm" disabled={invite.isPending || !email} onClick={() => run(false)}>
                <UserPlusIcon />
                {invite.isPending ? 'One moment…' : 'Invite to MyHome'}
              </Button>
            )}
            {account?.limited && hasAccess && (
              <Button size="sm" variant="outline" disabled={link.isPending} onClick={() => void linkAll()}>
                <LinkIcon />
                Link all their files
              </Button>
            )}
            <Button size="sm" variant="ghost" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
              <SlidersHorizontalIcon />
              What they see
            </Button>
          </>
        )}
        {hasAccess && (
          <Button size="sm" variant="ghost" disabled={off.isPending} onClick={() => void turnOff()}>
            <PowerOffIcon />
            Turn off access
          </Button>
        )}
      </div>
      {!readOnly && !hasAccess && !email && <p className="mt-1 text-xs font-medium text-urgent">Add {person.firstName}'s email on the 1003 first. It's how they sign in.</p>}
      {choosing && <ModuleChoices organizationId={organizationId} person={person} />}
      {shown && <InviteDialog person={person} loName={loName} {...shown} onClose={() => setShown(null)} />}
    </li>
  )
}

/** Company default, On or Off per part of MyHome, for this one borrower. */
function ModuleChoices({ organizationId, person }: { organizationId: string; person: MyHomePerson }) {
  const choices = useMyHomeChoices([person.contactId])
  const set = useSetMyHomeOverride()
  if (!choices.data) return null
  const { company, own } = choices.data
  const mine = own[person.contactId] ?? {}
  return (
    <div className="mt-2 rounded-lg border bg-muted/30 p-3">
      <p className="mb-2 text-xs text-muted-foreground">Only for {person.firstName}. Company defaults are in Settings, under MyHome.</p>
      <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
        {MYHOME_MODULES.map((m) => (
          <Select
            key={m.id}
            label={m.label}
            value={mine[m.id] == null ? 'default' : mine[m.id] ? 'on' : 'off'}
            options={[
              { value: 'default', label: `Use company default (${moduleOn(m.id, company) ? 'On' : 'Off'})` },
              { value: 'on', label: 'On' },
              { value: 'off', label: 'Off' },
            ]}
            onChange={(v) => set.mutate({ organizationId, contactId: person.contactId, module: m.id, enabled: v === 'default' ? null : v === 'on' }, { onError: (e) => toast.error(e.message) })}
          />
        ))}
      </div>
    </div>
  )
}

/** The message to paste, and the link and passcode on their own. Closing it is the last time the passcode is seen. */
function InviteDialog({ person, loName, token, passcode, reset, onClose }: { person: MyHomePerson; loName: string; token: string; passcode: string; reset: boolean; onClose: () => void }) {
  const url = inviteUrl(siteOrigin(), token)
  const message = inviteMessage({ firstName: person.firstName, loName, url, passcode })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{reset ? `New passcode for ${person.firstName}` : `${person.firstName} is ready for MyHome`}</DialogTitle>
          <DialogDescription>Nothing was sent. Copy this and text or email it yourself. The passcode works for 7 days and isn't shown again after you close this.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-3">
          <p className="rounded-lg border bg-muted/40 p-3 text-sm break-words whitespace-pre-wrap">{message}</p>
          <CopyButton text={message} label="Copy message" what="Message" variant="default" />
          <CopyRow label="Link" value={url} />
          <CopyRow label="Temporary passcode" value={passcode} big />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CopyRow({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <div className="flex items-center gap-2 border-t pt-3">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className={cn('truncate font-mono', big ? 'text-lg font-semibold tracking-widest' : 'text-xs')}>{value}</p>
      </div>
      <CopyButton text={value} what={label} />
    </div>
  )
}
