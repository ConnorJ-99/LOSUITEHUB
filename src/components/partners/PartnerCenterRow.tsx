// A realtor's Partner Center row on their Partner card (Connor, 2026-12-16):
// headshot and brokerage logo, their login's status, Invite / New passcode /
// Turn off login, and Copy prequal link. Invite enrolls a deal contact only
// when the loan officer clicks it. Nothing is sent: the invite opens a window
// with the message, the link and the passcode to copy.
import { useRef, useState } from 'react'
import { CopyIcon, ImageIcon, KeyRoundIcon, PowerOffIcon, UserRoundIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { confirmAction, CopyButton, copyText } from '@/components/shared'
import { partnerImageUrl, useInvitePartner, usePartnerImage, useTurnOffPartnerLogin, type PartnerInvite } from '@/lib/api/partnerCenter'
import type { Partner } from '@/lib/api/partners'
import { useAuth } from '@/lib/auth/context'
import { formatIsoDate, todayIso } from '@/lib/dates'
import { loginLine, partnerInviteMessage, type PartnerLogin } from '@/lib/partners/portal'
import { siteOrigin } from '@/lib/siteUrl'
import { cn } from '@/lib/utils'

function Picture({ partner, kind, canEdit }: { partner: Partner; kind: 'headshot' | 'logo'; canEdit: boolean }) {
  const save = usePartnerImage()
  const input = useRef<HTMLInputElement>(null)
  const url = partnerImageUrl(kind === 'headshot' ? partner.headshotPath : partner.logoPath)
  const label = kind === 'headshot' ? 'Headshot' : 'Logo'
  const pick = (file: File | null) =>
    save.mutate({ partnerId: partner.id, kind, file }, { onSuccess: () => toast.success(file ? `${label} saved` : `${label} removed`), onError: (e) => toast.error(e.message) })
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        disabled={!canEdit || save.isPending}
        onClick={() => input.current?.click()}
        title={canEdit ? `${url ? 'Change' : 'Add'} ${label.toLowerCase()} (PNG, JPEG or WebP, up to 2 MB)` : label}
        className={cn('flex size-10 shrink-0 items-center justify-center overflow-hidden border bg-muted/40 text-muted-foreground hover:bg-muted', kind === 'headshot' ? 'rounded-full' : 'rounded-md')}
      >
        {url ? <img src={url} alt={label} className={cn('size-full', kind === 'headshot' ? 'object-cover' : 'object-contain p-0.5')} /> : kind === 'headshot' ? <UserRoundIcon className="size-4" /> : <ImageIcon className="size-4" />}
      </button>
      {canEdit && url && (
        <button type="button" className="text-[0.68rem] text-muted-foreground underline-offset-2 hover:underline" disabled={save.isPending} onClick={() => pick(null)}>
          Remove
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null
          e.target.value = ''
          if (f) pick(f)
        }}
      />
    </div>
  )
}

export function PartnerCenterRow({ partner, login, canEdit }: { partner: Partner; login: PartnerLogin | undefined; canEdit: boolean }) {
  const invite = useInvitePartner()
  const turnOff = useTurnOffPartnerLogin()
  const [shown, setShown] = useState<PartnerInvite | null>(null)
  const { state } = useAuth()
  const loName = state.status === 'signedIn' ? state.user.fullName || 'your loan officer' : 'your loan officer'
  const enrolled = partner.program === 'partner_center'
  const prequal = partner.slug ? `${siteOrigin()}/prequal/${partner.slug}` : null
  const live = login && login.status !== 'off'

  const sendInvite = async () => {
    if (!partner.email) return toast.error(`Add ${partner.name}'s email first (Edit): it's how they sign in.`)
    const q = !enrolled
      ? `Invite ${partner.name} to the Partner Center? They'll get a portal login and a co-branded prequal link. Nothing is sent: you copy the message.`
      : live
        ? `Give ${partner.name} a new temporary passcode? Their current password stops working and they're signed out.`
        : `Give ${partner.name} a temporary passcode to sign in?`
    if (!(await confirmAction(q, { confirmLabel: enrolled ? 'New passcode' : 'Invite' }))) return
    invite.mutate(partner.id, { onSuccess: setShown, onError: (e) => toast.error(e.message) })
  }

  return (
    <div className="rounded-md border bg-muted/20 px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {enrolled && (
          <div className="flex items-center gap-2">
            <Picture partner={partner} kind="headshot" canEdit={canEdit} />
            <Picture partner={partner} kind="logo" canEdit={canEdit} />
          </div>
        )}
        <div className="min-w-0 flex-1 text-xs">
          <p className={cn('font-semibold', enrolled ? 'text-primary' : 'text-muted-foreground')}>{enrolled ? 'Partner Center' : 'Deal contact'}</p>
          <p className="text-muted-foreground">{loginLine(partner.program, login, todayIso(), formatIsoDate)}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {prequal && enrolled && (
            <Button size="xs" variant="outline" onClick={() => void copyText(prequal, 'Prequal link')} title={prequal}>
              <CopyIcon />
              Prequal link
            </Button>
          )}
          {canEdit && (
            <Button size="xs" variant={enrolled ? 'outline' : 'default'} disabled={invite.isPending} onClick={() => void sendInvite()}>
              <KeyRoundIcon />
              {!enrolled ? 'Invite to Partner Center' : login ? 'New passcode' : 'Make login'}
            </Button>
          )}
          {canEdit && live && (
            <Button
              size="xs"
              variant="outline"
              className="text-destructive hover:text-destructive"
              disabled={turnOff.isPending}
              onClick={async () => {
                if (!(await confirmAction(`Turn off ${partner.name}'s Partner Center login? They're signed out now and can't sign in, and their prequal link stops working. New passcode turns it back on.`, { confirmLabel: 'Turn off', destructive: true }))) return
                turnOff.mutate(partner.id, { onSuccess: () => toast.success('Login turned off'), onError: (e) => toast.error(e.message) })
              }}
            >
              <PowerOffIcon />
              Turn off
            </Button>
          )}
        </div>
      </div>
      {shown && <InviteDialog invite={shown} loName={loName} onClose={() => setShown(null)} />}
    </div>
  )
}

/** The message to paste, plus the link and passcode alone. Closing it is the last time the passcode is seen. */
function InviteDialog({ invite, loName, onClose }: { invite: PartnerInvite; loName: string; onClose: () => void }) {
  const message = partnerInviteMessage({ ...invite, loName })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{invite.name} is ready for the Partner Center</DialogTitle>
          <DialogDescription>Nothing was sent. Copy this and text or email it yourself. The passcode works for 7 days and isn't shown again after you close this.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-3">
          <p className="rounded-lg border bg-muted/40 p-3 text-sm break-words whitespace-pre-wrap">{message}</p>
          <CopyButton text={message} label="Copy message" what="Message" variant="default" />
          {[
            ['Sign in at', invite.portalUrl],
            ['Their email', invite.email],
            ['Prequal link', invite.prequalUrl],
          ].map(([label, value]) => (
            <div key={label} className="flex items-center gap-2 border-t pt-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-muted-foreground">{label}</p>
                <p className="truncate font-mono text-xs">{value}</p>
              </div>
              <CopyButton text={value} what={label} />
            </div>
          ))}
          <div className="flex items-center gap-2 border-t pt-2">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-muted-foreground">Temporary passcode</p>
              <p className="font-mono text-lg font-semibold tracking-widest">{invite.passcode}</p>
            </div>
            <CopyButton text={invite.passcode} what="Passcode" />
          </div>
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
