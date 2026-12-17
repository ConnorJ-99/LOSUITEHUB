import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, confirmAction, CopyButton, ToggleChip } from '@/components/shared'
import { GROK_PERMISSIONS, grokToolsAddress } from '@/lib/agents/grokTools'
import { useGrokToolsStatus, useNewGrokToolsKey, useSetGrokPermission, useTurnOffGrokTools } from '@/lib/api/grokTools'
import { relativeTime } from '@/lib/dates'

const ADDRESS = grokToolsAddress(import.meta.env.VITE_SUPABASE_URL as string | undefined)

/**
 * Settings → Grok (Connor, 2026-12-15): each person connects their own Grok
 * Build agents to MPS-HQ. Connect Grok makes a personal key, shown once, with
 * the address to paste into Grok; Turn off stops the key at once. The switches
 * (all off until turned on) decide what the agents may do, always as this
 * login: they see only the files this login can see.
 */
export function GrokToolsCard({ organizationId }: { organizationId: string }) {
  const status = useGrokToolsStatus(organizationId)
  const newKey = useNewGrokToolsKey(organizationId)
  const turnOff = useTurnOffGrokTools(organizationId)
  const setPermission = useSetGrokPermission(organizationId)
  const [shownKey, setShownKey] = useState<string | null>(null)

  const s = status.data
  const connect = async () => {
    if (s?.connected && !(await confirmAction('Make a new key? The key Grok has now stops working, so you paste the new one into each agent.', { confirmLabel: 'Make new key' }))) return
    newKey.mutate(undefined, { onSuccess: (key) => setShownKey(key), onError: (e) => toast.error(e.message) })
  }
  const off = async () => {
    if (!(await confirmAction('Turn off Grok? Your agents stop reaching MPS-HQ right away. Your switches are kept; Connect Grok makes a new key.', { confirmLabel: 'Turn off', destructive: true }))) return
    turnOff.mutate(undefined, { onSuccess: () => (setShownKey(null), toast.success('Grok is off')), onError: (e) => toast.error(e.message) })
  }

  return (
    <Card
      title="Grok"
      description="Let your own Grok Build agents (Captain, Emily…) work in MPS-HQ when you talk to them in Grok. They act as you and see only your files. They can add, never delete: they can't delete anything, send anything to a borrower or partner, or store a Social Security number."
      action={
        s && (
          <div className="flex gap-2">
            <Button size="sm" variant={s.connected ? 'outline' : 'default'} disabled={newKey.isPending} onClick={() => void connect()}>
              {newKey.isPending ? 'Making key…' : s.connected ? 'New key' : 'Connect Grok'}
            </Button>
            {s.connected && (
              <Button size="sm" variant="outline" disabled={turnOff.isPending} onClick={() => void off()}>
                Turn off
              </Button>
            )}
          </div>
        )
      }
    >
      {status.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {status.isError && <p className="text-sm text-destructive">{status.error.message}</p>}
      {s && (
        <div className="space-y-3">
          <p className="text-sm">
            {s.connected ? (
              <>
                <span className="font-medium text-foreground">Connected</span>
                <span className="text-muted-foreground">
                  {' '}
                  · key ends in {s.last4}
                  {s.lastUsedAt ? ` · last used ${relativeTime(s.lastUsedAt)}` : ' · not used yet'}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">Not connected. Connect Grok makes your personal key.</span>
            )}
          </p>

          {shownKey && (
            <div className="space-y-2 rounded-md border border-primary/40 bg-primary/5 p-3">
              <p className="text-sm font-medium">Copy these now: the key is shown only once.</p>
              <p className="text-xs text-muted-foreground">In Grok Build, add an MCP server to each agent (type HTTP) with this address, and a header named Authorization with the value below.</p>
              <div className="grid gap-2 lg:grid-cols-[7rem_1fr_auto] lg:items-center">
                <span className="text-xs text-muted-foreground">Address</span>
                <code className="truncate rounded bg-muted px-2 py-1 text-xs">{ADDRESS ?? 'Not available: MPS-HQ is not connected to Supabase here.'}</code>
                <CopyButton text={ADDRESS ?? ''} what="Address" size="xs" />
                <span className="text-xs text-muted-foreground">Authorization</span>
                <code className="truncate rounded bg-muted px-2 py-1 text-xs">Bearer {shownKey}</code>
                <CopyButton text={`Bearer ${shownKey}`} what="Key" size="xs" />
              </div>
              <div className="flex justify-end">
                <Button size="xs" variant="ghost" onClick={() => setShownKey(null)}>
                  I've copied it
                </Button>
              </div>
            </div>
          )}

          <div>
            <p className="mb-1.5 text-xs text-muted-foreground">What your agents may do (all off until you switch one on):</p>
            <div className="flex flex-wrap gap-2">
              {GROK_PERMISSIONS.map((p) => (
                <span key={p.key} title={p.hint}>
                  <ToggleChip
                    label={p.label}
                    pressed={s.permissions[p.key]}
                    disabled={setPermission.isPending}
                    onChange={(on) => setPermission.mutate({ permission: p.key, on }, { onError: (e) => toast.error(e.message) })}
                  />
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </Card>
  )
}
