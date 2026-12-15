import { useState } from 'react'
import { ImageOffIcon, LoaderIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { confirmAction } from '@/components/shared'
import type { MediaAsset } from '@/lib/agents/model'
import { useGrok, useGrokFileUrl, type GrokConnection } from '@/lib/api/agents'
import { cn } from 'cn'

/** A round color badge with the first letter of the name. */
export function AgentBadge({ name, color, size = 28 }: { name: string; color: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold"
      style={{ width: size, height: size, fontSize: size * 0.42, background: color + '26', color, boxShadow: `inset 0 0 0 1.5px ${color}` }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}

/** A picture or video; Grok files are opened through MPS-HQ with a fresh link. */
export function AssetView({ asset, title, className }: { asset: MediaAsset; title: string; className?: string }) {
  const grok = asset.source === 'grok'
  const link = useGrokFileUrl(grok ? asset.agentId : '', grok ? asset.path : '', grok)
  const url = grok ? link.data : asset.url
  const box = cn('w-full rounded-md border bg-muted object-cover', className)
  if (grok && link.isLoading)
    return (
      <div className={cn(box, 'flex aspect-video items-center justify-center text-muted-foreground')}>
        <LoaderIcon className="size-4 animate-spin" />
      </div>
    )
  if (!url)
    return (
      <div className={cn(box, 'flex aspect-video flex-col items-center justify-center gap-1 text-xs text-muted-foreground')}>
        <ImageOffIcon className="size-4" />
        {grok ? (link.error as Error | null)?.message ?? 'Could not open this file.' : 'No picture.'}
      </div>
    )
  return asset.type === 'video' ? <video src={url} controls preload="metadata" className={box} /> : <img src={url} alt={title} className={box} loading="lazy" />
}

/** Connect or change this login's Grok key. The key goes to Supabase and is never shown again. */
export function ConnectGrokDialog({ connection, onClose }: { connection: GrokConnection | undefined; onClose: () => void }) {
  const grok = useGrok()
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const connect = async () => {
    setSaving(true)
    setError('')
    try {
      const r = await grok.connect(key)
      toast.success(`Grok connected (key ending ${r.last4}).`)
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{connection?.connected ? 'Your Grok connection' : 'Connect your Grok agents'}</DialogTitle>
          <DialogDescription>
            Your agents live in Grok. Paste your own API key (Grok → Dashboard → API Keys) and MPS-HQ shows your agents here. Each loan officer connects their own; nobody else sees yours.
          </DialogDescription>
        </DialogHeader>
        {connection?.connected && <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900">Connected with the key ending in {connection.last4}. Paste a new key below to replace it.</p>}
        {connection && !connection.configured && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">Grok agents aren't switched on in MPS-HQ yet (the owner adds the Grok address in Supabase). You can connect once that's done.</p>
        )}
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            if (key.trim() && !saving) void connect()
          }}
        >
          <label htmlFor="grok-key" className="text-sm font-medium">
            Grok API key
          </label>
          <input
            id="grok-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            className="h-9 w-full rounded-md border bg-background px-2.5 font-mono text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            placeholder="Paste your key"
          />
          <p className="text-[11px] text-muted-foreground">Kept locked in MPS-HQ's database. It's checked with Grok before it's saved and never shown again.</p>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </form>
        <DialogFooter className="sm:justify-between">
          {connection?.connected ? (
            <Button
              variant="destructive"
              onClick={async () => {
                if (!(await confirmAction('Disconnect Grok? Your agents disappear from Agent Studio until you connect again. Nothing changes in Grok.', { confirmLabel: 'Disconnect', destructive: true }))) return
                await grok.disconnect().catch((e: Error) => toast.error(e.message))
                onClose()
              }}
            >
              Disconnect
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!key.trim() || saving || connection?.configured === false} onClick={() => void connect()}>
              {saving && <LoaderIcon className="animate-spin" />}
              Connect
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
